import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers/AppProviders';
import { knowledgeApi, type KnowledgeUploadTask } from '@/services/knowledge';
import { queryClient } from '@/services/query/query-client';
import * as fileApi from '@/services/files';
import { useAuthStore } from '@/stores/auth-store';
import { KnowledgeLibraryPage } from './KnowledgeLibraryPage';

vi.mock('@/components/project-relations/ProjectRelationPicker', () => ({ ProjectRelationPicker: () => null }));
vi.mock('@/components/file-preview', () => ({ downloadPreviewFile: vi.fn() }));
vi.mock('@/hooks/use-desktop-layout', () => ({ useDesktopLayout: () => true }));

const originalAuth = useAuthStore.getState();

function signIn(permissions: string[]) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    matches: true, media: query, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as MediaQueryList);
  const user = {
    userId: 'upload-user', organizationId: 'upload-org', organizationName: 'Test', username: 'tester',
    displayName: 'Tester', status: 'ACTIVE', authVersion: 1, permissions,
  } satisfies NonNullable<typeof originalAuth.user>;
  useAuthStore.setState({ user, status: 'authenticated', validate: async () => user });
  vi.spyOn(knowledgeApi, 'visibilityOptions').mockResolvedValue({ defaultDepartmentId: 'department', departments: [{ id: 'department', name: '研发部' }], projects: [] });
  vi.spyOn(knowledgeApi, 'categories').mockResolvedValue([
    { id: 'category', name: '测试分类', scope: 'INTERNAL', sortOrder: 1, documentCount: 0, allowedActions: [], revision: '1' },
  ]);
  vi.spyOn(knowledgeApi, 'uploadCapabilities').mockResolvedValue({ maxFileBytes: 1000, supportedExtensions: ['.pdf'],
    queue: { organizationActiveJobs: 0, organizationJobLimit: 1, totalActiveJobs: 0, totalJobLimit: 1, availableSlots: 1, retryAfterSeconds: 0 } });
}

function renderPage() {
  return render(<AppProviders><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><KnowledgeLibraryPage /></MemoryRouter></AppProviders>);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  queryClient.clear();
  useAuthStore.setState(originalAuth);
});

it('only opens linked documents and keeps failed upload actions in the list', async () => {
  signIn(['knowledge.upload.view', 'knowledge.upload.create', 'knowledge.view']);
  const failed: KnowledgeUploadTask = {
    id: 'failed', fileName: 'failed.pdf', size: 1000, status: 'FAILED', progress: 100,
    sourceFileId: 'source-file', uploadContext: { categoryId: 'category', libraryScope: 'INTERNAL' },
    message: '解析失败原因', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  };
  const linked = { ...failed, id: 'linked', fileName: 'linked.pdf', documentId: 'doc-1' };
  vi.spyOn(knowledgeApi, 'uploadTasks').mockResolvedValue({
    page: { items: [failed, linked], page: 1, size: 20, total: 2, totalPages: 1 },
    counts: { all: 2, processing: 0, completed: 0, failed: 2 },
  });
  function DocumentDestination() {
    const { pathname, state } = useLocation();
    return <p>{pathname}{state?.fromKnowledgeUpload && '（来自资料上传）'}</p>;
  }
  render(<AppProviders><MemoryRouter initialEntries={['/knowledge/library']}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path="/knowledge/library" element={<KnowledgeLibraryPage />} />
      <Route path="/knowledge/documents/:id" element={<DocumentDestination />} />
    </Routes>
  </MemoryRouter></AppProviders>);

  const failedRecord = (await screen.findByText('failed.pdf')).closest('article')!;
  expect(within(failedRecord).getByText(/解析失败原因/)).toBeInTheDocument();
  expect(within(failedRecord).queryByRole('button', { name: /查看/ })).not.toBeInTheDocument();
  expect(within(failedRecord).getByRole('button', { name: /下载/ })).toBeEnabled();
  expect(within(failedRecord).getByRole('button', { name: /重试/ })).toBeEnabled();
  const linkedRecord = screen.getByText('linked.pdf').closest('article')!;
  fireEvent.click(within(linkedRecord).getByRole('button', { name: /查看/ }));
  expect(await screen.findByText('/knowledge/documents/doc-1（来自资料上传）')).toBeInTheDocument();
});

it('shows delete for the current user upload without delete permission', async () => {
  signIn(['knowledge.upload.view']);
  const task = (id: string, actorId: string): KnowledgeUploadTask => ({
    id, actorId, fileName: `${id}.pdf`, size: 10, status: 'FAILED', progress: 100,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  });
  vi.spyOn(knowledgeApi, 'uploadTasks').mockResolvedValue({
    page: { items: [task('mine', 'upload-user'), task('other', 'other-user')], page: 1, size: 20, total: 2, totalPages: 1 },
    counts: { all: 2, processing: 0, completed: 0, failed: 2 },
  });
  renderPage();
  const mine = (await screen.findByText('mine.pdf')).closest('article')!;
  const other = screen.getByText('other.pdf').closest('article')!;
  expect(within(mine).getByRole('button', { name: /删除/ })).toBeInTheDocument();
  expect(within(other).queryByRole('button', { name: /删除/ })).not.toBeInTheDocument();
});

it('loads pages and status filters from the server and returns to the last page after deletion', async () => {
  signIn(['knowledge.upload.view', 'knowledge.upload.delete']);
  const record = (name: string): KnowledgeUploadTask => ({ id: name, fileName: `${name}.pdf`, size: 1000,
    status: 'FAILED', progress: 100, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
  let removed = false;
  const list = vi.spyOn(knowledgeApi, 'uploadTasks').mockImplementation(async ({ page, size, filter }) => {
    const total = removed ? 20 : 21;
    const items = page === 1 ? [record(filter === 'ALL' ? 'first' : 'filtered')] : removed ? [] : [record('last')];
    return { page: { items, page, size, total, totalPages: Math.ceil(total / size) }, counts: { all: total, processing: 0, completed: 0, failed: total } };
  });
  vi.spyOn(knowledgeApi, 'deleteUploadTask').mockImplementation(async () => { removed = true; });

  renderPage();

  expect(await screen.findByText('first.pdf')).toBeInTheDocument();
  fireEvent.click(screen.getByTitle('2'));
  expect(await screen.findByText('last.pdf')).toBeInTheDocument();
  expect(list).toHaveBeenLastCalledWith({ page: 2, size: 20, filter: 'ALL' }, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('tab', { name: '需处理 21' }));
  expect(await screen.findByText('filtered.pdf')).toBeInTheDocument();
  expect(list).toHaveBeenLastCalledWith({ page: 1, size: 20, filter: 'FAILED' }, expect.any(AbortSignal));

  fireEvent.click(screen.getByTitle('2'));
  const last = (await screen.findByText('last.pdf')).closest('article')!;
  fireEvent.click(within(last).getByRole('button', { name: /删除/ }));
  const confirmDelete = await screen.findByRole('button', { name: '删除记录' });
  fireEvent.click(confirmDelete);
  expect(await screen.findByText('filtered.pdf', {}, { timeout: 10_000 })).toBeInTheDocument();
  expect(await screen.findByRole('tab', { name: '需处理 20' }, { timeout: 10_000 })).toBeInTheDocument();
  expect(screen.queryByTitle('2')).not.toBeInTheDocument();
}, 60_000);

it('polls visible IDs and keeps organization totals from the last full page', async () => {
  signIn(['knowledge.upload.view']);
  const task: KnowledgeUploadTask = { id: 'visible', fileName: 'visible.pdf', size: 10, status: 'QUEUED',
    progress: 30, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
  const list = vi.spyOn(knowledgeApi, 'uploadTasks').mockResolvedValue({
    page: { items: [task], page: 1, size: 20, total: 823, totalPages: 42 },
    counts: { all: 823, processing: 1, completed: 822, failed: 0 },
  });
  const states = vi.spyOn(knowledgeApi, 'uploadTaskStates')
    .mockResolvedValueOnce([task]).mockResolvedValue([{ ...task, status: 'COMPLETED', progress: 100 }]);
  renderPage();
  expect(await screen.findByText('上传处理完成', {}, { timeout: 12_000 })).toBeInTheDocument();
  expect(states.mock.calls.map(([ids]) => ids)).toEqual([['visible'], ['visible']]);
  expect(list).toHaveBeenCalledTimes(1);
  expect(screen.getByText('共 823 条')).toBeInTheDocument();
}, 45_000);

it('holds each of four upload slots through ordered confirmation and submission', async () => {
  signIn(['knowledge.upload.view', 'knowledge.upload.create']);
  const now = '2026-12-01T00:00:00Z';
  vi.spyOn(knowledgeApi, 'uploadTasks').mockResolvedValue({
    page: { items: [], page: 1, size: 20, total: 0, totalPages: 0 },
    counts: { all: 0, processing: 0, completed: 0, failed: 0 },
  });
  const create = vi.spyOn(knowledgeApi, 'createUploadTask').mockImplementation(async ({ fileName, size }) => ({
    id: fileName, fileName, size, status: 'STAGING', progress: 8, createdAt: now, updatedAt: now,
  }));
  const stage = vi.spyOn(fileApi, 'stageFile').mockImplementation(async (file) => ({
    fileId: file.name, originalName: file.name, size: file.size, sha256: file.name, status: 'STAGED', contentType: file.type,
  }));
  vi.spyOn(knowledgeApi, 'preflight').mockImplementation(async (id) => ({
    decision: id === '1.pdf' ? 'EXACT_DUPLICATE' : 'NEW_DOCUMENT', fileId: id, originalName: id, sha256: id,
    possibleVersions: [], exactMatches: [{ documentId: 'old', versionId: 'old-version', title: '旧文档',
      versionNo: 1, originalName: id, sha256: id, similarity: 1, lifecycleStatus: 'ACTIVE', reviewStatus: 'PUBLISHED' }],
  }));
  const update = vi.spyOn(knowledgeApi, 'updateUploadTask').mockImplementation(async (id, change) => ({
    id, fileName: id, size: 1, createdAt: now, updatedAt: now, ...change,
  }));
  const submit = vi.spyOn(knowledgeApi, 'submitUploadTask').mockResolvedValue();
  const { container } = renderPage();
  const categoryPlaceholder = await screen.findByText('选择知识库分类');
  fireEvent.mouseDown(categoryPlaceholder.closest('.ant-select')!.querySelector('input')!);
  fireEvent.click(await screen.findByText('测试分类'));
  const input = container.querySelector('input[type="file"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { files: Array.from({ length: 6 }, (_, index) =>
      new File(['a'], `${index + 1}.pdf`, { type: 'application/pdf' })) } });
  });
  const start = screen.getByRole('button', { name: /开始上传/ });
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  await waitFor(() => expect(create).toHaveBeenCalledTimes(4));
  await waitFor(() => expect(stage).toHaveBeenCalledTimes(4));
  const confirmSkip = await screen.findByRole('button', { name: /跳\s*过/ }, { timeout: 10_000 });
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(confirmSkip);
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(5), { timeout: 10_000 });
  expect(update).toHaveBeenCalledWith('1.pdf', expect.objectContaining({ status: 'DUPLICATE' }));
  expect(submit.mock.calls.map(([id]) => id)).toEqual(['2.pdf', '3.pdf', '4.pdf', '5.pdf', '6.pdf']);
  expect(create.mock.calls[0]?.[0].uploadContext?.accessScope).toEqual({ mode: 'DEPARTMENT', departmentIds: ['department'], includeSubdepartments: false });
  expect(submit.mock.calls[0]?.[1].sourceInfo?.accessScope).toEqual({ mode: 'DEPARTMENT', departmentIds: ['department'], includeSubdepartments: false });
}, 60_000);
