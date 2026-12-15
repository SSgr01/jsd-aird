import { Select, Tooltip } from 'antd'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'
import { useState } from 'react'
import { columnLabel } from './objective-utils'

type Column = { code: string; name: string; unit?: string }
type Reading = { inputs: Record<string, unknown>; outputs: Record<string, unknown> }

export function FactorCorrelationChart({ factors, targets, readings, loading = false, failed = false }: {
  factors: Column[]; targets: Column[]; readings: Reading[]; loading?: boolean; failed?: boolean
}) {
  const [code, setCode] = useState<string>()
  const target = targets.find(item => item.code === code) ?? targets[0]
  if (!target) return null
  const rows = factors.flatMap(factor => {
    const data = readings.flatMap(reading => {
      const x = reading.inputs[factor.code], y = reading.outputs[target.code]
      return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? [{ x, y }] : []
    })
    if (data.length < 3) return []
    const meanX = data.reduce((sum, row) => sum + row.x, 0) / data.length
    const meanY = data.reduce((sum, row) => sum + row.y, 0) / data.length
    let xx = 0, yy = 0, xy = 0
    for (const { x, y } of data) {
      const dx = x - meanX, dy = y - meanY
      xx += dx * dx
      yy += dy * dy
      xy += dx * dy
    }
    const r = xy / Math.sqrt(xx * yy)
    return Number.isFinite(r) ? [{ ...factor, r: Math.max(-1, Math.min(1, r)), count: data.length }] : []
  }).sort((a, b) => Math.abs(b.r) - Math.abs(a.r))
  return <section className="history-chart-section" aria-label="因素与目标关系">
    <header className="history-chart-header">
      <h3>因素与目标关系</h3>
      {targets.length > 1 && <Select aria-label="相关图评价指标" value={target.code} onChange={setCode}
        options={targets.map(item => ({ value: item.code, label: columnLabel(item) }))} />}
    </header>
    {loading || failed || !rows.length ? <p className="history-chart-empty">
      {loading ? '正在读取各轮实测数据…' : failed ? '实测数据读取失败，请刷新后重试。' : '至少需要 3 组有变化的数值型因素与对应目标读数。'}
    </p> : <>
      <div className="history-correlation" role="group" aria-label={target.name + '与因素的 Pearson 相关系数'}>
        {rows.map(row => <div className="history-correlation-row" key={row.code}>
          <span>{columnLabel(row)}</span>
          <div className="history-correlation-track">
            <Tooltip title={`${row.count} 条可比实测 · r = ${formatAnalysisNumber(row.r)}`}>
              <button type="button" className={row.r < 0 ? 'is-negative' : ''} aria-label={`${row.name}，相关系数 ${formatAnalysisNumber(row.r)}，${row.count} 条`}
                style={{ left: `${50 + Math.min(0, row.r) * 50}%`, width: `${Math.abs(row.r) * 50}%` }} />
            </Tooltip>
          </div>
          <strong>{formatAnalysisNumber(row.r)}</strong>
        </div>)}
        <div className="history-correlation-row history-correlation-axis"><span>相关系数</span>
          <div><span>−1</span><span>−0.5</span><span>0</span><span>0.5</span><span>1</span></div>
        </div>
      </div>
      <p className="history-chart-note">仅统计可比实测的数值型因素。相关系数反映线性关联，不能用于判定因果。</p>
    </>}
  </section>
}
