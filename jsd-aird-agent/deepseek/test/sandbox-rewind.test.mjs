import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SandboxProcess } from '../../enterprise-plugin/src/sandbox-process.mjs';
import { sha256 } from '../../enterprise-plugin/src/filesystem.mjs';

const require = createRequire(import.meta.url);
const plugin = pathToFileURL(require.resolve('dsh-rewind-plugin')).href;
const native = new URL('../../../vendor/deepseek-harness/', import.meta.url);
const dependencies = {
  '@deepseek-ai/dsh-llm': 'packages/llm/llm/lib/index.js',
  '@deepseek-ai/dsh-home-paths': 'packages/util/home-paths/lib/index.js',
  '@deepseek-ai/schemastery': 'vendor/schemastery/lib/index.mjs',
};
const hooks = registerHooks({ resolve(specifier, context, next) {
  return context.parentURL === plugin && Object.hasOwn(dependencies, specifier)
    ? { url:new URL(dependencies[specifier], native).href, shortCircuit:true }
    : next(specifier, context);
} });
const {apply} = await import(plugin).finally(() => hooks.deregister());

test('sandbox file additions, edits and deletions appear in the preview and rewind byte for byte', async t => {
  const storage = await mkdtemp(join(tmpdir(), 'aird-sandbox-rewind-'));
  const root = join(storage, 'workspace');
  await mkdir(root);
  t.after(() => rm(storage, {recursive:true,force:true}));
  const encode = (path, bytes) => ({path,base64:bytes.toString('base64'),sha256:sha256(bytes)});
  const original = new Map([['deleted.bin',Buffer.from([1,0,255])],['edited.bin',Buffer.from([2,0,128])],['same.bin',Buffer.from('same')]]);
  for (const [name, bytes] of original) await writeFile(join(root,name),bytes);
  const filePath = path => path === '/workspaces' ? root
    : resolve(root,path.startsWith('/workspaces/') ? path.slice(12) : path);
  const fs = {root,checked:async path=>filePath(path),resolve:async path=>({targetKey:filePath(path)}),
    snapshot:async ()=>Promise.all([...original.keys()].map(async name=>encode(name,await readFile(join(root,name))))),
    publish:writeFile,stat:async()=>undefined,processPathFromHostPath:path=>'/workspaces/'+basename(path)};
  const handlers = new Map(), commands = new Map(), routes = new Map();
  const events = [{type:'user/message',seq:5,data:{source:{kind:'user'},content:[]}}];
  const session = {id:'sandbox-session',surface:{nodes:[5]},snapshotEvents:()=>events,append:()=>({seq:30})};
  const agent = {id:session.id,session,status:'idle',inbox:{nextStep:[]}};
  const workingDirectory = {ensure:async()=>'/workspaces'};
  const sessionQuery = {readSurface:async id=>{
    assert.equal(id, session.id);
    return {session:{id},events};
  }};
  const ctx = {fs,workingDirectory,sessionQuery,connection:{fetch:{register:route=>routes.set(route.path,route.fetch)}},
    commands:{register:spec=>commands.set(spec.name,spec.handler)},
    get:key=>({fs,agents:new Map()})[key],
    inject:(keys,fn)=>{if (!keys.includes('settings')) fn(ctx);},
    effect:fn=>{const result=fn();if (result?.[Symbol.iterator]) for (const _ of result) { /* Register commands. */ }},
    on:(key,fn)=>handlers.set(key,fn),parallel:async (key,data)=>handlers.get(key)?.(data),emit:()=>{}};
  apply(ctx,{dshHome:storage,snapshotDir:join(storage,'snapshots')});

  const after = [encode('edited.bin',Buffer.from([8,255])),encode('new.bin',Buffer.from('new')),encode('same.bin',original.get('same.bin'))];
  const signal = new AbortController().signal;
  const run = callId => new SandboxProcess(ctx,{argv:['bash','-c','probe'],cwd:'/workspaces',env:{},signal,
    stdio:{stdout:{maxBytes:4096},stderr:{maxBytes:4096}}},{agent,payload:{run_id:'run',call_id:callId},
    business:async action=>action==='native-output' ? {status:'SUCCEEDED',streams:{}}
      : {exit_code:0,files:after,receipt:{status:'SUCCEEDED'}}}).done;
  const checkpoint = handlers.get('enterprise/sandbox-before-publish');
  handlers.set('enterprise/sandbox-before-publish', () => { throw new Error('Checkpoint storage unavailable'); });
  await assert.rejects(run('failed-checkpoint'), /SANDBOX_FILE_CHECKPOINT_FAILED/);
  for (const [name, bytes] of original) assert.deepEqual(await readFile(join(root,name)),bytes);
  await assert.rejects(readFile(join(root,'new.bin')),{code:'ENOENT'});
  handlers.set('enterprise/sandbox-before-publish', checkpoint);
  assert.equal((await run('command')).exitCode,0);
  const preview = await routes.get('/api/dsh-rewind/preview')(new Request('http://local/preview',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,seq:5}),
  }));
  const impact = await preview.json();
  assert.equal(impact.ok,true,JSON.stringify(impact));
  assert.deepEqual(impact.value.files,[
    {path:'/workspaces/deleted.bin',action:'restore'},
    {path:'/workspaces/edited.bin',action:'restore'},
    {path:'/workspaces/new.bin',action:'delete'},
  ]);
  const result = await commands.get('rewind-plugin')({agent,signal,rawInput:'@5 both'});
  assert.equal(result.kind,'success',result.text);
  for (const [name, bytes] of original) assert.deepEqual(await readFile(join(root,name)),bytes);
  await assert.rejects(readFile(join(root,'new.bin')),{code:'ENOENT'});
});
