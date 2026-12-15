import { Select, Space, Table } from 'antd'
import { formatAnalysisNumber as format } from '@/utils/format-analysis-number'
import { useState } from 'react'
import type { HistoryDatasetColumn, OptimizationRun } from '@/services/ai-rnd/optimization-api'
import { columnLabel, qualityFor, resultFor, type Goal } from './objective-utils'
import { ParetoPlot } from './ParetoPlot'

type FrozenHistory = {
  features?: { code: string }[]
  columns?: HistoryDatasetColumn[]
  rows?: Record<string, unknown>[]
}

function levels(rows: Record<string, unknown>[], feature: string, target: string) {
  const data = rows.flatMap(row => {
    const x = row[feature], y = row[target]
    return (typeof x === 'string' || typeof x === 'number') && typeof y === 'number' ? [{ x, y }] : []
  })
  const numeric = data.every(row => typeof row.x === 'number')
  const distinct = new Set(data.map(row => row.x))
  const min = numeric ? Math.min(...data.map(row => Number(row.x))) : 0
  const max = numeric ? Math.max(...data.map(row => Number(row.x))) : 0
  const step = (max - min) / 5
  const grouped = new Map<string | number, { sum: number; count: number }>()
  for (const { x, y } of data) {
    const key = numeric && distinct.size > 8 ? Math.min(4, Math.floor((Number(x) - min) / step)) : x
    const stats = grouped.get(key) ?? { sum: 0, count: 0 }
    grouped.set(key, { sum: stats.sum + y, count: stats.count + 1 })
  }
  return [...grouped].sort(([a], [b]) => numeric ? Number(a) - Number(b) : String(a).localeCompare(String(b)))
    .map(([key, stats]) => ({
      label: numeric && distinct.size > 8
        ? `${format(min + Number(key) * step)} 至 ${format(min + (Number(key) + 1) * step)}` : String(key),
      mean: stats.sum / stats.count, count: stats.count,
    }))
}

export function HistoricalObjectiveAnalysis({ run, goals, paretoOnly }: {
  run: OptimizationRun; goals: Goal[]; paretoOnly: boolean
}) {
  const [selected, setSelected] = useState<string>()
  const request = run.frozenRequest as FrozenHistory
  const target = goals.find(goal => goal.code === selected) ?? goals[0]
  if (!target) return null
  const points = run.candidates
    .map((candidate, index) => ({ number: index + 1, pareto: Boolean(qualityFor(candidate).pareto) }))
    .filter(row => !paretoOnly || row.pareto)
  const effects = (request.features ?? []).flatMap(({ code }) => {
    const groups = levels(request.rows ?? [], code, target.code)
    if (!groups.length) return []
    const means = groups.map(group => group.mean)
    const column = request.columns?.find(item => item.code === code)
    return [{ code, name: column ? columnLabel(column) : code, groups, range: Math.max(...means) - Math.min(...means) }]
  }).sort((a, b) => b.range - a.range)
  return <section>
    {goals.length > 1 && <><h3>本轮候选预测的帕累托前沿</h3><ParetoPlot targets={goals} ranks={points} value={(number, goal) => {
      const candidate = run.candidates[number - 1]
      return candidate ? resultFor(candidate, goal.code)?.value : undefined
    }} /></>}
    <h3>历史样本的因素水平效应</h3>
    <Space wrap>
      <Select aria-label="因素效应评价指标" value={target.code} onChange={setSelected}
        options={goals.map(goal => ({ value: goal.code, label: columnLabel(goal) }))} />
      <span>按本轮训练样本汇总，均值差异不代表因果。</span>
    </Space>
    <Table rowKey="code" size="small" pagination={false} scroll={{ x: 'max-content' }} dataSource={effects} columns={[
      { title: '因素', dataIndex: 'name' },
      { title: '各水平实测均值', render: (_, row) => <Space wrap>
        {row.groups.map(group => <span key={group.label}>{group.label} → {format(group.mean)}（{group.count} 条）</span>)}
      </Space> },
      { title: '水平间极差', render: (_, row) => format(row.range) },
    ]} />
  </section>
}
