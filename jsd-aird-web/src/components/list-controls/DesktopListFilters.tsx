import { Button, DatePicker } from 'antd';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { ListFilterBar } from './ListFilterBar';

type ControlProps = {
  children?: ReactNode;
  value?: unknown;
  placeholder?: ReactNode;
  'aria-label'?: string;
  onClick?: () => void;
};

export function DesktopListFilters({ children, labels = [], title, fieldActions, fieldDetails, open, onOpenChange }: {
  children: ReactElement<{ children?: ReactNode }>;
  title?: string;
  responsive?: boolean;
  labels?: string[];
  fieldActions?: Record<number, ReactNode>;
  fieldDetails?: Record<number, ReactNode>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  advancedAfter?: number;
  activeCount?: number;
  summary?: string;
}) {
  const controls = Children.toArray(children.props.children).filter(isValidElement) as ReactElement<ControlProps>[];
  const search = controls[0];
  const buttons = controls.slice(1).filter(control => control.type === Button);
  const reset = buttons.find(control => typeof control.props.children === 'string' && /重置|清除筛选/.test(control.props.children));
  const actions = buttons.filter(control => control !== reset);
  const fields = controls.slice(1).filter(control => control.type !== Button);

  return <ListFilterBar className="desktop-list-filters responsive-list-filters" title={title} open={open} onOpenChange={onOpenChange} search={search} fields={fields.map((control, index) => ({
    key: control.key?.toString() || String(index),
    label: labels[index] || control.props['aria-label'] || (typeof control.props.placeholder === 'string' ? control.props.placeholder : '筛选条件'),
    control,
    action: fieldActions?.[index],
    detail: fieldDetails?.[index],
    wide: control.type === DatePicker.RangePicker,
  }))} onReset={reset?.props.onClick} actions={actions} />;
}
