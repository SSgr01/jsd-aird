import { useState } from 'react';
import { Button, Checkbox, Input, Modal, Space, Table, Tag, message } from 'antd';
import { NumberOutlined } from '@ant-design/icons';

interface Reading {
  itemId: string;
  fieldCode?: string;
  sampleKey: string;
  sourceRefs: [{sheetId: string; cellRange: string}];
  materialName?: string;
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
  model: unknown;
  editable: boolean;
  disabled: boolean;
  onLocate: (sheet: string, address: string) => void;
  onConfirm: (changes: Change[]) => Promise<boolean>;
};
const statuses: Record<string,string> = {
  EXACT: '自动识别', RANGE: '范围', LIMIT: '限值', ESTIMATED: '估计值',
  CONFLICT: '待修正', MULTIPLE: '多值', TEXT_ONLY: '仅文本',
};
export function ExperimentNumericReview({model,editable,disabled,onLocate,onConfirm}:Props) {
  const data = model as { formulaItems?: Reading[]; testResults?: Reading[]; processSteps?: Reading[];
    sourceGroups?: {sampleKey: string; sourceIdentity?: string; calculatedTotal?: number}[] };
  const samples = new Map(data.sourceGroups?.map(group => [group.sampleKey,group]));
  const numbers = new Map(data.processSteps?.filter(r => r.fieldCode === 'sample.number')
    .map(r => [r.sampleKey,String(r.rawValue ?? '').trim()]));
  const rows = [...(data.formulaItems??[]),...(data.processSteps??[]),...(data.testResults??[])]
    .filter(r => r.sourceRefs?.length && r.parseStatus in statuses);
  const [open,setOpen] = useState(false);
  const [pendingOnly,setPendingOnly] = useState(false);
  const [edits,setEdits] = useState<Record<string,string>>({});
  const [selected,setSelected] = useState<React.Key[]>([]);
  const [saving,setSaving] = useState(false);
  const pending = rows.filter(r => r.reviewRequired).length;
  const valueOf = (r:Reading) => edits[r.itemId] ?? String(typeof r.value === 'number'? r.value : r.candidateValue ?? '');
  const confirm = async () => {
    const chosen = rows.filter(r => selected.includes(r.itemId));
    if(chosen.some(r => !valueOf(r).trim() || !Number.isFinite(Number(valueOf(r))) || (r.materialName && Number(valueOf(r))<0))){
      void message.warning('请填写有效数值，配方用量不能为负');
      return;
    }
    setSaving(true);
    try{
      if(await onConfirm(chosen.map(r => ({ itemId:r.itemId,value:valueOf(r).trim() })))) {
        setSelected([]); setEdits({});
      }
    } catch(error){ void message.error(error instanceof Error ? error.message : '数值确认失败'); }
    finally { setSaving(false); }
  };
  return <>
    <Button icon={<NumberOutlined />} disabled={disabled} onClick={()=>{
      setOpen(true);setPendingOnly(pending>0);setSelected([]);setEdits({});
    }}>数值识别{pending>0?' ('+pending+')':''}</Button>
    <Modal title="数值识别" width={1140} open={open} onCancel={()=>setOpen(false)}
      footer={<Space>
        <Button onClick={()=>setOpen(false)}>关闭</Button>
        {editable && <Button type="primary" loading={saving} disabled={!selected.length || disabled}
          onClick={()=>void confirm()}>确认所选 ({selected.length})</Button>}
      </Space>}>
      <Checkbox checked={pendingOnly} onChange={e=>{setPendingOnly(e.target.checked);setSelected([]);}}>仅待确认 ({pending})</Checkbox>
      <Table<Reading> size="small" rowKey="itemId" scroll={{ x: 980, y: 430 }}
        dataSource={pendingOnly? rows.filter(r=>r.reviewRequired):rows}
        pagination={{defaultPageSize:20,showSizeChanger:true}} locale={{emptyText:'没有符合条件的记录'}}
        rowSelection={!editable ? undefined : {selectedRowKeys:selected,onChange:keys=>setSelected(keys),
          getCheckboxProps:r=>({disabled:r.reviewUnit===undefined || saving})}}
        columns={[
          {title:'单元格',width:82,render:(_,r)=><Button type="link" size="small" onClick={()=>{
            setOpen(false);onLocate(r.sourceRefs[0].sheetId,r.sourceRefs[0].cellRange);
          }}>{r.sourceRefs[0].cellRange}</Button>},
          {title:'样品',width:138,render:(_,r)=>numbers.get(r.sampleKey) || samples.get(r.sampleKey)?.sourceIdentity || '未编号'},
          {title:'物料或指标',width:136,render:(_,r)=>r.materialName || r.operation},
          {title:'原始内容',dataIndex:'rawValue',width:176},
          {title:'识别数值',width:130,render:(_,r)=>editable && r.reviewUnit!==undefined ?
            <Input size="small" aria-label={r.sourceRefs[0].cellRange+'识别数值'} value={valueOf(r)} disabled={saving}
              onChange={e=>{setEdits({...edits,[r.itemId]:e.target.value});setSelected(keys=>[...new Set([...keys,r.itemId])]);}}/> :
            (typeof r.value==='number'?r.value:'')},
          {title:'单位',width:68,render:(_,r)=>r.reviewUnit??r.unit},
          {title:'说明',render:(_,r)=>r.observationNote || r.candidates?.map(c=>c.value+c.unit).join('、')},
          {title:'样品合计 (g)',width:105,render:(_,r)=>r.materialName?samples.get(r.sampleKey)?.calculatedTotal??'待补全':''},
          {title:'状态',width:100,render:(_,r)=><Tag color={r.reviewRequired?'orange':r.numericReview?'green':undefined}>
            {r.reviewRequired?'待确认':r.numericReview?'人工确认':statuses[r.parseStatus]}</Tag>},
        ]}/>
    </Modal>
  </>;
}
