import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAssistantRoute, routeAssistant } from '../../enterprise-plugin/src/assistant-routing.mjs';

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
