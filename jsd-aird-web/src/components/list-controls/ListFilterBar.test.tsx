import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Select } from 'antd';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ListFilterBar } from './ListFilterBar';

function FilterExample() {
  const [industry, setIndustry] = useState<string>();
  const [level, setLevel] = useState<string>();
  return <ListFilterBar title="筛选客户" search={<input aria-label="搜索客户" />} fields={[
    { key: 'industry', label: '所属行业', control: <Select value={industry} onChange={setIndustry} options={[{ value: 'chemistry', label: '化工材料' }]} /> },
    { key: 'level', label: '客户等级', control: <Select value={level} onChange={setLevel} options={[{ value: 'major', label: '重点客户' }]} /> },
  ]} />;
}

describe('ListFilterBar', () => {
  it('shows selected conditions and clears them independently', async () => {
    render(<FilterExample />);
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    expect(await screen.findByText('筛选客户')).toBeInTheDocument();

    const selects = screen.getAllByRole('combobox');
    fireEvent.mouseDown(selects[0]!);
    fireEvent.click(await screen.findByText('化工材料'));
    fireEvent.mouseDown(selects[1]!);
    fireEvent.click(await screen.findByText('重点客户'));

    expect(screen.getByText('所属行业：化工材料')).toBeInTheDocument();
    expect(screen.getByText('客户等级：重点客户')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '移除所属行业：化工材料' }));
    await waitFor(() => expect(screen.queryByText('所属行业：化工材料')).not.toBeInTheDocument());
    expect(screen.getByText('客户等级：重点客户')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '清除筛选' })[0]!);
    await waitFor(() => expect(screen.queryByText('客户等级：重点客户')).not.toBeInTheDocument());
  });
});
