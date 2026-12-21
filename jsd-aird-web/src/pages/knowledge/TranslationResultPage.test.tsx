import { fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { triggerNativeDownload } from '@/services/files/file-api';
import { TranslationResultPage } from './TranslationResultPage';

vi.mock('@/services/http/client', () => ({
  httpClient: { get: async (url: string) => url.endsWith('/pages') ? { data: { data: [1, 3, 4] } }
    : { data: new Blob(['translated'], { type: 'application/zip' }) } },
}));
vi.mock('@/services/files/file-api', () => ({ triggerNativeDownload: vi.fn() }));
vi.mock('@/components/knowledge-document/OriginalDocumentViewer', () => ({
  OriginalDocumentViewer: () => null,
  PdfViewer: ({ source, followPage, onPageCount }: {
    source: string; followPage: number; onPageCount?: (count: number, source: string) => void;
  }) => {
    useEffect(() => {
      onPageCount?.(source.includes('/original?') ? 12 : 1, source);
    }, [source, onPageCount]);
    return <span data-testid="pdf-viewer" data-source={source} data-page={followPage} />;
  },
}));

it('offers one icon-only download when the translated format cannot be previewed', async () => {
  render(<MemoryRouter initialEntries={['/knowledge/translation-result?uploadId=11&name=sample.xlsx']}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><TranslationResultPage /></MemoryRouter>);

  expect(await screen.findByText('此格式暂不支持预览')).toBeVisible();
  const button = screen.getByRole('button', { name: '下载译文' });
  expect(button.textContent).toBe('');
  fireEvent.click(button);
  expect(triggerNativeDownload).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('/api/v1/translations/content?uploadId=11'));
});

function ListLocation() {
  const { search } = useLocation();
  return <p>知识库列表{search}</p>;
}

it('reads another completed page from the same reader and returns to the filtered list', async () => {
  render(<MemoryRouter initialEntries={['/knowledge/view?search=test', {
    pathname: '/knowledge/translation-result',
    search: '?documentId=doc&versionId=ver&pdf=true&firstPage=1&lastPage=1&name=test.pdf',
    state: { knowledgeList: true },
  }]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path="/knowledge/view" element={<ListLocation />} />
      <Route path="/knowledge/translation-result" element={<TranslationResultPage />} />
    </Routes>
  </MemoryRouter>);

  fireEvent.mouseDown(await screen.findByRole('combobox', { name: '已完成的译文页' }));
  expect(screen.queryByTitle('第 2 页')).not.toBeInTheDocument();
  fireEvent.click(await screen.findByTitle('第 3 页'));
  expect(screen.getByText('PDF 第 3 页 / 共 12 页')).toBeVisible();
  expect(screen.getAllByTestId('pdf-viewer').some(viewer => {
    const url = new URL(viewer.dataset.source!, 'http://localhost');
    return url.pathname.endsWith('/content') && url.searchParams.get('firstPage') === '3'
      && url.searchParams.get('lastPage') === '3' && viewer.dataset.page === '1';
  })).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: '返回知识库' }));
  expect(await screen.findByText('知识库列表?search=test')).toBeVisible();
});
