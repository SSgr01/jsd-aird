import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import {hostDirectory} from './path-view.mjs';

function denied() { return Object.assign(new Error('EXECUTION_DIRECTORY_DENIED'), { status: 403 }); }

function outside(path) {
  return path === '..' || path.startsWith('..' + sep) || isAbsolute(path);
}

/** Directory admission only. Registering a native Workspace grants no business access. */
export async function executionDirectory(root, value) {
  value = hostDirectory(root, value);
  if (typeof value !== 'string' || !isAbsolute(value) || /[\x00-\x1f]/.test(value)) throw denied();
  if (process.platform === 'win32' && !/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/.test(value)) throw denied();
  const base = resolve(root), target = resolve(value);
  const rootInfo = await lstat(base);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw denied();
  const canonicalBase = await realpath(base);
  const configuredWithin = relative(base, target);
  // Workspace records store canonical paths even when the configured root has a linked ancestor.
  const probeBase = outside(configuredWithin) ? canonicalBase : base;
  const within = relative(probeBase, target);
  if (outside(within)) throw denied();
  const parts = within === '' ? [] : within.split(sep);
  if (parts.some(part => /[:\x00-\x1f]/.test(part) || /[. ]$/.test(part))) throw denied();
  let probe = probeBase;
  for (const part of parts) {
    probe = resolve(probe, part);
    const info = await lstat(probe);
    if (info.isSymbolicLink() || !info.isDirectory()) throw denied();
  }
  const canonicalTarget = await realpath(target);
  if (outside(relative(canonicalBase, canonicalTarget))) throw denied();
  return canonicalTarget;
}
