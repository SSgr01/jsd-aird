import { spawn, execFile } from 'node:child_process';
import { createServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepareProfile } from './profile.mjs';
import { ownerKey, sameOwner } from './security.mjs';
import { hostEnvironment } from './host-environment.mjs';

async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}
// Node's fetch can replace Host with the URL authority. The native cookie is
// audience-bound, so exchange it with the exact same Host as proxied requests.
async function exchangeCookie(port, token, authority, signal) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({hostname:'127.0.0.1',port,path:'/?token='+token,
      headers:{host:authority},timeout:2000,signal}, res => {
      res.resume();
      resolve((res.headers['set-cookie'] || []).map(value=>value.split(';',1)[0]).join('; '));
    });
    req.once('timeout',()=>req.destroy(new Error('AUTH_EXCHANGE_TIMEOUT')));
    req.once('error',reject); req.end();
  });
}
export class Hosts {
  instances = new Map();
  prewarms = new Map();
  prewarmLaunches = new WeakSet();
  retiring = new Map();
  prewarmStarting = false;
  reservedPorts = new Set();
  closed = false;
  constructor(config) { this.config = config; }
  prewarm(identity) {
    const key = ownerKey(identity);
    if (this.closed || !(this.config.maxHosts >= 4) || this.instances.size >= this.config.maxHosts - 1
      || this.instances.has(key) || this.prewarmStarting || this.prewarms.size >= 2) return false;
    const controller = new AbortController();
    const state = { controller };
    this.prewarmStarting = true;
    this.prewarms.set(key, state);
    state.pending = this.reserve(key, this.start(identity, controller.signal));
    this.prewarmLaunches.add(state.pending);
    void state.pending.then(() => {
      if (this.prewarms.get(key) !== state) return;
      state.timer = setTimeout(() => void this.retirePrewarm(key), this.config.prewarmTtlMs ?? 120000);
      state.timer.unref();
    }, () => {
      if (this.prewarms.get(key) === state) this.prewarms.delete(key);
    }).finally(() => { this.prewarmStarting = false; });
    return true;
  }
  retirePrewarm(key) {
    const state = this.prewarms.get(key);
    this.prewarms.delete(key);
    clearTimeout(state.timer);
    state.controller.abort();
    const retirement = state.pending.catch(() => null).then(host => host && this.stop(host)).catch(() => {
      process.stderr.write('Workbench prewarm shutdown pending\n');
    }).finally(() => {
      if (this.instances.get(key) === state.pending) this.instances.delete(key);
      this.retiring.delete(key);
    });
    this.retiring.set(key, retirement);
    return retirement;
  }
  async ensure(identity, {background=false, entry}={}) {
    const key = ownerKey(identity);
    if (this.closed) throw new Error('DEEPSEEK_UNAVAILABLE');
    const options = {background, entry};
    if (this.retiring.has(key)) {
      await this.retiring.get(key);
      return this.ensure(identity, options);
    }
    let pending = this.instances.get(key);
    if (pending) {
      const prewarm = this.prewarms.get(key);
      if (prewarm) {
        clearTimeout(prewarm.timer);
        this.prewarms.delete(key);
      }
      let host;
      try { host = await pending; }
      catch (error) {
        if (this.prewarmLaunches.has(pending)) return this.ensure(identity, options);
        throw error;
      }
      // Another request may already be replacing this completed instance.
      if (this.instances.get(key) !== pending) return this.ensure(identity, options);
      if (sameOwner(host.identity, identity) && host.child.exitCode === null && !host.child.signalCode) {
        if (host.prewarmed && !host.activating && background && identity.scope === 'folder-conversion') {
          return this.reserve(key, this.restart(host, identity));
        }
        if (host.prewarmed) {
          try {
            host.activating ??= this.call(host, 'activate-prewarm', { identity, background }).then(() => {
              host.identity = identity;
              host.prewarmed = false;
            });
            await host.activating;
          } catch {
            if (this.instances.get(key) !== pending) return this.ensure(identity, options);
            entry?.('cold');
            return this.reserve(key, this.restart(host, identity));
          }
        }
        if (!background && (host.identity.automation_grant_id || host.identity.expires_at < Date.now() / 1000 + 300)) {
          await this.call(host, 'identity', { identity });
          host.identity = identity;
        }
        entry?.(prewarm ? (prewarm.timer ? 'prewarmed' : 'prewarming') : 'warm');
        return host;
      }
      // Publish the replacement before awaiting process shutdown, so every
      // concurrent request for this owner joins the same restart.
      pending = this.restart(host, identity);
    } else {
      if (this.instances.size >= this.config.maxHosts) {
        const existing = this.retiring.values().next().value;
        const evict = this.prewarms.keys().next().value;
        if (!existing && evict === undefined) throw Object.assign(new Error('HOST_CAPACITY_REACHED'), { status: 503 });
        await (existing ?? this.retirePrewarm(evict));
        return this.ensure(identity, options);
      }
      pending = this.start(identity);
    }
    entry?.('cold');
    return this.reserve(key, pending);
  }
  async restart(host, identity) {
    await this.stop(host);
    return this.start(identity);
  }
  reserve(key, pending) {
    const replacement = pending.catch(error => {
      if (!this.retiring.has(key) && this.instances.get(key) === replacement) this.instances.delete(key);
      throw error;
    });
    this.instances.set(key, replacement);
    return replacement;
  }
  async ensureBackground(identity) {
    const host=await this.ensure(identity,{background:true});
    if(!host.backgroundIdentity || host.backgroundIdentity.expires_at < Date.now()/1000+120) {
      await this.call(host,'background-identity',{identity});
      host.backgroundIdentity=identity;
    }
    return host;
  }
  async suspendBackground(grantId) {
    for(const pending of this.instances.values()) {
      const host=await pending.catch(()=>null);
      if(host?.backgroundIdentity?.automation_grant_id!==grantId)continue;
      await this.call(host,'background-revoke').catch(()=>{});
      host.backgroundIdentity=undefined;
      host.installing=undefined;
      host.installRetryAt=undefined;
      if(host.identity.automation_grant_id) {
        this.instances.delete(ownerKey(host.identity));await this.stop(host);
      }
    }
  }
  async expireBackground(eligible) {
    for(const [key,pending] of [...this.instances]) {
      if (this.prewarms.has(key) || this.retiring.has(key)) continue;
      const host=await pending.catch(()=>null), id=host?.backgroundIdentity?.automation_grant_id;
      if(id && !eligible.has(id))await this.suspendBackground(id);
    }
  }
  async start(identity, signal) {
    const config = this.config;
    const startedAt = performance.now();
    const home = resolve(config.root, ownerKey(identity));
    const executionRoot = resolve(config.executionRoot, ownerKey(identity));
    await Promise.all([
      mkdir(resolve(executionRoot, 'default'), { recursive: true }).then(() => writeFile(resolve(executionRoot, '.dsh-workspace-root'), '')),
      mkdir(resolve(home, 'attachments'), { recursive: true }),
    ]);
    const patch = await prepareProfile(config, home, executionRoot, Boolean(signal));
    const profileReadyAt = performance.now();
    signal?.throwIfAborted();
    const path = '/agent/';
    const internalKey = randomBytes(32).toString('base64url');
    const env = {
      ...hostEnvironment(),
      DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1',
      // A managed execution folder may live under the application checkout.
      // Native Git snapshots must never discover that parent repository.
      GIT_CEILING_DIRECTORIES: dirname(executionRoot).replaceAll('\\','/'),
      JSD_DSH_IDENTITY: JSON.stringify(identity),
      JSD_DSH_INTERNAL_KEY: internalKey, JSD_DSH_CONTROL_URL: config.controlUrl,
      JSD_DSH_JAVA_URL: config.javaUrl,
      JSD_DSH_RUNTIME_SECRET: config.secret, JSD_DSH_EXECUTION_ROOT: executionRoot,
      JSD_DSH_STAGE_TIMING: process.env.JSD_AIRD_HARNESS_STAGE_TIMING || 'false',
      JSD_DSH_BOOT_TIMING: config.entryTiming ? 'true' : 'false',
      JSD_DSH_OFFICE_SKILLS: resolve(config.upstream, 'packages/skill/skill-office/assets'),
    };
    // Invoke the supported upstream launcher; no fork of the execution loop.
    const bin = resolve(config.upstream, 'apps/cli/lib/bin.js');
    if (!existsSync(bin)) throw new Error('DEEPSEEK_BUILD_REQUIRED');
    let port;
    do { port = await freePort(); } while (this.reservedPorts.has(port));
    signal?.throwIfAborted();
    this.reservedPorts.add(port);
    let child;
    try {
      child = spawn(config.node, [bin, '--profile', 'web', '--patch', patch, '--no-open', '--host', '127.0.0.1',
        '--port', String(port), '--public-url', config.origin + path, '--trusted-host', new URL(config.origin).host,
      ], { cwd: resolve(executionRoot, 'default'), env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      this.reservedPorts.delete(port);
      throw error;
    }
    const log = createWriteStream(resolve(home, 'host.log'), { flags: 'a' });
    let startup = '';
    let launchToken;
    let tokenAt;
    child.stdout.on('data', chunk => {
      startup = (startup + chunk.toString()).slice(-64000);
      const match = startup.match(/[?&]token=([A-Za-z0-9_-]+)/);
      if (match && !launchToken) {
        launchToken = match[1];
        tokenAt = performance.now();
      }
      log.write(chunk.toString().replace(/([?&]token=)[A-Za-z0-9_-]+/g, '$1[redacted]'));
    });
    child.stderr.on('data', chunk => log.write(chunk.toString().replace(/([?&]token=)[A-Za-z0-9_-]+/g, '$1[redacted]')));
    let spawnError; child.once('error', error => { spawnError = error; });
    child.once('close', () => {
      this.reservedPorts.delete(port);
      log.end();
    });
    const host = { child, port, path, identity, internalKey, home, executionRoot, cookie: '', prewarmed: Boolean(signal) };
    const deadline = Date.now() + (config.hostStartTimeoutMs ?? 300000);
    try {
      while (Date.now() < deadline) {
        signal?.throwIfAborted();
        if (spawnError || child.exitCode !== null || child.signalCode !== null) throw new Error('DEEPSEEK_HOST_START_FAILED');
        if (launchToken && !host.cookie) {
          host.cookie = await exchangeCookie(port, launchToken, new URL(config.origin).host, signal).catch(() => '');
          signal?.throwIfAborted();
        }
        if (host.cookie) {
          await this.confirmReady(host, signal, deadline);
          this.logStart(startedAt, profileReadyAt, tokenAt, 'ready');
          return host;
        }
        await sleep(100, undefined, {signal});
      }
      throw new Error('DEEPSEEK_AUTH_EXCHANGE_FAILED');
    } catch (error) {
      this.logStart(startedAt, profileReadyAt, tokenAt,
        /^[A-Z][A-Z_]{0,63}$/.test(error.message) ? error.message : 'HOST_START_INTERRUPTED');
      await this.stop(host);
      throw error;
    }
  }
  logStart(startedAt, profileReadyAt, tokenAt, result) {
    if (!this.config.entryTiming) return;
    process.stdout.write(JSON.stringify({event:'workbench_startup', result,
      profile_ms:Math.round(profileReadyAt - startedAt),
      native_ms:tokenAt === undefined ? undefined : Math.round(tokenAt - profileReadyAt),
      exchange_ms:tokenAt === undefined ? undefined : Math.round(performance.now() - tokenAt),
      total_ms:Math.round(performance.now() - startedAt)}) + '\n');
  }
  async confirmReady(host, signal, deadline) {
    // The native URL is announced after Loader settlement, which can include failed plugins.
    const probe = AbortSignal.timeout(Math.max(1, Math.min(1000, deadline - Date.now())));
    const action = host.prewarmed ? 'prewarm-ready' : 'host-ready';
    const response = await fetch(`http://127.0.0.1:${host.port}/enterprise/${action}`, {
      method: 'POST', headers: { authorization: 'Bearer ' + host.internalKey },
      signal: signal ? AbortSignal.any([signal, probe]) : probe,
      redirect: 'error',
    }).catch(error => {
      signal?.throwIfAborted();
      throw new Error('DEEPSEEK_HOST_READY_FAILED', {cause: error});
    });
    await response.body?.cancel();
    if (response.status !== 200) throw new Error('DEEPSEEK_HOST_READY_FAILED');
  }
  async call(host, action, body = {}) {
    const response = await fetch(`http://127.0.0.1:${host.port}/enterprise/${action}`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + host.internalKey },
      body: JSON.stringify(body), signal: AbortSignal.timeout(120000),
    });
    if (!response.ok) { process.stderr.write(`DeepSeek ${action} refused (${response.status})\n`); throw Object.assign(new Error('DEEPSEEK_COMMAND_REFUSED'), { status: response.status }); }
    return response.json();
  }
  async stop(host) {
    if (!host.child.pid || host.child.exitCode !== null || host.child.signalCode !== null) return;
    const exited = new Promise(resolve => host.child.once('exit', resolve));
    if (process.platform === 'win32') {
      const killed = await new Promise(resolve => execFile('taskkill.exe', ['/PID', String(host.child.pid), '/T', '/F'],
        { windowsHide: true }, error => resolve(!error)));
      if (!killed && host.child.exitCode === null && host.child.signalCode === null) host.child.kill();
    } else {
      try { process.kill(-host.child.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      const grace = new AbortController();
      try {
        if (await Promise.race([exited.then(() => false), sleep(2000, true, {signal:grace.signal})])) {
          try { process.kill(-host.child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
        }
      } finally { grace.abort(); }
    }
    await exited;
  }
  async close() {
    this.closed = true;
    await Promise.all([...this.prewarms.keys()].map(key => this.retirePrewarm(key)));
    await Promise.all(this.retiring.values());
    const pending = [...this.instances.values()]; this.instances.clear();
    await Promise.all(pending.map(async value => { const host = await value.catch(() => null); if (host) await this.stop(host); }));
  }
}
