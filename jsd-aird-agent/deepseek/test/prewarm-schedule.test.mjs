import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import PrewarmSchedule from '../../enterprise-plugin/src/prewarm-schedule.mjs';
import { createAfterScheduleRecord, ScheduleId } from '../../../vendor/deepseek-harness/packages/schedule/schedule/lib/index.js';

const require = createRequire(new URL('../../../vendor/deepseek-harness/packages/schedule/schedule/package.json', import.meta.url));
const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href);

test('a due native task stays pending during prewarm and dispatches once after takeover', async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const id = ScheduleId('prewarm-due');
  const sessionId = 'existing-session';
  const now = Date.now();
  const earlier = new Date(now - 5000).toISOString();
  const record = createAfterScheduleRecord(id, 'Scheduled probe', 1, now - 5000, 'Probe');
  const tasks = new Map([[id, {
    record, status: 'active', target: { kind: 'session', sessionId },
    involvedSessionIds: [sessionId], createdAt: earlier, updatedAt: earlier,
    deliveryHistory: { records: [], earlierRecordsUnavailable: false, earlierRecordsPruned: false },
  }]]);
  const messages = [];
  const agent = {
    id: sessionId, session: { id: sessionId }, inbox: { nextTurn: [], nextStep: [] },
    followup: message => messages.push(message), whenIdle: async () => {},
  };
  let deliver;
  const delivered = new Promise(resolve => { deliver = resolve; });
  ctx.provide('agents', { withoutInitiator: work => work(), get: () => undefined });
  ctx.provide('sessions', { flush: async () => true });
  ctx.provide('sessionPersistence', {});
  ctx.provide('sessionController', { resolveAgent: async () => ({ agent }) });
  ctx.provide('storageDomain', {
    open: async () => ({
      close: async () => {},
      table: () => ({
        entries: () => tasks.entries(),
        put: async (key, value) => { tasks.set(key, value); deliver(); },
      }),
    }),
  });
  await ctx.plugin(PrewarmSchedule);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(tasks.get(id).status, 'active');
  assert.deepEqual(messages, []);
  ctx.schedule.resumeDispatch();
  assert.notEqual(await Promise.race([delivered, sleep(2000, 'pending', {ref:false})]), 'pending');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(tasks.get(id).status, 'ended');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].source.kind, 'schedule');
});
