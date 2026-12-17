import test from 'node:test';
import assert from 'node:assert/strict';
import {installSessionLifecycle,installingBriefing} from '../../enterprise-plugin/src/session-lifecycle.mjs';

test('creating ordinary chat cannot adopt a blank scheduled briefing',async()=>{
  const sessionController={create:async request=>({sessionId:request.sessionId||'session-new',workspaceId:request.workspaceId})};
  installSessionLifecycle({sessionController,effect:fn=>fn(),on:()=>{}},{});
  const request={sessionId:'briefing-pending',workspaceId:'default'};
  assert.deepEqual(await sessionController.create(request),{sessionId:'session-new',workspaceId:'default'});
  assert.deepEqual(await sessionController.create({...request,[installingBriefing]:true}),request);
});
import {checkPluginRequest} from '../src/plugin-policy.mjs';
import {checkRpc} from '../src/rpc-policy.mjs';
import {readFileSync} from 'node:fs';
import {mkdir, mkdtemp, rm, symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {RemoteError} from '../../../vendor/deepseek-harness/packages/typert/protocol/lib/index.js';

test('blank reuse retries only when both saved paths refer to the same admitted directory', async t => {
  const base = await mkdtemp(join(tmpdir(), 'aird-session-alias-'));
  t.after(() => rm(base, {recursive:true,force:true}));
  const backup = join(base, 'source.before-release'), live = join(base, 'source');
  const owner = join(backup, 'owner'), cwd = join(owner, 'default');
  const other = join(owner, 'other'), foreign = join(backup, 'other-owner', 'default');
  for (const directory of [cwd, other, foreign]) await mkdir(directory, {recursive:true});
  await symlink(backup, live, process.platform === 'win32' ? 'junction' : 'dir');
  const sessionId = 'session-old';
  const request = {workspaceId:'default',sessionId,agentPreset:'enterprise'};
  const attempts = [];
  let requestedCwd = cwd, existingCwd = join(live,'owner','default');
  const sessionController = {async create(input) {
    attempts.push(input);
    if (input.sessionId) throw new RemoteError('session/conflict','conflicting cwd',{
      sessionId,requestedCwd,existingCwd,
    });
    return {sessionId:'session-new'};
  }};
  installSessionLifecycle({sessionController,effect:fn=>fn(),on:()=>{}},{executionRoot:join(live,'owner')});
  assert.deepEqual(await sessionController.create(request), {sessionId:'session-new'});
  assert.deepEqual(attempts, [request,{workspaceId:'default',agentPreset:'enterprise'}]);
  for (const [requested, existing] of [[other, existingCwd], [foreign, foreign]]) {
    requestedCwd = requested;
    existingCwd = existing;
    await assert.rejects(sessionController.create(request), {code:'session/conflict'});
  }
  assert.equal(attempts.length, 4);
});

test('delete drains the native handle and business writes before the plugin removes files', async () => {
  const events = new Map(), order = [], agent = {id:'session-a'};
  const receiver = {scope:'native-caller'};
  const agents = {async create() { assert.equal(this, receiver); return {agent,dispose:async()=>{order.push('dispose');live=undefined;}}; },get:()=>live};
  let live = agent;
  const ctx = {agents,schedule:{catalog:async()=>[]},effect:fn=>fn(),on:(name,fn)=>events.set(name,fn)};
  installSessionLifecycle(ctx,{business:async(action,body)=>order.push(action+':'+body.phase),
    drain:async()=>order.push('drain'),clear:()=>order.push('clear')});
  await Reflect.apply(agents.create,receiver,[{sessionId:'session-a'}]);
  await events.get('enterprise/session-before-delete')('session-a');
  assert.deepEqual(order,['session-delete:prepare','dispose','drain']);
  await assert.rejects(()=>Reflect.apply(agents.create,receiver,[{sessionId:'session-a'}]),/正在删除/);
  await events.get('enterprise/session-deleted')('session-a');
  assert.deepEqual(order.slice(-2),['session-delete:commit','clear']);
  await assert.rejects(()=>events.get('enterprise/session-deleted')('../outside'),/SESSION_REQUIRED/);
});

test('a removed conversation leaves through native navigation once; live conversations stay open', () => {
  let plugin, component, options, nextCalls=0;
  const effects=[], handled={current:false};
  const React={createElement:()=>null,createContext:()=>({}),useRef:()=>handled,
    useEffect:fn=>effects.push(fn)};
  const client = readFileSync(new URL('../../enterprise-plugin/src/client.js',import.meta.url),'utf8')
    .replace('/* @onboarding-ui */ null','({registerEnterpriseOnboarding(){}})')
    .replace('/* @source-links */ null','({createCitedAnswer(){}})');
  runInNewContext(client,{
    window:{__ModuleLoader__:{load:definition=>{plugin=definition.factory(name=>name==='react'?React:{});}}},
  });
  const scope={slots:{inject:(_name,fn)=>fn(),register:(spec,view)=>{options=spec;component=view;}},
    uiWorkspace:{startSession:()=>{nextCalls++;}}};
  plugin.apply({effect:()=>{},slots:{inject:()=>{}},inject:(_deps,fn)=>{
    if(fn.name==='registerDeletedSessionNavigation')fn(scope);
  }});
  const render=removed=>{
    component({...options.inject('session-a'),useSession:select=>select({removed})});
    while(effects.length)effects.shift()();
  };
  render(false);assert.equal(nextCalls,0);
  render(true);assert.equal(nextCalls,1);
  render(true);assert.equal(nextCalls,1);
  render(false);render(true);assert.equal(nextCalls,2);
});

test('sessions bound to a native schedule cannot be deleted underneath it', async () => {
  const events = new Map(); let admitted = false;
  const ctx={agents:{get:()=>undefined},schedule:{catalog:async()=>[{target:{kind:'session',sessionId:'session-a'}}]},
    effect:fn=>fn(),on:(name,fn)=>events.set(name,fn)};
  installSessionLifecycle(ctx,{business:async()=>{admitted=true;},drain:async()=>{},clear:()=>{}});
  await assert.rejects(()=>events.get('enterprise/session-before-delete')('session-a'),/自动化任务/);
  assert.equal(admitted,false);
});

test('only required plugin routes and safe settings pass the enterprise gateway', async () => {
  assert.equal(checkPluginRequest('/api/dsh-rewind/preview','POST',{sessionId:'session-a',seq:4}),'session-a');
  for(const [path,method,body] of [
    ['/api/dsh-rewind/preview','POST',{sessionId:'../other',seq:4}],
    ['/api/dsh-rewind/preview','POST',{sessionId:'session-assistant-private',seq:4}],
    ['/api/dsh-rewind/candidates','POST',{sessionId:'session-research-child-private'}],
    ['/api/michengai/dsh-archive-manager/update','POST',{}],
    ['/api/michengai/dsh-archive-manager/open-in-explorer','POST',{path:'C:/'}],
    ['/api/michengai/dsh-archive-manager/online-update','POST',{enabled:true}],
  ]) assert.throws(()=>checkPluginRequest(path,method,body),/DENIED/);
  const rpc=(method,args)=>checkRpc(method,{type:'client-request',method,payload:{args}},{executionRoot:'G:/owner'});
  await rpc('workspaceRegistry/deleteSession',{sessionId:'session-a'});
  await rpc('settings/update',{ns:'dsh-rewind-plugin',patch:{fileCheckpointingEnabled:false}});
  await assert.rejects(()=>rpc('settings/update',{ns:'dsh-rewind-plugin',patch:{snapshotDir:'G:/other'}}));
  await assert.rejects(()=>rpc('workspaceRegistry/moveSessionToWorkspace',{}));
});
