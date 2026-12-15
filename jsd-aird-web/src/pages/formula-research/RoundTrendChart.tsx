import { Select, Space, Tooltip } from 'antd'
import { formatAnalysisNumber as format, formatAnalysisTicks } from '@/utils/format-analysis-number'
import { useState } from 'react'
import type { BayesianTaskRound } from '@/services/ai-rnd/optimization-task-api'
import { columnLabel, type Goal } from './objective-utils'

const series = [{ key: 'best', label: '本轮最佳' }, { key: 'mean', label: '本轮均值' }] as const

export function RoundTrendChart({ goals, rounds, primaryCode }: {
  goals: Goal[]; rounds: BayesianTaskRound[]; primaryCode?: string
}) {
  const [code, setCode] = useState<string>()
  const goal = goals.find(item => item.code === code) ?? goals[0]
  if (!goal) return null
  const points = rounds.map(round => ({
    round: round.number,
    best: finite(round.metrics?.[goal.code]?.best ?? (goal.code === primaryCode ? round.bestValue : undefined)),
    mean: finite(round.metrics?.[goal.code]?.mean ?? (goal.code === primaryCode ? round.mean : undefined)),
  }))
  const values = points.flatMap(point => [point.best, point.mean].filter((v): v is number => v != null && Number.isFinite(v)))
  const low = Math.min(...values), high = Math.max(...values)
  const padding = high === low ? Math.max(Math.abs(low) * 0.025, 0.001) : (high - low) * 0.10
  const min = low - padding, max = high + padding
  const ticks = values.length ? Array.from({ length: 5 }, (_, index) => min + (max - min) * index / 4) : []
  const labels = formatAnalysisTicks(ticks)
  const left = 78, right = 764, top = 17, bottom = 210
  const x = (index: number) => points.length <= 1 ? (left + right) / 2 : left + (right - left) * index / (points.length - 1)
  const y = (value: number) => bottom - (bottom - top) * (value - min) / (max - min)
  const shownEvery = Math.max(1, Math.ceil(points.length / 8))
  return <section className="history-chart-section" aria-label="逐轮实测趋势图">
    <header className="history-chart-header">
      <h3>逐轮实测趋势</h3>
      {goals.length > 1 && <Select aria-label="趋势图评价指标" value={goal.code} onChange={setCode}
        options={goals.map(item => ({ value: item.code, label: columnLabel(item) }))} />}
    </header>
    {values.length ? <figure className="history-chart-figure">
      <svg viewBox="0 0 800 246" role="img" aria-label={goal.name + '逐轮最佳值和均值'} className="history-trend-svg">
        {ticks.map((value, index) => {
          return <g key={index}>
            <line className="history-chart-grid" x1={left} x2={right} y1={y(value)} y2={y(value)} />
            <text x={left - 8} y={y(value)} textAnchor="end" dominantBaseline="middle">{labels[index]}</text>
          </g>
        })}
        {points.map((point, index) => (index % shownEvery === 0 || index === points.length - 1) &&
          <text key={point.round} y={bottom + 22} x={x(index)} textAnchor="middle">第 {point.round} 轮</text>)}
        {series.map(({ key, label }) => <g key={key} className={`history-trend-${key}`}>
          {points.map((point, index) => {
            const value = point[key]
            const prior = points[index - 1]?.[key]
            if (value == null) return null
            return <g key={point.round}>
              {prior != null && <line x1={x(index - 1)} y1={y(prior)} x2={x(index)} y2={y(value)} className="history-trend-line" />}
              <Tooltip title={`第 ${point.round} 轮 · ${label} ${format(value)}`}>
                <circle cx={x(index)} cy={y(value)} r="4" tabIndex={0} aria-label={`第 ${point.round} 轮 ${label} ${format(value)}`} />
              </Tooltip>
            </g>
          })}
        </g>)}
      </svg>
      <figcaption><Space size={20}>
        {series.map(({ key, label }) => <span key={key} className={`history-trend-key history-trend-${key}`}><i />{label}</span>)}
        <span>{columnLabel(goal)}</span>
      </Space></figcaption>
    </figure> : <p className="history-chart-empty">该指标暂无可比实测数据。</p>}
  </section>
}

function finite(value?: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
