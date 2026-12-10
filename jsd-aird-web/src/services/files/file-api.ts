import { httpClient, LARGE_PAYLOAD_TIMEOUT } from '@/services/http/client';
import type { ApiResponse } from '@/types/api';

export interface StagedFile {
  fileId: string;
  originalName: string;
  contentType: string;
  size: number;
  sha256: string;
  status: string;
}

export interface StageFileOptions {
  onProgress?: (percent: number) => void;
}

export async function stageFile(
  file: File,
  kind: 'KNOWLEDGE' | 'SNAPSHOT' | 'IMPORT' | 'QUALITY_SOURCE' | 'PRODUCTION_SOURCE' | 'STOCKTAKE_PHOTO' | 'STOCKTAKE_IMPORT' | 'SPC_CHART' | 'RESEARCH_TEST_SOURCE' | 'AI_MODELING_CATALOG' | 'QUOTATION_SOURCE' = 'KNOWLEDGE',
  options: StageFileOptions = {},
) {
  const body = new FormData();
  body.append('file', file);
  const response = await httpClient.post<ApiResponse<StagedFile>>('/api/v1/files/staged', body, {
    params: { kind },
    timeout: LARGE_PAYLOAD_TIMEOUT,
    onUploadProgress: options.onProgress
      ? (event) => {
          const total = event.total || file.size;
          if (!total) return;
          options.onProgress?.(Math.min(100, Math.round((event.loaded / total) * 100)));
        }
      : undefined,
  });
  return response.data.data;
}

export async function fetchFileBlob(fileId: string) {
  const response = await httpClient.get<Blob>(`/api/v1/files/${fileId}/content`, {
    responseType: 'blob',
    timeout: LARGE_PAYLOAD_TIMEOUT,
  });
  return response.data;
}

export async function fetchFilePreviewBlob(fileId: string) {
  const response = await httpClient.get<Blob>(`/api/v1/files/${encodeURIComponent(fileId)}/preview`, {
    responseType: 'blob',
    timeout: LARGE_PAYLOAD_TIMEOUT,
  });
  return response.data;
}

export function fileContentUrl(fileId: string) {
  return `/api/v1/files/${encodeURIComponent(fileId)}/content`;
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName || 'download';
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Start a same-origin download through the browser's native download
 * pipeline.  This is intentionally separate from the Blob helper used by
 * previews: native links let the browser observe Content-Disposition and
 * emit a real download event for regression tests and assistive tooling.
 */
export function triggerNativeDownload(path: string, fileName?: string) {
  const anchor = document.createElement('a');
  anchor.href = path;
  if (fileName) anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => anchor.remove(), 0);
}

export function downloadFile(fileId: string, fileName: string): Promise<void> {
  triggerNativeDownload(fileContentUrl(fileId), fileName);
  return Promise.resolve();
}
