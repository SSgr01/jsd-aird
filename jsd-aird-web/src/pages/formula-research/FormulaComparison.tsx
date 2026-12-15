import { InputNumber, Space, Table, Typography } from 'antd'
import { formatAnalysisNumber as format } from '@/utils/format-analysis-number'
import { columnLabel, goalsFor, resultFor } from './objective-utils'
import { useState } from 'react'
import type { HistoryDatasetColumn, HistoryDatasetRow, OptimizationRun } from '@/services/ai-rnd/optimization-api'

type Snapshot = {
  compositionGroups?: { codes: string[]; total: number }[]
  columns?: HistoryDatasetColumn[]
  features?: { code: string; minimum?: number; maximum?: number }[]
  target: string
  baseRows?: HistoryDatasetRow[]
  formulaTotal?: number
}

type Values = HistoryDatasetRow['values']

function estimate(rows: HistoryDatasetRow[], features: NonNullable<Snapshot['features']>, inputs: Values, code: string) {
  const distances: { distance: number; y: number }[] = []
  for (const { values } of rows) {
    const y = values[code]
    if (typeof y !== 'number') continue
    let distance = 0
    for (const feature of features) {
      const x = inputs[feature.code], v = values[feature.code]
      if (x == null || v == null || v === '') { distance = Infinity; break }
      if (typeof x === 'number' && typeof v === 'number') {
        distance += ((x - v) / ((feature.maximum ?? 0) - (feature.minimum ?? 0) || 1)) ** 2
      } else if (x !== v) { distance = Infinity; break }
    }
    if (Number.isFinite(distance)) distances.push({ distance, y })
  }
  if (distances.length < 4) return '数据不足'
  const nearest = distances.sort((a, b) => a.distance - b.distance).slice(0, 4)
  const weight = (d: number) => 1 / Math.max(1e-8, Math.sqrt(d))
  return format(nearest.reduce((sum, r) => sum + weight(r.distance) * r.y, 0)
    / nearest.reduce((sum, r) => sum + weight(r.distance), 0))
}

export function FormulaComparison({ run }: { run: OptimizationRun }) {
  const [batch, setBatch] = useState<number | null>(100)
  const snapshot = run.frozenRequest as Snapshot | undefined
  const group = snapshot?.compositionGroups?.[0]
  if (!snapshot || !group || !run.candidates.length) return null
  const { columns = [], features = [], baseRows = [] } = snapshot
  const find = (code: string) => columns.find(c => c.code === code)
  const label = (code: string) => {
    const c = find(code)
    return c ? columnLabel(c) : code
  }
  const grams = snapshot.formulaTotal ?? batch
  const input = run.candidates.map(c => c.inputs as Values)
  const rows = group.codes.map(code => {
    const c = find(code)
    const name = c?.name.replace(/质量百分比$|用量$/, '') || code
    const material = c?.materialCode && !name.includes(c.materialCode) ? `${c.materialCode} · ${name}` : name
    return { key: code, name: material, values: input.map(values => {
      if (typeof values[code] !== 'number') return '缺失'
      const fraction = values[code] / group.total
      return `${grams ? format(fraction * grams) + ' g · ' : ''}${format(fraction * 100)}%`
    }) }
  })
  rows.push({ key: 'total', name: '配方合计', values: input.map(values => {
    const total = group.codes.reduce((sum, code) => sum + Number(values[code]), 0)
    return Math.abs(total - group.total) < 0.001 ? `${grams ? grams + ' g · ' : ''}100%` : '合计异常'
  }) })
  for (const { code } of features) if (!group.codes.includes(code)) {
    rows.push({ key: code, name: '工艺 · ' + label(code), values: input.map(v => {
      const value = v[code]
      return typeof value === 'number' ? format(value) : String(value ?? '缺失')
    }) })
  }
  rows.push({ key: snapshot.target, name: '预测 · ' + label(snapshot.target), values: run.candidates.map(candidate => {
    const results = candidate.results as { targets?: { targetId: string; result?: { value?: number } }[] }
    const value = results?.targets?.find(t => t.targetId === snapshot.target)?.result?.value
    return value == null ? '无预测' : format(value)
  }) })
  const goals = goalsFor(snapshot)
  for (const goal of goals.slice(1)) {
    rows.push({ key: goal.code, name: '预测 · ' + label(goal.code), values: run.candidates.map(candidate => {
      const p = resultFor(candidate, goal.code)
      return p ? format(p.value) : '—'
    }) })
  }
  const other = columns.filter(c => c.kind === 'NUMERIC' && c.code !== snapshot.target && !goals.some(g => g.code === c.code)
    && !features.some(f => f.code === c.code) && (c.code.startsWith('result:') || c.code.startsWith('table:'))
    && baseRows.some(r => typeof r.values[c.code] === 'number'))
  for (const c of other) rows.push({ key: c.code, name: '估算 · ' + label(c.code),
    values: input.map(v => estimate(baseRows, features, v, c.code)) })
  return <section aria-label="配方横向对比">
    <Space wrap>
      <h3>配方横向对比</h3>
      {!snapshot.formulaTotal && <label>换算批量（g） <InputNumber min={0.001} value={batch} onChange={setBatch} /></label>}
    </Space>
    <Table size="small" rowKey="key" dataSource={rows} pagination={false} tableLayout="fixed"
      style={{ fontVariantNumeric: 'tabular-nums' }} scroll={{ x: 148 + run.candidates.length * 114 }}
      columns={[{ title: '原料 / 参数 / 性能', dataIndex: 'name', fixed: 'left', width: 148 },
        ...run.candidates.map((c, i) => ({ title: c.title, key: c.id, align: 'right' as const,
          render: (_: unknown, row: typeof rows[number]) => {
            const value = row.values[i]
            if (row.key === snapshot.target) return <strong>{value}</strong>
            if (!group.codes.includes(row.key) && row.key !== 'total') return value
            const [amount, percent] = value?.split(' · ') ?? []
            return <>{amount}{percent && <div><Typography.Text type="secondary">{percent}</Typography.Text></div>}</>
          } }))]} />
    {other.length > 0 && <Typography.Text type="secondary">辅助估算取本批历史样品中最相近的 4 条记录，按距离加权，仅供参考，不参与方案排序。</Typography.Text>}
  </section>
}
