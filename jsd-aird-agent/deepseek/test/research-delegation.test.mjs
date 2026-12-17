import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {expertTools,preferExactIdentifiers,reuseExpertRead,reviewFirstPage} from '../../enterprise-plugin/src/research-delegation.mjs';

test('repeat authorized reads share a copy within the same turn, including empty results', async () => {
  const bound={dsh_turn:1};
  const args={type:'QUALITY_RECORD',query:'A-12',limit:4};
  let calls=0;
  const load=() => { calls++; return {candidates:[]}; };
  const first=await reuseExpertRead(bound,'business_search',args,load);
  first.candidates.push({});
  assert.deepEqual(await reuseExpertRead(bound,'business_search',{...args,type:undefined,types:['QUALITY_RECORD']},load),{candidates:[]});
  assert.equal(calls,1);
  await reuseExpertRead(bound,'business_search',{...args,query:'A-124'},load);
  bound.dsh_turn++;
  await reuseExpertRead(bound,'business_search',args,load);
  assert.equal(calls,3);
});

test('expert catalog narrows shared schemas without leaking another role or adding grants',()=>{
  const types={type:'string',enum:['QUALITY_RECORD','INVENTORY_BALANCE']};
  const tools=[{name:'business_search',parameters:{properties:{type:types,types:{items:types}}}},
    {name:'business_read',parameters:{properties:{ref:{properties:{type:types}}}}},
    {name:'skill',parameters:{properties:{name:{type:'string'}}}}];
  const result=expertTools({recordTypes:new Set(['QUALITY_RECORD','UNKNOWN']),skills:['quality-review']},tools);
  assert.deepEqual(result[0].parameters.properties.type.enum,['QUALITY_RECORD']);
  assert.deepEqual(result[0].parameters.properties.types.items.enum,['QUALITY_RECORD']);
  assert.deepEqual(result[1].parameters.properties.ref.properties.type.enum,['QUALITY_RECORD']);
  assert.deepEqual(result[2].parameters.properties.name.enum,['quality-review']);
  assert.equal(types.enum.length,2);
});

test('exact identifiers retain every matching subject without inventing results for ordinary terms',()=>{
  const records=['A-12 记录甲','A-12B 记录','A-124 记录','乙 A-12','其他'].map(title=>({title}));
  assert.deepEqual(preferExactIdentifiers(records,'A-12'),[records[0],records[3],records[4]]);
  const nested=records.map(source=>({source}));
  assert.deepEqual(preferExactIdentifiers(nested,'A-12'),[nested[0],nested[3],nested[4]]);
  assert.deepEqual(preferExactIdentifiers(records,'A-1'),records);
  assert.equal(preferExactIdentifiers(records,'记录'),records);
});

test('Qwen expert selection keeps the definition stable across different records',()=>{
  function prepare(prefix,text){
    const child={review:{offered:false,subject:text},initialPages:new Map([['e1',{clipped:false}]]),receipts:new Map(),
      quotable:new Map([['e1',{prefix,text}]])};
    return reviewFirstPage(child,{provider:'qwen-anthropic',messages:[],tools:[
      {name:'report_research_finding',parameters:{properties:{sources:{},gap:{},complete:{}}}}]});
  }
  const first=prepare('p1.','old record'),second=prepare('p3.','new record');
  assert.deepEqual(first.tools,second.tools);
  assert.deepEqual(first.messages[0],second.messages[0]);
  assert.doesNotMatch(JSON.stringify(second),/old record/);
  assert.equal(JSON.parse(second.messages[1].content[0].text).records[0].source,'p3');
});

test('first-page expert review uses complete records once and allows a missing result to continue',()=>{
  const child={review:{offered:false},initialPages:new Map([['e1',{clipped:false}]]),receipts:new Map(),
    quotable:new Map([['e1',{prefix:'p1.',text:'record'}]])};
  const options={messages:[],tools:[{name:'report_research_finding',parameters:{properties:{sources:{},gap:{},complete:{}}}}]};
  const first=reviewFirstPage(child,options);
  assert.deepEqual(first.tools[0].parameters.properties.sources.items.enum,['p1']);
  assert.equal(reviewFirstPage(child,options),undefined);
  child.review.offered=false;
  child.initialPages.get('e1').clipped=true;
  assert.equal(reviewFirstPage(child,options),undefined);
});
import { installResearchDelegation, isResearchChild } from '../../enterprise-plugin/src/research-delegation.mjs';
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

function fixture(llm, beforeBusiness = () => {}) {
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
    const response = await beforeBusiness(action, body);
    if (response !== undefined) return response;
    if (body.action === 'collaboration') return { experts: [{ id: 'quality-assistant', name: '检测质量助理',
      summary: '核对质量记录', tools: ['business_search', 'business_read'], record_types: ['QUALITY_RECORD'] }] };
    if (body.action?.startsWith('collaboration-')) return {
      id: body.expert_id, name: body.expert_id, instructions: '已验证的角色规则 ' + body.expert_id,
      tools: ['business_search', 'business_read', 'record_validate',
        ...(body.expert_id === 'quality-assistant' ? ['specification_compare'] : [])],
      record_types: [body.expert_id === 'spectrum-assistant' ? 'SPECTRUM' : 'QUALITY_RECORD'],
    };
    return action === 'tool' ? { citation_links: { fact: 'authorized-source' },
      candidates:[{evidence_id:'fact',title:'Reading',text:'Original measurement',reading:{section:'content'}}] } : {};
  };
  const install = () => installResearchDelegation(ctx, {
    runs, business, prepareBinding: agent => runs.get(agent.id),
    appendFinding:(_session,type,data)=>events.push({type,data}),
  });
  const delegation = install();
  const execute = (signal, callId = 'delegate') => definitions.get('delegate_research').definition.execute({ tasks }, { agent: parent, signal, callId });
  return { parent, bound, runs, events, calls, activations, delegation, install, execute,
    when: signal => definitions.get('delegate_research').config.when({ agent: parent, signal }),
    automatic: definitions.get('collaborate_experts'),report:definitions.get('report_research_finding').definition };
}

test('experts reuse indexed search reads and preserve delivered pages on an incomplete handoff',async()=>{
  const ref={type:'QUALITY_RECORD',id:'quality-1'};
  const f=fixture(undefined,action=>action==='tool'?{
    reads:[{ref,candidate_indexes:[0]}],citation_links:{known:{url:'/known'},other:{url:'/other'}},
    candidates:[{ref,evidence_id:'known',text:'Actual result 25'},{ref,evidence_id:'other',text:'Metadata only'}],
  }:undefined);
  delete f.bound.expert_id;
  const signal=new AbortController().signal;
  const pending=f.automatic.definition.execute({mode:'delegate',tasks:[{expert_id:'quality-assistant',task:'核对原文'}]},
    {agent:f.parent,signal,callId:'one'});
  await new Promise(resolve=>setImmediate(resolve));
  const unit=f.activations[0],exec={agent:unit.agent,signal,callId:'hit'};
  const result=await f.delegation.read('business_search',{type:ref.type},exec);
  assert.match(result.candidates[0].model_text,/\[p1.1\] Actual result/);
  assert.equal(result.candidates[1].model_text,undefined);
  await assert.rejects(f.report.execute({evidence_id:'other',quote:'Metadata only',gap:''},exec));
  unit.result.resolve({stopReason:'error',output:[]});
  const page=(await pending).tasks[0].read_pages;
  assert.deepEqual(page,[{ref,evidence_id:'known',page:{ref},excerpt:'Actual result 25',clipped:false}]);
});

test('parallel workers see only their question and reuse only identical authorized page requests',async()=>{
  const ref={type:'QUALITY_RECORD',id:'qa'};
  const f=fixture(undefined,action=>action==='tool'?{
    reads:[{ref,candidate_indexes:[0]}],citation_links:{known:{url:'/known'}},
    candidates:[{ref,evidence_id:'known',text:'Original 25'}],
  }:undefined);
  delete f.bound.expert_id;
  const signal=new AbortController().signal;
  const pending=f.automatic.definition.execute({mode:'parallel',subject:'A201合格没，库存还够吗',tasks:[
    {expert_id:'quality-assistant',task:'核对质量',request:'合格没',lookup:{type:ref.type,query:'A201'}},
    {expert_id:'spectrum-assistant',task:'查另一项',request:'库存还够吗',lookup:{type:'SPECTRUM',query:'A201'}},
  ]},{agent:f.parent,signal,callId:'one'});
  await new Promise(resolve=>setImmediate(resolve));
  const unit=f.activations.find(u=>u.spec.label==='quality-assistant');
  assert.match(unit.spec.prompt[0].text,/合格没/);
  assert.doesNotMatch(unit.spec.prompt[0].text,/库存还够吗/);
  const exec={agent:unit.agent,signal,callId:'hit'};
  const search=args=>f.delegation.read('business_search',{query:'A201',read_records:true,...args},exec);
  await search({type:ref.type});
  assert.deepEqual((await search({types:[ref.type]})).sources,['p1']);
  assert.equal(f.calls.filter(c=>c.action==='tool').length,1);
  for(const change of [{offset:3},{limit:8},{filters:{field:1}},{refresh:true}])
    assert.equal((await search({type:ref.type,...change})).already_retrieved,undefined);
  assert.equal(f.calls.filter(c=>c.action==='tool').length,5);
  for (const u of f.activations) u.result.resolve({stopReason:'completed',output:[]});
  await pending;
});

test('multiple short records are delivered together from actual pages, invalid selections do not partly publish',async()=>{
  const records=['r1','r2'].map(id=>({ref:{type:'QUALITY_RECORD',id},evidence_id:id,text:'Reading of '+id}));
  const f=fixture(undefined,action=>action==='tool'?{
    reads:records.map(({ref},i)=>({ref,candidate_indexes:[i]})),citation_links:{r1:{url:'/1'},r2:{url:'/2'}},
    candidates:records,
  }:undefined);
  delete f.bound.expert_id;
  const signal=new AbortController().signal;
  const pending=f.automatic.definition.execute({mode:'delegate',tasks:[{expert_id:'quality-assistant',task:'核对原文'}]},
    {agent:f.parent,signal,callId:'one'});
  await new Promise(resolve=>setImmediate(resolve));
  const unit=f.activations[0],exec={agent:unit.agent,signal,callId:'hit',concludeTurn:()=>{}};
  await f.delegation.read('business_search',{type:'QUALITY_RECORD'},exec);
  await assert.rejects(f.report.execute({sources:['p1','p9'],gap:'',complete:true},exec));
  assert.equal(f.events.length,0);
  await f.report.execute({sources:['p1','r2'],gap:'',complete:true},exec);
  assert.deepEqual(f.events.map(event=>event.data.quote),['Reading of r1','Reading of r2']);
  unit.result.resolve({stopReason:'completed',output:[]});
  assert.equal((await pending).tasks[0].reported_findings.length,2);
});

test('a worker publishes its own literal source before either worker finishes', async () => {
  const ref={type:'EXPERIMENT',id:'sample'};
  const f=fixture(undefined,(action,body) => action === 'tool' ? {
    candidates:[{ref,evidence_id:'e1',model_text:'Baseline 25 at 20 C.\nSecond row\nThird row',reading:{section:body.arguments.section}}],
    citation_links:{e1:{url:'/experiments/sample'}},
  } : undefined);
  const signal=new AbortController().signal, done=f.execute(signal);
  await new Promise(resolve=>setImmediate(resolve));
  const [experiment,literature]=f.activations;
  let concluded=false;
  const exec={agent:experiment.agent,signal,callId:'finding',concludeTurn:()=>{concluded=true;}};
  const args={evidence_id:'e1',quote:'Baseline 25 at 20 C.',gap:'No repeat.',complete:false};
  await f.delegation.read('business_read',{ref,section:'summary'},exec);
  await assert.rejects(f.report.execute(args,exec));
  await f.delegation.read('business_read',{ref},exec);
  await assert.rejects(f.report.execute({...args,quote:'Baseline 95'},exec));
  await assert.rejects(f.report.execute(args,{...exec,agent:literature.agent}));
  await f.report.execute(args,exec);
  assert.deepEqual(await f.report.execute({...args,complete:undefined},exec),{delivered:true,complete:false});
  assert.equal(concluded,false);
  assert.equal(f.events.at(-1).data.callId,'delegate');
  await f.report.execute({passages:['p1.1'],gap:'No repeat.',complete:true},exec);
  assert.equal(f.events.length,1);
  assert.equal(concluded,true);
  await assert.rejects(f.report.execute({...args,passages:['p1.1','p9.3']},exec));
  await f.report.execute({passages:['p1.3','p1.1'],gap:'',complete:false},exec);
  assert.equal(f.events.at(-1).data.quote,'Baseline 25 at 20 C.\n…\nThird row');
  await f.report.execute({...args,quote:'[p1.1] Baseline 25 at 20 C. [p1.2] Second row'},exec);
  assert.equal(f.events.at(-1).data.quote,'Baseline 25 at 20 C.\nSecond row');
  await f.report.execute({...args,passages:['[p1.1] copied text','[p1.2]']},exec);
  assert.equal(f.events.at(-1).data.quote,'Baseline 25 at 20 C.\nSecond row');
  await f.report.execute({...args,passages:['p1.1-p1.2']},exec);
  assert.equal(f.events.at(-1).data.quote,'Baseline 25 at 20 C.\nSecond row');
  await assert.rejects(f.report.execute({...args,passages:['p1.1-p2.2']},exec));
  await assert.rejects(f.report.execute({...args,passages:['p1.3-p1.1']},exec));
  await assert.rejects(f.report.execute({...args,quote:'[p1.1] Baseline [p2.1] Second row'},exec));
  await assert.rejects(f.report.execute({...args,evidence_id:'other',quote:'[p1.2] Second row'},exec));
  for(const row of f.activations) row.result.resolve({stopReason:'completed',output:[]});
  const result=await done;
  assert.deepEqual(result,JSON.parse(JSON.stringify(result)));
  assert.match(result.tasks[0].findings,/Baseline 25/);
  assert.equal(result.tasks[0].status,'completed');
});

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
  await f.delegation.read('knowledge_search', {query:'method'},
    {agent:literature.agent, signal, callId:'search'});
  assert.equal(f.calls.at(-1).skip_neighbor_preview, undefined);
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

test('literature searches defer optional context when the worker can read it on demand', async () => {
  const f = fixture();
  f.bound.tools.push({name:'evidence_context'});
  const signal = new AbortController().signal;
  const pending = f.execute(signal);
  await new Promise(resolve => setImmediate(resolve));
  const literature = f.activations[1].agent;
  await f.delegation.read('knowledge_search', {query:'method'}, {agent:literature, signal, callId:'search'});
  assert.equal(f.calls.at(-1).skip_neighbor_preview, true);
  assert.equal(f.delegation.allows({agent:literature,name:'evidence_context',arguments:{}}),true);
  for (const child of f.activations) child.result.resolve({stopReason:'completed',output:[{type:'text',text:'done'}]});
  await pending;
});

test('a timed out child returns only located handles from authorized results', async t => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  const ref = {type:'EXPERIMENT',id:'test',version_id:'v1'};
  const f = fixture(undefined, action => action === 'tool' ? {
    citation_links:{source:{url:'/source'}}, candidates:[
      {evidence_id:'source',ref,reading:{section:'content'},text:'raw measurement'},
      {evidence_id:'unregistered',ref},
    ],
  } : undefined);
  const signal = new AbortController().signal;
  const pending = f.execute(signal);
  await new Promise(resolve => setImmediate(resolve));
  await f.delegation.read('business_read', {ref}, {agent:f.activations[0].agent,signal,callId:'read'});
  deadline.abort(new DOMException('deadline reached','TimeoutError'));
  const {tasks} = await pending;
  assert.deepEqual(tasks[0].located_sources,[{evidence_id:'source',ref,section:'content'}]);
  assert.deepEqual(tasks[0].read_pages,[{evidence_id:'source',ref,page:{ref},excerpt:'raw measurement',clipped:false}]);
  assert.equal(tasks[0].status,'stopped');
  assert.equal(tasks[0].findings,undefined);
  assert.equal(tasks[1].located_sources,undefined);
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

test('method-only turns do not launch an independent record review', async () => {
  const f=fixture();
  delete f.bound.expert_id;
  f.events.push({type:'plugin:jsd-aird/turn-focus',data:{turn:f.bound.dsh_turn,focus:{intent:'design'}}});
  const result=await f.automatic.definition.execute({mode:'delegate',
    tasks:[{expert_id:'experiment-assistant',task:'安排对照'}]},
    {agent:f.parent,signal:new AbortController().signal,callId:'method'});
  assert.deepEqual(result.tasks,[]);
  assert.equal(f.activations.length,0);
});

test('automatic mode loads one role without spawning, and a separate turn can use another role', async () => {
  const f = fixture();
  f.bound.expert_id = null;
  const signal = new AbortController().signal;
  assert.equal(await f.automatic.config.when({ agent: f.parent, signal }), true);
  assert.match(f.delegation.guidance(f.parent), /直接使用已授权工具/);
  assert.match(f.delegation.guidance(f.parent), /quality-assistant/);
  assert.equal(f.activations.length, 0);
  const consult = expert_id => f.automatic.definition.execute({
    mode: 'consult', tasks: [{ expert_id, task: '核对原始记录' }],
  }, { agent: f.parent, signal, callId: 'choose-' + expert_id });
  assert.match((await consult('quality-assistant')).instructions, /quality-assistant/);
  assert.equal(f.activations.length, 0);
  await assert.rejects(consult('project-assistant'), /COLLABORATION_ALREADY_SELECTED/);
  f.bound.dsh_turn++;
  assert.equal((await consult('project-assistant')).tasks[0].role, 'project-assistant');
});

test('single expert delegation spawns exactly one scoped worker and returns its evidence to the parent', async () => {
  const f = fixture();
  delete f.bound.expert_id;
  const signal = new AbortController().signal;
  const tasks = [{expert_id:'spectrum-assistant',task:'独立核验固定版本原图'}];
  const context = {agent:f.parent,signal,callId:'single'};
  const result = f.automatic.definition.execute({mode:'delegate',subject:'同一批次的对照图谱',tasks}, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.activations.length, 1);
  const [child] = f.activations;
  assert.match(child.spec.prompt[0].text, /共同研究对象与条件：同一批次的对照图谱/);
  assert.match(child.spec.prompt[0].text, /已验证的角色规则 spectrum-assistant/);
  assert.equal(f.delegation.allows({agent:child.agent,name:'business_read',
    arguments:{ref:{type:'EXPERIMENT'}}}), false);
  await f.delegation.read('business_read', {ref:{type:'SPECTRUM',id:'chart'},section:'page',page:1},
    {agent:child.agent,signal,callId:'page'});
  assert.equal(f.calls.at(-1).delegated_expert_id, undefined);
  await assert.rejects(f.delegation.read('specification_compare', {},
    {agent:child.agent,signal,callId:'forbidden-check'}), /ENTERPRISE_TOOL_DENIED/);
  child.result.resolve({stopReason:'completed',output:[{type:'text',text:'从原图核实 [E:fact]'}]});
  const {cited_sources,...returned} = (await result).tasks[0];
  assert.equal(cited_sources[0].excerpt,'Original measurement');
  assert.deepEqual(returned, {role:'spectrum-assistant',name:'spectrum-assistant',
    status:'completed',findings:'从原图核实 [E:fact]',task:tasks[0].task});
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
  await f.delegation.read('business_read',{ref:{type:'QUALITY_RECORD',id:'check'}},
    {agent:first.agent,signal,callId:'read'});
  first.result.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '已核对 [E:fact]' }] });
  await new Promise(resolve => setImmediate(resolve));
  const second = f.activations[1];
  assert.match(second.spec.prompt[0].text, /Original measurement/);
  assert.doesNotMatch(second.spec.prompt[0].text, /已核对 \[E:fact\]/);
  second.result.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '图谱结果' }] });
  assert.deepEqual((await result).tasks.map(item => item.status), ['completed', 'no_evidence']);
});

test('parallel workers can execute their scoped initial read once, never another role’s query', async () => {
  const f=fixture();
  f.bound.expert_id=null;
  const tasks=['quality-assistant','spectrum-assistant'].map(expert_id=>({
    expert_id,task:'核对资料',lookup:{type:'QUALITY_RECORD',query:'P-401'}
  }));
  const pending=f.automatic.definition.execute({mode:'parallel',subject:'P-401 情况如何',tasks,answer_question:false},
    {agent:f.parent,signal:new AbortController().signal,callId:'two'});
  await new Promise(resolve=>setImmediate(resolve));
  const take=role=>f.delegation.takeFirstSearch(f.activations.find(a=>a.spec.label===role).agent.id,[{name:'business_search'}]);
  assert.deepEqual(take('quality-assistant'),{types:['QUALITY_RECORD'],query:'P-401',limit:4,read_records:true});
  assert.equal(take('quality-assistant'),undefined);
  assert.equal(take('spectrum-assistant'),undefined);
  for (const a of f.activations) a.result.resolve({stopReason:'completed',output:[]});
  assert.equal((await pending).answer_question,undefined);
});

test('a slow or unavailable parallel profile leaves the independent expert free to finish', async () => {
  const delayed = Promise.withResolvers();
  const f = fixture(undefined, (_action, body) => {
    if (body.action === 'collaboration-profile' && body.expert_id === 'quality-assistant') return delayed.promise;
  });
  f.bound.expert_id = null;
  const tasks = [{expert_id:'quality-assistant',task:'check quality'}, {expert_id:'spectrum-assistant',task:'read chart'}];
  const pending = f.automatic.definition.execute({mode:'parallel',tasks},
    {agent:f.parent,signal:new AbortController().signal,callId:'parallel'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.activations.map(child => child.spec.label), ['spectrum-assistant']);
  await f.delegation.read('business_read',{ref:{type:'SPECTRUM',id:'chart'}},
    {agent:f.activations[0].agent,signal:new AbortController().signal,callId:'chart'});
  f.activations[0].result.resolve({stopReason:'completed',output:[{type:'text',text:'Result [E:fact]'}]});
  delayed.reject(new Error('unavailable'));
  const result = await pending;
  assert.deepEqual(result.tasks.map(task => task.status), ['incomplete','completed']);
  assert.equal(result.tasks[1].findings,'Result [E:fact]');
  assert.equal(f.activations.length,1);
});

test('consultation survives restore without consuming delegation, identical parallel work runs once', async () => {
  const f = fixture();
  delete f.bound.expert_id;
  const ctx = {agent:f.parent,signal:new AbortController().signal,callId:'rules'};
  const task = {expert_id:'quality-assistant',task:'check quality'};
  const args = {mode:'consult',tasks:[task]};
  await f.automatic.definition.execute(args,ctx);
  f.events.push({type:'tool/call',data:{turn:7,callId:'rules',name:'collaborate_experts',arguments:JSON.stringify(args)}});
  f.bound.task_expert_id = task.expert_id;
  f.install();
  assert.equal(await f.automatic.config.when(ctx),true);
  const pending = f.automatic.definition.execute({mode:'parallel',tasks:[task,{...task,task:' check quality '}]},
    {...ctx,callId:'parallel'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.activations.length,1);
  f.activations[0].result.resolve({stopReason:'completed',output:[{type:'text',text:'No sources read'}]});
  const result = await pending;
  assert.equal(result.merged_duplicates,1);
  assert.equal(result.tasks[0].status,'no_evidence');
  assert.equal(result.tasks[0].findings,undefined);
  assert.equal(await f.automatic.config.when(ctx),false);
});

test('an unverified claim cannot unlock a dependent worker, even with a directory link', async () => {
  const f = fixture(undefined, action => action==='tool' ? {citation_links:{a:'link'},
    candidates:[{evidence_id:'a',reading:{section:'summary'},text:'Directory entry'}]} : undefined);
  delete f.bound.expert_id;
  const signal = new AbortController().signal;
  const pending = f.automatic.definition.execute({mode:'sequence',tasks:[
    {expert_id:'quality-assistant',task:'inspect'}, {expert_id:'project-assistant',task:'verify'}]},
    {agent:f.parent,signal,callId:'sequence'});
  await new Promise(resolve=>setImmediate(resolve));
  const first = f.activations[0];
  await f.delegation.read('business_search',{type:'QUALITY_RECORD'},{agent:first.agent,signal,callId:'search'});
  first.result.resolve({stopReason:'completed',output:[{type:'text',text:'Unverified [E:a] [E:invented]'}]});
  const result = await pending;
  assert.equal(f.activations.length,1);
  assert.deepEqual(result.tasks.map(row=>row.status),['no_evidence','blocked']);
  assert.doesNotMatch(JSON.stringify(result),/invented/);
});

test('multiple project sources keep their own risks and discard a blended narrative', async () => {
  const rows = ['bubble','blank'].map((text,i)=>({evidence_id:'e'+i,title:'project '+i,
    ref:{type:'PROJECT',id:String(i)},text,reading:{section:'content'}}));
  const f = fixture(undefined, (action,body) => {
    if (body.action==='collaboration-profile') return {id:'project-assistant',name:'Project',instructions:'inspect',
      record_types:['PROJECT'],tools:['business_read']};
    if (action==='tool') return {candidates:rows,citation_links:{e0:'first',e1:'second'}};
  });
  delete f.bound.expert_id;
  const signal = new AbortController().signal;
  const pending = f.automatic.definition.execute({mode:'delegate',tasks:[{expert_id:'project-assistant',task:'compare'}]},
    {agent:f.parent,signal,callId:'compare'});
  await new Promise(resolve=>setImmediate(resolve));
  const first = f.activations[0];
  await f.delegation.read('business_read',{ref:rows[0].ref},{agent:first.agent,signal,callId:'read'});
  first.result.resolve({stopReason:'completed',output:[{type:'text',text:'both risks in first project [E:e0] [E:e1]'}]});
  const result = await pending;
  assert.doesNotMatch(result.tasks[0].findings,/both risks/);
  assert.deepEqual(result.tasks[0].cited_sources.map(s=>[s.ref.id,s.excerpt]),[['0','bubble'],['1','blank']]);
  assert.equal(f.automatic.definition.output.presentationMeta({},result).tasks[0].sourceCount,2);
});

test('three independent questions run at most two at a time and preserve input order', async () => {
  const f = fixture();
  delete f.bound.expert_id;
  const tasks = ['first','second','third'].map(task=>({expert_id:'quality-assistant',task}));
  const pending = f.automatic.definition.execute({mode:'parallel',tasks},
    {agent:f.parent,signal:new AbortController().signal,callId:'parallel'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.activations.length,2);
  const done = i=>f.activations[i].result.resolve({stopReason:'completed',output:[]});
  done(1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.activations.length,3);
  done(2);
  done(0);
  assert.deepEqual((await pending).tasks.map(t=>t.task),tasks.map(t=>t.task));
});

test('queued expert gets a fresh deadline after an earlier worker times out', async t => {
  const timers=[];
  t.mock.method(AbortSignal,'timeout', ms=>{
    const controller=new AbortController();
    timers.push({ms,controller});
    return controller.signal;
  });
  const f=fixture();
  delete f.bound.expert_id;
  const signal=new AbortController().signal;
  const tasks=['first','second','third'].map(task=>({expert_id:'quality-assistant',task}));
  const pending=f.automatic.definition.execute({mode:'parallel',tasks},{agent:f.parent,signal,callId:'parallel'});
  await new Promise(resolve=>setImmediate(resolve));
  const work=()=>timers.filter(timer=>timer.ms===120000);
  assert.equal(work().length,2);
  work()[0].controller.abort(new DOMException('work expired','TimeoutError'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(work().length,3);
  assert.equal(f.activations[2].spec.signal.aborted,false);
  for(const worker of f.activations.slice(1))worker.result.resolve({stopReason:'completed',output:[]});
  const result=await pending;
  assert.deepEqual(result.tasks.map(task=>task.status),['stopped','no_evidence','no_evidence']);
});

test('an expert can conclude a lookup before any quotable source exists', async () => {
  const f=fixture();
  const signal=new AbortController().signal;
  const pending=f.execute(signal);
  await new Promise(resolve=>setImmediate(resolve));
  const worker=f.activations[0];
  const execution={agent:worker.agent,signal,callId:'empty',concludeTurn:()=>
    worker.result.resolve({stopReason:'completed',output:[]})};
  assert.equal(f.delegation.child(worker.agent.id).quotable.size,0);
  const result=await f.report.execute({sources:[],gap:'未找到对应批次',complete:true},execution);
  assert.equal(result.complete,true);
  f.activations[1].result.resolve({stopReason:'completed',output:[]});
  assert.equal((await pending).tasks[0].status,'no_evidence');
});

test('expert routing provides a suggestion, never an executable task', async () => {
  const {parseExpertPlan}=await import('../../enterprise-plugin/src/collaboration-routing.mjs');
  const catalog=[{id:'quality-assistant'}];
  assert.deepEqual(parseExpertPlan('{"kind":"consult","expert_id":"quality-assistant"}',catalog),
    {kind:'consult',expert_id:'quality-assistant'});
  assert.equal(parseExpertPlan('{"kind":"direct"}',catalog),undefined);
  assert.equal(parseExpertPlan('{"kind":"review","expert_id":"unknown"}',catalog),undefined);
  assert.deepEqual(parseExpertPlan('```json\n{"kind":"review","expert_id":"quality-assistant","task":"额外要求"}\n```',catalog),
    {kind:'review',expert_id:'quality-assistant'});
});

test('a natural question can select a matching expert without naming one', async () => {
  const question='这批又有几个点超了，之前处理的那次有什么隐患？';
  const plan={mode:'consult_then_delegate',answer_question:true,tasks:[{expert_id:'quality-assistant',task:question}]};
  const f=fixture();
  delete f.bound.expert_id;
  const signal=new AbortController().signal;
  const pending=f.automatic.definition.execute(plan,{agent:f.parent,signal,callId:'natural'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.calls.filter(row=>row.expert_id).map(row=>row.action),['collaboration-consult','collaboration-profile']);
  assert.ok(f.activations[0].spec.prompt[0].text.includes(question));
  f.activations[0].result.resolve({stopReason:'completed',output:[]});
  const meta=f.automatic.definition.output.presentationMeta(plan,await pending);
  assert.deepEqual(meta.tasks.map(row=>row.status),['selected','no_evidence']);
});

test('a rejected task shape permits one correction across session restore', async () => {
  const f = fixture();
  f.bound.expert_id = null;
  const context = {agent:f.parent,signal:new AbortController().signal};
  const event = callId => ({type:'tool/call',data:{turn:7,callId,name:'collaborate_experts'}});
  const reject = toolCallId => ({type:'tool/result',data:{message:{toolCallId,isError:true,
    content:[{type:'text',text:'Error: COLLABORATION_TASKS_INVALID'}]}}});
  f.events.push(event('bad'), reject('bad'));
  assert.equal(await f.automatic.config.when(context),true);
  f.events.push(event('retry'), reject('retry'));
  assert.equal(await f.automatic.config.when(context),false);
  assert.equal(f.activations.length,0);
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
      return { fact: body.name, citation_links: { [body.name]: 'source-' + body.name },
        candidates:[{evidence_id:body.name,text:'Original record',reading:{section:'content'}}] };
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
  for (const row of childRequests) {
    const names = row.tools.map(tool => tool.name);
    assert.equal(names.includes('delegate_research'), false);
    assert.equal(names.includes('collaborate_experts'), false);
    assert.equal(names.includes('report_research_finding'), true);
    assert.equal(names.length, 3);
  }
  assert.deepEqual(readCalls.map(call => call.name).sort(), ['business_read', 'document_read']);
  assert.ok(readCalls.every(call => call.session_id === parentId && call.run_id === 'rnd-run' && call.epoch === 3));
  const last = modelRequests.filter(row => row.sessionId === parentId).at(-1);
  assert.match(JSON.stringify(last.messages), /\[E:business_read\]/);
  assert.match(JSON.stringify(last.messages), /\[E:document_read\]/);
});
