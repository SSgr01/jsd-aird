import { CloseOutlined, FilterOutlined } from '@ant-design/icons';
import { Button, Popover } from 'antd';
import { useState, type ReactNode } from 'react';

export type InventoryFilterSelection = { label: string; value: string; onClear: () => void };

export function InventoryFilterPopover({ fields, actions, selections = [], onClearAll }: {
  fields: { label: string; control: ReactNode }[];
  actions?: ReactNode;
  selections?: InventoryFilterSelection[];
  onClearAll?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return <><Popover
    trigger="click"
    placement="bottomLeft"
    open={open}
    onOpenChange={setOpen}
    arrow={false}
    rootClassName="inventory-filter-popover"
    content={<div className="inventory-filter-popover-content">
      {fields.map(({ label, control }) => <label className="inventory-filter-field" key={label}>
        <span>{label}</span>{control}
      </label>)}
      {actions && <div className="inventory-filter-popover-actions">{actions}</div>}
    </div>}
  >
    <Button icon={<FilterOutlined />} aria-label="筛选" aria-expanded={open}>筛选{selections.length > 0 ? ` ${selections.length}` : ''}</Button>
  </Popover>
  {selections.length > 0 && <div className="inventory-filter-selected">
    <span>已筛选</span>
    {selections.map(selection => <span className="inventory-filter-chip" key={selection.label}>
      {selection.label}：{selection.value}
      <button type="button" aria-label={`移除${selection.label}`} onClick={selection.onClear}><CloseOutlined /></button>
    </span>)}
    {onClearAll && <Button type="link" size="small" onClick={onClearAll}>清除筛选</Button>}
  </div>}
  </>;
}
