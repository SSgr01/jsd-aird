import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import type { KnowledgeTranslationState } from '@/services/knowledge';
import { KnowledgeTranslationStates, KnowledgeTranslationSummary } from './KnowledgeTranslationStates';

const { useBusinessQuery } = vi.hoisted(() => ({ useBusinessQuery: vi.fn() }));
vi.mock('@/services/query/use-business-query', () => ({ useBusinessQuery }));

const partial: KnowledgeTranslationState = {
  versionId: 'version', pdf: true, sourceLanguage: 'en', targetLanguage: 'zh-CN',
  batchId: 'batch', firstPage: 3, lastPage: 4, status: 'SUCCEEDED', progress: 100,
};

it('leaves files without translation records unmarked', () => {
  const { container } = render(<KnowledgeTranslationStates documentId="document" name="report.pdf" states={[]} onRetry={vi.fn()} />);
  expect(container).toBeEmptyDOMElement();
});

it('opens the exact completed range and retries the failed range', async () => {
  const retry = vi.fn();
  const failed = { ...partial, batchId: 'failed', firstPage: 8, lastPage: 8, status: 'FAILED' as const };
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <KnowledgeTranslationStates documentId="document" name="report.pdf" states={[partial, failed]} onRetry={retry} />
  </MemoryRouter>);

  const link = screen.getByRole('link', { name: '简体中文译文 · 第 3–4 页' });
  expect(link).toHaveTextContent('CN · 3–4');
  const url = new URL(link.getAttribute('href')!, 'http://localhost');
  expect(url.searchParams.get('batchId')).toBe('batch');
  expect(url.searchParams.get('firstPage')).toBe('3');
  expect(url.searchParams.get('lastPage')).toBe('4');
  fireEvent.click(screen.getByRole('button', { name: '查看另外 1 条翻译记录' }));
  const retryButton = await screen.findByRole('button', { name: '简体中文翻译失败 · 第 8 页 · 点击重试' });
  expect(retryButton).toHaveTextContent('CN · 失败 · 8');
  fireEvent.click(retryButton);
  expect(retry).toHaveBeenCalledWith(failed);
});

it('shows the same history in the reader and refreshes when more pages finish', () => {
  const refetch = vi.fn();
  useBusinessQuery.mockReturnValue({ data: [{ ...partial, status: 'RUNNING', progress: 50 }], refetch });
  const renderSummary = (completed: number) => <KnowledgeTranslationSummary versionId="version" activity={completed}
    pdfProgress={{ sourceLanguage: 'en', targetLanguage: 'zh-CN', completed }} />;
  const { rerender } = render(renderSummary(1));

  expect(useBusinessQuery).toHaveBeenCalledWith('knowledge', { kind: 'translation-states', versionIds: ['version'] }, expect.any(Function));
  expect(screen.getByTitle('简体中文翻译中 50% · 第 3–4 页')).toBeVisible();
  expect(screen.getByText('英语 → 简体中文 · 已完成 1 页')).toBeVisible();
  expect(refetch).not.toHaveBeenCalled();

  useBusinessQuery.mockReturnValue({ data: [partial], refetch });
  rerender(renderSummary(2));
  expect(screen.getByTitle('简体中文译文 · 第 3–4 页')).toBeVisible();
  expect(screen.getByText('英语 → 简体中文 · 已完成 2 页')).toBeVisible();
  expect(refetch).toHaveBeenCalledExactlyOnceWith({ cancelRefetch: false });
});
