import { InputNumber, Radio } from 'antd'
import { optimizationMethodLabels, type TaskMethod } from '@/services/ai-rnd/optimization-task-api'

const methodOptions: ReadonlyArray<{ method: TaskMethod; use: string }> = [
  { method: 'BAYESIAN', use: '迭代推荐' },
  { method: 'ORTHOGONAL', use: '因素筛选' },
  { method: 'TAGUCHI', use: '降低结果波动' },
  { method: 'HISTORICAL_SURROGATE', use: '根据已有实测挑选候选组合' },
]

export function OptimizationMethodStep({ value, onChange, disabled }: {
  value?: TaskMethod
  onChange?: (value: TaskMethod) => void
  disabled?: boolean
}) {
  return <Radio.Group aria-label="优化方法" className="optimization-method-options" value={value} disabled={disabled}
    onChange={event => onChange?.(event.target.value as TaskMethod)}>
    {methodOptions.map(({ method, use }) => <Radio key={method} value={method}>
      <span className="optimization-method-name">{optimizationMethodLabels[method]}</span>
      <span className="optimization-method-use">{use}</span>
    </Radio>)}
  </Radio.Group>
}

export function HistoricalSurrogateSettings({ count, onChange, disabled }: {
  count: number; onChange: (count: number) => void; disabled?: boolean
}) {
  return <>
    <h3>推荐设置</h3>
    <label className="optimization-input-label">推荐组数
      <InputNumber min={1} max={96} precision={0} value={count} onChange={value => {
        if (value != null) onChange(value)
      }} disabled={disabled} />
    </label>
  </>
}
