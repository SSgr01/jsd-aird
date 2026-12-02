import { mkdir, readFile, writeFile, symlink, realpath, lstat, unlink } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { enterprisePatch } from './config.mjs';

const mutable = new Set(['agent-default-model', 'llm-deepseek', 'llm-pi-ai',
  'ui-settings-models', 'ui-model-selection', 'session-title-llm', 'ui-chat', 'dsh-rewind-plugin']);
const addons = ['@michengai/dsh-archive-manager', 'dsh-rewind-plugin'];
const require = createRequire(import.meta.url);

async function writeIfChanged(path, value, previous) {
  const current = previous ?? await readFile(path, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  if (current !== value) await writeFile(path, value);
}

/** Native profile overrides must sit above deployment defaults to remain editable. */
export async function prepareProfile(config, home, executionRoot, prewarming) {
  const profile = resolve(home, 'profiles/web');
  const bundleName = '@jsd-aird/enterprise-defaults';
  const bundle = resolve(profile, 'node_modules', bundleName);
  await mkdir(bundle, { recursive: true });
  const patches = enterprisePatch({ ...config, executionRoot, prewarming });
  const write = config.fastHostStartup ? writeIfChanged : writeFile;
  const bundleManifest = JSON.stringify({
    name: bundleName, version: '1.0.0', private: true,
    engines: { dsh: '0.2.2-rc.1' }, dsh: { bundle: { patch: './defaults.patch.json' } },
  }, null, 2);
  await Promise.all([
    write(resolve(bundle, 'package.json'), bundleManifest),
    write(resolve(bundle, 'defaults.patch.json'), JSON.stringify(patches.filter(row => mutable.has(row.id)), null, 2)),
  ]);
  const manifestPath = resolve(profile, 'package.json');
  let manifest, previousManifest;
  try {
    previousManifest = await readFile(manifestPath, 'utf8');
    manifest = JSON.parse(previousManifest);
  }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  manifest ??= { name: 'dsh-profile-web', private: true, dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  const bundles = manifest.dsh.profile.bundles;
  manifest.dependencies ??= {};
  const previousDefaults = bundles.indexOf(bundleName);
  if (previousDefaults !== -1) bundles.splice(previousDefaults, 1);
  // Use the pinned deployment packages and the Host's shared peer services.
  // The native profile resolver discovers both Host and browser entry points.
  const addonTargets = await Promise.all(addons.map(async name => {
    const target = dirname(require.resolve(name + '/package.json'));
    const link = resolve(profile, 'node_modules', name);
    await mkdir(dirname(link), {recursive:true});
    const info = await lstat(link).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (info && !info.isSymbolicLink()) throw new Error('MANAGED_PLUGIN_LINK_CHANGED');
    const current = info ? await realpath(link).catch(error => { if (error.code !== 'ENOENT') throw error; }) : undefined;
    if (current !== await realpath(target)) {
      if (info) await unlink(link);
      await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
    }
    return [name, target];
  }));
  for (const [name, target] of addonTargets) {
    manifest.dependencies[name] = 'link:' + target.replaceAll('\\', '/');
    if (!bundles.includes(name)) bundles.push(name);
  }
  if (!bundles.includes(bundleName)) bundles.push(bundleName);
  const managedPackages = new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', bundleName, ...addons]);
  const declaredPackages = [...bundles, ...Object.keys(manifest.dependencies),
    ...Object.keys(manifest.peerDependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {})];
  if (declaredPackages.every(name => managedPackages.has(name))) {
    const userPatch = await readFile(resolve(profile, 'cordis.patch.yml'), 'utf8').catch(error =>
      error.code === 'ENOENT' ? '' : undefined);
    // Preserve the provider for user patches that can enable another consumer.
    const content = userPatch?.replace(/^[ \t]*#.*$/gm, '').trim();
    if (content === '' || content === '[]') patches.push({ id: 'otel', disabled: true });
  }
  // Authority and execution boundaries stay in the final deployment layer.
  const policy = resolve(home, 'enterprise.patch.json');
  const manifestText = JSON.stringify(manifest, null, 2);
  await Promise.all([
    config.fastHostStartup ? writeIfChanged(manifestPath, manifestText, previousManifest ?? '') : writeFile(manifestPath, manifestText),
    write(policy, JSON.stringify(patches.filter(row => !mutable.has(row.id)), null, 2)),
  ]);
  return policy;
}
