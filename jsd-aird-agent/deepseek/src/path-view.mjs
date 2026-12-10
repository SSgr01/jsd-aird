import {relative, resolve, isAbsolute, sep, basename, dirname} from 'node:path';
import {lstatSync, realpathSync} from 'node:fs';
import {isAssistantSessionId} from './session-policy.mjs';

// The same directory namespace used by the native tools in the Linux sandbox.
export const workspacePath = '/workspaces';
const pathFields = new Set(['path','cwd','home','root','parent','directory','displayPath','absolutePath','workingDirectory','defaultDirectory']);

function relativeInside(root, path) {
  const part = relative(root, path);
  if (part !== '..' && !part.startsWith('..'+sep) && !isAbsolute(part)) return part;
}

function realPath(path) {
  try { return realpathSync.native(path); } catch { return undefined; }
}

export function workspaceRelative(configured, canonical, target) {
  const direct = relativeInside(configured, target) ?? relativeInside(canonical, target);
  if (direct !== undefined) return direct;
  // Only recognize aliases above the owner directory. Callers still check
  // each component inside the owner directory before accessing the filesystem.
  const ownerName = basename(canonical);
  for (let candidate = target; candidate !== dirname(candidate); candidate = dirname(candidate)) {
    if (basename(candidate) !== ownerName || realPath(candidate) !== canonical) continue;
    try {
      if (lstatSync(candidate).isDirectory()) return relative(candidate, target);
    } catch { return undefined; }
  }
}

function pathMapper(root) {
  const base = resolve(root);
  const mapped = new Map();
  let canonical;
  return value => {
    if (typeof value !== 'string' || !isAbsolute(value)) return value;
    if (mapped.has(value)) return mapped.get(value);
    const target = resolve(value);
    canonical ??= realPath(base) ?? base;
    const part = workspaceRelative(base, canonical, target);
    const result = part === undefined ? value : workspacePath + (part ? '/'+part.split(sep).join('/') : '');
    mapped.set(value, result);
    return result;
  };
}

export function browserPath(root, value) {
  return pathMapper(root)(value);
}
export function hostDirectory(root, value) {
  if (value === workspacePath) return resolve(root);
  if (typeof value === 'string' && value.startsWith(workspacePath+'/'))
    return resolve(root, value.slice(workspacePath.length+1));
  return value;
}

/** Change native directory metadata, never message text, URLs or file bytes. */
export function browserMetadata(value, root) {
  const mapPath = pathMapper(root);
  const hidden = item => isAssistantSessionId(item) || isAssistantSessionId(item?.sessionId);
  function project(value) {
    if (Array.isArray(value)) return value.filter(item => !hidden(item)).map(project);
    if (!value || typeof value !== 'object') return value;
    const result = Object.fromEntries(Object.entries(value).filter(([key]) => !isAssistantSessionId(key)).map(([key, item]) => [key,
      key === 'home' && typeof item === 'string' && isAbsolute(item) ? workspacePath
      : pathFields.has(key) && typeof item === 'string' ? mapPath(item) : project(item)]));
    if (result.path === workspacePath) {
      if ('name' in result) result.name = workspacePath;
      if (result.workspaceId && (!result.title || result.title === basename(value.path))) result.title = workspacePath;
    }
    if (result.workspaceId && result.path === workspacePath+'/default'
        && (!result.title || result.title === 'default')) result.title = '默认工作区';
    return result;
  }
  return project(value);
}

export async function browserJsonResponse(reply, headers, root) {
  if (!/application\/json/i.test(String(headers['content-type'] || ''))) return;
  const chunks = []; let length = 0;
  for await (const chunk of reply) {
    length += chunk.length;
    if (length > 24*1024*1024) throw new Error('NATIVE_METADATA_TOO_LARGE');
    chunks.push(chunk);
  }
  const body = JSON.stringify(browserMetadata(JSON.parse(Buffer.concat(chunks).toString('utf8')), root));
  delete headers['content-encoding']; delete headers['transfer-encoding'];
  headers['content-length'] = Buffer.byteLength(body);
  return body;
}
