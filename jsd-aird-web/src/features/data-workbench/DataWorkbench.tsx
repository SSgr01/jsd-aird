import { SheetsEditor } from '@/features/template-workspace/editor-runtime';
import { useVirtualizer } from '@tanstack/react-virtual';
import { WorkspaceFrame, WorkspaceMaximizeButton } from '@/components/workspace/WorkspaceFrame';
import {
  CheckCircleFilled,
  EditOutlined,
  ExclamationCircleFilled,
  FolderOpenOutlined,
  LeftOutlined,
  LoadingOutlined,
  RightOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { Button, Empty, Segmented, Select, Skeleton, Space, Spin, Tag, Typography } from 'antd';
import { forwardRef, Suspense, useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { FieldPanelToggle } from '@/components/field-panel/CollapsibleFieldPanel';
import { useAppStore } from '@/stores/app-store';
import { markPerformance, measurePerformance } from '@/services/performance/metrics';

import type {
  DataFieldValueView,
  DataWorkbookFieldDefinition,
  DataWorkbookRegion,
  DataWorkbookSnapshot,
} from '@/services/data/data-api';
import type { EditorCellChange, EditorHandle, EditorSelection } from '@/features/template-workspace/types';
import type { WorkbookStructureOperation } from '@/features/template-workspace/types';

import { displayValue } from './value-display';
import { customerFieldName, customerFieldPath, customerGroupName, customerLabelText, internalWorkbookLabel, workbenchLabelParts, workbookRecordOptions } from './workbench-labels';
import type { WorkbookTemplateInstance } from '@/features/template-workspace/workbook-instance';
import { fieldMatchesSheet, normalizeCellAddress, selectionAnchor } from './field-cell-selection';


interface ShellProps {
  maximizable?: boolean;
  editorFullscreen?: boolean;
  className?: string;
  rootRef?: Ref<HTMLElement>;
  panelClassName?: string;
  panelTitle?: string;
  panelExtra?: ReactNode;
  breadcrumb: string;
  title: string;
  canvasLabel?: string;
  leading?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  navigation?: ReactNode;
  content?: ReactNode;
  notice?: ReactNode;
  canvas: ReactNode;
  panel: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}

export function DataWorkbenchShell({ maximizable = false, editorFullscreen = false, className, rootRef, panelClassName, panelTitle = '字段数据', panelExtra, breadcrumb, title, canvasLabel = 'Excel 工作区', leading, meta, actions, navigation, content, notice, canvas, panel, footer, children }: ShellProps) {
  return (
    <WorkspaceFrame maximizable={maximizable} editorFullscreen={editorFullscreen} ref={rootRef} className={className ? `data-workbench ${className}` : 'data-workbench'} aria-label={`${title}数据工作台`}>
      <header className="data-workbench-header">
        <div className="data-workbench-header-main">
          {leading ? <div className="data-workbench-leading">{leading}</div> : null}
          <div className="data-workbench-identity">
            <Typography.Text type="secondary" className="data-workbench-breadcrumb">{breadcrumb}</Typography.Text>
            <div className="data-workbench-title-row">
              <Typography.Title level={1} title={title}>{title}</Typography.Title>
              {meta}
            </div>
          </div>
        </div>
        <Space wrap>{actions}<WorkspaceMaximizeButton /></Space>
      </header>
      {navigation}
      {notice ? <div className="data-workbench-notice">{notice}</div> : null}
      {content || <div className="data-workbench-grid">
        <section className="data-workbook-canvas" aria-label={canvasLabel}>{canvas}</section>
        <DataWorkbenchPanel title={panelTitle} extra={panelExtra} className={panelClassName}>{panel}</DataWorkbenchPanel>
      </div>}
      {footer ? <footer className="data-workbench-footer">{footer}</footer> : null}
      {children}
    </WorkspaceFrame>
  );
}

/** Shared panel chrome for record editing and both import workbenches. */
export function DataWorkbenchPanel({ title, extra, className, children }: {
  title: string; extra?: ReactNode; className?: string; children: ReactNode;
}) {
  const collapsed = useAppStore(state => state.fieldPanelCollapsed);
  const contentId = useId();
  return <aside className={['data-workbench-panel', 'collapsible-field-panel', className].filter(Boolean).join(' ')} aria-label={title} data-collapsed={collapsed}>
    <div className="data-workbench-panel-header">
      <div className="data-workbench-panel-title">
        <FieldPanelToggle controls={contentId} />
        {collapsed && <span className="field-panel-collapsed-label" aria-hidden="true">字段管理</span>}
        <Typography.Title level={5}>{title}</Typography.Title>
        {extra}
      </div>
    </div>
    <div id={contentId} className="data-workbench-panel-content" hidden={collapsed}>{children}</div>
  </aside>;
}

interface CanvasProps {
  workbook?: DataWorkbookSnapshot;
  loading?: boolean;
  editorLabel?: string;
  editable?: boolean;
  onSelectionChange?: (selection: EditorSelection) => void;
  onCellChange?: (change: EditorCellChange) => void;
  instance?: WorkbookTemplateInstance;
  onInstanceChange?: (instance: WorkbookTemplateInstance) => void;
  onDirty?: () => void;
  onStructureChange?: (operation: WorkbookStructureOperation) => void;
}

export const DataWorkbookCanvas = forwardRef<EditorHandle, CanvasProps>(function DataWorkbookCanvas(
  { workbook, loading, editorLabel = 'Excel 模板编辑器', editable, onSelectionChange, onCellChange, instance, onInstanceChange, onDirty, onStructureChange },
  ref,
) {
  if (loading) return <div className="data-workbook-state"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (!workbook || !Object.keys(workbook.snapshot || {}).length) {
    return <div className="data-workbook-state"><Empty description="当前文件暂不支持工作区预览，可使用原文件预览" /></div>;
  }
  return (
    <Suspense fallback={<div className="data-workbook-state"><Spin indicator={<LoadingOutlined spin />} /></div>}>
      <SheetsEditor
        ref={ref}
        fullscreenEnabled={false}
        ariaLabel={editorLabel}
        snapshot={workbook.snapshot}
        bindings={instance?.mapping ?? []}
        instance={instance}
        onInstanceChange={onInstanceChange}
        onStructureChange={onStructureChange}
        editable={Boolean(editable && workbook.editable)}
        permissionDialogVisible={Boolean(editable && workbook.editable)}
        onDirty={onDirty ?? (() => undefined)}
        onEditorValue={() => undefined}
        onReady={() => {
          requestAnimationFrame(() => requestAnimationFrame(() => {
            markPerformance('import-workbook-ready');
            measurePerformance('import-workbook-open', 'route-start', 'import-workbook-ready');
            measurePerformance('import-workbook-load', 'import-workbook-load-start', 'import-workbook-ready');
          }));
        }}
        onSelectionChange={onSelectionChange}
        onCellChange={editable && workbook.editable ? onCellChange : undefined}
      />
    </Suspense>
  );
});

interface FieldCardProps {
  field: DataFieldValueView;
  active?: boolean;
  onSelect?: () => void;
  extra?: ReactNode;
  children?: ReactNode;
  activeRef?: Ref<HTMLElement>;
}

export function DataFieldCard({ field, active, onSelect, extra, children, activeRef }: FieldCardProps) {
  const raw = displayValue(field.rawValue);
  const normalized = displayValue(field.normalizedValue);
  const effective = displayValue(field.effectiveValue);
  const corrected = field.correctedValue == null ? '' : displayValue(field.correctedValue);
  const normalizedChanged = normalized !== raw;
  const effectiveChanged = effective !== normalized && effective !== raw;
  const label = customerFieldName(field.fieldName, field.labelPath);
  const labelPath = customerFieldPath(field.labelPath);
  const secondaryLabel = labelPath && !equivalentCustomerLabel(labelPath, label) ? labelPath : '';
  const currentValue = fieldCurrentValue(field);
  const rowStatus = fieldRowStatus(field);
  const sourceLocation = field.sourceLocation && !internalWorkbookLabel(field.sourceLocation)
    ? field.sourceLocation : [field.sheetName && !internalWorkbookLabel(field.sheetName) ? field.sheetName : undefined,
      field.address || (field.rowNumber ? `${field.rowNumber} 行` : undefined)].filter(Boolean).join(' · ');
  const unit = /^[<>≤≥]?\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(currentValue)
    ? customerDisplayLabel(field.unit) : '';
  return (
    <article ref={active ? activeRef : undefined} className={`data-field-card${active ? ' is-active' : ''}`}>
      <button
        type="button"
        className="data-field-card-summary"
        aria-expanded={Boolean(active)}
        onClick={onSelect}
      >
        <span className="data-field-card-name">
          <strong>{label}</strong>
          {secondaryLabel ? <small>{secondaryLabel}</small> : null}
        </span>
        <span className={`data-field-card-value${currentValue ? '' : ' is-empty'}`}>
          <strong>{currentValue || '未填写'}</strong>
          {currentValue && unit ? <small>{unit}</small> : null}
        </span>
        <span className="data-field-card-status">
          {rowStatus ? <Tag color={rowStatus.color}>{rowStatus.label}</Tag> : null}
        </span>
      </button>
      {active ? (
        <div className="data-field-card-detail">
          <dl>
            <div><dt>原始值</dt><dd>{raw || '未填写'}</dd></div>
            {normalizedChanged ? <div><dt>格式转换值</dt><dd>{normalized || '未填写'}</dd></div> : null}
            {normalizedChanged || effectiveChanged || corrected ? <div><dt>最终采用值</dt><dd>{currentValue || '未填写'}</dd></div> : null}
            {unit ? <div><dt>单位</dt><dd>{unit}</dd></div> : null}
            {sourceLocation ? <div><dt>来源位置</dt><dd>{sourceLocation}</dd></div> : null}
          </dl>
          {!field.excluded && field.valueStatus !== 'VALID' ? (
            <Typography.Text type="warning">
              {field.valueStatus === 'STAGED'
                ? '该处内容尚未可靠读取，请重新解析；仍无法读取时请更换模板或文件。'
                : field.editable
                  ? '请直接修改左侧单元格，保存后系统会重新校验。'
                  : '该字段不能直接修正，请检查原文件或排除整条记录。'}
            </Typography.Text>
          ) : null}
          {corrected ? <Typography.Text type="secondary">该字段已人工修正</Typography.Text> : null}
          {children ? <div className="data-field-card-meta">{children}</div> : null}
          {extra ? <div className="data-field-card-actions">{extra}</div> : null}
        </div>
      ) : null}
    </article>
  );
}

interface FieldDataBrowserProps {
  workbook?: DataWorkbookSnapshot;
  selectedFieldKey?: string;
  selectedCell?: EditorSelection;
  onSelectField: (field: DataFieldValueView) => void;
  onFieldScopeChange?: (scope: { sheetId?: string; recordId: string }) => void;
  renderFieldExtra?: (field: DataFieldValueView) => ReactNode;
  renderFieldMeta?: (field: DataFieldValueView) => ReactNode;
  headerExtra?: ReactNode;
  definitionIssueCount?: number;
  emptyDescription?: string;
}

export function DataFieldDataBrowser({
  workbook,
  selectedFieldKey,
  selectedCell,
  onSelectField,
  onFieldScopeChange,
  renderFieldExtra,
  renderFieldMeta,
  headerExtra,
  definitionIssueCount = 0,
  emptyDescription = '暂无字段数据',
}: FieldDataBrowserProps) {
  const fields = workbook?.fields || [];
  const regions = useMemo(() => normalizeRegions(workbook), [workbook]);
  const records = workbook?.records || [];
  const fieldIndex = useMemo(() => {
    const byKey = new Map<string, DataFieldValueView>();
    const byRecord = new Map<string, DataFieldValueView[]>();
    const byRegion = new Map<string | undefined, DataFieldValueView[]>();
    for (const field of fields) {
      const key = dataFieldKey(field);
      if (key && !byKey.has(key)) byKey.set(key, field);
      const record = field.recordGroupId || field.recordId || '';
      const values = byRecord.get(record) ?? []; values.push(field); byRecord.set(record, values);
      const regionValues = byRegion.get(field.componentId) ?? []; regionValues.push(field); byRegion.set(field.componentId, regionValues);
    }
    return { byKey, byRecord, byRegion };
  }, [fields]);
  const selectedField = selectedFieldKey ? fieldIndex.byKey.get(selectedFieldKey) : undefined;
  const bodyRef = useRef<HTMLDivElement>(null);
  const activeCardRef = useRef<HTMLElement>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<string>();
  const [selectedRecordId, setSelectedRecordId] = useState<string>();
  useEffect(() => {
    if (!selectedField?.componentId) return;
    setSelectedRegionId(selectedField.componentId);
    setSelectedRecordId(selectedField.recordGroupId || selectedField.recordId);
  }, [selectedField?.componentId, selectedField?.recordGroupId, selectedField?.recordId]);
  const activeRegionId = selectedRegionId || selectedField?.componentId || regions[0]?.regionId;
  const region = regions.find((item) => item.regionId === activeRegionId) || regions[0];
  const regionRecords = useMemo(() => records.filter((item) => !region || item.regionId === region.regionId), [records, region]);
  const recordOptions = useMemo(() => workbookRecordOptions(regionRecords, region, fields, workbook?.fieldDefinitions),
    [regionRecords, region, fields, workbook?.fieldDefinitions]);
  const activeRecordId = selectedRecordId && regionRecords.some((item) => item.recordId === selectedRecordId)
    ? selectedRecordId : regionRecords[0]?.recordId;
  const visibleFields = useMemo(() => activeRecordId
    ? (fieldIndex.byRecord.get(activeRecordId) ?? []).filter((item) => !region || item.componentId === region.regionId)
    : region ? fieldIndex.byRegion.get(region.regionId) ?? [] : fields, [activeRecordId, region, fieldIndex, fields]);
  const grouped = useMemo(() => groupFields(visibleFields, workbook?.fieldDefinitions), [visibleFields, workbook?.fieldDefinitions]);
  const scopeSheetId = regionRecords.find(record => record.recordId === activeRecordId)?.sheetId;
  useEffect(() => {
    if (activeRecordId) onFieldScopeChange?.({ sheetId: scopeSheetId, recordId: activeRecordId });
  }, [activeRecordId, scopeSheetId, onFieldScopeChange]);
  const virtualRows = useMemo(() => grouped.flatMap(group => [
    { group, field: undefined as DataFieldValueView | undefined }, ...group.fields.map(field => ({ group, field })),
  ]), [grouped]);
  const virtual = useVirtualizer({ count: virtualRows.length, getScrollElement: () => bodyRef.current,
    estimateSize: index => virtualRows[index]?.field ? 50 : 36, overscan: 8,
    enabled: virtualRows.length > 100,
  });
  useEffect(() => {
    if (virtualRows.length <= 100) return;
    const index = virtualRows.findIndex(row => row.field && dataFieldKey(row.field) === selectedFieldKey);
    if (index >= 0) virtual.scrollToIndex(index, { align: 'auto' });
  }, [selectedFieldKey, virtualRows, virtual]);
  const summary = useMemo(() => summarizeFields(visibleFields), [visibleFields]);
  const activeRecordIndex = regionRecords.findIndex((item) => item.recordId === activeRecordId);
  useEffect(() => {
    if (!selectedCell || !selectedField || !fieldMatchesSheet(selectedField, selectedCell)
      || normalizeCellAddress(selectedField.address) !== selectionAnchor(selectedCell.address)) return;
    const frame = window.requestAnimationFrame(() => {
      const body = bodyRef.current, card = activeCardRef.current;
      if (!body || !card) return;
      const outer = body.getBoundingClientRect(), inner = card.getBoundingClientRect();
      if (inner.top < outer.top || inner.bottom > outer.bottom) body.scrollTop += inner.top - outer.top - 12;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedCell, selectedFieldKey, selectedField, activeRecordId]);

  const selectRecord = (recordId: string) => {
    setSelectedRecordId(recordId);
    const next = fields.find((field) => (field.recordGroupId || field.recordId) === recordId
      && (!region || field.componentId === region.regionId));
    if (next) onSelectField(next);
  };

  const selectRegion = (regionId: string) => {
    setSelectedRegionId(regionId);
    const nextRegion = regions.find((item) => item.regionId === regionId);
    const firstRecord = records.find((record) => record.regionId === regionId);
    setSelectedRecordId(firstRecord?.recordId);
    const first = fields.find((field) => field.componentId === nextRegion?.regionId
      && (!firstRecord || (field.recordGroupId || field.recordId) === firstRecord.recordId));
    if (first) onSelectField(first);
  };

  return <div ref={bodyRef} className="data-panel-body data-field-data-browser" aria-label="字段数据">
    <div className="data-browser-heading">
      <div className="data-browser-identity">
        <div><strong>{customerGroupName(region?.name) || '字段数据'}</strong><span>{region ? structureLabel(region.structureType, region.recordAxis) : null}</span></div>
        <small>
          {region ? `${visibleFieldDefinitionCount(region, workbook)} 个字段${region.recordCount ? `，${region.recordCount} 条记录` : ''}` : emptyDescription}
          {selectedCell ? '，已同步左侧选中的单元格' : ''}
        </small>
      </div>
      {headerExtra ? <div className="data-browser-heading-extra">{headerExtra}</div> : null}
    </div>
    {regions.length > 1 ? <label className="data-region-switcher">
      <span>数据区域</span>
      <Select
        value={region?.regionId}
        onChange={selectRegion}
        options={regions.map((item) => ({
          value: item.regionId,
          label: `${customerGroupName(item.name) || '数据区域'}（${item.recordCount ? `${item.recordCount} 条记录` : `${item.fieldCount} 个字段`}）`,
        }))}
      />
    </label> : null}
    {regionRecords.length > 1 || regionRecords.length === 1 && !isSingleFormRegion(region) ? <div className="data-structure-toolbar">
      {regionRecords.length <= 5 ? <Segmented
        block
        size="small"
        aria-label="选择记录"
        value={activeRecordId}
        options={recordOptions}
        onChange={(value) => selectRecord(String(value))}
      /> : <div className="data-record-navigator">
        <Button
          type="text"
          size="small"
          aria-label="上一条记录"
          icon={<LeftOutlined />}
          disabled={activeRecordIndex <= 0}
          onClick={() => {
            const previous = regionRecords[activeRecordIndex - 1];
            if (previous) selectRecord(previous.recordId);
          }}
        />
        <Select
          showSearch
          optionFilterProp="label"
          aria-label="选择记录"
          value={activeRecordId}
          onChange={selectRecord}
          options={recordOptions}
        />
        <span>{activeRecordIndex + 1} / {regionRecords.length}</span>
        <Button
          type="text"
          size="small"
          aria-label="下一条记录"
          icon={<RightOutlined />}
          disabled={activeRecordIndex < 0 || activeRecordIndex >= regionRecords.length - 1}
          onClick={() => {
            const next = regionRecords[activeRecordIndex + 1];
            if (next) selectRecord(next.recordId);
          }}
        />
      </div>}
    </div> : null}
    {visibleFields.length ? <div className={`data-validation-summary${summary.issueCount || summary.excludedCount || definitionIssueCount ? ' has-issues' : ''}`}>
      {summary.issueCount || summary.excludedCount || definitionIssueCount ? <ExclamationCircleFilled /> : <CheckCircleFilled />}
      <span>{fieldSummaryLabel(summary, definitionIssueCount)}</span>
    </div> : null}
    {selectedCell && !fields.some((field) => fieldMatchesSheet(field, selectedCell)
      && normalizeCellAddress(field.address) === selectionAnchor(selectedCell.address))
      ? <div className="data-inline-note">该单元格没有匹配到业务字段</div> : null}
    {grouped.length ? <div className="data-field-columns" aria-hidden="true"><span>字段名称</span><span>当前值</span><span>状态</span></div> : null}
    <div className="data-structure-groups">
      {virtualRows.length > 100 ? <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map(item => {
          const row = virtualRows[item.index]!;
          return <div key={item.key} data-index={item.index} ref={virtual.measureElement}
            style={{ position: 'absolute', top: 0, width: '100%', transform: `translateY(${item.start}px)` }}>
            {row.field ? <DataFieldCard field={row.field} active={dataFieldKey(row.field) === selectedFieldKey}
              activeRef={activeCardRef} onSelect={() => onSelectField(row.field!)} extra={renderFieldExtra?.(row.field)}>
              {renderFieldMeta?.(row.field)}
            </DataFieldCard> : <section className="data-field-group"><header><strong>{visibleFieldGroupName(row.group)}</strong><span>{distinctBindings(row.group.fields)} 项</span></header></section>}
          </div>;
        })}
      </div> : grouped.length ? grouped.map((group, groupIndex) => {
        const groupName = visibleFieldGroupName(group);
        return <section className="data-field-group" key={`${group.name || 'root'}-${groupIndex}`}>
        {groupName ? <header><strong>{groupName}</strong><span>{distinctBindings(group.fields)} 项</span></header> : null}
        <div className="data-field-list">
          {group.fields.map((field) => <DataFieldCard
            key={dataFieldKey(field)}
            field={field}
            active={dataFieldKey(field) === selectedFieldKey}
            activeRef={activeCardRef}
            onSelect={() => onSelectField(field)}
            extra={renderFieldExtra?.(field)}
          >
            {renderFieldMeta?.(field)}
          </DataFieldCard>)}
        </div>
      </section>;
      }) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyDescription} />}
    </div>
  </div>;
}

interface FieldStructureBrowserProps {
  workbook?: DataWorkbookSnapshot;
  selectedBindingId?: string;
  description?: string;
  onSelectField: (field: DataWorkbookFieldDefinition) => void;
}

export function DataFieldStructureBrowser({ workbook, selectedBindingId, description = '结构来自已发布模板，每个字段只显示一次', onSelectField }: FieldStructureBrowserProps) {
  const definitions = useMemo(() => normalizeDefinitions(workbook), [workbook]);
  const regions = useMemo(() => normalizeRegions(workbook), [workbook]);
  if (!definitions.length) {
    return <div className="data-panel-body"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前模板没有可展示的字段结构" /></div>;
  }
  return <div className="data-panel-body data-field-structure-browser">
    <WorkbenchPanelHeader title="字段结构" description={description} />
    <div className="field-region-tree">
      {regions.map((region) => {
        const regionFields = definitions.filter((field) => field.componentId === region.regionId);
        const regionBindingIds = new Set(regionFields.map((field) => field.bindingId));
        const groups = groupDefinitions(regionFields);
        return <details className="field-tree-group field-region-group" key={region.regionId} open>
          <summary>
            <span>
              <FolderOpenOutlined /> {customerGroupName(region.name) || '数据区域'}
              <small className="field-region-meta">{structureLabel(region.structureType, region.recordAxis)}</small>
            </span>
            <span className="field-tree-group-meta">{regionFields.length}</span>
          </summary>
          <div className="field-tree-items">
            {groups.map((group) => <section className="data-definition-group" key={group.name || 'root'}>
              {group.name ? <header><strong>{group.name}</strong><span>{group.fields.length} 个字段</span></header> : null}
              {group.fields.map((field) => <div className={`field-tree-node${field.parentBindingId && regionBindingIds.has(field.parentBindingId) ? ' field-tree-child' : ''}`} key={field.bindingId}>
                <button type="button" aria-current={field.bindingId === selectedBindingId} onClick={() => onSelectField(field)}>
                  <span className={`field-tree-icon kind-${(field.mappingKind || 'scalar').toLowerCase()}`}>
                    {isDetailField(field.mappingKind) ? <TableOutlined /> : <EditOutlined />}
                  </span>
                  <span className="field-tree-name">
                    <strong>{customerFieldName(field.displayName, field.labelPath)}</strong>
                    <small>{definitionMeta(field)}</small>
                  </span>
                  <span className="data-definition-status">{field.required ? '必填' : ''}</span>
                </button>
              </div>)}
            </section>)}
          </div>
        </details>;
      })}
    </div>
  </div>;
}

function normalizeDefinitions(workbook?: DataWorkbookSnapshot): DataWorkbookFieldDefinition[] {
  if (workbook?.fieldDefinitions?.length) return workbook.fieldDefinitions;
  const result = new Map<string, DataWorkbookFieldDefinition>();
  for (const field of workbook?.fields || []) {
    const key = field.bindingId || `${field.componentId}:${field.fieldCode}`;
    if (result.has(key)) continue;
    result.set(key, {
      componentId: field.componentId || `${field.sheetId || 'sheet'}:${field.mappingKind || 'DATA'}`,
      bindingId: key,
      parentBindingId: field.parentBindingId,
      fieldCode: field.fieldCode,
      displayName: field.fieldName,
      labelPath: field.labelPath,
      mappingKind: field.mappingKind,
      repeatAxis: field.repeatAxis,
      valueType: field.valueType,
      unit: field.unit,
      required: field.required,
      identity: field.identity,
      groupPath: field.groupPath,
      sheetId: field.sheetId,
      sheetName: field.sheetName,
      sourceRange: field.address,
    });
  }
  return [...result.values()];
}

function groupDefinitions(fields: DataWorkbookFieldDefinition[]) {
  const result = new Map<string, DataWorkbookFieldDefinition[]>();
  for (const field of fields) {
    const name = customerGroupLabel(field.groupPath || labelGroup(field.labelPath) || '');
    result.set(name, [...(result.get(name) || []), field]);
  }
  return [...result.entries()].map(([name, items]) => ({ name, fields: items }));
}

function definitionMeta(field: DataWorkbookFieldDefinition) {
  const type = valueTypeLabel(field.valueType);
  const role = isDetailField(field.mappingKind) ? '明细字段' : '普通字段';
  return [role, type, field.unit].filter(Boolean).join('，');
}

function isDetailField(kind?: string) {
  const value = (kind || '').toUpperCase();
  return value.includes('REPEAT') || value.includes('TABLE');
}

function valueTypeLabel(value?: string) {
  const labels: Record<string, string> = {
    TEXT: '文本', STRING: '文本', NUMBER: '数值', DECIMAL: '小数', INTEGER: '整数',
    DATE: '日期', DATETIME: '日期时间', BOOLEAN: '是/否', ENUM: '选项',
    TIME: '时间', DURATION: '时长', GRADE: '等级',
  };
  return labels[(value || 'TEXT').toUpperCase()] || '文本';
}

function fieldStatusLabel(status?: string) {
  switch ((status || '').toUpperCase()) {
    case 'VALID': return '校验通过';
    case 'STAGED': return '尚未读取';
    case 'WAITING_CONFIRM': return '待核对';
    case 'BLOCKED': return '需修正';
    default: return '待核对';
  }
}

function isSingleFormRegion(region?: DataWorkbookRegion) {
  return Boolean(region && (region.structureType || '').toUpperCase().includes('FORM') && region.recordCount <= 1);
}

function normalizeRegions(workbook?: DataWorkbookSnapshot): DataWorkbookRegion[] {
  if (workbook?.regions?.length) return workbook.regions;
  const fields = workbook?.fields || [];
  const byComponent = new Map<string, DataFieldValueView[]>();
  for (const field of fields) {
    const id = field.componentId || `${field.sheetId || 'sheet'}:${field.mappingKind || 'DATA'}`;
    byComponent.set(id, [...(byComponent.get(id) || []), field]);
  }
  return [...byComponent.entries()].map(([regionId, items]) => ({
    regionId,
    name: fallbackRegionName(items[0]?.mappingKind, items[0]?.repeatAxis),
    structureType: items[0]?.mappingKind || 'SCALAR',
    sheetId: items[0]?.sheetId,
    sheetName: items[0]?.sheetName,
    recordAxis: items[0]?.repeatAxis,
    fieldCount: distinctBindings(items),
    recordCount: new Set(items.map((item) => item.recordId).filter(Boolean)).size,
    fieldGroups: [],
  }));
}

function fallbackRegionName(type?: string, axis?: string) {
  const label = structureLabel(type, axis);
  if (label === '表单信息') return '基本信息';
  if (label === '按行记录' || label === '按列记录') return '明细数据';
  return '其他信息';
}

function groupFields(fields: DataFieldValueView[], definitions?: DataWorkbookFieldDefinition[]) {
  const groupsByBinding = new Map((definitions || []).map((field) => [field.bindingId, field.groupPath || '']));
  const result = new Map<string, DataFieldValueView[]>();
  for (const field of fields) {
    const name = customerGroupLabel(groupsByBinding.get(field.bindingId) || customerFieldGroup(field) || '');
    result.set(name, [...(result.get(name) || []), field]);
  }
  return [...result.entries()].map(([name, items]) => ({ name, fields: items }));
}

function visibleFieldGroupName(group: { name: string; fields: DataFieldValueView[] }) {
  const name = customerDisplayLabel(group.name);
  return !name || group.fields.length === 1 ? '' : name;
}

function customerDisplayLabel(value?: string) {
  return customerLabelText(value);
}

function equivalentCustomerLabel(left?: string, right?: string) {
  const canonical = (value?: string) => customerDisplayLabel(value)
    .replace(/\s*(?:>|\/|›)\s*/g, '')
    .replace(/\s+/g, '')
    .toLocaleLowerCase();
  return Boolean(canonical(left) && canonical(left) === canonical(right));
}

function fieldCurrentValue(field: DataFieldValueView) {
  return displayValue(field.effectiveValue ?? field.normalizedValue ?? field.rawValue);
}

function fieldRowStatus(field: DataFieldValueView) {
  if (field.excluded) return { label: '已排除', color: 'default' };
  if ((field.valueStatus || '').toUpperCase() !== 'VALID') {
    return { label: fieldStatusLabel(field.valueStatus), color: 'warning' };
  }
  if (field.correctedValue != null) return { label: '已修正', color: 'blue' };
  return undefined;
}

function summarizeFields(fields: DataFieldValueView[]) {
  return fields.reduce((summary, field) => {
    summary.total += 1;
    if (field.excluded) summary.excludedCount += 1;
    else if ((field.valueStatus || '').toUpperCase() === 'VALID') summary.validCount += 1;
    else summary.issueCount += 1;
    return summary;
  }, { total: 0, validCount: 0, issueCount: 0, excludedCount: 0 });
}

function fieldSummaryLabel(summary: ReturnType<typeof summarizeFields>, definitionIssueCount = 0) {
  if (!summary.issueCount && !summary.excludedCount) {
    return definitionIssueCount
      ? `当前记录 ${summary.total} 个字段值均通过；另有 ${definitionIssueCount} 个新增字段需要确认`
      : `当前记录 ${summary.total} 个字段全部校验通过`;
  }
  const parts = [
    `${summary.validCount} 个通过`,
    summary.issueCount ? `${summary.issueCount} 个待处理` : '',
    summary.excludedCount ? `${summary.excludedCount} 个已排除` : '',
  ].filter(Boolean);
  return `当前记录：${parts.join('，')}${definitionIssueCount ? `；另有 ${definitionIssueCount} 个新增字段需要确认` : ''}`;
}

function customerFieldGroup(field: DataFieldValueView) {
  return field.groupPath && !internalContractText(field.groupPath)
    ? field.groupPath : labelGroup(field.labelPath);
}

function internalContractText(value?: string) {
  return internalWorkbookLabel(value);
}

function visibleFieldDefinitionCount(region: DataWorkbookRegion, workbook?: DataWorkbookSnapshot) {
  const definitions = (workbook?.fieldDefinitions || []).filter((field) => field.componentId === region.regionId);
  return definitions.length || region.fieldCount;
}

function labelGroup(value?: string) {
  if (!value) return '';
  const parts = workbenchLabelParts(value);
  return parts.length > 1 ? parts.slice(0, -1).join(' / ') : '';
}

function customerGroupLabel(value: string) {
  return customerGroupName(value);
}

function distinctBindings(fields: DataFieldValueView[]) {
  return new Set(fields.map((field) => field.bindingId || field.fieldCode)).size;
}

function structureLabel(type?: string, axis?: string) {
  const value = (type || '').toUpperCase();
  if (value.includes('FORM')) return '表单信息';
  if ((axis || '').toUpperCase() === 'COLUMN' || value.includes('COLUMN')) return '按列记录';
  if ((axis || '').toUpperCase() === 'ROW' || value.includes('ROW') || value.includes('REPEAT')) return '按行记录';
  return '其他信息';
}

function dataFieldKey(field?: DataFieldValueView) {
  return field ? [field.recordId, field.bindingId, field.valuePath, field.sheetId, field.address].join('|') : undefined;
}

export function WorkbenchPanelHeader({ title, description, extra }: { title: string; description?: string; extra?: ReactNode }) {
  return (
    <div className="data-panel-heading">
      <div><strong>{title}</strong>{description ? <span>{description}</span> : null}</div>
      {extra}
    </div>
  );
}

export function LocateButton({ disabled, onClick }: { disabled?: boolean; onClick?: () => void }) {
  return <Button size="small" disabled={disabled} onClick={onClick}>定位到单元格</Button>;
}
