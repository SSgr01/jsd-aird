import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAssistantRoute, routeAssistant, takeAssistantLookup } from '../../enterprise-plugin/src/assistant-routing.mjs';

test('the routing model receives the follow-up and earlier context without tool declarations', async () => {
  const context = {
    question: '把刚才那个项目的状态做成可下载的 Excel。',
    recentUserQuestions: ['项目编号 AE2E-2026-3'],
    page: '工作台',
  };
  const request = JSON.stringify({ ...context, operationManual: [{ text: '无关的手册片段' }] });
  const decision = { route: 'handoff', message: '这需要整理项目状态并生成可下载的工作簿。' };
  const config = { provider: 'test-provider', model: 'test-model' };
  const calls = [];
  const ctx = { llm: { async prepareCall() {
    return { config, async *stream(options) {
      calls.push(options);
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: JSON.stringify(decision) } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    } };
  } } };
  const agent = { id: 'session-assistant-test', model: { current: () => config } };
  const signal = new AbortController().signal;
  assert.deepEqual(await routeAssistant(ctx, agent, request, signal), decision);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].tools, []);
  assert.equal(calls[0].signal, signal);
  assert.deepEqual(JSON.parse(calls[0].messages[0].content[0].text), context);
});

test('invalid routing output cannot authorize business tools', () => {
  assert.equal(parseAssistantRoute('{"route":"answer","message":""}').route, 'answer');
  assert.equal(parseAssistantRoute('{"route":"direct","message":"无法保证实验结果。"}').route, 'direct');
  for (const text of ['not JSON', '{"route":"answer","message":"wrong"}',
    '{"route":"answer","message":"","tools":["business_search"]}', '{"route":"handoff","message":""}']) {
    assert.equal(parseAssistantRoute(text).route, 'clarify');
  }
});

test('only an answer can suggest a declared search type with plain query arguments', () => {
  const answer = {route:'answer',message:''};
  const lookup = {type:'PROJECT',query:'编号'};
  const parse = value => parseAssistantRoute(JSON.stringify(value), ['PROJECT']);
  assert.deepEqual(parse({...answer,lookup}), {...answer,lookup});
  for (const invalid of [null, {...lookup,type:'OTHER'}, {...lookup,filters:{}}, {...lookup,query:[]}]) {
    assert.deepEqual(parse({...answer,lookup:invalid}), answer);
  }
  assert.equal(parse({route:'handoff',message:'请到工作台生成文件。',lookup}).route, 'clarify');
  assert.deepEqual(parse(answer), answer);
});

test('first read requires a current declaration and is consumed even on fallback', () => {
  const lookup = {type:'PROJECT', query:''};
  const tools = [{name:'business_search', parameters:{properties:{type:{enum:['PROJECT']}}}}];
  const binding = () => ({assistant_route:{route:'answer'},pendingAssistantLookup:lookup});
  const bound = binding();
  assert.deepEqual(takeAssistantLookup(bound,{tools}), {name:'business_search',args:{type:'PROJECT',limit:3,read_records:false}});
  assert.equal(takeAssistantLookup(bound,{tools}), undefined);
  for (const [bound, options] of [[binding(),{tools:[]}],[{...binding(),output_repair:true},{tools}],
    [{...binding(),assistant_route:{route:'handoff'}},{tools}]]) {
    assert.equal(takeAssistantLookup(bound,options), undefined);
    assert.equal(takeAssistantLookup(bound,{tools}), undefined);
  }
});

test('knowledge first read requires the active tool at routing and execution', () => {
  const lookup = {source:'knowledge', query:'low temperature'};
  const output = JSON.stringify({route:'answer',message:'',lookup});
  assert.equal(parseAssistantRoute(output).lookup, undefined);
  assert.deepEqual(parseAssistantRoute(output, [], true).lookup, lookup);
  const binding = () => ({assistant_route:{route:'answer'}, pendingAssistantLookup:lookup});
  assert.equal(takeAssistantLookup(binding(), {tools:[]}), undefined);
  assert.deepEqual(takeAssistantLookup(binding(), {tools:[{name:'knowledge_search'}]}),
    {name:'knowledge_search',args:{query:lookup.query}});
});

test('explicit sampling requests a single result and only enables supported scope discovery', () => {
  const lookup = {type:'PROJECT_DOCUMENT',query:'',sample:true};
  const parsed = parseAssistantRoute(JSON.stringify({route:'answer',message:'',lookup}), [lookup.type]);
  const properties = {type:{enum:[lookup.type]}};
  const tools = [{name:'business_search',parameters:{properties}}];
  const take = () => takeAssistantLookup({assistant_route:parsed,pendingAssistantLookup:parsed.lookup}, {tools}).args;
  assert.deepEqual(take(), {type:lookup.type,limit:1,read_records:false});
  properties.sample_scope = {type:'boolean'};
  assert.equal(take().sample_scope, true);
});
