const standardNumber = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 3 })

export function formatAnalysisNumber(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '\u2014'
  const magnitude = Math.abs(value)
  if (magnitude === 0) return '0'
  if (magnitude < 0.001 || magnitude >= 1e9) {
    const [mantissa, exponent] = value.toExponential(2).split('e')
    return `${Number(mantissa)}e${exponent}`
  }
  return standardNumber.format(value)
}

export function formatAnalysisRange(lower: number, upper: number, separator: string): string {
  const start = formatAnalysisNumber(lower)
  const end = formatAnalysisNumber(upper)
  if (lower < upper && start === end) {
    for (let digits = 4; digits <= 6; digits++) {
      const preciseStart = String(Number(lower.toFixed(digits)))
      const preciseEnd = String(Number(upper.toFixed(digits)))
      if (preciseStart !== preciseEnd) return preciseStart + separator + preciseEnd
    }
    return `${start} (\u0394 ${formatAnalysisNumber(upper - lower)})`
  }
  return start + separator + end
}

export function formatAnalysisTicks(values: number[]): string[] {
  const distinct = new Set(values).size
  const labels = values.map(formatAnalysisNumber)
  if (new Set(labels).size === distinct) return labels
  for (let digits = 4; digits <= 6; digits++) {
    const precise = values.map(value => String(Number(value.toFixed(digits))))
    if (new Set(precise).size === distinct) return precise
  }
  return values.map(String)
}
