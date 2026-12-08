import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { installResearchDelegation, isResearchChild } from '../../enterprise-plugin/src/research-delegation.mjs';
import { routingInput, validateCollaborationPlan } from '../../enterprise-plugin/src/collaboration-routing.mjs';
import { installNativeToolGuard } from '../../enterprise-plugin/src/native-runtime.mjs';
import { checkRpc, checkStream, checkUpload } from '../src/rpc-policy.mjs';
import { researchChildSessionPrefix } from '../src/session-policy.mjs';
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '../../../vendor/deepseek-harness/packages/test-support/agent-loop-testkit/lib/index.js';
import { LlmAdapter, createUserMessage } from '../../../vendor/deepseek-harness/packages/llm/llm/lib/index.js';
import * as SessionPersistence from '../../../vendor/deepseek-harness/packages/session/session-persistence-jsonl/lib/index.js';
import SubagentRuntime from '../../../vendor/deepseek-harness/packages/subagent/subagent/lib/index.js';
import * as Spawn from '../../../vendor/deepseek-harness/packages/subagent/subagent-spawn-in-process/lib/index.js';

const require = createRequire(new URL('../../../vendor/deepseek-harness/packages/core/agent/package.json', import.meta.url));
const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href);

const tasks = [
  { role: 'experiment', task: '核对已授权的实验记录' },
  { role: 'literature', task: '独立核对已授权的文献' },
];

function fixture(llm) {
  const events = [];
  const parent = { id: 'parent', session: { snapshotEvents: () => events } };
  const bound = {
    id: 'run', epoch: 2, dsh_turn: 7, expert_id: 'materials-advisor',
    tools: ['business_search', 'business_read', 'knowledge_search', 'document_read',
      'literature_acquire', 'report_save', 'record_validate', 'specification_compare'].map(name => ({ name })),
  };
  const runs = new Map([[parent.id, bound]]);
  const activations = [];
  const calls = [];
  const definitions = new Map();
  const ctx = {
    llm,
    effect: register => register(),
    logger: { warn: () => {} },
    workingDirectory: { ensure: async () => '/workspaces/default' },
    fs: { hostPath: path => {
      assert.equal(path, '/workspaces/default');
      return 'C:\\execution\\default';
    } },
    tools: { register: (definition, config) => { definitions.set(definition.name, { definition, config }); } },
    subagents: {
      async startActivation(spec) {
        const result = Promise.withResolvers();
        const agent = { id: spec.childId, session: { header: { origin: 'subagent' } } };
        const activation = { spec, agent, result, stopped: 0 };
        activations.push(activation);
        return { result: result.promise, async dispose() {
          activation.stopped++;
          result.resolve({ stopReason: 'cancelled', output: [] });
        } };
      },
    },
  };
  const business = async (action, body) => {
    calls.push({ action, ...body });
    if (body.action === 'collaboration') return { experts: [{ id: 'quality-assistant', name: '检测质量助理',
      summary: '核对质量记录', tools: ['business_search', 'business_read'], record_types: ['QUALITY_RECORD'] }] };
    if (body.action?.startsWith('collaboration-')) return {
      id: body.expert_id, name: body.expert_id, instructions: '已验证的角色规则 ' + body.expert_id,
      tools: ['business_search', 'business_read', 'record_validate',
        ...(body.expert_id === 'quality-assistant' ? ['specification_compare'] : [])],
      record_types: [body.expert_id === 'spectrum-assistant' ? 'SPECTRUM' : 'QUALITY_RECORD'],
    };
    return action === 'tool' ? { citation_links: { fact: 'authorized-source' } } : {};
  };
  const install = () => installResearchDelegation(ctx, {
    runs, business, prepareBinding: agent => runs.get(agent.id),
  });
  const delegation = install();
  const execute = (signal, callId = 'delegate') => definitions.get('delegate_research').definition.execute({ tasks }, { agent: parent, signal, callId });
  return { parent, bound, runs, events, calls, activations, delegation, install, execute,
    when: signal => definitions.get('delegate_research').config.when({ agent: parent, signal }),
    automatic: definitions.get('collaborate_experts') };
}

test('delegates two native children with distinct read scopes and keeps evidence in the parent run', async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  assert.equal(await f.when(signal), true);
  f.events.push({ type: 'tool/call', data: { turn: 7, callId: 'delegate', name: 'delegate_research' } });
  const result = f.execute(signal);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.activations.length, 2);
  const [experiment, literature] = f.activations;
  assert.equal(experiment.spec.provider, 'spawn');
  assert.equal(experiment.spec.cwd, 'C:\\execution\\default');
  assert.equal(experiment.spec.maxDepth, 1);
  assert.equal(experiment.spec.parent, f.parent);
  assert.notEqual(experiment.agent.id, literature.agent.id);
  assert.equal(f.delegation.allows({ agent: experiment.agent, name: 'business_read',
    arguments: { ref: { type: 'EXPERIMENT' } } }), true);
  assert.equal(f.delegation.allows({ agent: experiment.agent, name: 'business_read',
    arguments: { ref: { type: 'EXPERIMENT' }, include_file: true } }), false);
  assert.equal(f.delegation.allows({ agent: experiment.agent, name: 'business_search',
    arguments: { type: 'PROJECT' } }), false);
  for (const [arguments_, allowed] of [
    [{ types: ['EXPERIMENT', 'RESEARCH_TEST'] }, true],
    [{ types: ['EXPERIMENT', 'PROJECT'] }, false],
    [{ type: 'EXPERIMENT', types: ['PROJECT'] }, false],
    [{ types: [] }, false],
    [{ query: 'experiment' }, false],
  ]) {
    assert.equal(f.delegation.allows({ agent: experiment.agent, name: 'business_search',
      arguments: arguments_ }), allowed);
  }
  assert.equal(f.delegation.allows({ agent: literature.agent, name: 'literature_acquire' }), false);
  assert.equal(f.delegation.allows({ agent: literature.agent, name: 'delegate_research' }), false);
  const current = f.delegation.requireChild(literature.agent.id);
  assert.deepEqual(current.cursor, { session_id: 'parent', run_id: 'run', epoch: 2, turn: 7 });
  await f.delegation.read('document_read', { document_id: 'doc', publication_id: 'version' },
    { agent: literature.agent, signal, callId: 'read' });
  assert.deepEqual(f.bound.citation_links, { fact: 'authorized-source' });
  assert.deepEqual(f.calls.map(({ action, session_id, run_id }) => [action, session_id, run_id]),
    [['gate', 'parent', 'run'], ['gate', 'parent', 'run'], ['tool', 'parent', 'run']]);
  experiment.result.resolve({ stopReason: 'error', output: [] });
  literature.result.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '结论 [E:fact]' }] });
  const reply = await result;
  assert.deepEqual(reply.tasks.map(item => item.status), ['incomplete', 'completed']);
  assert.equal(reply.tasks[1].findings, '结论 [E:fact]');
  assert.equal(await f.when(signal), false);
  f.install();
  assert.equal(await f.when(signal), false, 'the native call record preserves the limit after restart');
  await assert.rejects(f.execute(signal, 'repeat'), /DELEGATION_ALREADY_USED/);
});

test('parent cancellation disposes both activations and a stale child cannot use the next epoch', async () => {
  const f = fixture();
  const controller = new AbortController();
  const result = f.execute(controller.signal);
  const cancelled = assert.rejects(result, /abort/i);
  await new Promise(resolve => setImmediate(resolve));
  const [experiment, literature] = f.activations;
  f.runs.set(f.parent.id, { ...f.bound, epoch: 3 });
  await assert.rejects(f.delegation.read('document_read', {},
    { agent: literature.agent, signal: controller.signal, callId: 'stale' }), /DELEGATED_RUN_INACTIVE/);
  controller.abort();
  await cancelled;
  assert.equal(experiment.stopped, 1);
  assert.equal(literature.stopped, 1);
  assert.equal(f.delegation.child(literature.agent.id), undefined);
});

test('delegation is unavailable for unbound, background or differently scoped runs', async () => {
  const f = fixture();
  const signal = new AbortController().signal;
  f.runs.set(f.parent.id, { ...f.bound, expert_id: 'quality-assistant' });
  assert.equal(await f.when(signal), false);
  f.runs.set(f.parent.id, { ...f.bound, automation: {} });
  assert.equal(await f.when(signal), false);
  f.runs.set(f.parent.id, { ...f.bound, tools: [{ name: 'document_read' }] });
  assert.equal(await f.when(signal), false);
  f.runs.delete(f.parent.id);
  assert.equal(await f.when(signal), false);
});

test('automatic mode loads one role without spawning, and a separate turn can use another role', async () => {
  const f = fixture();
  f.bound.expert_id = null;
  const signal = new AbortController().signal;
  assert.equal(await f.automatic.config.when({ agent: f.parent, signal }), true);
  assert.match(f.delegation.guidance(f.parent), /系统开工前安排/);
  const consult = expert_id => f.automatic.definition.execute({
    mode: 'consult', tasks: [{ expert_id, task: '核对原始记录' }],
  }, { agent: f.parent, signal, callId: 'choose-' + expert_id });
  assert.match((await consult('quality-assistant')).instructions, /quality-assistant/);
  assert.equal(f.activations.length, 0);
  await assert.rejects(consult('project-assistant'), /COLLABORATION_ALREADY_SELECTED/);
  f.bound.dsh_turn++;
  assert.equal((await consult('project-assistant')).tasks[0].role, 'project-assistant');
});

test('a validated opening route schedules the native call once and malformed model output leaves the parent in control', async () => {
  let response = JSON.stringify({ mode: 'consult',
    tasks: [{ expert_id: 'quality-assistant', deliverable: '采用质量检验规则核对要求', depends_on: null }] });
  let requests = 0;
  const llm = {
    async prepareCall(config) {
      return { config, async *stream(options) {
        requests++;
        assert.equal(options.purpose, 'collaboration-routing');
        assert.equal(options.tools, undefined);
        const input = JSON.parse(options.messages[0].content[0].text);
        assert.deepEqual(input.experts.map(expert => expert.id), ['quality-assistant']);
        yield { type: 'block-end', index: 0, block: { type: 'text', text: response } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      } };
    },
  };
  const f = fixture(llm);
  delete f.bound.expert_id;
  const signal = new AbortController().signal;
  const options = { provider: 'mock', model: 'mock', sessionId: f.parent.id, signal,
    tools: [f.automatic.definition] };
  const start = async () => {
    assert.equal(await f.automatic.config.when({ agent: f.parent, signal }), true);
    const messages = [createUserMessage({ source: { kind: 'user' },
      content: [{ type: 'text', text: '核对本批质检要求' }] })];
    f.delegation.prepareRoute({agent:f.parent, step:1, messages}, f.bound);
    return f.delegation.routeCall(f.parent, f.bound, options);
  };
  const call = await start();
  const args = JSON.parse(call.arguments);
  assert.equal(args.mode, 'consult');
  assert.equal(await f.delegation.routeCall(f.parent, f.bound, options), undefined);
  await assert.rejects(f.automatic.definition.execute(args, { agent: f.parent, signal, callId: 'model-attempt' }),
    /COLLABORATION_NOT_SCHEDULED/);
  const result = await f.automatic.definition.execute(args, { agent: f.parent, signal, callId: call.id });
  assert.match(result.instructions, /quality-assistant/);
  assert.equal(f.activations.length, 0);
  f.bound.dsh_turn++;
  response = 'invalid';
  assert.equal(await start(), undefined);
  assert.equal(await f.automatic.config.when({ agent: f.parent, signal }), false);
  assert.equal(requests, 2);
});

test('routing validates catalog capabilities, pinned sources, and explicit dependencies', () => {
  const chart = {type:'SPECTRUM',id:'chart',revision:'fixed-chart-revision'};
  const record = {type:'EXPERIMENT',id:'record',revision:9};
  const input = routingInput({
    tools: [{name:'business_read'},{name:'business_search'}],
    context: JSON.stringify({authorized_context:{referenced_records:[{ref:chart,page:1},{ref:record}]}}),
  }, [], [
    {id:'visual-expert',tools:['business_read'],record_types:['SPECTRUM']},
    {id:'record-expert',tools:['business_read','business_search'],record_types:['EXPERIMENT','STRUCTURED_DATA']},
  ]);
  assert.deepEqual(input.experts[1].lookups.map(({id,title}) => [id,title]),
    [['EXPERIMENT','实验'],['STRUCTURED_DATA','结构化研发数据']]);
  const chartTask = {expert_id:'visual-expert',deliverable:'提取图谱主峰',sources:['R1'],depends_on:null};
  const recordTask = {expert_id:'record-expert',deliverable:'核对实验记录里的复测条件',sources:['R2'],depends_on:null};
  const parallel = {mode:'parallel',tasks:[chartTask,recordTask]};
  const plan = validateCollaborationPlan(parallel, input);
  assert.equal(plan.mode, 'parallel');
  assert.match(plan.tasks[0].task, /fixed-chart-revision/);
  assert.match(plan.tasks[1].task, /"revision":9/);
  assert.throws(() => validateCollaborationPlan({...parallel,tasks:[chartTask,{...recordTask,sources:['R1']}]}, input),
    /INVALID_COLLABORATION_PLAN/);
  assert.throws(() => validateCollaborationPlan({...parallel,tasks:[chartTask,{...recordTask,sources:['fake']}]}, input),
    /INVALID_COLLABORATION_PLAN/);
  assert.throws(() => validateCollaborationPlan({...parallel,tasks:[chartTask,{...recordTask,depends_on:1}]}, input),
    /INVALID_COLLABORATION_PLAN/);
  const lookup = { ...recordTask, sources: [], lookup: {id:'EXPERIMENT',query:'按委托编号核对实际条件'} };
  assert.match(validateCollaborationPlan({...parallel,tasks:[chartTask,lookup]}, input).tasks[1].task,
    /"tool":"business_search","record_type":"EXPERIMENT"/);
  assert.throws(() => validateCollaborationPlan({...parallel,tasks:[chartTask,
    {...lookup,lookup:{...lookup.lookup,id:'SPECTRUM'}}]}, input), /INVALID_COLLABORATION_PLAN_LOOKUP_SCOPE/);
  assert.equal(validateCollaborationPlan({mode:'sequence',tasks:[chartTask,{...recordTask,depends_on:1}]}, input).mode, 'sequence');
  assert.deepEqual(validateCollaborationPlan({mode:'delegate',tasks:[chartTask]}, input).tasks, [plan.tasks[0]]);
  assert.throws(() => validateCollaborationPlan({mode:'delegate',tasks:[chartTask,recordTask]}, input),
    /INVALID_COLLABORATION_PLAN_SHAPE/);
  assert.deepEqual(validateCollaborationPlan({mode:'direct',tasks:[]}, input), {mode:'direct',tasks:[]});
});

test('single expert delegation spawns exactly one scoped worker and returns its evidence to the parent', async () => {
  const f = fixture();
  delete f.bound.expert_id;
  const signal = new AbortController().signal;
  const tasks = [{expert_id:'spectrum-assistant',task:'独立核验固定版本原图'}];
  const context = {agent:f.parent,signal,callId:'single'};
  const result = f.automatic.definition.execute({mode:'delegate',tasks}, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.activations.length, 1);
  const [child] = f.activations;
  assert.match(child.spec.prompt[0].text, /已验证的角色规则 spectrum-assistant/);
  assert.equal(f.delegation.allows({agent:child.agent,name:'business_read',
    arguments:{ref:{type:'EXPERIMENT'}}}), false);
  await f.delegation.read('business_read', {ref:{type:'SPECTRUM',id:'chart'},section:'page',page:1},
    {agent:child.agent,signal,callId:'page'});
  assert.equal(f.calls.at(-1).delegated_expert_id, undefined);
  await assert.rejects(f.delegation.read('specification_compare', {},
    {agent:child.agent,signal,callId:'forbidden-check'}), /ENTERPRISE_TOOL_DENIED/);
  child.result.resolve({stopReason:'completed',output:[{type:'text',text:'从原图核实 [E:fact]'}]});
  assert.deepEqual(await result, {mode:'delegate',tasks:[{role:'spectrum-assistant',name:'spectrum-assistant',
    status:'completed',findings:'从原图核实 [E:fact]',task:tasks[0].task}]});
  assert.equal(f.bound.citation_links.fact, 'authorized-source');
  await assert.rejects(f.automatic.definition.execute({mode:'delegate',tasks}, context), /COLLABORATION_ALREADY_SELECTED/);
});

test('sequential collaboration waits for the first worker and passes its findings to the next role', async () => {
  const f = fixture();
  f.bound.expert_id = null;
  const signal = new AbortController().signal;
  const result = f.automatic.definition.execute({ mode: 'sequence', tasks: [
    { expert_id: 'quality-assistant', task: '核对检测记录' },
    { expert_id: 'spectrum-assistant', task: '复核图谱' },
  ] }, { agent: f.parent, signal, callId: 'sequence' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.activations.length, 1);
  const [first] = f.activations;
  assert.equal(f.delegation.allows({ agent: first.agent, name: 'business_read',
    arguments: { ref: { type: 'SPECTRUM' } } }), false);
  await assert.rejects(f.delegation.read('record_validate', { record_type: 'SPECTRUM' },
    { agent: first.agent, signal, callId: 'out-of-scope' }), /ENTERPRISE_TOOL_DENIED/);
  await f.delegation.read('specification_compare', { specification_revision: '2' },
    { agent: first.agent, signal, callId: 'compare' });
  assert.equal(f.calls.at(-1).delegated_expert_id, 'quality-assistant');
  first.result.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '已核对 [E:fact]' }] });
  await new Promise(resolve => setImmediate(resolve));
  const second = f.activations[1];
  assert.match(second.spec.prompt[0].text, /已核对 \[E:fact\]/);
  second.result.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '图谱结果' }] });
  assert.deepEqual((await result).tasks.map(item => item.status), ['completed', 'completed']);
});

test('browser calls cannot address internal research children by their native session id', async () => {
  const child = researchChildSessionPrefix + 'sample';
  const call = (method, args) => checkRpc(method, { type: 'client-request', method, payload: { args } }, {});
  await assert.rejects(call('session/history', { request: {
    address: { kind: 'subagent', parentSessionId: 'parent', childSessionId: child },
  } }), /INTERNAL_SESSION/);
  await assert.rejects(call('session/prompt', { request: { sessionId: child } }), /INTERNAL_SESSION/);
  await assert.rejects(call('workspaceRegistry/previewArchivedSession', { input: { sessionId: child } }), /INTERNAL_SESSION/);
  assert.throws(() => checkStream({ type: 'item', payload: { request: { sessionId: child } } }), /INTERNAL_SESSION/);
  assert.throws(() => checkUpload(new URL('http://local/?sessionId=' + child), {}), /INTERNAL_SESSION/);
  await call('session/prompt', { request: { sessionId: 'parent', content: [{ type: 'text', text: child }] } });
});

test('native DSH resolves the parent tool, runs two fresh child loops and returns their evidence to the parent', async t => {
  const root = await mkdtemp(join(tmpdir(), 'aird-research-delegation-'));
  const ctx = new Context();
  t.after(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }); });
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true });
  await ctx.plugin(SessionPersistence, { root });
  const harness = await mountAgentLoopTestHarness(ctx);
  await ctx.plugin(SubagentRuntime);
  await ctx.plugin(Spawn, { providerName: 'spawn' });
  const parentId = 'delegate-parent';
  const bound = { id: 'rnd-run', epoch: 3, dsh_turn: 1, expert_id: 'materials-advisor',
    tools: ['business_search', 'business_read', 'knowledge_search', 'document_read'].map(name => ({ name })) };
  const runs = new Map([[parentId, bound]]);
  const readCalls = [];
  const modelRequests = [];
  const business = async (action, body) => {
    if (action === 'tool') {
      readCalls.push(body);
      return { fact: body.name, citation_links: { [body.name]: 'source-' + body.name } };
    }
    return {};
  };
  const delegation = installResearchDelegation({
    effect: register => ctx.effect(register), tools: ctx.tools, subagents: ctx.subagents,
    workingDirectory: ctx.workingDirectory, fs: { hostPath: path => path }, logger: ctx.logger,
  }, { runs, business, prepareBinding: agent => runs.get(agent.id) });
  installNativeToolGuard(ctx, { runs, delegation });
  ctx.on('agent/created', ({ agent }) => {
    if (isResearchChild(agent.session)) delegation.restrict(agent);
  });
  for (const { name } of bound.tools) {
    ctx.tools.register({
      name, description: name, parameters: { type: 'object', additionalProperties: true },
      output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      execute: (args, execution) => delegation.read(name, args, execution),
    });
  }
  class DelegationModel extends LlmAdapter {
    async resolveModel(provider, model) { return { provider, id: model, name: model, context: { contextWindow: 100000 } }; }
    async *stream(options) {
      const previous = modelRequests.some(row => row.sessionId === options.sessionId);
      modelRequests.push(options);
      const parent = options.sessionId === parentId;
      const names = options.tools.map(tool => tool.name);
      const experiment = names.includes('business_read');
      const name = parent ? 'delegate_research' : experiment ? 'business_read' : 'document_read';
      const args = parent ? { tasks } : experiment ? { ref: { type: 'EXPERIMENT', id: 'exp' } }
        : { document_id: 'doc', publication_id: 'published' };
      const block = previous
        ? { type: 'text', text: parent ? '综合完成' : '实际句柄 [E:' + name + ']' }
        : { type: 'tool-call', id: 'call-' + name, name, arguments: JSON.stringify(args) };
      yield { type: 'block-start', index: 0, blockType: block.type };
      yield { type: 'block-end', index: 0, block };
      yield { type: 'finish', reason: { kind: previous ? 'stop' : 'tool-calls' } };
    }
  }
  ctx.llm.registerAdapter(['mock-research'], new DelegationModel());
  const parent = await harness.create(parentId, { provider: 'mock-research', model: 'mock' }, { cwd: root });
  parent.followup(createUserMessage({ source: { kind: 'user' },
    content: [{ type: 'text', text: '父会话私有上下文，子任务只接收委派文字。' }] }));
  await parent.whenIdle();
  assert.equal(new Set(modelRequests.map(row => row.sessionId)).size, 3);
  const childRequests = modelRequests.filter(row => row.sessionId !== parentId);
  assert.equal(childRequests.length, 4);
  assert.ok(childRequests.every(row => !JSON.stringify(row.messages).includes('父会话私有上下文')));
  assert.ok(childRequests.every(row => row.tools.length === 2 && row.tools.every(tool => tool.name !== 'delegate_research')));
  assert.deepEqual(readCalls.map(call => call.name).sort(), ['business_read', 'document_read']);
  assert.ok(readCalls.every(call => call.session_id === parentId && call.run_id === 'rnd-run' && call.epoch === 3));
  const last = modelRequests.filter(row => row.sessionId === parentId).at(-1);
  assert.match(JSON.stringify(last.messages), /\[E:business_read\]/);
  assert.match(JSON.stringify(last.messages), /\[E:document_read\]/);
});
