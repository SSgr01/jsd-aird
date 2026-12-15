import { InputNumber, Select, Space } from 'antd'
import type { HistoryDatasetColumn } from '@/services/ai-rnd/optimization-api'
import type { OptimizationDirection } from '@/services/ai-rnd/optimization-task-api'
import { columnLabel } from './objective-utils'
import { NominalTargetFields, type NominalTargetValues } from './NominalTargetFields'

export type AdditionalTarget = NominalTargetValues & { code: string; direction: OptimizationDirection; weight?: number }

export function ObjectiveWeight({ name, value, onChange, disabled }: {
  name: string; value?: number; onChange: (weight: number) => void; disabled?: boolean
}) {
  return <label>权重 <InputNumber aria-label={`${name}权重`} min={0.000001} max={1000}
    value={value ?? 1} disabled={disabled} onChange={weight => { if (weight != null) onChange(weight) }} /></label>
}

export function AdditionalTargets({ columns, excluded, value, onChange, disabled }: {
  columns: HistoryDatasetColumn[]
  excluded: string[]
  value: AdditionalTarget[]
  onChange: (goals: AdditionalTarget[]) => void
  disabled?: boolean
}) {
  const options = columns.filter(c => c.kind === 'NUMERIC' && !excluded.includes(c.code))
    .map(c => ({ value: c.code, label: columnLabel(c) }))
  return <div className="optimization-input-label">
    <span>其他优化目标</span>
    <Select aria-label="其他优化目标" mode="multiple" placeholder="选择参与联合优化的性能" allowClear
      style={{ width: '100%' }} options={options} optionFilterProp="label" disabled={disabled}
      value={value.map(g => g.code)} onChange={(codes: string[]) => onChange(codes.map(code =>
        value.find(g => g.code === code) ?? { code, direction: 'MAXIMIZE' }))} />
    {value.map(goal => {
      const c = columns.find(item => item.code === goal.code)
      const update = (next: AdditionalTarget) => onChange(value.map(g => g.code === goal.code ? next : g))
      return <Space key={goal.code} wrap>
        <strong>{c?.name}</strong>
        <Select aria-label={`${c?.name}优化方向`} value={goal.direction} disabled={disabled}
          onChange={direction => update({ code: goal.code, direction, weight: goal.weight })}
          options={[{ value: 'MAXIMIZE', label: '最大化' }, { value: 'MINIMIZE', label: '最小化' }, { value: 'MATCH', label: '接近目标值' }]} />
        {goal.direction === 'MATCH' && <NominalTargetFields value={goal} unit={c?.unit} disabled={disabled}
          onChange={v => update({ ...goal, ...v })} />}
        <ObjectiveWeight name={c?.name ?? goal.code} value={goal.weight} disabled={disabled}
          onChange={weight => update({ ...goal, weight })} />
      </Space>
    })}
  </div>
}
