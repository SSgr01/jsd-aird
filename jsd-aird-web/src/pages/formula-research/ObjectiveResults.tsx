import { Space, Table, Tag, Typography } from 'antd'
import { formatAnalysisNumber as number, formatAnalysisRange } from '@/utils/format-analysis-number'
import type { OptimizationCandidate, ResearchObservation } from '@/services/ai-rnd/optimization-api'
import { columnLabel, qualityFor, resultFor, type Goal } from './objective-utils'

type Metric = { best: number; mean: number }
type Round = { number: number; metrics?: Record<string, Metric> }

function goalTitle(g: Goal) {
  const direction = g.direction === 'MATCH' ? `目标 ${g.targetValue} ± ${g.tolerance}`
    : g.direction === 'MINIMIZE' ? '最小化' : '最大化'
  return <Space direction="vertical" size={0}>{columnLabel(g)}<Typography.Text type="secondary">{direction}</Typography.Text></Space>
}

export function ObjectiveErrors({ goals, candidates, observations }: {
  goals: Goal[]; candidates: OptimizationCandidate[]; observations: ResearchObservation[]
}) {
  const predictions = new Map(candidates.map(c => [c.id, c]))
  const summaries = goals.flatMap(g => {
    const errors = new Map<string, number>()
    for (const row of observations) {
      if (row.comparisonStatus !== 'COMPARABLE' || Object.keys(row.metrics?.inputChanges ?? {}).length) continue
      const actual = row.metrics?.objectiveValues?.[g.code]
      const candidate = predictions.get(row.candidateId)
      const predicted = candidate && resultFor(candidate, g.code)?.value
      if (actual == null || predicted == null) continue
      const key = row.experimentId && row.sampleKey ? row.experimentId + ':' + row.sampleKey : row.candidateId
      errors.set(key, Math.abs(actual - predicted))
    }
    if (!errors.size) return []
    const mean = [...errors.values()].reduce((sum, v) => sum + v, 0) / errors.size
    return [<span key={g.code}>{columnLabel(g)} <strong>{number(mean)}</strong>（{errors.size} 条）</span>]
  })
  return summaries.length ? <Space wrap><Typography.Text type="secondary">本轮同条件平均绝对误差（MAE）</Typography.Text>{summaries}</Space> : null
}

export function resultColumns(goals: Goal[], observations: ResearchObservation[] = []) {
  if (!goals.length) return []
  return [{ title: '折中分', key: 'compromise', width: 118,
    render: (_: unknown, candidate: OptimizationCandidate) => <Space direction="vertical" size={0}>
      <strong>{qualityFor(candidate).compromiseScore?.toFixed(2)}</strong>
      {qualityFor(candidate).pareto && <Tag color="green">帕累托</Tag>}
    </Space> },
    ...goals.map(g => ({ title: goalTitle(g), key: g.code, width: 200,
      render: (_: unknown, candidate: OptimizationCandidate) => {
        const p = resultFor(candidate, g.code)
        const values = observations.filter(o => o.candidateId === candidate.id && o.comparisonStatus === 'COMPARABLE')
          .flatMap(o => {
            const value = o.metrics?.objectiveValues?.[g.code]
            return value == null ? [] : [{ value, changed: Object.keys(o.metrics?.inputChanges ?? {}).length > 0 }]
          })
        return p && <Space direction="vertical" size={0}>
          <strong>预测 {number(p.value)}</strong>
          <Typography.Text type="secondary">{p.mae != null ? '交叉评估 MAE ' + number(p.mae)
            : p.lower != null && p.upper != null ? `95% 区间 ${formatAnalysisRange(p.lower, p.upper, ' 至 ')}` : '—'}</Typography.Text>
          {values.map(({ value, changed }, i) => <span key={i}>实测 {number(value)} · {changed
            ? '条件已调整' : '偏差 ' + (value > p.value ? '+' : '') + number(value - p.value)}</span>)}
        </Space>
      },
    }))]
}

export function ObjectiveTrends({ goals, rounds }: { goals: Goal[]; rounds: Round[] }) {
  if (!goals.length || !rounds.some(r => r.metrics && Object.keys(r.metrics).length)) return null
  return <section aria-label="各项性能趋势">
    <h3>各轮最佳值与均值</h3>
    <Table rowKey="code" size="small" pagination={false} dataSource={goals} scroll={{ x: 'max-content' }}
      columns={[
        { title: '性能', fixed: 'left', render: (_, g) => goalTitle(g) },
        ...rounds.map(r => ({ title: `第 ${r.number} 轮 · 最佳 / 均值`, key: r.number,
          render: (_: unknown, g: Goal) => {
            const metric = r.metrics?.[g.code]
            return metric ? `${number(metric.best)} / ${number(metric.mean)}` : '—'
          } })),
      ]} />
  </section>
}
