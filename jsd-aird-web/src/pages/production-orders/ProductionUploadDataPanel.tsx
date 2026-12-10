import { CheckOutlined } from '@ant-design/icons';
import { Alert, Button, Empty, Input, Select, Space, Tabs, Tag, Typography, message } from 'antd';
import { useEffect, useMemo, useState } from 'react';

import { productionUploadApi, type ProductionUpload, type ProductionUploadField } from '@/services/production-orders/production-upload-api';

function displayValue(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function fieldName(field: ProductionUploadField, mapping: Array<Record<string, unknown>>): string {
  const binding = mapping.find((item) => item.bindingId === field.bindingId || item.dataPath === field.dataPath);
  return String(binding?.fieldName || binding?.standardFieldName || binding?.name || field.fieldCode || field.dataPath || '未命名字段');
}

export function ProductionUploadDataPanel({ record, editable, selectingTemplate, cellValues = {}, onChooseTemplate, onRestart, onChanged, onFocus }: {
  record: ProductionUpload;
  editable: boolean;
  selectingTemplate?: string;
  cellValues?: Record<string, string>;
  onChooseTemplate: (templateVersionId: string) => Promise<void>;
  onRestart: () => void;
  onChanged: (record: ProductionUpload) => void;
  onFocus: (locator: Record<string, unknown>) => void;
}) {
  const [fields, setFields] = useState<ProductionUploadField[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<string>();
  const [tab, setTab] = useState('data');
  const [recordIndex, setRecordIndex] = useState<number>();
  const [msg, holder] = message.useMessage();
  const mapping = record.recognitionResult?.mapping ?? [];
  const modelFields = (record.recognitionResult?.fieldModel?.fields ?? []) as Array<Record<string, unknown>>;
  const nameOf = (field: ProductionUploadField) => {
    const model = modelFields.find((item) => item.bindingId === field.bindingId || item.dataPath === field.dataPath);
    return String(model?.name || model?.fieldName || model?.label || fieldName(field, mapping));
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    void productionUploadApi.fields(record.id).then((items) => {
      if (active) setFields(items);
    }).catch((error) => {
      if (active) void msg.error(error instanceof Error ? error.message : '数据加载失败');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [record.id, record.selectedTemplateVersionId, record.recognitionResult, msg]);

  const visible = useMemo(() => fields.filter((field) => field.itemKind === 'SCALAR' || field.itemKind === 'DETAIL'), [fields]);
  const pending = visible.filter((field) => field.reviewStatus !== 'CONFIRMED' && field.reviewStatus !== 'IGNORED');
  const recordIndexes = [...new Set(visible.map((field) => field.recordIndex).filter((value): value is number => value != null))].sort((a, b) => a - b);
  const shown = visible.filter((field) => field.recordIndex == null || field.recordIndex === (recordIndex ?? recordIndexes[0]));
  const active = visible.find((field) => field.id === selected);
  const candidates = record.recognitionResult?.templateCandidates ?? [];
  const editedValue = (field: ProductionUploadField) => {
    const locator = field.sourceLocator ?? {};
    const address = String(locator.address || locator.valueRange || locator.logicalInputRange || '');
    return cellValues[`${String(locator.sheetId || '')}|${address}`];
  };

  const confirm = async (targets: ProductionUploadField[], value?: string) => {
    if (!targets.length || busy) return;
    setBusy(true);
    try {
      const updated = await productionUploadApi.confirmFields(record.id, targets.map((field) => ({
        fieldCode: field.fieldCode,
        dataPath: field.dataPath,
        recordIndex: field.recordIndex,
        ...(field.id === active?.id && value !== undefined ? { value }
          : editedValue(field) !== undefined ? { value: editedValue(field) } : {}),
        reviewStatus: 'CONFIRMED',
      })), record.lockVersion);
      onChanged(updated);
      setFields(await productionUploadApi.fields(record.id));
      setDraft(undefined);
      void msg.success(targets.length === 1 ? '数据已保存并确认' : `已确认 ${targets.length} 个字段值`);
    } catch (error) {
      void msg.error(error instanceof Error ? error.message : '数据确认失败');
    } finally {
      setBusy(false);
    }
  };

  const select = (field: ProductionUploadField) => {
    setSelected(field.id);
    setDraft(undefined);
    if (field.sourceLocator) onFocus(field.sourceLocator);
  };

  return <div className="production-data-panel">
    {holder}
    <div className="production-data-panel-header">
      <Typography.Text strong>本次生产单数据</Typography.Text>
      <Space size={6}>
        <Tag color={pending.length ? 'warning' : 'success'}>{pending.length ? '待核对' : '已核对'}</Tag>
        {editable && <Button size="small" type="text" onClick={onRestart}>重新读取</Button>}
      </Space>
    </div>
    <Tabs size="small" activeKey={tab} onChange={setTab} items={[
      { key: 'data', label: '字段数据' },
      { key: 'structure', label: '字段结构' },
      { key: 'properties', label: '字段属性' },
    ]} />
    {!record.selectedTemplateVersionId && <div className="production-data-panel-body">
      <Alert type="info" showIcon message="选择生产单模板后读取字段数据" />
      <Select className="production-data-template-select" placeholder="选择已发布模板"
        loading={Boolean(selectingTemplate)} disabled={!editable || Boolean(selectingTemplate)}
        options={candidates.map((item) => ({ value: item.templateVersionId, label: item.templateName }))}
        onChange={(value) => void onChooseTemplate(value)} />
      {!candidates.length && <Empty description="没有可用的已发布生产单模板" />}
    </div>}
    {record.selectedTemplateVersionId && tab === 'data' && <div className="production-data-panel-body">
      <div className="production-data-region-heading">
        <strong>生产单信息</strong>
        <small>{visible.length} 个字段{recordIndexes.length ? `，${recordIndexes.length} 条明细记录` : ''}</small>
      </div>
      {recordIndexes.length > 1 && <Select className="production-data-template-select" aria-label="选择明细记录"
        value={recordIndex ?? recordIndexes[0]} onChange={setRecordIndex}
        options={recordIndexes.map((index) => ({ value: index, label: `第 ${index + 1} 条明细` }))} />}
      <div className="production-data-summary">
        <Typography.Text>{visible.length} 个字段，{pending.length} 个待核对</Typography.Text>
        {editable && pending.length > 0 && <Button size="small" type="primary" loading={busy}
          onClick={() => void confirm(pending)} icon={<CheckOutlined />}>全部确认为无误</Button>}
      </div>
      {loading ? <Typography.Text type="secondary">正在读取数据…</Typography.Text> : !visible.length
        ? <Empty description="模板未读取到字段值，请检查模板映射" />
        : <div className="production-data-list">
          <div className="production-data-columns"><span>字段名称</span><span>当前值</span><span>状态</span></div>
          {shown.map((field) => {
            const value = editedValue(field) ?? displayValue(field.normalizedValue ?? field.rawValue);
            const locator = field.sourceLocator ?? {};
            const location = String(locator.address || locator.valueRange || locator.logicalInputRange || '');
            return <div key={field.id} className={`production-data-row ${selected === field.id ? 'is-selected' : ''}`}>
              <button type="button" onClick={() => select(field)}>
                <strong>{nameOf(field)}</strong>
                <span>{value || '空值'}</span>
                <small>{field.reviewStatus === 'CONFIRMED' ? '已核对' : '待核对'}</small>
              </button>
              {selected === field.id && <div className="production-data-detail">
                <div><span>原始值</span><strong>{displayValue(field.rawValue) || '空值'}</strong></div>
                <div><span>来源位置</span><strong>{String(locator.sheetName || '工作表')}{location ? ` · ${location}` : ''}</strong></div>
                {editable && <Space.Compact className="production-data-input">
                  <Input aria-label={`${nameOf(field)}当前值`} value={draft ?? value}
                    onChange={(event) => setDraft(event.target.value)} />
                  <Button type="primary" loading={busy} onClick={() => void confirm([field], draft)}>保存并确认</Button>
                </Space.Compact>}
              </div>}
            </div>;
          })}
        </div>}
    </div>}
    {record.selectedTemplateVersionId && tab === 'structure' && <div className="production-data-panel-body">
      {mapping.length ? mapping.map((binding, index) => <div className="production-data-structure-row" key={String(binding.bindingId || index)}>
        <strong>{String(binding.fieldName || binding.standardFieldName || binding.name || binding.fieldCode || binding.dataPath || '未命名字段')}</strong>
        <span>{String(binding.dataPath || '')}</span>
      </div>) : <Empty description="模板没有字段映射" />}
    </div>}
    {record.selectedTemplateVersionId && tab === 'properties' && <div className="production-data-panel-body">
      {active ? <>
        <Typography.Text strong>{nameOf(active)}</Typography.Text>
        <div className="production-data-structure-row"><span>字段编码</span><strong>{active.fieldCode || '未设置'}</strong></div>
        <div className="production-data-structure-row"><span>数据路径</span><strong>{active.dataPath || '未设置'}</strong></div>
        <div className="production-data-structure-row"><span>数据来源</span><strong>{String(active.sourceLocator?.sheetName || '工作表')} · {String(active.sourceLocator?.address || active.sourceLocator?.valueRange || '')}</strong></div>
      </> : <Empty description="选择一个字段查看属性" />}
    </div>}
  </div>;
}
