import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,symlink,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ensureDefaultWorkspace} from '../../enterprise-plugin/src/default-workspace.mjs';
import {executionDirectory} from '../src/paths.mjs';

test('default directory is available on first entry and legacy automatic names become 默认工作区',async()=>{
  const root=await mkdtemp(join(tmpdir(),'default-workspace-'));
  try {
    for(const title of ['default','/workspaces/default','研发资料']) {
      const row={id:'existing',title,async setTitle(value){this.title=value;}};
      const registry={async create(path,name){assert.equal(path,join(await realpath(root),'default'));assert.equal(name,'默认工作区');return row;}};
      assert.equal(await ensureDefaultWorkspace(registry,root),row);
      assert.equal(row.title,title==='研发资料'?title:'默认工作区');
    }
  } finally {await rm(root,{recursive:true,force:true});}
});

test('a linked default directory cannot bypass directory admission',async()=>{
  const root=await mkdtemp(join(tmpdir(),'default-workspace-'));
  const outside=await mkdtemp(join(tmpdir(),'outside-workspace-'));
  try {
    await symlink(outside,join(root,'default'),process.platform==='win32'?'junction':'dir');
    let created=false;
    await assert.rejects(ensureDefaultWorkspace({async create(){created=true;}},root),/EXECUTION_DIRECTORY_DENIED/);
    assert.equal(created,false);
  } finally {await rm(root,{recursive:true,force:true});await rm(outside,{recursive:true,force:true});}
});

test('a workspace registered under a linked runtime ancestor can be used to create sessions', async t => {
  const base = await mkdtemp(join(tmpdir(), 'linked-runtime-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  const runtime = join(base, 'runtime');
  const releaseRuntime = join(base, 'release-runtime');
  const owner = join(runtime, 'owner');
  const other = join(runtime, 'owner-other');
  await mkdir(owner, {recursive: true});
  await mkdir(other);
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  await symlink(runtime, releaseRuntime, linkType);

  const configuredRoot = join(releaseRuntime, 'owner');
  const registry = {async create(path, title) { return {path, title}; }};
  const workspace = await ensureDefaultWorkspace(registry, configuredRoot);
  assert.equal(workspace.path, await realpath(join(owner, 'default')));
  assert.equal(await executionDirectory(configuredRoot, workspace.path), workspace.path);
  assert.equal(await executionDirectory(configuredRoot, '/workspaces/default'), workspace.path);

  const canonicalOther = await realpath(other);
  await assert.rejects(executionDirectory(configuredRoot, canonicalOther), /EXECUTION_DIRECTORY_DENIED/);
  const canonicalOwner = await realpath(owner);
  await symlink(workspace.path, join(canonicalOwner, 'linked'), linkType);
  await assert.rejects(executionDirectory(configuredRoot, '/workspaces/linked'), /EXECUTION_DIRECTORY_DENIED/);
  await assert.rejects(executionDirectory(configuredRoot, join(canonicalOwner, 'linked')), /EXECUTION_DIRECTORY_DENIED/);

  const linkedRoot = join(base, 'linked-owner');
  await symlink(canonicalOwner, linkedRoot, linkType);
  await assert.rejects(executionDirectory(linkedRoot, workspace.path), /EXECUTION_DIRECTORY_DENIED/);
});
