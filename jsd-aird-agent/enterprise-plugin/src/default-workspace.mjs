import {mkdir, realpath} from 'node:fs/promises';
import {isAbsolute, resolve} from 'node:path';
import {executionDirectory} from '../../deepseek/src/paths.mjs';

const defaultTitle = '默认工作区';
const automaticTitles = new Set(['default', '/workspaces/default', defaultTitle]);

/** One enterprise default directory, shared by ordinary and expert sessions. */
export async function ensureDefaultWorkspace(registry, executionRoot) {
  // Validate the parent before creating a child; directory admission rejects links.
  await executionDirectory(executionRoot, executionRoot);
  await mkdir(resolve(executionRoot,'default'),{recursive:true});
  const directory=await executionDirectory(executionRoot,'/workspaces/default');
  const workspace=await registry.create(directory,defaultTitle);
  if (workspace.title !== defaultTitle && (automaticTitles.has(workspace.title) || workspace.title === directory))
    await workspace.setTitle(defaultTitle);
  return workspace;
}

/** Move aliases left by a release path change through the native registry. */
export async function reconcileDefaultWorkspace(registry, sessionQuery, workspace) {
  const canonical = new Map();
  const resolvePath = path => {
    if (!path || !isAbsolute(path)) return undefined;
    if (!canonical.has(path)) canonical.set(path, realpath(path).catch(error => {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
      return undefined;
    }));
    return canonical.get(path);
  };
  const workspaces = registry.list();
  const aliases = [];
  for (const candidate of workspaces) {
    if (candidate.id !== workspace.id && await resolvePath(candidate.path) === workspace.path) aliases.push(candidate);
  }
  if (aliases.length === 0) return;

  const replaced = new Set(aliases.map(alias => alias.id));
  const accountedElsewhere = new Set(workspaces
    .filter(candidate => candidate.id !== workspace.id && !replaced.has(candidate.id))
    .flatMap(candidate => candidate.sessionIds));
  const recovered = new Set();
  for (const {header} of await sessionQuery.listSessions()) {
    if (header.origin !== 'subagent' && !accountedElsewhere.has(header.id)
        && await resolvePath(header.cwd) === workspace.path) recovered.add(header.id);
  }
  // Detach before attaching so an interrupted move can be retried without double ownership.
  for (const id of recovered) {
    for (const alias of aliases) await alias.detachSession(id);
    await workspace.attachSession(id);
  }
  const removable = aliases.filter(alias => alias.sessionIds.length === 0);
  if (removable.length === 0) return;
  const named = removable.find(alias => alias.title !== alias.path && !automaticTitles.has(alias.title));
  if (workspace.title === defaultTitle && named) await workspace.setTitle(named.title);
  const before = workspaces.find(candidate => candidate.id === workspace.id || removable.includes(candidate));
  if (before.id !== workspace.id) await registry.insertBefore(workspace.id, before.id);
  for (const alias of removable) await registry.delete(alias.id);
}
