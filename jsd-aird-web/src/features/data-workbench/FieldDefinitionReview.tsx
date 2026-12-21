import { Button } from 'antd';
import { useId, useState } from 'react';

import type { FieldDefinitionReviewItem } from './field-definition-review';

export function WorkbookIssueRow({ title, description, location, action }: {
  title: string;
  description?: string;
  location?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return <article className="data-field-definition-review-row workbook-issue-row">
    <div className="data-field-definition-review-identity">
      <strong title={title}>{title}</strong>
      {description && <span className="workbook-issue-description">{description}</span>}
    </div>
    <div className="workbook-issue-location">{location}</div>
    {action && <div className="workbook-issue-action">{action}</div>}
  </article>;
}

export function FieldDefinitionReview({
  items,
  readings = [],
  reviewTitle,
  tone = 'warning',
  busy,
  onEdit,
  onConfirm,
  onConfirmAll,
}: {
  items: FieldDefinitionReviewItem[];
  readings?: React.ReactNode[];
  reviewTitle?: string;
  tone?: 'error' | 'warning' | 'info';
  busy?: boolean;
  onEdit?: (item: FieldDefinitionReviewItem) => void;
  onConfirm?: (item: FieldDefinitionReviewItem) => Promise<void>;
  onConfirmAll?: (items: FieldDefinitionReviewItem[]) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState<string>();
  const [expanded, setExpanded] = useState(true);
  const listId = useId();
  if (!items.length && !readings.length) return null;
  return (
    <section className="data-field-definition-review" data-tone={tone}
      aria-label={reviewTitle ?? (readings.length ? '字段确认' : '待确认字段定义')}>
      <header className="data-field-definition-review-head">
        <strong>{reviewTitle ?? (readings.length ? `字段确认（${items.length + readings.length} 项）` : `${items.length} 个新增字段需要确认`)}</strong>
        {!readings.length && <span>字段值已通过。请核对类型和单位，有误可直接修改。</span>}
        <Button
          type="text"
          size="small"
          style={{ marginLeft: 'auto' }}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? '收起' : '展开'}
        </Button>
        {!!items.length && !readings.length && <Button
          type="primary"
          size="small"
          loading={confirming === 'all'}
          disabled={busy || Boolean(confirming) || !onConfirmAll}
          onClick={() => {
            setConfirming('all');
            void onConfirmAll?.(items).catch(() => undefined).finally(() => setConfirming(undefined));
          }}
        >
          全部确认无误
        </Button>}
      </header>
      <div id={listId} className="data-field-definition-review-list" hidden={!expanded}>
        {items.map((item) => (
          <article className="data-field-definition-review-row" key={item.fieldId}>
            <div className="data-field-definition-review-identity">
              <strong>{item.name}</strong>
              <span>{[item.sheetName, item.address].filter(Boolean).join(' · ') || '本次记录'}</span>
            </div>
            <div className="data-field-definition-review-facts">
              <span><small>类型</small>{fieldTypeLabel(item.valueType)}</span>
              <span><small>单位</small>{item.unit?.trim() || '无单位'}</span>
            </div>
            <div className="data-field-definition-review-actions">
              <Button type="text" size="small" disabled={busy || Boolean(confirming)} onClick={() => onEdit?.(item)}>
                修改
              </Button>
              <Button
                type="primary"
                size="small"
                loading={confirming === item.fieldId}
                disabled={busy || Boolean(confirming) || !onConfirm}
                onClick={() => {
                  setConfirming(item.fieldId);
                  void onConfirm?.(item).catch(() => undefined).finally(() => setConfirming(undefined));
                }}
              >
                确认无误
              </Button>
            </div>
          </article>
        ))}
        {readings}
      </div>
    </section>
  );
}

function fieldTypeLabel(valueType: string) {
  const labels: Record<string, string> = {
    string: '文本', text: '文本', number: '数值', decimal: '数值', integer: '整数',
    boolean: '是/否', date: '日期', datetime: '日期时间',
    time: '时间', duration: '时长', grade: '等级',
  };
  return labels[valueType.toLowerCase()] ?? valueType;
}
