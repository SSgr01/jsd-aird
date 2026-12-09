import { Table } from 'antd'
import type { OrthogonalTask } from '@/services/ai-rnd/optimization-task-api'

type Combination = NonNullable<OrthogonalTask['robustness']>['combinations'][number]
const format = (value?: number | null) => value == null ? '—'
  : value.toLocaleString('zh-CN', { maximumSignificantDigits: 8 })

export function TaguchiAnalysis({ task }: { task: OrthogonalTask }) {
  const { definition, robustness } = task
  const controls = definition.factors.filter(factor => factor.role === 'CONTROL')
  const best = new Set(robustness?.recommended)
  const direction = definition.target.direction === 'MAXIMIZE'
  const match = definition.target.direction === 'MATCH'
  const rankLabel = match ? '按综合偏差由小到大' : robustness?.ranking === 'SIGNAL_TO_NOISE' ? '按信噪比由高到低'
    : direction ? '按最差条件下的实测值由高到低' : '按最差条件下的实测值由低到高'
  const target = definition.target.unit ? `${definition.target.name}（${definition.target.unit}）` : definition.target.name
  return <section className="optimization-sheet">
    <div className="optimization-section-title">
      <div><h2>稳健性分析</h2><span>{target} · {match
        ? `目标 ${format(definition.target.targetValue)} ± ${format(definition.target.tolerance)}`
        : direction ? '越大越好' : '越小越好'}</span></div>
      <span>可比读数 {task.analysis.comparable} / {task.matrix.length}</span>
    </div>
    {best.size > 0 ? <div className="optimization-priority optimization-taguchi-ranking">
      <strong>推荐控制组合 {Array.from(best).join('、')}</strong>
      <span>{rankLabel}</span>
    </div> : <p className="optimization-muted">尚无覆盖全部噪声条件和重复的控制组合。</p>}
    <Table<Combination> rowKey="number" className="optimization-taguchi-results" size="small" pagination={false}
      scroll={{ x: match ? 1100 : 900 }} dataSource={robustness?.combinations ?? []} columns={[
        { title: '控制组合', width: 120, render: (_, row) => `内表 ${row.number}${best.has(row.number) ? ' · 推荐' : ''}` },
        { title: '控制水平', width: 185, render: (_, row) => <span className="optimization-wrap">
          {row.settings.map((value, index) => `${controls[index]?.name} ${value}`).join(' · ')}
        </span> },
        { title: '噪声覆盖', width: 104, render: (_, row) => `${row.coveredNoise} / ${row.plannedNoise}` },
        { title: '可比 / 已填 / 计划', width: 126, render: (_, row) => `${row.comparable} / ${row.measured} / ${row.planned}` },
        { title: '均值', width: 80, align: 'right', render: (_, row) => format(row.mean) },
        { title: '样本方差', width: 84, align: 'right', render: (_, row) => format(row.variance) },
        { title: '实测范围', width: 122, align: 'right', render: (_, row) =>
          row.minimum == null ? '—' : `${format(row.minimum)} 至 ${format(row.maximum)}` },
        ...(match ? [
          { title: '均值偏离', width: 90, align: 'right' as const, render: (_: unknown, row: Combination) => format(row.meanDeviation) },
          { title: '综合偏差', width: 90, align: 'right' as const, render: (_: unknown, row: Combination) => format(row.rootMeanSquareDeviation) },
          { title: '容差内 / 可比', width: 110, align: 'right' as const, render: (_: unknown, row: Combination) =>
            row.withinTolerance == null ? '—' : `${row.withinTolerance} / ${row.comparable}` },
        ] : [{ title: '信噪比（dB）', width: 110, align: 'right' as const, render: (_: unknown, row: Combination) => format(row.signalToNoise) }]),
      ]} />
    <p className="optimization-muted">均值、方差和范围只统计符合计划条件的实测。每个噪声组合的所有重复均可比时，该噪声组合才计入覆盖。</p>
    {match && <p className="optimization-muted">综合偏差用实测值到目标值的均方根偏差衡量，同时计入偏离和波动。</p>}
    {robustness?.ranking === 'WORST_CASE' && <p className="optimization-muted">
      部分完整组合的读数超出当前信噪比适用范围，推荐依据各组合的最差实测值。
    </p>}
  </section>
}
