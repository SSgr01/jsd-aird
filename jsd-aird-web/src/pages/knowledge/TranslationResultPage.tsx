import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Spin } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { appEnv } from '@/app/config/env';
import { DocumentComparisonViewer, type DocumentReadingView } from '@/components/knowledge-document/DocumentComparisonViewer';
import { OriginalDocumentViewer, PdfViewer } from '@/components/knowledge-document/OriginalDocumentViewer';
import { httpClient } from '@/services/http/client';
import { triggerNativeDownload } from '@/services/files/file-api';
import { translationQuery } from './multi-file-translation.mjs';
import './knowledge-pdf-translation.css';

const endpoint = '/api/v1/translations';
const sound = /\.(wav|mp3|m4a|aac|flac|ogg|opus)$/i;
const presentation = /\.pptx?$/i;

function download(url: string) {
  triggerNativeDownload(appEnv.apiBaseUrl + url);
}

export function TranslationResultPage() {
  const [params] = useSearchParams();
  const name = params.get('name') || '文件';
  const pdf = params.get('pdf') === 'true';
  const documentId = params.get('documentId');
  const versionId = params.get('versionId');
  const uploadId = params.get('uploadId');
  const first = Math.max(Number(params.get('firstPage')) || 1, 1);
  const last = Number(params.get('lastPage')) || Number.MAX_SAFE_INTEGER;
  const query = translationQuery({
    documentId, versionId, uploadId, pdf, name, batchId: params.get('batchId'),
    sourceLanguage: params.get('sourceLanguage'), targetLanguage: params.get('targetLanguage'),
  });
  const originalUrl = `${endpoint}/original?${query}`;
  const resultUrl = `${endpoint}/content?${query}`;
  const compareUrl = `${endpoint}/comparison?${query}`;
  const [view, setView] = useState<DocumentReadingView>('result');
  const [page, setPage] = useState(first);
  const [translated, setTranslated] = useState<Blob>();
  const [error, setError] = useState('');
  const transcript = Boolean(documentId && versionId && !pdf && sound.test(name));
  const loadOriginal = useCallback(async () => {
    if (transcript) {
      const response = await httpClient.get<{ data: string }>(
        `/api/v1/knowledge/documents/${encodeURIComponent(documentId!)}/versions/${encodeURIComponent(versionId!)}/file-translation/transcript`,
      );
      return new Blob([response.data.data], {type: 'text/plain'});
    }
    return (await httpClient.get<Blob>(originalUrl, {responseType: 'blob', timeout: 0})).data;
  }, [originalUrl, transcript, documentId, versionId]);
  const loadResult = useCallback(() => translated
    ? Promise.resolve(translated) : Promise.reject(new Error('译文尚未就绪')), [translated]);

  useEffect(() => {
    if (pdf) return;
    const controller = new AbortController();
    httpClient.get<Blob>(resultUrl, {responseType: 'blob', timeout: 0, signal: controller.signal})
      .then((response) => setTranslated(response.data))
      .catch(() => {
        if (!controller.signal.aborted) setError('暂时无法读取译文');
      });
    return () => controller.abort();
  }, [pdf, resultUrl]);

  const resultType = translated?.type || '';
  const resultName = resultType.startsWith('image/') ? '译文.png'
    : transcript ? '译文.txt' : name.replace(/\.doc$/i, '.docx');
  const original = pdf ? <PdfViewer source={appEnv.apiBaseUrl + originalUrl} sourceNodes={[]} followPage={page}
    onPageChange={(next) => { if (next >= first && next <= last) setPage(next); }} />
    : presentation.test(name) || /\.doc$/i.test(name)
      ? <Button onClick={() => download(originalUrl)}>下载原文件</Button>
      : <OriginalDocumentViewer fileName={transcript ? '转写.txt' : name} contentType="" load={loadOriginal} sourceNodes={[]} />;
  const result = pdf ? <PdfViewer source={appEnv.apiBaseUrl + resultUrl} sourceNodes={[]} followPage={page - first + 1}
    onPageChange={view === 'result' ? (next) => setPage(next + first - 1) : undefined} />
    : translated ? presentation.test(name) || resultType === 'application/zip'
      ? <Button onClick={() => download(resultUrl)}>下载译文</Button>
      : <OriginalDocumentViewer fileName={resultName} contentType={resultType} load={loadResult} sourceNodes={[]} />
      : error ? <Alert type="error" message={error} /> : <Spin />;
  const downloadLabel = view === 'compare' ? '下载对照' : view === 'source' ? '下载原文件' : '下载译文';
  return <div className="business-page knowledge-document-view" style={{ height: '100%' }}>
    <header className="knowledge-document-header"><h1>{name}</h1></header>
    <DocumentComparisonViewer preferOriginal originalTitle="原文" resultTitle="译文" resultTabLabel="译文"
      original={original} result={result}
      reader={{hasResult: true, view, onViewChange: setView, actions:
        <Button type="text" icon={<DownloadOutlined />} onClick={() =>
          download(view === 'compare' ? compareUrl : view === 'source' ? originalUrl : resultUrl)}>{downloadLabel}</Button>}} />
  </div>;
}
