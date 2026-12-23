import { ArrowLeftOutlined, DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Spin, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { appEnv } from '@/app/config/env';
import { DocumentComparisonViewer, type DocumentReadingView } from '@/components/knowledge-document/DocumentComparisonViewer';
import { OriginalDocumentViewer, PdfViewer } from '@/components/knowledge-document/OriginalDocumentViewer';
import { httpClient } from '@/services/http/client';
import { triggerNativeDownload } from '@/services/files/file-api';
import { pdfTranslationApi } from '@/services/knowledge/pdf-translation-api';
import { translationQuery } from './multi-file-translation.mjs';
import { translationViewLabels } from './KnowledgeTranslationToolbar';
import { TranslatedPdfPages, useTranslatedPdfPages } from './TranslatedPdfPages';
import { KnowledgeTranslationSummary } from './KnowledgeTranslationStates';
import './knowledge-pdf-translation.css';

const endpoint = '/api/v1/translations';
const sound = /\.(wav|mp3|m4a|aac|flac|ogg|opus)$/i;
const presentation = /\.pptx?$/i;

function download(url: string) {
  triggerNativeDownload(appEnv.apiBaseUrl + url);
}

import { KnowledgePdfTranslation } from './KnowledgePdfTranslation';
export function TranslationResultPage({ embedded = false }: { embedded?: boolean }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const name = params.get('name') || '文件';
  const pdf = params.get('pdf') === 'true';
  const documentId = params.get('documentId');
  const versionId = params.get('versionId');
  const uploadId = params.get('uploadId');
  const first = Math.max(Number(params.get('firstPage')) || 1, 1);
  const last = Number(params.get('lastPage')) || Number.MAX_SAFE_INTEGER;
  const sourceLanguage = params.get('sourceLanguage') || 'en';
  const targetLanguage = params.get('targetLanguage') || 'zh-CN';
  const languages = { sourceLanguage, targetLanguage };
  const item = {
    documentId, versionId, uploadId, pdf, name, batchId: params.get('batchId'),
    firstPage: params.get('firstPage'), lastPage: params.get('lastPage'),
    ...languages,
  };
  const query = translationQuery(item);
  const [view, setView] = useState<DocumentReadingView>('result');
  const [page, setPage] = useState(first);
  const knowledgePdf = !embedded && pdf && documentId && versionId && !uploadId;
  const pdfApi = useMemo(() => (!knowledgePdf && !embedded && pdf && documentId && versionId)
    ? pdfTranslationApi(documentId, versionId, { sourceLanguage, targetLanguage }) : undefined,
  [knowledgePdf, embedded, pdf, documentId, versionId, sourceLanguage, targetLanguage]);
  const completedPages = useTranslatedPdfPages(pdfApi);
  const singlePage = Boolean(pdfApi && (page < first || page > last));
  const selectedQuery = singlePage ? translationQuery({ ...item, batchId: null, firstPage: page, lastPage: page }) : query;
  const originalUrl = `${endpoint}/original?${query}`;
  const originalSource = appEnv.apiBaseUrl + originalUrl;
  const [originalPages, setOriginalPages] = useState<{ source: Blob | string; count: number }>();
  const pageCount = originalPages?.source === originalSource ? originalPages.count : undefined;
  const reportOriginalPages = useCallback((count: number, source: Blob | string) => {
    setOriginalPages({ count, source });
  }, []);
  const resultUrl = `${endpoint}/content?${selectedQuery}`;
  const compareUrl = `${endpoint}/comparison?${selectedQuery}`;
  const [translated, setTranslated] = useState<Blob>();
  const [error, setError] = useState('');
  const watch = params.get('watch') === '1';
  const [job, setJob] = useState<{ status: string; progress: number }>();
  const ready = !watch || job?.status === 'SUCCEEDED';
  const header = !embedded && <header className="knowledge-document-header">
    <Button type="text" className="knowledge-document-back" icon={<ArrowLeftOutlined />}
      aria-label="返回知识库" title="返回知识库" onClick={() => {
        if (state?.knowledgeList) navigate(-1);
        else navigate('/knowledge/view');
      }} />
    <h1>{name}</h1>
  </header>;
  const translationSummary = !embedded && documentId && versionId && <KnowledgeTranslationSummary versionId={versionId}
    activity={pdf ? completedPages.length : job?.status}
    pdfProgress={pdf ? { ...languages, completed: completedPages.length } : undefined} />;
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
    if (!watch) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = async () => {
      try {
        const {data} = await httpClient.get<{ data: { status: string; progress: number } }>(
          `${endpoint}/jobs?${query}`, {signal: controller.signal},
        );
        if (controller.signal.aborted) return;
        setJob(data.data);
        if (['READY', 'QUEUED', 'RUNNING', 'RETRY_WAIT'].includes(data.data.status)) {
          timer = setTimeout(() => void update(), 2000);
        }
      } catch {
        if (!controller.signal.aborted) setError('暂时无法读取翻译进度');
      }
    };
    void update();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [watch, query]);

  useEffect(() => {
    if (pdf || !ready) return;
    const controller = new AbortController();
    httpClient.get<Blob>(resultUrl, {responseType: 'blob', timeout: 0, signal: controller.signal})
      .then((response) => setTranslated(response.data))
      .catch(() => {
        if (!controller.signal.aborted) setError('暂时无法读取译文');
      });
    return () => controller.abort();
  }, [pdf, ready, resultUrl]);

  if (knowledgePdf) {
    return <div className="business-page knowledge-document-view">{header}
      <KnowledgePdfTranslation key={query} documentId={documentId} versionId={versionId}
        initialLanguages={languages} initialPage={first} />
    </div>;
  }
  if (!ready) {
    return <>{header}{translationSummary}{error ? <Alert type="error" message={error} />
      : job && !['READY', 'QUEUED', 'RUNNING', 'RETRY_WAIT'].includes(job.status) ? <Alert type="error" message="翻译失败" />
      : <Spin tip={job?.status === 'RUNNING' ? `翻译中 ${job.progress}%` : '等待翻译'}><div style={{minHeight: 96}} /></Spin>}</>;
  }

  const resultType = translated?.type || '';
  const resultName = resultType.startsWith('image/') ? '译文.png'
    : transcript ? '译文.txt' : name.replace(/\.doc$/i, '.docx');
  const original = pdf ? <PdfViewer source={originalSource} sourceNodes={[]} followPage={page}
    onPageCount={reportOriginalPages}
    onPageChange={(next) => { if ((next >= first && next <= last) || completedPages.includes(next)) setPage(next); }} />
    : presentation.test(name) || /\.doc$/i.test(name)
      ? <div className="knowledge-viewer-state">此格式暂不支持预览</div>
      : <OriginalDocumentViewer fileName={transcript ? '转写.txt' : name} contentType="" load={loadOriginal} fitWidth={embedded} sourceNodes={[]} />;
  const result = pdf ? <PdfViewer source={appEnv.apiBaseUrl + resultUrl} sourceNodes={[]} followPage={singlePage ? 1 : page - first + 1}
    pageNumberOffset={(singlePage ? page : first) - 1}
    onPageChange={!singlePage && view !== 'source' ? (next) => setPage(next + first - 1) : undefined} />
    : translated ? presentation.test(name) || resultType === 'application/zip'
      ? <div className="knowledge-viewer-state">此格式暂不支持预览</div>
      : <OriginalDocumentViewer fileName={resultName} contentType={resultType} load={loadResult} fitWidth={embedded} sourceNodes={[]} />
      : error ? <Alert type="error" message={error} /> : <Spin />;
  const downloadLabel = view === 'compare' ? '下载对照' : view === 'source' ? '下载原文件' : '下载译文';
  const labels = embedded ? translationViewLabels(languages) : undefined;
  return <div className={embedded ? 'translation-embedded-reader' : 'business-page knowledge-document-view'}
    style={embedded ? undefined : { height: '100%' }}>
    {header}
    {translationSummary}
    <DocumentComparisonViewer preferOriginal originalTitle={labels?.source ?? '原文'}
      resultTitle={labels?.result ?? '译文'} resultTabLabel={labels?.result ?? '译文'}
      original={original} result={result}
      reader={{hasResult: true, view, onViewChange: setView, compact: embedded,
        context: pdf ? `PDF 第 ${page} 页${pageCount ? ` / 共 ${pageCount} 页` : ''}` : undefined,
        labels, actions:
        <div className="knowledge-translation-result-actions">
        <TranslatedPdfPages pages={completedPages} page={page} onChange={next => {
          setPage(next);
          if (view === 'source') setView('compare');
        }} />
        <Tooltip title={downloadLabel}>
          <Button type="text" icon={<DownloadOutlined />} aria-label={downloadLabel} onClick={() =>
            download(view === 'compare' ? compareUrl : view === 'source' ? originalUrl : resultUrl)} />
        </Tooltip></div>}} />
  </div>;
}
