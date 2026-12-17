import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownerKey } from '../src/security.mjs';
import { Hosts } from '../src/hosts.mjs';
import { enterprisePatch } from '../src/config.mjs';
import { checkRpc } from '../src/rpc-policy.mjs';
import { executionDirectory } from '../src/paths.mjs';
import { presetForProfile, profileForPreset } from '../src/session-policy.mjs';

const owner = {organization_id:'00000000-0000-0000-0000-000000000001',actor_id:'00000000-0000-0000-0000-000000000099',auth_version:1,expires_at:4e9};
const rpc = (method, request) => ({type:'client-request',method,payload:{args:{request}}});

test('the enterprise gateway permits native idempotent session forks', async () => {
  const request = {sessionId:'source-session',atSeq:12,requestId:'branch-attempt'};
  await checkRpc('session/fork',rpc('session/fork',request),{executionRoot:'unused'});
  assert.deepEqual(request,{sessionId:'source-session',atSeq:12,requestId:'branch-attempt'});
});

test('one owner uses one Host across modes; other users, organizations and revoked identities do not', async () => {
  const hosts = new Hosts({maxHosts:10}), stopped = [];
  let starts = 0;
  hosts.start = async identity => {starts++; return {identity,child:{exitCode:null}};};
  hosts.stop = async host => stopped.push(host);
  const [a,b] = await Promise.all([hosts.ensure({...owner,profile:'agent'}),hosts.ensure({...owner,profile:'fast_qa'})]);
  assert.equal(a,b); assert.equal(starts,1);
  assert.equal(ownerKey({...owner,profile:'fast_qa'}),ownerKey({...owner,profile:'agent'}));
  assert.notEqual(await hosts.ensure({...owner,actor_id:'00000000-0000-0000-0000-000000000100'}),a);
  assert.notEqual(await hosts.ensure({...owner,organization_id:'00000000-0000-0000-0000-000000000002'}),a);
  assert.notEqual(await hosts.ensure({...owner,auth_version:2}),a);
  assert.deepEqual(stopped,[a]); await hosts.close();
});

test('concurrent requests share one replacement after exit or identity revocation', async () => {
  for (const reason of ['exit','revocation']) {
    const hosts = new Hosts({maxHosts:1});
    let starts = 0, stops = 0, release;
    const shutdown = new Promise(resolve => { release = resolve; });
    hosts.start = async identity => { starts++; return {identity,child:{exitCode:null}}; };
    hosts.stop = async () => { stops++; await shutdown; };
    const original = await hosts.ensure(owner);
    if (reason === 'exit') original.child.exitCode = 1;
    const identity = {...owner,auth_version:reason === 'revocation' ? 2 : 1};
    const requests = Array.from({length:20},()=>hosts.ensure(identity));
    await Promise.resolve();
    assert.equal(stops,1);
    assert.equal(starts,1);
    release();
    const replacements = await Promise.all(requests);
    assert.equal(starts,2);
    assert.equal(stops,1);
    assert.equal(new Set(replacements).size,1);
    assert.notEqual(replacements[0],original);
    assert.equal(await hosts.ensure(identity),replacements[0]);
    await hosts.close();
  }
});

test('foreground access adopts the in-flight prewarm once and cancels idle retirement', async () => {
  const hosts = new Hosts({maxHosts:4,prewarmTtlMs:0});
  let ready;
  const booted = new Promise(resolve => { ready = resolve; });
  const host = {identity:owner,child:{exitCode:null},prewarmed:true};
  const started = [], activated = [], stopped = [], entries = [];
  hosts.start = async (identity,signal) => { started.push({identity,signal}); return booted; };
  hosts.call = async (_host,action,payload) => { activated.push({action,payload}); };
  hosts.stop = async value => { stopped.push(value); };
  assert.equal(hosts.prewarm(owner),true);
  assert.equal(hosts.prewarm({...owner,actor_id:'00000000-0000-0000-0000-000000000090'}),false);
  const direct = hosts.ensure(owner,{entry:value=>entries.push(value)});
  const concurrent = hosts.ensure(owner);
  ready(host);
  assert.deepEqual(await Promise.all([direct,concurrent]),[host,host]);
  assert.equal(started.length,1);
  assert.deepEqual(activated,[{action:'activate-prewarm',payload:{identity:owner,background:false}}]);
  assert.deepEqual(entries,['prewarming']);
  assert.deepEqual(stopped,[]);
  await hosts.close();
  assert.deepEqual(stopped,[host]);
});

test('only unused prewarms are retired by age or to make room for a foreground owner', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const identity = number => ({...owner,actor_id:'00000000-0000-0000-0000-00000000000'+number});
  const hosts = new Hosts({maxHosts:4});
  const stopped = [];
  hosts.start = async (user,signal) => ({identity:user,child:{exitCode:null},prewarmed:Boolean(signal)});
  hosts.stop = async host => { stopped.push(host.identity); };
  assert.equal(hosts.prewarm(identity(0)),true);
  await hosts.instances.get(ownerKey(identity(0)));
  t.mock.timers.tick(120000);
  await hosts.retiring.get(ownerKey(identity(0)));
  assert.deepEqual(stopped,[identity(0)]);
  assert.equal(hosts.prewarm(identity(1)),true);
  await hosts.instances.get(ownerKey(identity(1)));
  await hosts.ensure(identity(2));
  assert.equal(hosts.prewarm(identity(3)),true);
  await hosts.instances.get(ownerKey(identity(3)));
  await hosts.ensure(identity(4));
  await hosts.ensure(identity(5));
  assert.deepEqual(stopped,[identity(0),identity(1)]);
  assert.equal(hosts.instances.size,4);
  assert.equal(hosts.prewarm(identity(6)),false);
  await hosts.close();
  assert.equal(new Hosts({maxHosts:3}).prewarm(owner),false);
});

test('native Workspace membership survives the unified session policy, without adding cwd or business scope', async () => {
  for (const profile of ['agent']) {
    const request = {workspaceId:'native-workspace',agentPreset:presetForProfile(profile)};
    await checkRpc('session/create',rpc('session/create',request),{executionRoot:'unused'});
    assert.deepEqual(request,{workspaceId:'native-workspace',agentPreset:presetForProfile(profile)});
  }
  await assert.rejects(checkRpc('session/create',rpc('session/create',{workspaceId:'native',cwd:tmpdir()}),{executionRoot:tmpdir()}),/SESSION_LOCATION_CONFLICT/);
  await assert.rejects(checkRpc('session/create',rpc('session/create',{workspaceId:'native',agentPreset:'cordis'}),{executionRoot:tmpdir()}),/ENTERPRISE_PRESET_REQUIRED/);
});

test('directory admission refuses another owner, prefix collisions and junction escapes', async t => {
  const base = await mkdtemp(join(tmpdir(),'jsd-workspace-policy-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const root = join(base,'owner'), other = join(base,'owner-other'), dir = join(root,'documents');
  await mkdir(dir,{recursive:true}); await mkdir(other);
  const host = {executionRoot:root};
  const create = rpc('workspace/create',{path:dir});
  await checkRpc('workspace/create',create,host);
  assert.equal(create.payload.args.request.path,await realpath(dir));
  const detached = rpc('session/create',{cwd:dir}); await checkRpc('session/create',detached,host);
  assert.equal(detached.payload.args.request.cwd,await realpath(dir));
  assert.equal(detached.payload.args.request.workspaceId,undefined);
  for (const path of [other,base]) await assert.rejects(executionDirectory(root,path),/EXECUTION_DIRECTORY_DENIED/);
  await symlink(other,join(root,'foreign'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(executionDirectory(root,join(root,'foreign')),/EXECUTION_DIRECTORY_DENIED/);
  await assert.rejects(checkRpc('directoryPicker/list',{type:'client-request',method:'directoryPicker/list',payload:{args:{path:other}}},host),/EXECUTION_DIRECTORY_DENIED/);
  await assert.rejects(checkRpc('directoryPicker/pick',rpc('directoryPicker/pick',{}),host),/RPC_DENIED/);
});

test('one enterprise preset composes the native standard tools, skills and compaction', () => {
  const patch = enterprisePatch({plugin:tmpdir(),executionRoot:tmpdir(),model:{id:'test',baseURL:'http://model.invalid',contextWindow:10000,maxTokens:1000}});
  const rows = patch.find(row=>row.insert).insert;
  const agent = rows.find(row=>row.config?.id==='enterprise'), qa = rows.find(row=>row.config?.id==='enterprise-fast-qa');
  assert.ok(agent.config.plugins.some(row=>row.id==='tool-todo'));
  assert.equal(qa,undefined);
  for (const id of ['tool-fs-search','skill-filesystem','tool-ask-user','planning','compaction','tool-web','present','tool-schedule'])
    assert.ok(agent.config.plugins.some(row=>row.id===id));
  assert.equal(patch.find(row=>row.id==='ui-schedule').disabled,false);
  assert.equal(profileForPreset(agent.config.id),'agent');
  assert.equal(patch.find(row=>row.id==='workspace-controller').config.documentsDirectory,tmpdir());
});

test('enterprise compaction inherits native pressure and retention ratios',()=>{
  const patch=enterprisePatch({plugin:tmpdir(),executionRoot:tmpdir(),model:{provider:'enterprise-provider',id:'configured-model'}});
  const preset=patch.find(row=>row.insert).insert.find(row=>row.config?.id==='enterprise');
  const policy=preset.config.plugins.find(row=>row.id==='compaction').config.find(row=>row.id==='compaction-basic').config;
  assert.equal(policy?.modelPolicies?.find(p=>p.provider==='enterprise-provider'),undefined);
  assert.equal(policy.thresholdRatio,undefined);
  assert.equal(policy.retainTokens,undefined);
  assert.equal(policy.headroomTokens,16384);
});


test('favorite RPC accepts the plugin input contract and rejects malformed identities', async () => {
  const endpoint='workspaceRegistry/setSessionFavorite';
  const invoke = args => checkRpc(endpoint,{type:'client-request',method:endpoint,payload:{args}},{});
  await invoke({input:{sessionId:'session-owner',favorite:true}});
  await invoke({input:{sessionId:'session-owner',favorite:false}});
  await assert.rejects(invoke({sessionId:'session-owner',favorite:true}),/FAVORITE_REQUIRED/);
  await assert.rejects(invoke({input:{sessionId:'../foreign',favorite:true}}),/SESSION_REQUIRED/);
  await assert.rejects(invoke({input:{sessionId:'session-owner',favorite:'true'}}),/FAVORITE_REQUIRED/);
});
