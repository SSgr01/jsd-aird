import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { knowledgeApi, type KnowledgeAccessScope } from '@/services/knowledge';
import { KnowledgeVisibilityField } from './KnowledgeVisibilityField';
import { defaultKnowledgeScope, visibilityError } from './knowledge-visibility';

beforeEach(() => {
  vi.spyOn(knowledgeApi, 'visibilityOptions').mockResolvedValue({
    defaultDepartmentId: 'child',
    departments: [{ id: 'parent', name: '研发中心' }, { id: 'child', name: '材料组', parentId: 'parent' }],
    projects: [{ id: 'project', name: '涂层研发', projectCode: 'P001' }],
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function Field({ initial = defaultKnowledgeScope() }: { initial?: KnowledgeAccessScope }) {
  const [scope, setScope] = useState(initial);
  return <><KnowledgeVisibilityField value={scope} onChange={setScope} />
    <output data-testid="scope">{JSON.stringify(scope)}</output>
    <button onClick={() => { const error = visibilityError(scope); if (error) document.getElementById('error')!.textContent = error; }}>保存</button>
    <span id="error" /></>;
}

it('defaults to the actual department and only includes children when explicitly enabled', async () => {
  render(<Field />);
  await waitFor(() => expect(screen.getByTestId('scope')).toHaveTextContent('"departmentIds":["child"]'));
  expect(screen.getByRole('checkbox', { name: '包含下级部门' })).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: '包含下级部门' }));
  expect(screen.getByTestId('scope')).toHaveTextContent('"includeSubdepartments":true');
  expect(screen.getByTestId('scope')).toHaveTextContent('"departmentIds":["child"]');
});

it('requires a project and persists selected project ids independently of resource links', async () => {
  render(<Field initial={{ mode: 'PROJECT', projectIds: [] }} />);
  await screen.findByText('按当前项目成员判断，退出项目后失去访问权。');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(screen.getByText('项目成员可见时必须选择项目')).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '可见项目' }));
  fireEvent.click(await screen.findByText('P001 · 涂层研发'));
  expect(screen.getByTestId('scope')).toHaveTextContent('"projectIds":["project"]');
});

it('keeps existing explicit departments when the editor loads another default', async () => {
  render(<Field initial={{ mode: 'DEPARTMENT', departmentIds: ['parent'], includeSubdepartments: true }} />);
  await screen.findByText('研发中心');
  expect(screen.getByTestId('scope')).toHaveTextContent('"departmentIds":["parent"]');
  expect(screen.getByRole('checkbox', { name: '包含下级部门' })).toBeChecked();
});

it('keeps the audience restricted and explains an options-service failure', async () => {
  vi.spyOn(knowledgeApi, 'visibilityOptions').mockRejectedValueOnce(new Error('部门列表暂不可用'));
  render(<Field />);
  expect(await screen.findByText('部门列表暂不可用')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(screen.getByText('请选择可见部门')).toBeInTheDocument();
  expect(screen.getByTestId('scope')).toHaveTextContent('"mode":"DEPARTMENT"');
  expect(screen.getByTestId('scope')).toHaveTextContent('"departmentIds":[]');
});

it('does not overwrite a user choice when a delayed options response arrives', async () => {
  let resolve!: (value: Awaited<ReturnType<typeof knowledgeApi.visibilityOptions>>) => void;
  const pending = new Promise<Awaited<ReturnType<typeof knowledgeApi.visibilityOptions>>>((done) => { resolve = done; });
  vi.spyOn(knowledgeApi, 'visibilityOptions').mockReturnValueOnce(pending);
  render(<Field />);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '可见范围' }));
  fireEvent.click(await screen.findByText('全员可见'));
  resolve({ defaultDepartmentId: 'child', departments: [{ id: 'child', name: '材料组' }], projects: [] });
  await waitFor(() => expect(screen.getByTestId('scope')).toHaveTextContent('"mode":"ALL"'));
  expect(screen.getByTestId('scope')).not.toHaveTextContent('departmentIds');
});

it('requires an explicit project even when the current account has no project choices', async () => {
  vi.spyOn(knowledgeApi, 'visibilityOptions').mockResolvedValueOnce({ departments: [], projects: [] });
  render(<Field initial={{ mode: 'PROJECT', projectIds: [] }} />);
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByText('项目成员可见时必须选择项目')).toBeInTheDocument();
  expect(screen.getByTestId('scope')).toHaveTextContent('"projectIds":[]');
});
