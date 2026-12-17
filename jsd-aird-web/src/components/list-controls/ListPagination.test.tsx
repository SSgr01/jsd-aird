import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ListPagination } from './ListPagination';

describe('ListPagination', () => {
  it('shows the customer-list count, page sizes and jump control', () => {
    render(<ListPagination current={2} pageSize={10} total={53} selectedCount={3} onChange={vi.fn()} />);
    expect(screen.getByText('共 53 条记录 · 已选 3 项')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /跳\s*转/ })).toBeInTheDocument();
    expect(screen.getByText('10 / page')).toBeInTheDocument();
  });
});
