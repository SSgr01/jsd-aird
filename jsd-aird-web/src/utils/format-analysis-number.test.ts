import { describe, expect, it } from 'vitest'
import { formatAnalysisNumber, formatAnalysisRange, formatAnalysisTicks } from './format-analysis-number'

describe('analysis number display', () => {
  it('keeps ordinary numbers short and leaves zero distinct from missing data', () => {
    expect([80.123456, 0.123456, 35.580345, -2.10000004, 4.5, -0, undefined].map(formatAnalysisNumber))
      .toEqual(['80.123', '0.123', '35.58', '-2.1', '4.5', '0', '\u2014'])
  })

  it('preserves small nonzero values and separates close interval endpoints', () => {
    expect(formatAnalysisNumber(-0.000018)).toBe('-1.8e-5')
    expect(formatAnalysisRange(5.1231, 5.1232, ' to ')).toBe('5.1231 to 5.1232')
    expect(formatAnalysisRange(3.01234, 4.56789, ' to ')).toBe('3.012 to 4.568')
  })

  it('keeps narrow chart axes legible without expanding ordinary labels', () => {
    expect(formatAnalysisTicks([5.1231, 5.1232, 5.1233])).toEqual(['5.1231', '5.1232', '5.1233'])
    expect(formatAnalysisTicks([5.12, 6.34, 6.34])).toEqual(['5.12', '6.34', '6.34'])
    expect(formatAnalysisTicks([1.00000001, 1.00000002])).toEqual(['1.00000001', '1.00000002'])
  })

  it('handles invalid values, rounding boundaries and small signed numbers consistently', () => {
    expect([NaN, Infinity, null, '2.5'].map(formatAnalysisNumber)).toEqual(Array(4).fill('\u2014'))
    expect([9.9999, -9.9999, 0.0000001, -0.0000001].map(formatAnalysisNumber))
      .toEqual(['10', '-10', '1e-7', '-1e-7'])
  })
})
