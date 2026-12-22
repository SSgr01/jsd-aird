import { fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { expect, it, vi } from 'vitest';

import { httpClient } from '@/services/http/client';
import { KnowledgePdfTranslation } from './KnowledgePdfTranslation';

vi.mock('@/services/http/client', () => ({ httpClient: { get: vi.fn() } }));
vi.mock('@/components/knowledge-document/OriginalDocumentViewer', () => ({
  PdfViewer: ({ source, followPage, onPageCount, pageNumberOffset = 0 }: {
    source: string | Blob; followPage: number; onPageCount?: (count: number) => void; pageNumberOffset?: number;
  }) => {
    useEffect(() => { onPageCount?.(typeof source === 'string' ? 12 : 1); }, [source, onPageCount]);
    return <div data-testid={typeof source === 'string' ? 'original' : 'translation'} data-page={followPage} data-displayed-page={followPage + pageNumberOffset} />;
  },
}));

it.each([true, false])('switches completed pages with an unfinished or partially failed batch (%s)', async (processing) => {
  vi.mocked(httpClient.get).mockImplementation(async (url: string) => {
    if (url.endsWith('/batch')) return { data: { data: {
      id: 'batch', firstPage: 1, lastPage: 4, processing, translatedPages: 2, failedPages: 1,
    } } };
    if (url.endsWith('/pages')) return { data: { data: [1, 3] } };
    if (url.endsWith('/content')) return { data: new Blob(['pdf'], { type: 'application/pdf' }) };
    return { data: { data: { status: 'TRANSLATED' } } };
  });
  render(<KnowledgePdfTranslation documentId="doc" versionId="ver" />);

  fireEvent.mouseDown(await screen.findByRole('combobox', { name: '已完成的译文页' }));
  expect(screen.queryByTitle('第 2 页')).not.toBeInTheDocument();
  fireEvent.click(await screen.findByTitle('第 3 页'));

  expect(screen.getByText('PDF 第 3 页 / 共 12 页')).toBeVisible();
  expect(screen.getByTestId('original')).toHaveAttribute('data-page', '3');
  expect(await screen.findByTestId('translation')).toHaveAttribute('data-page', '1');
  expect(screen.getByTestId('translation')).toHaveAttribute('data-displayed-page', '3');
  expect(httpClient.get).toHaveBeenCalledWith(expect.stringContaining('/pdf-translation/3/content'), expect.anything());
});
