import { Alert, Button, Collapse, InputNumber, Select, Space, Table } from 'antd'
import { useEffect, useState } from 'react'
import { httpClient } from '@/services/http/client'
import { readFormulaContext } from '@/services/ai-rnd/formula-design-api'
import { formatPredictionNumber as number } from '../performance-prediction/performance-prediction-utils'

export type InputModel = { targetId: string; modelVersionId: string; name: string; inputMode: 'RECIPE' | 'NUMERIC' }
type Bound = { minimum: number; maximum: number }
type History = { trainingCount: number; total?: Bound; btNi?: Bound; materials: Record<string, Bound> }
type Context = { models: InputModel[]; history?: Record<string, History>; families?: string[] }
type Goal = { target?: number; tolerancePercent: number }
type TargetResult = { targetId: string; name: string; lower: number; upper: number; prediction: number; deviationPercent: number; passed: boolean }
type Candidate = { materials: Record<string, number>; total: number | null; family: string | null; btNi: number | null; nearestBatch: string;
  historicalDistancePercent: number; blended: boolean; results: TargetResult[]; passed: boolean }
type Result = { historyCount: number; evaluatedCount: number; matchedCount: number; candidates: Candidate[] }
const endpoint = '/api/v1/ai/rnd/formula-designs/model-inputs'
const range = (r: Bound) => `${number(r.minimum)}～${number(r.maximum)}`

export async function listInputModels() {
  return (await readFormulaContext<Context>(endpoint)).models
}

export function ModelInputPrediction({ ids, recipe, permission, onBusy }: {
  ids: string[]
  recipe: boolean
  permission: boolean
  onBusy: (busy: boolean) => void
}) {
  const [context, setContext] = useState<Context>()
  const [goals, setGoals] = useState<Record<string, Goal>>({})
  const [family, setFamily] = useState<string>()
  const [total, setTotal] = useState<number>()
  const [totalTolerance, setTotalTolerance] = useState(.05)
  const [count, setCount] = useState(5)
  const [result, setResult] = useState<Result>()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setResult(undefined)
    void readFormulaContext<Context>(endpoint, ids, controller.signal)
      .then(response => { if (!controller.signal.aborted) setContext(response) })
      .catch(() => { if (!controller.signal.aborted) setError('历史范围加载失败，请重试。') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [ids, refresh])

  const models = context?.models ?? []
  const selected = models.filter(model => ids.includes(model.targetId))
  if (recipe) selected.sort((a, b) => Number.parseFloat(a.name) - Number.parseFloat(b.name))
  const setGoal = (id: string, update: Partial<Goal>) => {
    setResult(undefined)
    setGoals(current => ({ ...current, [id]: { tolerancePercent: 5, ...current[id], ...update } }))
  }
  const submit = async () => {
    setBusy(true)
    onBusy(true)
    setError('')
    setResult(undefined)
    try {
      const response = await httpClient.post<{ data: Result }>(endpoint, {
        goals: selected.map(model => ({ targetId: model.targetId, modelVersionId: model.modelVersionId, ...goals[model.targetId] })),
        family: recipe ? family : undefined, total: recipe ? total : undefined, totalTolerance, count,
      }, { timeout: 145_000 })
      setResult(response.data.data)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '配方搜索失败，请重试。')
    } finally { setBusy(false); onBusy(false) }
  }

  return <>
    {error && <Alert type="error" showIcon message={error} action={<Button onClick={() => setRefresh(value => value + 1)}>重试加载</Button>} />}
    <section className="formula-input-panel">
      <div className="formula-panel-heading"><h3>目标与条件</h3></div>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Table size="small" pagination={false} rowKey="targetId" loading={loading}
          dataSource={selected} scroll={{ x: 530 }} columns={[
            { title: '目标性能', dataIndex: 'name' },
            { title: recipe ? '目标黏度' : '目标值', width: 146, render: (_, model) =>
              <InputNumber aria-label={model.name + '目标值'} placeholder="填写目标值" min={recipe ? .000001 : undefined}
                style={{ width: '100%' }} disabled={busy} value={goals[model.targetId]?.target}
                onChange={target => setGoal(model.targetId, { target: target ?? undefined })} /> },
            { title: '允许偏差（±%）', width: 124, render: (_, model) =>
              <InputNumber aria-label={model.name + '允许偏差'} min={.01} max={100} style={{ width: '100%' }}
                disabled={busy} value={goals[model.targetId]?.tolerancePercent ?? 5}
                onChange={value => setGoal(model.targetId, { tolerancePercent: value ?? 5 })} /> },
            { title: '预测达标区间', width: 156, render: (_, model) => {
              const goal = goals[model.targetId]
              if (goal?.target === undefined) return '—'
              const { target } = goal
              const radius = Math.abs(target) * (goal.tolerancePercent / 100)
              return range({ minimum: target - radius, maximum: target + radius })
            } },
          ]} />
        {context?.history && ids.length > 0 && !loading && <Collapse size="small" items={[{ key: 'ranges', label: '训练范围', children:
          selected.map(model => {
            const history = context.history?.[model.targetId]
            return history && <details key={model.targetId}>
              <summary>{model.name} · {history.trainingCount} 条训练记录{history.total && history.btNi && <> · 总投料 {range(history.total)} g · BT:Ni {range(history.btNi)}</>}</summary>
              <Table size="small" pagination={false} rowKey="name" dataSource={Object.entries(history.materials).map(([name, limits]) => ({ name, limits }))}
                columns={[{ title: recipe ? '原料' : '输入字段', dataIndex: 'name' }, { title: recipe ? '历史用量（g）' : '训练取值范围', render: (_, item) => range(item.limits) }]} />
            </details>
          }) }]} />}
        <Space wrap align="end">
          {recipe && <><label>配方体系<br /><Select aria-label="配方体系" disabled={busy || loading} style={{ minWidth: 142 }} value={family ?? ''}
            options={[{ value: '', label: '按历史体系搜索' }, ...(context?.families ?? []).map(value => ({ value, label: value }))]}
            onChange={value => { setResult(undefined); setFamily(value || undefined) }} /></label>
          <label>总投料（可选）<br /><InputNumber aria-label="总投料" addonAfter="g" disabled={busy} min={.01} value={total}
            onChange={value => { setResult(undefined); setTotal(value ?? undefined) }} /></label>
          {total !== undefined && <label>总量允许偏差<br /><InputNumber aria-label="总量允许偏差" addonAfter="g" disabled={busy} min={0}
            value={totalTolerance} onChange={value => { setResult(undefined); setTotalTolerance(value ?? 0) }} /></label>}</>}
          <label>推荐数量<br /><InputNumber aria-label="推荐数量" disabled={busy} min={1} max={16} precision={0} value={count}
            onChange={value => { setResult(undefined); setCount(value ?? 5) }} /></label>
          <Button type="primary" loading={busy} disabled={!permission || loading || !selected.length || !context?.history
            || selected.some(model => { const value = goals[model.targetId]?.target; return value === undefined || (recipe ? value <= 0 : value === 0) })} onClick={() => void submit()}>生成配方方案</Button>
        </Space>
      </Space>
    </section>
    {result && <section className="formula-results-panel" aria-label="镍浆配方方案">
      <div className="formula-panel-heading"><h3>配方方案</h3><span>已评分 {result.evaluatedCount} 组 · 预测达标 {result.matchedCount} 组</span></div>
      {result.evaluatedCount === 0 ? <Alert type="warning" showIcon message="本次搜索未找到同时满足历史范围和所选投料条件的配方。" />
        : <Table size="small" pagination={false} scroll={{ x: 850 }} rowKey={row => JSON.stringify(row.materials)}
          dataSource={result.candidates} expandable={{ expandedRowRender: row => <Space wrap size={[18, 6]}>
            {Object.entries(row.materials).map(([name, value]) => <span key={name}>{name} <strong>{number(value)}</strong>{recipe && " g"}</span>)}
          </Space> }} columns={[
            ...(recipe ? [
              { title: '配方体系', key: 'family', render: (_: unknown, row: Candidate) => row.family },
              { title: '总投料（g）', key: 'total', render: (_: unknown, row: Candidate) => row.total == null ? '—' : number(row.total) },
              { title: 'BT:Ni', key: 'btNi', render: (_: unknown, row: Candidate) => row.btNi == null ? '—' : number(row.btNi) },
            ] : []),
            { title: recipe ? '历史配方核对' : '训练记录', render: (_, row) => recipe ? <>
              {row.blended ? '同组分插值' : '历史配方'}<br />
              {row.nearestBatch} · 组分占比差 {number(row.historicalDistancePercent)}%</> : row.nearestBatch },
            { title: '预测值与偏差', render: (_, row) => row.results.map(item => <div key={item.targetId}>
              {item.name} {number(item.prediction)} · {item.deviationPercent > 0 ? '+' : ''}{number(item.deviationPercent)}%
              {' · '}{item.passed ? '达标' : '未达标'}</div>) },
            { title: '结论', render: (_, row) => row.passed ? '预测达标 · 待实测' : '目标未全部达标' },
          ]} />}
    </section>}
  </>
}
