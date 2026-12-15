import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../enterprise-plugin/src/client.js', import.meta.url), 'utf8');
const reader = source.slice(source.indexOf('async function readOriginal('), source.indexOf('const originalPdfSlot'));
const part = (span, bytes, etag = 'v1') => new Response(new Uint8Array(bytes), {
  status: 206, headers: { etag, 'content-type': 'application/pdf', 'content-range': 'bytes '+span+'/100000' },
});

test('original viewer validates each part and forwards cancellation', async () => {
  const lifetime = new AbortController();
  const responses = [part('0-65535',65536), part('65536-99999',34464),
    part('65536-99999',34464,'v2'), part('65536-99999',1)];
  const read = runInNewContext(reader+';readOriginal', { AbortSignal, fetch: async (_, options) => {
    options.signal.throwIfAborted();
    assert.equal(options.headers.Range, responses.length === 4 ? 'bytes=0-65535' : 'bytes=65536-99999');
    return responses.shift();
  } });
  const {ranges} = await read('/content', new AbortController().signal, true);
  const tail = () => ranges.read(65536,100000,lifetime.signal);
  assert.equal((await tail()).length,34464);
  await assert.rejects(tail(), /版本/);
  await assert.rejects(tail(), /不完整/);
  lifetime.abort();
  await assert.rejects(tail(), {name:'AbortError'});
});
