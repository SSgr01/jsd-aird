import './training-evaluation.css'

type Bar = { id?: string; label: string; value: unknown; text: string; tone: 'model' | 'reference' | 'test' }

export function EvaluationBars({ bars, ceiling = 0, floor = 0 }: { bars: Bar[]; ceiling?: number; floor?: number }) {
  const values = bars.flatMap(bar => typeof bar.value === 'number' && Number.isFinite(bar.value) ? [bar.value] : [])
  const magnitude = Math.max(ceiling, Math.abs(floor), ...values.map(Math.abs)) || 1
  const minimum = Math.min(floor, 0, ...values) / magnitude
  const maximum = Math.max(ceiling, 0, ...values) / magnitude
  const range = maximum - minimum || 1
  const zero = -minimum / range
  return <div className="evaluation-bars">
    {bars.map(bar => {
      const value = typeof bar.value === 'number' && Number.isFinite(bar.value) ? bar.value / magnitude : 0
      const start = zero + Math.min(value, 0) / range
      return <div className="evaluation-bar-row" key={bar.id ?? bar.label}>
        <span>{bar.label}</span>
        <div className="evaluation-bar-track" aria-hidden="true">
          {minimum < 0 && <span className="evaluation-bar-zero" style={{ left: `${100 * zero}%` }} />}
          <span className="evaluation-bar-fill" data-tone={bar.tone} style={{ left: `${100 * start}%`, width: `${100 * Math.abs(value) / range}%` }} />
        </div>
        <b>{bar.text}</b>
      </div>
    })}
  </div>
}
