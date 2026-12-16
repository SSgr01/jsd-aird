import { Button } from 'antd';
import type { PaginationProps } from 'antd';
import './list-pagination.css';

export const LIST_PAGE_SIZE_OPTIONS = [10, 20, 30, 50];

export const listTablePagination = {
  showSizeChanger: true,
  showQuickJumper: { goButton: <Button size="small">跳转</Button> },
  pageSizeOptions: LIST_PAGE_SIZE_OPTIONS,
  showTotal: (total: number) => `共 ${total} 条记录`,
  className: 'jsd-list-table-pagination',
} satisfies Partial<PaginationProps>;
