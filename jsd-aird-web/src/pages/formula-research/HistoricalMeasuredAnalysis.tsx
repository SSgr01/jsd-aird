import { useEffect, useState } from 'react'
import { optimizationApi, type OptimizationRun, type ResearchLoop } from '@/services/ai-rnd/optimization-api'
import type { BayesianTaskRound } from '@/services/ai-rnd/optimization-task-api'
import { FactorCorrelationChart } from './FactorCorrelationChart'
import { ParetoPlot } from './ParetoPlot'
import type { Goal } from './objective-utils'

export function HistoricalMeasuredAnalysis({ run, loop, rounds, goals }: {
  run: OptimizationRun; loop?: ResearchLoop; rounds?: BayesianTaskRound[]; goals: Goal[]
}) {
  const [all, setAll] = useState<{ loops: ResearchLoop[]; failed?: boolean }>()
  const ids = (rounds ?? []).filter(round => round.runId !== run.id && round.comparableGroups > 0)
    .map(round => round.runId).join(',')
  useEffect(() => {
    let current = true
    setAll(undefined)
    if (!ids) return
    async function load() {
      const chunks = ids.split(',')
      const results: ResearchLoop[] = []
      try {
        for (let i = 0; i < chunks.length && current; i += 6) {
          const page = await Promise.all(chunks.slice(i, i + 6).map(id => optimizationApi.loop(id)
            .then(result => result.runs.find(item => item.runId === id))))
          for (const item of page) {
            if (!item) throw new Error('轮次读数缺失')
            results.push(item)
          }
        }
        if (current) setAll({ loops: results })
      } catch {
        if (current) setAll({ loops: [], failed: true })
      }
    }
    void load()
    return () => { current = false }
  }, [ids])

  const request = run.frozenRequest as { target?: string; features?: { code: string }[]; columns?: { code: string; name: string; unit?: string }[] }
  const readings = new Map<string, { inputs: Record<string, unknown>; outputs: Record<string, number>; label: string }>()
  for (const item of [...(all?.loops ?? []), ...(loop ? [loop] : [])]) {
    const round = rounds?.find(entry => entry.runId === item.runId)?.number
    for (const entry of item.observations) {
      if (entry.comparisonStatus !== 'COMPARABLE') continue
      const key = entry.experimentId && entry.sampleKey ? `${entry.experimentId}:${entry.sampleKey}` : entry.candidateId
      const candidate = item.runId === run.id ? run.candidates.find(row => row.id === entry.candidateId) : undefined
      readings.set(key, {
        inputs: entry.actualInputs ?? {},
        outputs: { ...(request.target ? { [request.target]: entry.value } : {}), ...entry.metrics?.objectiveValues },
        label: [round == null ? undefined : `第 ${round} 轮`, candidate?.title].filter(Boolean).join(' · '),
      })
    }
  }
  const complete = [...readings.values()].filter(entry => goals.every(goal => Number.isFinite(entry.outputs[goal.code])))
  const utilities = complete.map(entry => goals.map(goal => {
    const value = entry.outputs[goal.code]!
    if (goal.direction === 'MATCH' && goal.targetValue != null) {
      return -Math.max(0, Math.abs(value - goal.targetValue) - (goal.tolerance ?? 0))
    }
    return goal.direction === 'MINIMIZE' ? -value : value
  }))
  const points = utilities.map((values, index) => ({
    number: index + 1,
    label: complete[index]?.label || undefined,
    pareto: !utilities.some(other => other.every((value, i) => value >= values[i]!)
      && other.some((value, i) => value > values[i]!)),
  }))
  const loading = Boolean(ids && !all)
  return <>
    {goals.length > 1 && <section className="history-chart-section">
      <h3>各轮实测的帕累托前沿</h3>
      {loading || all?.failed || !points.length ? <p className="history-chart-empty">
        {loading ? '正在读取各轮实测数据…' : all?.failed ? '实测数据读取失败，请刷新后重试。' : '暂无各项目标均齐全的可比实测。'}
      </p> : <ParetoPlot targets={goals} ranks={points} value={(number, goal) => complete[number - 1]?.outputs[goal.code]} />}
    </section>}
    <FactorCorrelationChart targets={goals} factors={(request.features ?? []).map(({ code }) =>
      request.columns?.find(column => column.code === code) ?? { code, name: code })}
      readings={[...readings.values()]} failed={all?.failed} loading={loading} />
  </>
}
