import { Pagination } from 'antd';
import type { PaginationProps } from 'antd';
import { listTablePagination } from './list-pagination-config';

type ListPaginationProps = Pick<PaginationProps, 'current' | 'pageSize' | 'total' | 'onChange'> & {
  selectedCount?: number;
  className?: string;
};

export function ListPagination({ current, pageSize, total = 0, onChange, selectedCount = 0, className = '' }: ListPaginationProps) {
  return <div className={`jsd-list-pagination ${className}`}>
    <div className="jsd-list-pagination-content">
      <span>共 {total} 条记录{selectedCount > 0 && ` · 已选 ${selectedCount} 项`}</span>
      <Pagination
        current={current}
        pageSize={pageSize}
        total={total}
        onChange={onChange}
        {...listTablePagination}
        showTotal={undefined}
        className="jsd-list-pagination-control"
      />
    </div>
  </div>;
}
