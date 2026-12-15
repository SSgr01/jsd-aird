import { Select, Space, Tag, Tooltip } from 'antd'
import { formatAnalysisNumber as format, formatAnalysisTicks } from '@/utils/format-analysis-number'
import { useState } from 'react'
import { columnLabel } from './objective-utils'

type PlotTarget = { name: string; unit?: string }
type PlotRank = { number: number; pareto: boolean; label?: string }
const metricLabel = columnLabel

export function ParetoPlot<T extends PlotTarget>({ targets, ranks, value }: {
  targets: T[]; ranks: PlotRank[]; value: (number: number, target: T) => number | null | undefined
}) {
  const [x, setX] = useState(0)
  const [y, setY] = useState(1)
  const horizontal = targets[x] ?? targets[0]!
  const vertical = targets[y] ?? targets[1]!
  const points = ranks.flatMap(row => {
    const a = value(row.number, horizontal), b = value(row.number, vertical)
    return a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b) ? [] : [{ ...row, a, b }]
  })
  if (!points.length) return null
  const xMin = Math.min(...points.map(p => p.a)), xMax = Math.max(...points.map(p => p.a))
  const yMin = Math.min(...points.map(p => p.b)), yMax = Math.max(...points.map(p => p.b))
  const [xStart, xEnd] = formatAnalysisTicks([xMin, xMax])
  const [yStart, yEnd] = formatAnalysisTicks([yMin, yMax])
  const position = (v: number, lo: number, hi: number) => lo === hi ? 50 : 100 * (v - lo) / (hi - lo)
  const axes = targets.map((goal, i) => ({ label: metricLabel(goal), value: i }))
  return <div style={{ marginBlock: 16 }}>
    <Space wrap>
      <label>横轴 <Select aria-label="帕累托横轴" value={x} onChange={setX}
        options={axes.map(option => ({ ...option, disabled: option.value === y }))} /></label>
      <label>纵轴 <Select aria-label="帕累托纵轴" value={y} onChange={setY}
        options={axes.map(option => ({ ...option, disabled: option.value === x }))} /></label>
      <Tag color="green">帕累托解</Tag><Tag>其他实验</Tag>
    </Space>
    <div role="group" aria-label={`帕累托散点图 · ${metricLabel(horizontal)} / ${metricLabel(vertical)}`}
      style={{ marginBlock: 12, border: '1px solid var(--ant-color-border-secondary, #d9d9d9)', padding: '12px 16px' }}>
      <div>{metricLabel(vertical)} · {yEnd}</div>
      <div style={{ height: 200, margin: '10px 8px', position: 'relative', borderLeft: '1px solid #9ca3af', borderBottom: '1px solid #9ca3af' }}>
        {[...points].sort((a, b) => Number(a.pareto) - Number(b.pareto)).map(point => {
          const label = `${point.label ?? `第 ${point.number} 组`} · ${horizontal.name} ${format(point.a)} · ${vertical.name} ${format(point.b)} · ${point.pareto ? '帕累托解' : '其他实验'}`
          return <Tooltip key={point.number} title={label} trigger={['hover', 'focus', 'click']}>
            <button type="button" aria-label={label} style={{
              position: 'absolute', left: `${position(point.a, xMin, xMax)}%`, bottom: `${position(point.b, yMin, yMax)}%`,
              transform: 'translate(-50%, 50%)', width: 12, height: 12, padding: 0, borderRadius: '50%',
              border: '1px solid #fff', background: point.pareto ? '#15803d' : '#64748b', cursor: 'pointer',
            }} />
          </Tooltip>
        })}
      </div>
      <div>{metricLabel(vertical)} · {yStart}</div>
      <div style={{ display: 'flex', gap: 12, justifyContent: 'space-between' }}>
        <span>{xStart}</span><span>{metricLabel(horizontal)}</span><span>{xEnd}</span>
      </div>
    </div>
  </div>
}
