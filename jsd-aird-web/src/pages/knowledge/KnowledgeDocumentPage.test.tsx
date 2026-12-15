import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { knowledgeApi } from '@/services/knowledge';
import { HttpError } from '@/services/http/errors';
import { KnowledgeDocumentPage } from './KnowledgeDocumentPage';

const state = vi.hoisted(() => ({ poll: undefined as undefined | (() => Promise<void>) }));
vi.mock('@/components/auth/usePermission', () => ({ usePermission: () => false }));
vi.mock('@/hooks/use-polling', () => ({ usePolling: (poll: () => Promise<void>) => { state.poll = poll; } }));
vi.mock('@/components/knowledge-document', () => ({
  DocumentComparisonViewer: () => <div>已加载文档内容</div>, OriginalDocumentViewer: () => null,
  StructuredDocumentRenderer: () => null, VirtualDataTable: () => null,
}));
vi.mock('./BibliographyPanel', () => ({ BibliographyPanel: () => null }));
vi.mock('./KnowledgeDocumentStatus', () => ({ KnowledgeDocumentStatus: () => null }));
vi.mock('@/components/workspace-review/WorkspaceReviewActions', () => ({ WorkspaceReviewActions: () => null }));
vi.mock('@/components/workspace/WorkspaceFrame', () => ({ WorkspaceFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, WorkspaceMaximizeButton: () => null }));
vi.mock('@/components/project-relations/ProjectRelationPicker', () => ({ ProjectRelationPicker: () => null }));
vi.mock('./KnowledgePdfTranslation', () => ({ KnowledgePdfTranslation: () => null }));
vi.mock('./KnowledgeFileTranslation', () => ({ KnowledgeFileTranslation: () => null }));

function mount() {
  render(<App><MemoryRouter initialEntries={['/knowledge/documents/doc']}><Routes>
    <Route path="/knowledge/documents/:id" element={<KnowledgeDocumentPage />} />
    <Route path="/knowledge/view" element={<div>已返回知识库</div>} />
  </Routes></MemoryRouter></App>);
}
beforeEach(() => {
  vi.spyOn(knowledgeApi, 'versions').mockResolvedValue([]);
  vi.spyOn(knowledgeApi, 'processing').mockResolvedValue({ terminal: true } as Awaited<ReturnType<typeof knowledgeApi.processing>>);
  vi.spyOn(knowledgeApi, 'publications').mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); state.poll = undefined; });

it('explains permission denial and offers a working return without retry', async () => {
  vi.spyOn(knowledgeApi, 'get').mockRejectedValue(new HttpError('拒绝访问', 'PERMISSION_DENIED', 403));
  mount();
  expect(await screen.findByText(/你没有此文档的访问权限/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '重新加载' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '返回知识库' }));
  expect(await screen.findByText('已返回知识库')).toBeInTheDocument();
});

it.each([
  new HttpError('服务暂时不可用', 'INTERNAL_ERROR', 500),
  new HttpError('请刷新安全令牌', 'CSRF_TOKEN_INVALID', 403),
  new Error('网络连接中断'),
])('keeps retry available for a recoverable failure: %s', async (error) => {
  vi.spyOn(knowledgeApi, 'get').mockRejectedValue(error);
  mount();
  expect(await screen.findByRole('button', { name: '重新加载' })).toBeInTheDocument();
  expect(screen.queryByText(/你没有此文档的访问权限/)).not.toBeInTheDocument();
});

it('removes previously rendered content when a refresh confirms access was revoked', async () => {
  const get = vi.spyOn(knowledgeApi, 'get').mockResolvedValue({ id: 'doc', title: '范围撤销前可见', aiStatus: 'APPROVED', status: 'READY' } as Awaited<ReturnType<typeof knowledgeApi.get>>);
  mount();
  expect(await screen.findByText('范围撤销前可见')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByText('已加载文档内容')).toBeInTheDocument());
  get.mockRejectedValue(new HttpError('范围已调整', 'PERMISSION_DENIED', 403));
  await act(async () => { await state.poll?.(); });
  expect(await screen.findByText(/你没有此文档的访问权限/)).toBeInTheDocument();
  expect(screen.queryByText('范围撤销前可见')).not.toBeInTheDocument();
  expect(screen.queryByText('已加载文档内容')).not.toBeInTheDocument();
});

it('ignores late metadata after another section denies access', async () => {
  vi.spyOn(knowledgeApi, 'get').mockResolvedValue({ id: 'doc', title: '敏感文档', aiStatus: 'APPROVED', status: 'READY' } as Awaited<ReturnType<typeof knowledgeApi.get>>);
  let release!: (value: Awaited<ReturnType<typeof knowledgeApi.publications>>) => void;
  vi.spyOn(knowledgeApi, 'publications').mockReturnValue(new Promise((resolve) => { release = resolve; }));
  vi.spyOn(knowledgeApi, 'versions').mockRejectedValue(new HttpError('范围已调整', 'PERMISSION_DENIED', 403));
  mount();
  expect(await screen.findByText(/你没有此文档的访问权限/)).toBeInTheDocument();
  act(() => { release([]); });
  await waitFor(() => expect(screen.getByText(/你没有此文档的访问权限/)).toBeInTheDocument());
  expect(screen.queryByText('敏感文档')).not.toBeInTheDocument();
  expect(screen.queryByText('已加载文档内容')).not.toBeInTheDocument();
});
