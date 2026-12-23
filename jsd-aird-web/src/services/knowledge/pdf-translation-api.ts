import { httpClient } from '@/services/http/client';
import type { ApiResponse } from '@/types/api';

export const defaultLanguages = { sourceLanguage: 'en', targetLanguage: 'zh-CN' };
export type Languages = typeof defaultLanguages;
export type PageRange = { firstPage: number; lastPage: number };
export type TranslationBatch = PageRange & {
  id: string;
  translatedPages: number;
  failedPages: number;
  processing: boolean;
};
export type TranslationPage = { status: string };
type Submission = {
  batch?: TranslationBatch;
  confirmation?: { totalPages: number; cachedPages: number };
};

export function pdfTranslationApi(documentId: string, versionId: string, languages: Languages) {
  const base = `/api/v1/knowledge/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}`;
  const path = `${base}/pdf-translation`;
  return {
    original: `${base}/content?readingCopy=true`,
    batch: (signal: AbortSignal) => httpClient.get<ApiResponse<TranslationBatch | null>>(`${path}/batch`, { params: languages, signal }).then(r => r.data.data),
    page: (page: number, signal: AbortSignal) => httpClient.get<ApiResponse<TranslationPage>>(`${path}/${page}`, { params: languages, signal }).then(r => r.data.data),
    completedPages: (signal: AbortSignal) => httpClient.get<ApiResponse<number[]>>(`${path}/pages`, { params: languages, signal }).then(r => r.data.data),
    submitBatch: (range?: PageRange, confirmed = false, regenerate = false) => httpClient.post<ApiResponse<Submission>>(`${path}/batch`, null, { params: { ...languages, ...range, confirmed, regenerate } }).then(r => r.data.data),
    submitPage: (page: number) => httpClient.post<ApiResponse<TranslationPage>>(`${path}/${page}`, null, { params: languages }).then(r => r.data.data),
    content: (page: number | 'batch', signal: AbortSignal) => httpClient.get<Blob>(`${path}/${page}/content`, { params: languages, responseType: 'blob', signal, timeout: 0 }).then(r => r.data),
    comparison: (page: number | 'batch', batchId?: string) => {
      const params = new URLSearchParams(languages);
      if (batchId) params.set('batchId', batchId);
      return `${path}/${page}/comparison?${params}`;
    },
  };
}
