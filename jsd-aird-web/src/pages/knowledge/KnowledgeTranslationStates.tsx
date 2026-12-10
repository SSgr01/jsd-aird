import { ClockCircleOutlined, ExclamationCircleOutlined, TranslationOutlined } from '@ant-design/icons';
import { Popover } from 'antd';
import { Link } from 'react-router-dom';

import type { KnowledgeTranslationState } from '@/services/knowledge';
import { languageName, translationViewLabels } from './KnowledgeTranslationToolbar';
import { translationQuery } from './multi-file-translation.mjs';
import './KnowledgeTranslationStates.css';

export function KnowledgeTranslationStates({ documentId, name, states, onRetry }: {
  documentId: string;
  name: string;
  states?: KnowledgeTranslationState[];
  onRetry: (state: KnowledgeTranslationState) => void;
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
      const query = translationQuery({ documentId, name, versionId, pdf, batchId, firstPage, lastPage, sourceLanguage, targetLanguage });
      const title = `${language}译文${pageName}`;
      return <Link key={key} className="knowledge-translation-chip knowledge-translation-chip--ready"
        to={`/knowledge/translation-result?${query}`} title={title} aria-label={title}>
        <TranslationOutlined aria-hidden="true" />{code}{pages}
      </Link>;
    }
    if (status === 'FAILED' || status === 'CANCELLED') {
      const label = status === 'FAILED' ? '失败' : '已取消';
      const title = `${language}翻译${label}${pageName} · 点击重试`;
      return <button key={key} type="button" className="knowledge-translation-chip knowledge-translation-chip--failed"
        title={title} aria-label={title} onClick={() => onRetry(state)}>
        <ExclamationCircleOutlined aria-hidden="true" />{code} · {label}{pages}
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
