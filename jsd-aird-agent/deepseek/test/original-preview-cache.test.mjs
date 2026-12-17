import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createOriginalPreviewCache} from '../../enterprise-plugin/src/original-preview.mjs';

const pdf = (value, version) => new Response(new Uint8Array(value), {
  headers:{'content-type':'application/pdf', ...(version ? {etag:version} : {})},
});
const unchanged = version => new Response(null, {status:304, headers:{etag:version}});

test('reopening another page checks authorization and version but reuses the same complete bytes', async t => {
  const calls = [], responses = [pdf(180000,'v1'), unchanged('v1')];
  const cache = createOriginalPreviewCache(async (...args) => {
    calls.push(args); return {response:responses.shift()};
  });
  t.after(()=>cache.dispose());
  const signal = new AbortController().signal;
  const first = await cache.load('/content?readingCopy=true#page=1', signal);
  const second = await cache.load('/content?readingCopy=true#page=8', signal);
  assert.equal(second.content, first.content);
  assert.equal(second.content.data.length, 180000);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], '/content?readingCopy=true');
  assert.equal(calls[0][2], undefined);
  assert.equal(calls[1][2], 'v1');
});

test('changed versions get new bytes and access denial removes the retained file', async t => {
  const versions = [], responses = [pdf(100,'v1'), pdf(120,'v2'), new Response(null,{status:403}), pdf(120,'v2')];
  const cache = createOriginalPreviewCache(async (_url,_signal,version) => {
    versions.push(version); return {response:responses.shift()};
  });
  t.after(()=>cache.dispose());
  const signal = new AbortController().signal;
  const first = await cache.load('/content', signal);
  const changed = await cache.load('/content', signal);
  assert.notEqual(first.content, changed.content);
  assert.equal(changed.content.data.length,120);
  assert.equal((await cache.load('/content', signal)).response.status,403);
  await cache.load('/content', signal);
  assert.deepEqual(versions,[undefined,'v1','v2',undefined]);
});

test('file count, byte budget and expiry evict rather than retaining unbounded PDF data', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const calls = [];
  const cache = createOriginalPreviewCache(async (url,_signal,version) => {
    calls.push([url,version]); return {response:pdf(8,'v1')};
  },{maxFiles:2,maxBytes:16,idleMillis:90});
  t.after(()=>cache.dispose());
  const controller = new AbortController(), signal=controller.signal;
  for (const name of ['/a','/b','/c','/a']) await cache.load(name,signal);
  assert.equal(calls[3][1],undefined);
  controller.abort();
  t.mock.timers.tick(91);
  await cache.load('/a',new AbortController().signal);
  assert.equal(calls[4][1],undefined);
});

test('a long open preview stays reusable and its idle timer starts only after close', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const versions=[];
  const cache=createOriginalPreviewCache(async (_url,_signal,version)=>{
    versions.push(version);return {response:version?unchanged('v1'):pdf(8,'v1')};
  },{maxFiles:2,maxBytes:16,idleMillis:90});
  t.after(()=>cache.dispose());
  const controller=new AbortController();
  const first=await cache.load('/content',controller.signal);
  t.mock.timers.tick(900);
  controller.abort();
  const next=new AbortController();
  const reopened=await cache.load('/content',next.signal);
  assert.equal(reopened.content,first.content);
  assert.deepEqual(versions,[undefined,'v1']);
  next.abort();
  t.mock.timers.tick(91);
  await cache.load('/content',new AbortController().signal);
  assert.equal(versions[2],undefined);
});

test('oversized files and files without validators are not retained', async t => {
  for (const version of [undefined,'large']) {
    const versions = [];
    const cache = createOriginalPreviewCache(async (_url,_signal,tag) => {
      versions.push(tag); return {response:pdf(20,version)};
    },{maxBytes:10,maxFiles:2,idleMillis:90});
    t.after(()=>cache.dispose());
    const signal = new AbortController().signal;
    await cache.load('/content',signal);
    await cache.load('/content',signal);
    assert.deepEqual(versions,[undefined,undefined]);
  }
});

test('an invalid 304 cannot expose stale data and registration disposal clears validators', async t => {
  const versions = [], responses = [pdf(8,'v1'),unchanged('other'),pdf(9,'v2')];
  const cache = createOriginalPreviewCache(async (_url,_signal,version) => {
    versions.push(version); return {response:responses.shift()};
  });
  t.after(()=>cache.dispose());
  const signal = new AbortController().signal;
  await cache.load('/content',signal);
  assert.equal((await cache.load('/content',signal)).content.data.length,9);
  cache.dispose();
  await assert.rejects(cache.load('/content',signal),{name:'AbortError'});
  assert.deepEqual(versions,[undefined,'v1',undefined]);
});

test('registration disposal cancels an outstanding authorization request', async () => {
  let entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const cache=createOriginalPreviewCache(async (_url,signal)=>{
    entered();
    await new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  });
  const pending=cache.load('/content',new AbortController().signal);
  const cancelled=assert.rejects(pending,{name:'AbortError'});
  await started;
  cache.dispose();
  await cancelled;
});
