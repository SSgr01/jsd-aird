import { CloseOutlined, FilterOutlined } from '@ant-design/icons';
import { Button, Popover } from 'antd';
import dayjs from 'dayjs';
import { isValidElement, useState, type ReactNode } from 'react';
import './list-filter-bar.css';

type FilterControlProps = {
  value?: unknown;
  options?: { value?: unknown; label?: ReactNode; options?: FilterControlProps['options'] }[];
  onChange?: (value: never) => void;
};

export interface FilterField {
  key: string;
  label: string;
  control: ReactNode;
  action?: ReactNode;
  detail?: ReactNode;
  wide?: boolean;
  advanced?: boolean;
  active?: boolean;
  displayValue?: string;
  onClear?: () => void;
}

interface ListFilterBarProps {
  search: ReactNode;
  fields: FilterField[];
  title?: string;
  activeCount?: number;
  summary?: string;
  canReset?: boolean;
  onReset?: () => void;
  actions?: ReactNode;
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

function formatValue(value: unknown): string {
  if (dayjs.isDayjs(value)) return value.format('YYYY/MM/DD');
  if (Array.isArray(value)) return value.map(formatValue).filter(Boolean).join(' - ');
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function getSelection(field: FilterField) {
  if (!isValidElement<FilterControlProps>(field.control)) return null;
  const { value, options, onChange } = field.control.props;
  const active = field.active ?? (value !== undefined && value !== null && value !== '' && value !== 'ALL' && value !== 'all'
    && (!Array.isArray(value) || value.some(Boolean)));
  if (!active) return null;
  const flatOptions = options?.flatMap(option => option.options || [option]) || [];
  const optionLabel = flatOptions.find(option => option.value === value)?.label;
  const label = field.displayValue || (typeof optionLabel === 'string' ? optionLabel : formatValue(value));
  return { key: field.key, label: `${field.label}：${label}`, clear: field.onClear || (onChange ? () => onChange(undefined as never) : undefined) };
}

export function ListFilterBar({ search, fields, title = '筛选条件', onReset, actions, className = '', open: controlledOpen, onOpenChange }: ListFilterBarProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (nextOpen: boolean) => { setInternalOpen(nextOpen); onOpenChange?.(nextOpen); };
  const selected = fields.map(getSelection).filter((item): item is NonNullable<typeof item> => item !== null);
  const clearFilters = () => {
    if (selected.every(item => item.clear)) selected.forEach(item => item.clear?.());
    else onReset?.();
  };
  const content = <div className="list-filter-popover-content">
    <strong className="list-filter-popover-title">{title}</strong>
    <div className="list-filter-popover-fields">
      {fields.map(field => <div className="list-filter-popover-field" role="group" aria-label={field.label} data-wide={field.wide || undefined} key={field.key}>
        <label>{field.label}</label><div className="list-filter-field-control">{field.control}{field.action}</div>{field.detail}
      </div>)}
    </div>
    {selected.length > 0 && <Button className="list-filter-popover-clear" type="link" size="small" onClick={clearFilters}>清除筛选</Button>}
  </div>;

  return <div className={`list-filter-bar ${className}`}>
    <div className="list-filter-toolbar">
      <div className="list-filter-search">{search}</div>
      {fields.length > 0 && <Popover content={content} trigger="click" placement="bottomLeft" open={open} onOpenChange={setOpen} rootClassName="list-filter-popover" arrow={false} fresh>
        <Button className="list-filter-toggle" icon={<FilterOutlined />} aria-label="筛选" aria-expanded={open}>
          筛选{selected.length > 0 && <span className="list-filter-count">{selected.length}</span>}
        </Button>
      </Popover>}
      {actions && <div className="list-filter-actions">{actions}</div>}
    </div>
    {selected.length > 0 && <div className="list-filter-selected">
      <span className="list-filter-selected-title">已筛选</span>
      {selected.map(item => <span className="list-filter-chip" key={item.key}>
        <span>{item.label}</span>
        {item.clear && <button type="button" aria-label={`移除${item.label}`} onClick={item.clear}><CloseOutlined /></button>}
      </span>)}
      <Button type="link" size="small" onClick={clearFilters}>清除筛选</Button>
    </div>}
  </div>;
}
