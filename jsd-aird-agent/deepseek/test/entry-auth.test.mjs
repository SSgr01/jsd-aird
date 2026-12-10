import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';
import { gateway } from '../src/server.mjs';
import { Hosts } from '../src/hosts.mjs';
import { BackgroundHosts } from '../src/background-hosts.mjs';

async function listen(t, server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('a cold browser document goes directly to the native app, with retries after actual startup failures', async t => {
  t.mock.method(BackgroundHosts.prototype, 'start', () => {});
  t.mock.method(BackgroundHosts.prototype, 'install', async () => {});
  const user = { organization_id:'00000000-0000-0000-0000-000000000111',
    actor_id:'00000000-0000-0000-0000-000000000222', auth_version:1, expires_at:4e9 };
  let launches = 0, release, fail, notifyStart;
  const java = await listen(t, createServer((_req, res) => {
    res.writeHead(200, {'content-type':'application/json'});
    res.end(JSON.stringify(user));
  }));
  const native = await listen(t, createServer((req, res) => {
    res.writeHead(200,{'content-type':'text/html'});
    res.end('<title>Native workbench</title><div>' + req.url + '</div>');
  }));
  t.mock.method(Hosts.prototype,'start', identity => {
    launches++;
    return new Promise((resolve,reject) => {
      release = () => resolve({identity,child:{exitCode:null},port:Number(new URL(native).port),path:'/agent/',cookie:'NATIVE=private'});
      fail = () => reject(new Error('DEEPSEEK_HOST_START_FAILED'));
      notifyStart();
    });
  });
  const address = await listen(t,gateway({origin:'https://workbench.invalid',javaUrl:java,secret:'startup-test-secret',
    maxHosts:4}));
  const headers = {cookie:'SESSION=probe',accept:'text/html'};
  const path = '/agent/?session=existing';
  const starting = () => new Promise(resolve => { notifyStart = resolve; });
  assert.equal((await request(address,'/agent/_workbench/startup',headers)).status,404);
  const firstStart = starting();
  const first = request(address,path,headers);
  await firstStart;
  assert.equal(launches,1);
  fail();
  assert.equal((await first).status,503);
  const secondStart = starting();
  const second = request(address,path,headers);
  await secondStart;
  assert.equal(launches,2);
  release();
  const result = await second;
  assert.equal(result.status,200);
  assert.match(result.body,/session=existing/);
  assert.equal(launches,2);
});

function request(origin, path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = httpRequest(new URL(path, origin), { method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const body = res.headers['content-encoding'] === 'gzip' ? gunzipSync(bytes) : bytes;
        resolve({ status: res.statusCode, headers: res.headers, body: body.toString(), bytes: bytes.length });
      });
    });
    req.on('error', reject); req.end();
  });
}

test('workbench entry redirects expired browser authentication without redirecting RPCs or service errors', async t => {
  t.mock.method(BackgroundHosts.prototype, 'start', () => {});
  const logs = [];
  t.mock.method(process.stderr, 'write', message => { logs.push(message); return true; });
  const javaCalls = [];
  let identityStatus = 401;
  const javaUrl = await listen(t, createServer((req, res) => {
    javaCalls.push({ path: req.url, cookie: req.headers.cookie });
    res.writeHead(identityStatus, { 'content-type': 'application/json' });
    res.end('{}');
  }));
  const origin = 'http://workbench.invalid';
  const address = await listen(t, gateway({ origin, javaUrl, secret: 'test-runtime-secret'.repeat(3) }));

  const entry = await request(address, '/agent/?session=stopped', { accept: 'text/html' });
  assert.equal(entry.status, 303);
  assert.equal(entry.headers.location, '/login?returnTo=%2Fagent%2F%3Fsession%3Dstopped');
  assert.equal(entry.headers['cache-control'], 'no-store');
  assert.equal(entry.body, '');
  assert.equal(javaCalls.length, 0);

  const expired = await request(address, '/agent/', { 'sec-fetch-dest': 'document', cookie: 'SESSION=expired-test' });
  assert.equal(expired.status, 303);
  assert.equal(javaCalls[0].cookie, 'SESSION=expired-test');

  const head = await request(address, '/agent/', { accept: 'text/html' }, 'HEAD');
  assert.equal(head.status, 303);
  assert.equal(head.body, '');

  for (const [path, accept] of [['/agent/', 'application/json'], ['/agent/api/session/list', 'text/html'], ['/agent/assets/app.js', 'text/html']]) {
    const result = await request(address, path, { accept });
    assert.equal(result.status, 401);
    assert.equal(result.headers.location, undefined);
    assert.deepEqual(JSON.parse(result.body), { error: 'ENTERPRISE_AUTH_REQUIRED' });
  }

  const crossSite = await request(address, '/agent/', { accept: 'text/html', 'sec-fetch-site': 'cross-site' });
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.headers.location, undefined);

  identityStatus = 403;
  const denied = await request(address, '/agent/', { accept: 'text/html', cookie: 'SESSION=denied-test' });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.location, undefined);
  assert.match(denied.headers['content-type'], /text\/html/);
  assert.match(denied.body, /当前账号已获得访问权限/);
  assert.doesNotMatch(denied.body, /ENTERPRISE_ACCESS_DENIED/);

  for (const status of [404, 500, 503]) {
    identityStatus = status;
    const unavailable = await request(address, '/agent/', { accept: 'text/html', cookie: 'SESSION=valid-test' });
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.location, undefined);
    assert.match(unavailable.headers['content-type'], /text\/html/);
    assert.match(unavailable.body, /AI 工作台暂时无法打开/);
    assert.match(unavailable.body, /href=""/);
    assert.match(unavailable.body, /href="\/"/);
    assert.doesNotMatch(unavailable.body, /DEEPSEEK_UNAVAILABLE|SESSION=|valid-test/);
  }
  const unavailableRpc = await request(address, '/agent/api/session/list', { accept: 'application/json', cookie: 'SESSION=valid-test' });
  assert.equal(unavailableRpc.status, 503);
  assert.deepEqual(JSON.parse(unavailableRpc.body), { error: 'DEEPSEEK_UNAVAILABLE' });
  const unavailableHead = await request(address, '/agent/', { accept: 'text/html', cookie: 'SESSION=valid-test' }, 'HEAD');
  assert.equal(unavailableHead.status, 503);
  assert.match(unavailableHead.headers['content-type'], /text\/html/);
  assert.equal(unavailableHead.body, '');
  assert.ok(logs.some(line => JSON.parse(line).reason === 'ORIGIN_DENIED'));
  assert.ok(logs.some(line => JSON.parse(line).reason === 'ENTERPRISE_ACCESS_DENIED'));
  assert.ok(logs.every(line => !/SESSION=|stopped|test-runtime-secret/.test(line)));
});

test('loopback workbench aliases use the browser host and still require the same origin', async t => {
  t.mock.method(BackgroundHosts.prototype, 'start', () => {});
  const origin = 'http://127.0.0.1:5184';
  const local = 'http://localhost:5184';
  const address = await listen(t, gateway({ origin, secret: 'entry-test-secret' }));
  const headers = { host: 'localhost:5184', origin: local };

  const asset = await request(address, '/agent/assets/app.js', headers);
  assert.equal(asset.status, 401);
  assert.deepEqual(JSON.parse(asset.body), { error: 'ENTERPRISE_AUTH_REQUIRED' });
  const prewarm = '/agent/_workbench/prewarm';
  assert.equal((await request(address, prewarm, headers, 'POST')).status, 204);
  for (const untrusted of [
    { ...headers, host: '127.0.0.1:5184' },
    { ...headers, origin },
    { ...headers, origin: 'http://localhost:3000' },
    { ...headers, origin: 'http://external.invalid:5184' },
    { ...headers, 'sec-fetch-site': 'cross-site' },
  ]) assert.equal((await request(address, prewarm, untrusted, 'POST')).status, 403);

  const deployed = await listen(t, gateway({ origin: 'https://example.invalid', secret: 'entry-test-secret' }));
  assert.equal((await request(deployed, prewarm, headers, 'POST')).status, 403);
});

test('same-origin prewarm authenticates users and remembers one attempt per session', async t => {
  t.mock.method(BackgroundHosts.prototype, 'start', () => {});
  const user = { organization_id: 'organization', actor_id: 'user', auth_version: 1 };
  let starts = 0;
  t.mock.method(Hosts.prototype, 'prewarm', identity => {
    assert.deepEqual(identity, user);
    return ++starts === 1;
  });
  const javaUrl = await listen(t, createServer((req, res) => {
    const status = req.headers.cookie.includes('denied') ? 403 : 200;
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(user));
  }));
  const origin = 'https://workbench.invalid';
  const config = { origin, javaUrl, secret: 'entry-test-secret', prewarmEnabled: true };
  const address = await listen(t, gateway(config));
  const path = '/agent/_workbench/prewarm';
  const post = (cookie, method = 'POST', requestOrigin = origin) => request(address, path, {cookie,origin:requestOrigin},method);
  assert.equal((await post('JSD_AIRD_SESSION=valid','GET')).status,405);
  assert.equal((await post('JSD_AIRD_SESSION=valid','POST','https://other.invalid')).status,403);
  assert.equal((await request(address,path,{origin},'POST')).status,401);
  assert.equal((await post('JSD_AIRD_SESSION=denied')).status,403);
  const first = await post('JSD_AIRD_SESSION=valid');
  assert.equal(first.status,202);
  assert.equal(first.headers['cache-control'],'no-store');
  assert.match(first.headers['set-cookie'][0], /HttpOnly; SameSite=Strict; Secure/);
  const marker = first.headers['set-cookie'][0].split(';')[0];
  assert.equal((await post('JSD_AIRD_SESSION=valid; '+marker)).status,204);
  assert.equal(starts,1);
  assert.equal((await post('JSD_AIRD_SESSION=new; '+marker)).status,204);
  assert.equal(starts,2);
  const disabled = await listen(t, gateway({...config,prewarmEnabled:false}));
  assert.equal((await request(disabled,path,{origin},'POST')).status,204);
  assert.equal(starts,2);
});

test('entry HTML does not wait for automation installation and only hashed entry assets use private caching', async t => {
  t.mock.method(BackgroundHosts.prototype,'start',()=>{});
  let finish;
  const installed = new Promise(resolve => { finish = resolve; });
  let installing = false;
  const install = t.mock.method(BackgroundHosts.prototype,'install',async()=>{
    installing = true;
    await installed;
    installing = false;
  });
  t.after(finish);
  const user = {organization_id:'organization',actor_id:'user',auth_version:1};
  let authorized = true;
  const javaUrl = await listen(t,createServer((_req,res)=>{
    res.writeHead(authorized?200:401,{'content-type':'application/json'});
    res.end(JSON.stringify(user));
  }));
  const asset = '/agent/assets/index-Abcdef12.js';
  const script = 'const name = "HARNESS";\n'.repeat(200);
  const native = await listen(t,createServer((req,res)=>{
    const mime = req.url.endsWith('.js') ? 'application/javascript'
      : req.url.endsWith('.css') ? 'text/css' : 'text/html';
    res.writeHead(200,{'content-type':mime,'etag':'"native"','vary':'Origin'});
    res.end(mime === 'text/html' ? '<title>Host</title>' : script);
  }));
  t.mock.method(Hosts.prototype,'ensure',async()=>({path:'/agent/',port:Number(new URL(native).port),cookie:'NATIVE=private',identity:user}));
  const address = await listen(t,gateway({origin:'https://workbench.invalid',javaUrl,secret:'entry-test-secret'}));
  const headers = {cookie:'SESSION=probe',accept:'text/html'};
  const page = await Promise.race([request(address,'/agent/',headers),sleep(5000,null,{ref:false})]);
  assert.equal(page.status,200);
  assert.equal(page.headers['cache-control'],'no-store');
  assert.match(page.headers['server-timing'],/agent_identity.*agent_host/);
  assert.equal(install.mock.callCount(),1);
  assert.equal(installing,true);
  finish();
  const first = await request(address,asset,{...headers,'accept-encoding':'br, gzip'});
  assert.equal(first.status,200);
  assert.equal(first.headers['content-encoding'],'gzip');
  assert.equal(first.headers['cache-control'],'private, no-cache');
  assert.equal(first.headers.vary,'Origin, Accept-Encoding');
  assert.match(first.body,/AI工作台/);
  assert.ok(first.bytes < Buffer.byteLength(first.body));
  const uncompressed = await request(address,asset,{...headers,'accept-encoding':'gzip;q=0, *;q=1'});
  assert.equal(uncompressed.headers['content-encoding'],undefined);
  assert.equal(uncompressed.headers.etag,first.headers.etag);
  const cached = await request(address,asset,{...headers,'if-none-match':first.headers.etag});
  assert.equal(cached.status,304);
  assert.equal(cached.body,'');
  const file = await request(address,'/agent/files/index-Abcdef12.js',headers);
  assert.equal(file.headers['cache-control'],'no-store');
  const style = await request(address,'/agent/assets/index-Abcdef12.css',{...headers,'accept-encoding':'gzip'});
  assert.equal(style.headers['cache-control'],'private, no-cache');
  assert.equal(style.headers['content-encoding'],'gzip');
  const unhashed = await request(address,'/agent/assets/index.css',{...headers,'accept-encoding':'gzip'});
  assert.equal(unhashed.headers['cache-control'],'no-store');
  authorized = false;
  assert.equal((await request(address,asset,{...headers,'if-none-match':first.headers.etag})).status,401);
});

test('authenticated entry continues to the native host with its own cookie', async t => {
  t.mock.method(BackgroundHosts.prototype, 'start', () => {});
  t.mock.method(BackgroundHosts.prototype, 'install', async () => {});
  const nativeCalls = [];
  let unavailable = false;
  const nativeUrl = await listen(t, createServer((req, res) => {
    if (unavailable) { req.socket.destroy(); return; }
    nativeCalls.push({ path: req.url, cookie: req.headers.cookie });
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'native-private=hidden' });
    res.end('<!doctype html><title>Test workbench</title>');
  }));
  const user = { organization_id: 'organization', actor_id: 'user', auth_version: 1 };
  const javaUrl = await listen(t, createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(user));
  }));
  let admitted;
  t.mock.method(Hosts.prototype, 'ensure', async identity => {
    admitted = identity;
    return { path: '/agent/', port: Number(new URL(nativeUrl).port), cookie: 'NATIVE=private', identity };
  });
  const address = await listen(t, gateway({ origin: 'http://workbench.invalid', javaUrl, secret: 'test-runtime-secret'.repeat(3) }));
  const result = await request(address, '/agent/?session=existing', { accept: 'text/html', cookie: 'SESSION=valid-test' });
  assert.equal(result.status, 200);
  assert.deepEqual(admitted, user);
  assert.equal(nativeCalls[0].path, '/?session=existing');
  assert.equal(nativeCalls[0].cookie, 'NATIVE=private');
  assert.equal(result.headers.location, undefined);
  assert.equal(result.headers['set-cookie'], undefined);
  unavailable = true;
  const interruptedEntry = await request(address, '/agent/?session=existing', { accept: 'text/html', cookie: 'SESSION=valid-test' });
  assert.equal(interruptedEntry.status, 503);
  assert.match(interruptedEntry.body, /AI 工作台暂时无法打开/);
  assert.doesNotMatch(interruptedEntry.body, /session=existing|NATIVE=|DEEPSEEK_UNAVAILABLE/);
  const interruptedRpc = await request(address, '/agent/api/session/list', { accept: 'application/json', cookie: 'SESSION=valid-test' });
  assert.equal(interruptedRpc.status, 503);
  assert.deepEqual(JSON.parse(interruptedRpc.body), { error: 'DEEPSEEK_UNAVAILABLE' });
});
