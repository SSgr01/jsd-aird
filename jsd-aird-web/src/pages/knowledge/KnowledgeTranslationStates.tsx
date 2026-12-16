import { ClockCircleOutlined, ExclamationCircleOutlined, TranslationOutlined } from '@ant-design/icons';
import { Popover } from 'antd';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

import { knowledgeApi, type KnowledgeTranslationState } from '@/services/knowledge';
import { useBusinessQuery } from '@/services/query/use-business-query';
import type { Languages } from '@/services/knowledge/pdf-translation-api';
import { languageName, translationViewLabels } from './KnowledgeTranslationToolbar';
import { translationQuery } from './multi-file-translation.mjs';
import './KnowledgeTranslationStates.css';

export function KnowledgeTranslationStates({ documentId, name, states, onRetry }: {
  documentId?: string;
  name?: string;
  states?: KnowledgeTranslationState[];
  onRetry?: (state: KnowledgeTranslationState) => void;
}) {
  if (!states?.length) return null;

  const entries = states.map((state) => {
    const { versionId, pdf, batchId, firstPage, lastPage, sourceLanguage, targetLanguage, status, progress } = state;
    const range = firstPage && lastPage ? firstPage === lastPage ? `${firstPage}` : `${firstPage}–${lastPage}` : '';
    const pages = range ? ` · ${range}` : '';
    const pageName = range ? ` · 第 ${range} 页` : '';
    const language = languageName(targetLanguage);
    const code = translationViewLabels({ sourceLanguage, targetLanguage }).result;
    const key = batchId ?? `${sourceLanguage}:${targetLanguage}:${firstPage ?? ''}`;
    if (status === 'SUCCEEDED') {
      const title = `${language}译文${pageName}`;
      const content = <><TranslationOutlined aria-hidden="true" />{code}{pages}</>;
      if (!documentId) return <span key={key} className="knowledge-translation-chip knowledge-translation-chip--ready" title={title}>{content}</span>;
      const query = translationQuery({ documentId, name, versionId, pdf, batchId, firstPage, lastPage, sourceLanguage, targetLanguage });
      return <Link key={key} className="knowledge-translation-chip knowledge-translation-chip--ready"
        to={`/knowledge/translation-result?${query}`} state={{ knowledgeList: true }} title={title} aria-label={title}>
        {content}
      </Link>;
    }
    if (status === 'FAILED' || status === 'CANCELLED') {
      const label = status === 'FAILED' ? '失败' : '已取消';
      const title = `${language}翻译${label}${pageName}`;
      const content = <><ExclamationCircleOutlined aria-hidden="true" />{code} · {label}{pages}</>;
      if (!onRetry) return <span key={key} className="knowledge-translation-chip knowledge-translation-chip--failed" title={title}>{content}</span>;
      return <button key={key} type="button" className="knowledge-translation-chip knowledge-translation-chip--failed"
        title={`${title} · 点击重试`} aria-label={`${title} · 点击重试`} onClick={() => onRetry(state)}>
        {content}
      </button>;
    }
    const label = status === 'RUNNING' ? `${progress}%` : status === 'RETRY_WAIT' ? '待重试' : '排队';
    const title = `${language}翻译${status === 'RUNNING' ? '中 ' : ' · '}${label}${pageName}`;
    return <span key={key} className="knowledge-translation-chip knowledge-translation-chip--pending" title={title}>
      <ClockCircleOutlined aria-hidden="true" />{code} · {label}{pages}
    </span>;
  });
  return <span className="knowledge-translation-chips">
    {entries[0]}
    {entries.length > 1 && <Popover trigger="click" placement="bottomRight"
      content={<div className="knowledge-translation-chip-list">{entries.slice(1)}</div>}>
      <button type="button" className="knowledge-translation-chip knowledge-translation-chip--more"
        aria-label={`查看另外 ${entries.length - 1} 条翻译记录`}>+{entries.length - 1}</button>
    </Popover>}
  </span>;
}

export function KnowledgeTranslationSummary({ versionId, activity, pdfProgress }: {
  versionId: string;
  activity?: string | number;
  pdfProgress?: Languages & { completed: number };
}) {
  const versionIds = [versionId];
  const { data: states, refetch } = useBusinessQuery('knowledge', { kind: 'translation-states', versionIds },
    signal => knowledgeApi.translationStates(versionIds, signal));
  const previousActivity = useRef(activity);
  useEffect(() => {
    if (previousActivity.current === activity) return;
    previousActivity.current = activity;
    void refetch({ cancelRefetch: false });
  }, [activity, refetch]);

  if (!states?.length && !pdfProgress?.completed) return null;
  return <section className="knowledge-translation-summary" aria-label="翻译记录">
    <KnowledgeTranslationStates states={states} />
    {pdfProgress && <span className="knowledge-translation-summary-count" aria-live="polite">
      {languageName(pdfProgress.sourceLanguage)} → {languageName(pdfProgress.targetLanguage)} · 已完成 {pdfProgress.completed} 页
    </span>}
  </section>;
}
