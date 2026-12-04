import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Progress, Spin, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { OriginalDocumentViewer } from '@/components/knowledge-document';
import { appEnv } from '@/app/config/env';
import { fetchFilePreviewBlob, triggerNativeDownload } from '@/services/files/file-api';
import { httpClient } from '@/services/http/client';
import { knowledgeApi, type KnowledgeVersion } from '@/services/knowledge';
import { defaultLanguages } from '@/services/knowledge/pdf-translation-api';
import type { ApiResponse } from '@/types/api';

import { KnowledgeTranslationToolbar, TranslationLanguageField, TranslationOptions, languageName, type TranslationMode } from './KnowledgeTranslationToolbar';

type TranslationState = { status: string; progress: number };
export function KnowledgeFileTranslation({ documentId, version }: { documentId: string; version: KnowledgeVersion }) {
  const [languages, setLanguages] = useState(defaultLanguages);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [mode, setMode] = useState<TranslationMode>('原文');
  const [state, setState] = useState<TranslationState>();
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [files, setFiles] = useState<Record<string, Blob>>({});
  const path = `/api/v1/knowledge/documents/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(version.id)}/file-translation`;
  const params = useMemo(() => new URLSearchParams(languages).toString(), [languages]);
  const content = `${path}/content?${params}`;
  const file = state?.status === 'SUCCEEDED' ? files[params] : undefined;
  const audio = /\.(wav|mp3|m4a|aac|flac|ogg|opus)$/i.test(version.originalName);
  const processing = state?.status === 'READY' || state?.status === 'RUNNING';
  const loadOriginal = useCallback(async () => {
    if (audio) {
      const { data } = await httpClient.get<ApiResponse<string>>(`${path}/transcript`);
      return new Blob([data.data], { type: 'text/plain' });
    }
    return /\.doc$/i.test(version.originalName)
      ? fetchFilePreviewBlob(version.fileObjectId)
      : knowledgeApi.contentBlob(documentId, version.id);
  }, [audio, path, documentId, version.fileObjectId, version.id, version.originalName]);
  const loadTranslation = useCallback(() => file ? Promise.resolve(file) : Promise.reject(new Error('译文尚未就绪')), [file]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await httpClient.get<ApiResponse<TranslationState>>(`${path}/status`, { params: languages, signal: controller.signal });
        if (controller.signal.aborted) return;
        setState(result.data.data);
        setError('');
        if (['READY', 'RUNNING'].includes(result.data.data.status)) timer = setTimeout(poll, 2000);
      } catch (reason) {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '翻译状态暂时无法读取');
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, languages, refresh]);

  useEffect(() => {
    if (state?.status !== 'SUCCEEDED' || file || mode === '原文') return;
    const controller = new AbortController();
    httpClient.get<Blob>(content, { responseType: 'blob', signal: controller.signal, timeout: 0 })
      .then(response => {
        if (!controller.signal.aborted) {
          setFiles(previous => Object.fromEntries([...Object.entries(previous), [params, response.data]].slice(-2)));
        }
      }).catch(() => {
        if (!controller.signal.aborted) setError('译文加载失败');
      });
    return () => controller.abort();
  }, [content, file, mode, params, refresh, state?.status]);

  async function submit() {
    setSubmitting(true);
    setError('');
    try {
      const response = await httpClient.post<ApiResponse<TranslationState>>(`${path}/status`, null, { params: languages });
      setState(response.data.data);
      setRefresh(value => value + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '提交翻译失败');
    } finally {
      setSubmitting(false);
    }
  }

  const ready = state?.status === 'SUCCEEDED';
  const originalOnly = mode === '原文' || !ready;
  const translatedExtension = audio ? 'txt' : /\.doc$/i.test(version.originalName) ? 'docx'
    : /\.ppt$/i.test(version.originalName) ? 'pptx' : version.originalName.split('.').at(-1);
  const original = <OriginalDocumentViewer fileName={audio ? '转写.txt' : version.originalName}
    contentType={audio ? 'text/plain' : version.contentType}
    load={loadOriginal} sourceNodes={[]} />;
  const download = () => triggerNativeDownload(appEnv.apiBaseUrl + content);
  const downloadComparison = mode === '对照';
  const downloadLabel = downloadComparison ? '下载对照' : '下载译文';
  const downloadSelected = () => downloadComparison
    ? triggerNativeDownload(appEnv.apiBaseUrl + `${path}/comparison?${params}`)
    : download();
  const translated = file ? file.type === 'application/zip' || /\.pptx?$/i.test(version.originalName)
    ? <div className="knowledge-viewer-state"><Button icon={<DownloadOutlined />} onClick={download}>下载译文</Button></div>
    : <OriginalDocumentViewer fileName={`译文.${translatedExtension}`} contentType={file.type}
        load={loadTranslation} sourceNodes={[]} />
    : <div className="knowledge-viewer-state"><Spin /></div>;

  return <section className="knowledge-pdf-translation" aria-label="文件翻译">
    <KnowledgeTranslationToolbar
      leading={<span className="knowledge-translation-version">{languageName(languages.sourceLanguage)} → {languageName(languages.targetLanguage)}</span>}
      languages={languages} mode={mode} onModeChange={setMode} translated={ready}
      action={processing ? <Progress percent={state.progress} size="small" style={{ width: 100 }} />
        : <Button size="small" type="text" className="knowledge-translation-submit" aria-busy={submitting}
          disabled={ready || submitting || !state || state.status === 'UNAVAILABLE' || languages.sourceLanguage === languages.targetLanguage}
          title={ready ? '当前语言已有译文' : undefined}
          onClick={() => void submit()}>{submitting ? '提交中…' : state?.status === 'FAILED' ? '重试' : '翻译整篇'}</Button>}
      options={<TranslationOptions open={optionsOpen} onOpenChange={setOptionsOpen} disabled={submitting}>
        {(['sourceLanguage', 'targetLanguage'] as const).map(key =>
          <TranslationLanguageField key={key} label={key === 'sourceLanguage' ? '源语言' : '目标语言'} value={languages[key]}
              onChange={value => { setState(undefined); setLanguages(previous => ({ ...previous, [key]: value })); }} />
        )}
      </TranslationOptions>}
      download={ready && <Tooltip title={downloadLabel}><Button size="small" type="text" icon={<DownloadOutlined />}
        aria-label={downloadLabel} onClick={downloadSelected} /></Tooltip>} />
    {state?.status === 'UNAVAILABLE' && <Alert type="info" message="文件翻译服务尚未配置" />}
    {state?.status === 'FAILED' && <Alert type="error" message="译文生成失败" />}
    {error && <Alert type="error" message={error} action={<Button onClick={() => setRefresh(value => value + 1)}>重试</Button>} />}
    <div className="knowledge-translation-panes" data-compare={!originalOnly && mode === '对照'}>
      {(originalOnly || mode === '对照') && <div className="knowledge-translation-pane">{original}</div>}
      {!originalOnly && <div className="knowledge-translation-pane">{translated}</div>}
    </div>
  </section>;
}
