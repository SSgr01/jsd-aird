import { Alert, Button, Table, Tag, Typography } from 'antd';
import type { PaginationProps } from 'antd';
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { ContentLoading } from '@/components/loading/ContentLoading';
import { ListEmptyState } from '@/components/list-controls/ListEmptyState';
import { listTablePagination } from '@/components/list-controls/list-pagination-config';
import './catalog-list-panel.css';

interface CatalogListPanelProps {
  title: string;
  showSummary?: boolean;
  count?: number;
  countLabel?: string;
  filters?: ReactNode;
  actions?: ReactNode;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  feedback?: ReactNode;
  empty?: ReactNode;
  children: ReactNode;
}

export function CatalogListPanel({ title, showSummary = true, count, countLabel = '条', filters, actions, loading, error, onRetry, feedback, empty, children }: CatalogListPanelProps) {
  const content = isValidElement<{ pagination?: PaginationProps | false }>(children) && children.type === Table && children.props.pagination
    ? cloneElement(children, { pagination: { ...children.props.pagination, ...listTablePagination } })
    : children;
  return (
    <section className="catalog-list-panel" aria-label={title}>
      <div className="catalog-list-heading">
        {showSummary && <div><Typography.Title level={3}>{title}</Typography.Title>{typeof count === 'number' && <Tag className="catalog-list-count">共 {count} {countLabel}</Tag>}</div>}
        <div className="catalog-list-filters">{filters}</div>
      </div>
      {actions && <div className="catalog-list-actions">{actions}</div>}
      {feedback}
      {loading ? (
        <div className="catalog-list-state catalog-list-loading" role="status" aria-label="正在加载列表">
          <ContentLoading label="正在加载列表…" />
        </div>
      ) : error ? (
        <div className="catalog-list-state">
          <Alert
            type="error"
            showIcon
            message="资料列表加载失败"
            description={error}
            action={onRetry ? <Button size="small" onClick={onRetry}>重新加载</Button> : undefined}
          />
        </div>
      ) : content || <div className="catalog-list-state">{empty || <ListEmptyState description="暂无符合条件的记录" />}</div>}
    </section>
  );
}
