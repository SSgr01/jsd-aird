import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../enterprise-plugin/src/client.js', import.meta.url), 'utf8');
const reader = source.slice(source.indexOf('async function readOriginal('), source.indexOf('const originalPdfSlot'));
test('original viewer supplies the complete PDF, including bytes after the first 64 KiB', async () => {
  const bytes = new Uint8Array(180000);
  bytes.set(new TextEncoder().encode('%PDF-1.7\n'));
  bytes.set(new TextEncoder().encode('%%EOF'), bytes.length - 5);
  const signal = new AbortController().signal;
  let requests = 0;
  const read = runInNewContext(reader+';readOriginal', {fetch: async (address, options) => {
    requests++;
    assert.equal(address, '/content?readingCopy=true');
    assert.equal(options.signal, signal);
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-cache');
    assert.equal(options.headers, undefined);
    return new Response(bytes, {headers:{'content-type':'application/pdf'}});
  } });
  const result = await read('/content?readingCopy=true', signal);
  assert.equal(result.ranges, undefined);
  assert.deepEqual(new Uint8Array(await result.response.arrayBuffer()), bytes);
  assert.equal(requests, 1);
  assert.match(source, /previewCache\.load\(readingAddress, controller\.signal\)/);
  assert.match(source, /setContent\(pdfContent\)/);
});

test('original viewer rejects an unsolicited partial response rather than parsing truncated bytes', async () => {
  const response = new Response(new Uint8Array(65536), {status:206});
  const read = runInNewContext(reader+';readOriginal', {fetch: async () => response});
  await assert.rejects(read('/content', new AbortController().signal), /原文响应不完整/);
  assert.equal((await response.body.getReader().read()).done, true);
});

test('original viewer preserves HTTP access failures and cancellation without retrying writes', async () => {
  const controller = new AbortController();
  const read = runInNewContext(reader+';readOriginal', {fetch: async (_, options) => {
    options.signal.throwIfAborted();
    return new Response('forbidden', {status:403});
  } });
  assert.equal((await read('/content', controller.signal)).response.status, 403);
  controller.abort();
  await assert.rejects(read('/content', controller.signal), {name:'AbortError'});
});
