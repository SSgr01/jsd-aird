import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers/AppProviders';
import { knowledgeApi, type KnowledgeUploadTask } from '@/services/knowledge';
import { invalidateDomains, queryClient } from '@/services/query/query-client';
import { useAuthStore } from '@/stores/auth-store';
import { KnowledgeLibraryPage } from './KnowledgeLibraryPage';

vi.mock('@/components/project-relations/ProjectRelationPicker', () => ({ ProjectRelationPicker: () => null }));
vi.mock('@/components/file-preview', () => ({ downloadPreviewFile: vi.fn() }));
vi.mock('@/hooks/use-desktop-layout', () => ({ useDesktopLayout: () => true }));

const originalAuth = useAuthStore.getState();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  queryClient.clear();
  useAuthStore.setState(originalAuth);
});

it('loads pages and status filters from the server and returns to the last page after deletion', async () => {
  const user = {
    userId: 'upload-user', organizationId: 'upload-org', organizationName: 'Test', username: 'tester',
    displayName: 'Tester', status: 'ACTIVE', authVersion: 1, permissions: ['knowledge.upload.view', 'knowledge.upload.delete'],
  } satisfies NonNullable<typeof originalAuth.user>;
  useAuthStore.setState({ user, status: 'authenticated', validate: async () => user });
  vi.spyOn(knowledgeApi, 'categories').mockResolvedValue([]);
  vi.spyOn(knowledgeApi, 'uploadCapabilities').mockResolvedValue({ maxFileBytes: 1000, supportedExtensions: ['.pdf'],
    queue: { organizationActiveJobs: 0, organizationJobLimit: 1, totalActiveJobs: 0, totalJobLimit: 1, availableSlots: 1, retryAfterSeconds: 0 } });
  const record = (name: string): KnowledgeUploadTask => ({ id: name, fileName: `${name}.pdf`, size: 1000,
    status: 'FAILED', progress: 100, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
  let removed = false;
  const list = vi.spyOn(knowledgeApi, 'uploadTasks').mockImplementation(async ({ page, size, filter }) => {
    const total = removed ? 20 : 21;
    const items = page === 1 ? [record(filter === 'ALL' ? 'first' : 'filtered')] : removed ? [] : [record('last')];
    return { page: { items, page, size, total, totalPages: Math.ceil(total / size) }, counts: { all: total, processing: 0, completed: 0, failed: total } };
  });
  let refreshAfterDelete: Promise<void> | undefined;
  vi.spyOn(knowledgeApi, 'deleteUploadTask').mockImplementation(async () => {
    removed = true;
    refreshAfterDelete = invalidateDomains(['knowledge'], false);
  });

  render(<AppProviders><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><KnowledgeLibraryPage /></MemoryRouter></AppProviders>);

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
  await act(async () => {
    fireEvent.click(confirmDelete);
    await refreshAfterDelete;
  });
  expect(await screen.findByText('filtered.pdf', {}, { timeout: 10_000 })).toBeInTheDocument();
  expect(screen.getByText('共 20 条')).toBeInTheDocument();
}, 60_000);
