import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackgroundHosts } from '../src/background-hosts.mjs';
import { configuration } from '../src/config.mjs';
import { Hosts } from '../src/hosts.mjs';
import { gateway } from '../src/server.mjs';

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

test('a failed enterprise activation is discarded and the next host can create sessions and read files', {timeout:120000}, async t => {
  const root = await mkdtemp(join(realpathSync.native(tmpdir()), 'aird-host-startup-'));
  const user = { organization_id:randomUUID(), actor_id:randomUUID(), auth_version:1,
    expires_at:4e9, ticket:'test-ticket' };
  const bytes = Uint8Array.of(0, 32, 128, 255);
  let controlAvailable = false;
  let fileAccess;
  const services = createServer(async (req, res) => {
    let status = 200, value = {};
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (req.url === '/internal/v1/agent-identity') value = user;
    else if (req.url.endsWith('/catalog')) {
      status = controlAvailable ? 200 : 503;
      value = {tools:[], instructions:''};
    } else if (req.url.endsWith('/ownership')) fileAccess = JSON.parse(Buffer.concat(chunks));
    res.writeHead(status, {'content-type':'application/json'}).end(JSON.stringify(value));
  });
  const serviceUrl = await listen(services);
  t.mock.method(BackgroundHosts.prototype, 'start', () => {});
  t.mock.method(BackgroundHosts.prototype, 'install', async () => {});
  const closeHosts = Hosts.prototype.close;
  let hostsClosed;
  t.mock.method(Hosts.prototype, 'close', function () { return hostsClosed = closeHosts.call(this); });
  const config = configuration({JSD_AIRD_HARNESS_RUNTIME_SECRET:'startup-test-secret'.repeat(2),
    JSD_AIRD_PUBLIC_URL:'http://workbench.invalid', JSD_AIRD_HARNESS_JAVA_URL:serviceUrl,
    JSD_AIRD_HARNESS_CONTROL_URL:serviceUrl, JSD_AIRD_DSH_ROOT:join(root, 'hosts'),
    JSD_AIRD_DSH_EXECUTION_ROOT:join(root, 'execution'), JSD_AIRD_DSH_START_TIMEOUT_MS:'50000'});
  const server = gateway(config);
  const baseUrl = await listen(server);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await hostsClosed;
    await new Promise(resolve => services.close(resolve));
    await rm(root, {recursive:true, force:true, maxRetries:4, retryDelay:100});
  });

  const headers = {cookie:'SESSION=test', origin:config.origin, 'content-type':'application/json'};
  const rpc = (method, args) => fetch(`${baseUrl}/agent/api/${method}`, {method:'POST', headers,
    body:JSON.stringify({type:'client-request', method, rpcId:randomUUID(), payload:{args}})});
  const create = () => rpc('session/create', {request:{cwd:'/workspaces/default'}});
  const failure = await create();
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), {error:'DEEPSEEK_UNAVAILABLE'});

  controlAvailable = true;
  const response = await create();
  assert.equal(response.status, 200);
  const {result} = await response.json();
  assert.equal(result.ok, true, JSON.stringify(result));
  const {sessionId} = result.value;
  await writeFile(join(config.executionRoot, user.organization_id, user.actor_id, 'default', 'probe.bin'), bytes);

  const read = await rpc('workspaceFiles/readBytes', {workspaceFileScopeId:sessionId, path:'/workspaces/default/probe.bin', options:{}});
  assert.equal(read.status, 200, read.status === 200 ? undefined : await read.text());
  const parts = await read.formData();
  const manifest = JSON.parse(parts.get('metadata'));
  assert.equal(manifest.result.ok, true);
  assert.deepEqual(new Uint8Array(await parts.get(manifest.attachments[0].part).arrayBuffer()), bytes);
  assert.deepEqual(fileAccess, {session_id:sessionId, profile:'agent', purpose:'file-export'});
});
