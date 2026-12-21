import { useState } from 'react';
import { Button, Input, Space, message } from 'antd';
import { WorkbookIssueRow } from '@/features/data-workbench/FieldDefinitionReview';

interface Reading {
  itemId: string;
  fieldCode?: string;
  sampleKey: string;
  sourceRefs: [{sheetId: string; cellRange: string}];
  materialName?: string;
  testItem?: string;
  operation?: string;
  rawValue: string | number;
  value?: string | number;
  unit?: string;
  observationNote?: string;
  reviewUnit?: string;
  candidateValue?: number;
  candidates?: {value: string; unit: string}[];
  reviewRequired?: boolean;
  numericReview?: {confirmedAt: string};
  parseStatus: string;
}
type Change = {itemId: string; value: string};
type Props = {
  row: Reading;
  location?: React.ReactNode;
  onCorrect: (sheet:string,address:string,value:string)=>Promise<void>;
  editable: boolean;
  disabled: boolean;
  onConfirm: (changes: Change[]) => Promise<boolean>;
};
export function pendingReadings(model:unknown) {
  const data = model as { formulaItems?: Reading[]; testResults?: Reading[]; processSteps?: Reading[];
    sourceGroups?: {sampleKey: string; sourceIdentity?: string; calculatedTotal?: number}[] };
  return [...(data.formulaItems??[]),...(data.processSteps??[]),...(data.testResults??[])]
    .filter(r => r.sourceRefs?.length && (r.reviewRequired || r.parseStatus === 'CONFLICT'));
}

export function ExperimentNumericReview({row,location,editable,disabled,onConfirm,onCorrect}:Props) {
  const fix = !row.reviewRequired || row.reviewUnit == null;
  const [value,setValue] = useState(String(fix || (row.candidates?.length ?? 0)>1 ? '' : row.candidateValue ?? ''));
  const [saving,setSaving] = useState(false);
  const ref = row.sourceRefs[0];
  const fieldName = row.materialName || row.testItem || row.operation || '待核对数值';
  const save = async () => {
    const text = value.trim();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text) || !Number.isFinite(Number(text)) ||
        (row.materialName && Number(text)<0)) {
      void message.warning('请填写有效数值，配方用量不能为负');
      return;
    }
    setSaving(true);
    try {
      if (fix) await onCorrect(ref.sheetId,ref.cellRange,text);
      else await onConfirm([{itemId:row.itemId,value:text}]);
    } catch(error) {
      void message.error(error instanceof Error ? error.message : '保存失败');
    } finally { setSaving(false); }
  };
  const reason = fix ? '单位或数值异常'
    : row.candidateValue != null ? (row.materialName ? '候选用量' : '候选数值')
    : row.materialName ? '用量有歧义' : '读数有歧义';
  return <WorkbookIssueRow
    title={fieldName}
    description={`${row.rawValue} · ${reason}`}
    location={location}
    action={editable && <Space.Compact block size="small">
      <Input aria-label={ref.cellRange+'识别数值'} value={value} disabled={disabled || saving}
        placeholder={fix ? '输入修正值' : row.materialName ? '输入最终用量' : '输入确认值'}
        suffix={fix ? row.unit : row.reviewUnit} onChange={e=>setValue(e.target.value)} />
      <Button loading={saving} disabled={disabled || !value.trim()}
        onClick={()=>void save()}>{fix?'修正':'确认'}</Button>
    </Space.Compact>}
  />;
}
