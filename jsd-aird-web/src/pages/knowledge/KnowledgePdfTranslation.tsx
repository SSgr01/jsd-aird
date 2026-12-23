import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, InputNumber, Modal, Select, Space, Spin, Tooltip } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { DocumentComparisonViewer, type DocumentReadingView } from '@/components/knowledge-document/DocumentComparisonViewer';
import { PdfViewer } from '@/components/knowledge-document/OriginalDocumentViewer';
import { appEnv } from '@/app/config/env';
import { triggerNativeDownload } from '@/services/files/file-api';
import { defaultLanguages, pdfTranslationApi, type PageRange, type TranslationBatch } from '@/services/knowledge/pdf-translation-api';
import { KnowledgeTranslationActions, TranslationLanguageField, TranslationOptions, languageName, translationViewLabels } from './KnowledgeTranslationToolbar';
import { TranslatedPdfPages, useTranslatedPdfPages } from './TranslatedPdfPages';
import { KnowledgeTranslationSummary } from './KnowledgeTranslationStates';
const ready = (batch?: TranslationBatch | null) => Boolean(batch && !batch.processing &&
  !batch.failedPages && batch.translatedPages === batch.lastPage - batch.firstPage + 1);

export function KnowledgePdfTranslation({ documentId, versionId, initialLanguages = defaultLanguages, initialPage = 1 }: {
  documentId: string; versionId: string; initialLanguages?: typeof defaultLanguages; initialPage?: number;
}) {
  const [languages, setLanguages] = useState(initialLanguages);
  const [draft, setDraft] = useState(defaultLanguages);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [scope, setScope] = useState('all');
  const [first, setFirst] = useState<number | null>(1);
  const [last, setLast] = useState<number | null>(1);
  const [view, setView] = useState<DocumentReadingView>('compare');
  const [page, setPage] = useState(initialPage);
  const [pageCount, setPageCount] = useState<number>();
  const [batch, setBatch] = useState<TranslationBatch | null>();
  const [pageStatus, setPageStatus] = useState<{ key: string; status: string }>();
  const [submitting, setSubmitting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [files, setFiles] = useState<Record<string, Blob>>({});
  const api = useMemo(() => pdfTranslationApi(documentId, versionId, languages), [documentId, versionId, languages]);
  const completedPages = useTranslatedPdfPages(api, refresh);
  const statusKey = `${languages.sourceLanguage}:${languages.targetLanguage}:${page}`;
  const status = pageStatus?.key === statusKey ? pageStatus.status : undefined;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const [result, current] = await Promise.all([api.batch(controller.signal), api.page(page, controller.signal)]);
        if (controller.signal.aborted) return;
        setBatch(result);
        setPageStatus({ key: statusKey, status: current.status });
        setError('');
        if (result?.processing || ['QUEUED', 'TRANSLATING'].includes(current.status)) timer = setTimeout(poll, 2000);
      } catch {
        if (!controller.signal.aborted) setError('翻译状态暂时无法读取');
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, page, refresh, statusKey]);

  const complete = ready(batch);
  const inRange = Boolean(batch && page >= batch.firstPage && page <= batch.lastPage);
  const whole = complete && inRange;
  const available = whole || status === 'TRANSLATED' || (!status && completedPages.includes(page));
  const contentPage = whole ? 'batch' : page;
  const fileKey = available ? `${languages.sourceLanguage}:${languages.targetLanguage}:${whole ? batch?.id : page}:${batch?.processing ? 'pending' : 'ready'}` : '';
  const file = files[fileKey];
  const firstTranslatedPage = whole ? batch!.firstPage : page;
  const readingTranslation = view !== 'source';
  useEffect(() => {
    if (!fileKey || file || !readingTranslation) return;
    const controller = new AbortController();
    setPdfError('');
    api.content(contentPage, controller.signal).then(blob => {
      if (!controller.signal.aborted) setFiles(previous => Object.fromEntries([...Object.entries(previous), [fileKey, blob]].slice(-4)));
    }).catch(() => {
      if (!controller.signal.aborted) setPdfError('译文 PDF 暂时无法读取');
    });
    return () => controller.abort();
  }, [api, contentPage, file, fileKey, readingTranslation, refresh]);

  function regenerate(range?: PageRange) {
    Modal.confirm({
      title: range ? `重新翻译第 ${range.firstPage} 页` : '重新翻译整篇',
      content: '将重新生成所选范围内的译文，已翻译的页面也会重新处理。',
      okText: '确认重新翻译', cancelText: '取消',
      onOk: () => submit(languages, range, undefined, true, true),
    });
  }

  async function submit(pair = languages, range?: PageRange, single?: number, confirmed = false, force = false) {
    setSubmitting(true);
    setError('');
    setOptionsOpen(false);
    try {
      const selectedApi = pdfTranslationApi(documentId, versionId, pair);
      if (single) {
        await selectedApi.submitPage(single);
      } else {
        const result = await selectedApi.submitBatch(range, confirmed, force);
        if (result.confirmation) {
          const { totalPages, cachedPages } = result.confirmation;
          Modal.confirm({
            title: '翻译整篇',
            content: `共 ${totalPages} 页，已有 ${cachedPages} 页译文。确认提交剩余页面？`,
            okText: '翻译整篇',
            cancelText: '取消',
            onOk: () => submit(pair, range, single, true),
          });
          return;
        }
        if (force) { setFiles({}); setPageStatus(undefined); }
        setBatch(result.batch);
      }
      if (languages.sourceLanguage !== pair.sourceLanguage || languages.targetLanguage !== pair.targetLanguage) {
        setPageStatus(undefined);
        setLanguages(pair);
      }
      setRefresh(value => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '提交翻译失败');
    } finally {
      setSubmitting(false);
    }
  }

  function download() {
    if (!file) return;
    if (view === 'compare') {
      triggerNativeDownload(appEnv.apiBaseUrl + api.comparison(contentPage, whole ? batch?.id : undefined));
      return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = whole ? '译文.pdf' : `第 ${page} 页译文.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const compare = view === 'compare' && Boolean(file);
  const downloadLabel = view === 'compare' ? '下载对照' : '下载译文';
  const showOriginal = view !== 'result' || !available;
  const actions = <KnowledgeTranslationActions
      navigation={<TranslatedPdfPages pages={completedPages} page={page} onChange={next => {
        setPage(next);
        if (view === 'source') setView('compare');
      }} />}
      action={batch?.processing ? <span className="knowledge-translation-meter">
          <span aria-hidden="true">{batch.translatedPages} / {batch.lastPage - batch.firstPage + 1}</span>
          <progress aria-label="翻译进度" value={batch.translatedPages} max={batch.lastPage - batch.firstPage + 1} />
        </span> : status === 'QUEUED' || status === 'TRANSLATING' ?
          <span className="knowledge-translation-meter" role="status">{status === 'QUEUED' ? '本页排队中…' : '本页翻译中…'}</span> :
          <Button size="small" type="text" className="knowledge-translation-submit"
          aria-busy={submitting} disabled={submitting || !status || status === 'UNAVAILABLE'}
          onClick={() => void submit()}>{submitting ? '提交中…' : '翻译整篇'}</Button>}
      options={<TranslationOptions open={optionsOpen} disabled={!status || status === 'UNAVAILABLE'} onOpenChange={open => {
          if (open) { setDraft(languages); setFirst(page); setLast(page); }
          setOptionsOpen(open);
        }}>
          <TranslationLanguageField label="源语言" value={draft.sourceLanguage} onChange={sourceLanguage => setDraft({ ...draft, sourceLanguage })} />
          <TranslationLanguageField label="目标语言" value={draft.targetLanguage} onChange={targetLanguage => setDraft({ ...draft, targetLanguage })} />
          <label>范围<Select variant="filled" classNames={{ popup: { root: 'knowledge-translation-dropdown' } }} aria-label="翻译范围" value={scope} onChange={setScope} options={[
            { value: 'all', label: '整篇文献' }, { value: 'page', label: '当前页' }, { value: 'range', label: '页码范围' },
          ]} /></label>
          {scope === 'range' && <Space><InputNumber aria-label="起始页" min={1} precision={0} value={first} onChange={setFirst} /><InputNumber aria-label="结束页" min={first ?? 1} precision={0} value={last} onChange={setLast} /></Space>}
          <Button type="primary" loading={submitting} disabled={draft.sourceLanguage === draft.targetLanguage ||
            (scope === 'range' && (!first || !last || first > last))}
            onClick={() => void submit(draft, scope === 'range' && first && last ? { firstPage: first, lastPage: last } : undefined, scope === 'page' ? page : undefined)}>提交翻译</Button>
        </TranslationOptions>}
      download={<Tooltip title={downloadLabel}><Button size="small" type="text" icon={<DownloadOutlined />} aria-label={downloadLabel} disabled={!file} onClick={download} /></Tooltip>} />;
  return <section className="knowledge-translation-view" aria-label="PDF 翻译">
    {!batch?.processing && status === 'TRANSLATED' && <Space size={4}>
      <Button size="small" type="link" disabled={submitting} onClick={() => regenerate({ firstPage: page, lastPage: page })}>重新翻译本页</Button>
      <Button size="small" type="link" disabled={submitting} onClick={() => regenerate()}>重新翻译整篇</Button>
    </Space>}
    <KnowledgeTranslationSummary versionId={versionId}
      activity={`${refresh}:${batch?.translatedPages ?? ''}:${batch?.failedPages ?? ''}:${batch?.processing ?? ''}:${completedPages.length}`}
      pdfProgress={{ ...languages, completed: completedPages.length }} />
    {batch && !batch.processing && batch.failedPages > 0 && <div className="knowledge-translation-status" role="status">
      {batch.failedPages} 页失败
      <Button type="link" size="small" aria-label="重试失败页" loading={submitting} onClick={() => void submit(languages, { firstPage: batch.firstPage, lastPage: batch.lastPage })}>重试</Button>
    </div>}
    {status === 'UNAVAILABLE' && <Alert type="info" message="此版本暂不支持翻译" />}
    {status === 'FAILED' && <Button type="link" loading={submitting} onClick={() => void submit(languages, undefined, page)}>重试本页</Button>}
    {error && <Alert type="error" message={error} action={<Button onClick={() => setRefresh(value => value + 1)}>重试</Button>} />}
    <DocumentComparisonViewer preferOriginal originalTitle="原文" resultTabLabel="译文"
      resultTitle={languageName(languages.targetLanguage)}
      reader={{ hasResult: available, view, onViewChange: setView, labels: translationViewLabels(languages),
        context: `PDF 第 ${page} 页${pageCount ? ` / 共 ${pageCount} 页` : ''}`, actions }}
      original={<PdfViewer source={appEnv.apiBaseUrl + api.original} sourceNodes={[]} followPage={page}
          onPageCount={setPageCount}
          onPageChange={showOriginal ? next => {
            if (!compare || !whole || (batch && next >= batch.firstPage && next <= batch.lastPage)) setPage(next);
          } : undefined} />}
      result={file ? <PdfViewer source={file} sourceNodes={[]} followPage={page - firstTranslatedPage + 1}
          pageNumberOffset={firstTranslatedPage - 1}
          onPageChange={whole && readingTranslation ? next => setPage(next + firstTranslatedPage - 1) : undefined} />
        : <div className="knowledge-viewer-state">{pdfError
          ? <Alert type="error" message={pdfError} action={<Button onClick={() => setRefresh(value => value + 1)}>重试</Button>} />
          : <Spin />}</div>} />
  </section>;
}
