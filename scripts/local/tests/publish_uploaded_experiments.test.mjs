import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../publish_uploaded_experiments.js', import.meta.url), 'utf8');
const account = { userId: 'u1', organizationId: 'org', username: 'alice' };
const nextStatus = { 'submit-review': 'PENDING_REVIEW', approve: 'APPROVED', publish: 'COMPLETED' };

function experiment(id, settings = {}) {
  const { publishedStatus = 'DRAFT', versionNo = 1, owner = 'alice', importMode = 'CONTENT_ONLY',
    jobStatus = 'COMPLETED', ageMinutes = 2, missingImageSheets = [] } = settings;
  return {
    owner,
    job: {
      experimentId: id, sourceFileId: `file-${id}`, sourceFileName: `${id}.xlsx`,
      status: jobStatus, createdAt: new Date(Date.now() - ageMinutes * 60_000).toISOString(), missingImageSheets,
    },
    detail: {
      sourceFileId: `file-${id}`, editModel: { importProcessingMode: importMode,
        documentSnapshot: { custom: { missingWorkbookImages: missingImageSheets.map(sheet => ({ sheet })) } } },
      summary: { id, versionNo, status: publishedStatus, revision: 4, experimentNo: id },
    },
  };
}

async function run(records, { confirm = true, conflictOn, switchAccount = false } = {}) {
  const calls = [];
  const previews = [];
  const alerts = [];
  let loadedAccount = false;
  const response = (data, status = 200) => new Response(JSON.stringify({
    code: status === 200 ? 'SUCCESS' : 'RESOURCE_CONFLICT', data, message: 'test response',
  }), { status });
  const requestsFailed = [];
  await runInNewContext(script, {
    window: { prompt: () => '10', confirm: () => confirm, alert: message => alerts.push(message) },
    console: { info() {}, warn() {}, error() {}, table: rows => previews.push(Array.from(rows, row => row.文件)) },
    fetch: async (path, options) => {
      assert.equal(options.credentials, 'same-origin');
      if (path === '/api/v1/auth/me') {
        const data = loadedAccount && switchAccount ? { ...account, userId: 'u2' } : account;
        loadedAccount = true;
        return response(data);
      }
      if (path === '/api/v1/experiment-imports') return response(records.map(record => record.job));
      if (path === '/api/v1/auth/csrf') return response({ token: 'csrf' });
      const [, , , , id, action] = path.split('/');
      const record = records.find(item => item.job.experimentId === id);
      if (action === 'edit-model') return response(record.detail);
      if (action === 'audits') return response([{ action: 'CREATED', operatorName: record.owner }]);
      try {
        assert.equal(options.method, 'POST');
        assert.equal(options.headers['X-XSRF-TOKEN'], 'csrf');
        assert.equal(JSON.parse(options.body).revision, record.detail.summary.revision);
      } catch (error) {
        requestsFailed.push(error);
        throw error;
      }
      calls.push([id, action]);
      if (conflictOn === id) return response(null, 409);
      const summary = record.detail.summary;
      summary.status = nextStatus[action];
      summary.revision += 1;
      return response(record.detail);
    },
  });
  assert.deepEqual(requestsFailed, []);
  return { calls, previews, alerts };
}

test('publishes only recent completed content-only imports created by the signed-in user', async () => {
  const { calls, previews, alerts } = await run([
    experiment('mine', { missingImageSheets: ['表面测试'] }),
    experiment('already-approved', { publishedStatus: 'APPROVED' }),
    experiment('someone-else', { owner: 'bob' }),
    experiment('parsing', { jobStatus: 'PARSING' }),
    experiment('failed', { jobStatus: 'FAILED' }),
    experiment('published', { publishedStatus: 'COMPLETED' }),
    experiment('returned', { publishedStatus: 'RETURNED' }),
    experiment('revision', { versionNo: 2 }),
    experiment('template', { importMode: 'TEMPLATE' }),
    experiment('older', { ageMinutes: 30 }),
  ]);
  assert.deepEqual(previews, [['mine.xlsx', 'already-approved.xlsx']]);
  assert.deepEqual(calls, [
    ['mine', 'submit-review'], ['mine', 'approve'], ['mine', 'publish'], ['already-approved', 'publish'],
  ]);
  assert.match(alerts[0], /已发布 2 份/);
});

test('requires confirmation and stops when the account changes before publishing', async () => {
  const cancelled = await run([experiment('mine')], { confirm: false });
  assert.deepEqual(cancelled.calls, []);
  const changed = await run([experiment('mine')], { switchAccount: true });
  assert.deepEqual(changed.calls, []);
  assert.match(changed.alerts[0], /未处理 1 份/);
});

test('leaves a conflicting experiment untouched and continues with the next one', async () => {
  const { calls, alerts } = await run([
    experiment('conflicting', { publishedStatus: 'PENDING_REVIEW' }), experiment('mine'),
  ], { conflictOn: 'conflicting' });
  assert.deepEqual(calls, [
    ['conflicting', 'approve'], ['mine', 'submit-review'], ['mine', 'approve'], ['mine', 'publish'],
  ]);
  assert.match(alerts[0], /已发布 1 份，失败 1 份/);
});
