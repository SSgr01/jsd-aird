import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { triggerNativeDownload } from '@/services/files/file-api';
import { TranslationResultPage } from './TranslationResultPage';

vi.mock('@/services/http/client', () => ({
  httpClient: { get: async () => ({ data: new Blob(['translated'], { type: 'application/zip' }) }) },
}));
vi.mock('@/services/files/file-api', () => ({ triggerNativeDownload: vi.fn() }));
vi.mock('@/components/knowledge-document/OriginalDocumentViewer', () => ({
  OriginalDocumentViewer: () => null,
  PdfViewer: () => null,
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
