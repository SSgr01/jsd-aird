import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { read } from 'xlsx'
import { optimizationApi, type OptimizationRun, type ResearchLoop } from '@/services/ai-rnd/optimization-api'
import { ParetoPlot } from './ParetoPlot'
import { RoundTrendChart } from './RoundTrendChart'
import { historicalReport, reportFile } from './optimization-report'

describe('optimization number display', () => {
  it('keeps nearby scatter axis labels distinct and omits invalid points', () => {
    const points = [[5.1231, 9.1231], [5.1232, 9.1232], [Infinity, 10]]
    render(<ParetoPlot targets={[{ name: 'X' }, { name: 'Y' }]}
      ranks={[{ number: 1, pareto: false }, { number: 2, pareto: true }, { number: 3, pareto: true }]}
      value={(number, target) => points[number - 1]?.[target.name === 'X' ? 0 : 1]} />)
    const chart = within(screen.getByRole('group', { name: /帕累托散点图/ }))
    expect(chart.getByText('5.1231')).toBeInTheDocument()
    expect(chart.getByText('5.1232')).toBeInTheDocument()
    expect(chart.getAllByRole('button')).toHaveLength(2)
    expect(chart.getByRole('button', { name: /第 2 组.*帕累托解/ })).toBeInTheDocument()
  })

  it('renders narrow trend axes with unique ticks and leaves gaps for unavailable readings', () => {
    const rows = [5.1231, NaN, 5.1232].map((bestValue, index) => ({
      runId: String(index), number: index + 1, executionStatus: 'SUCCEEDED',
      groups: 1, pendingGroups: 0, comparableGroups: 1, bestValue, skippedGroups: [],
    }))
    render(<RoundTrendChart goals={[{ code: 'ph', name: 'pH', direction: 'MAXIMIZE' }]} rounds={rows} primaryCode="ph" />)
    const svg = screen.getByRole('img', { name: 'pH逐轮最佳值和均值' })
    const labels = [...svg.querySelectorAll('text')].slice(0, 5).map(element => element.textContent)
    expect(new Set(labels).size).toBe(5)
    expect(svg.querySelectorAll('circle')).toHaveLength(2)
    expect(svg.querySelectorAll('.history-trend-line')).toHaveLength(0)
  })

  it('exports exact numeric values in their original rank order', async () => {
    const first = 35.580345
    const second = 35.580344
    const file = await reportFile('precision', [{ name: 'Candidates', headers: ['Rank', 'Value'], rows: [[1, first], [2, second]] }])
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(file)
    })
    const sheet = read(bytes).Sheets.Candidates!
    expect([sheet.A2?.v, sheet.B2?.t, sheet.B2?.v]).toEqual([1, 'n', first])
    expect([sheet.A3?.v, sheet.B3?.t, sheet.B3?.v]).toEqual([2, 'n', second])
  })

  it('summarizes comparable historical readings when there is no Bayesian overview', async () => {
    const run: OptimizationRun = {
      id: 'run', executionStatus: 'SUCCEEDED', progress: 100,
      requestedCandidateCount: 2, actualCandidateCount: 2, candidates: [], missingStrategies: [],
      frozenBaseline: {}, modelBindings: {}, requestId: 'request', updatedAt: '2026-12-15T00:00:00Z',
      frozenRequest: {
        target: 'ph',
        objectives: [
          { code: 'ph', name: 'pH', direction: 'MAXIMIZE' },
          { code: 'size', name: 'Size', direction: 'MINIMIZE' },
          { code: 'viscosity', name: 'Viscosity', direction: 'MATCH', targetValue: 15 },
        ],
      },
    }
    const loop: ResearchLoop = {
      runId: run.id, comparableCount: 2, experiments: [],
      draftDefaults: { title: 'Optimization', templateVersionId: 'template' },
      observations: [
        { candidateId: 'a', value: 5, comparisonStatus: 'COMPARABLE', metrics: { objectiveValues: { size: 12, viscosity: 17 } } },
        { candidateId: 'b', value: 7, comparisonStatus: 'COMPARABLE', metrics: { objectiveValues: { size: 8, viscosity: 14 } } },
        { candidateId: 'c', value: 99, comparisonStatus: 'NOT_COMPARABLE', metrics: { objectiveValues: { size: 1, viscosity: 15 } } },
      ],
    }
    const loopRequest = vi.spyOn(optimizationApi, 'loop').mockResolvedValue({ runs: [loop] })
    const readingsRequest = vi.spyOn(optimizationApi, 'observations').mockResolvedValue({ observations: [] })
    try {
      const report = await historicalReport(run)
      expect(report.find(sheet => sheet.name === '逐轮趋势')?.rows).toEqual([
        [1, 'pH', undefined, 7, 6, 2, 'SUCCEEDED'],
        [1, 'Size', undefined, 8, 10, 2, 'SUCCEEDED'],
        [1, 'Viscosity', undefined, 14, 15.5, 2, 'SUCCEEDED'],
      ])
    } finally {
      loopRequest.mockRestore()
      readingsRequest.mockRestore()
    }
  })
})
