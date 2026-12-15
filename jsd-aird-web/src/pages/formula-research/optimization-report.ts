import { optimizationApi, type OptimizationRun } from '@/services/ai-rnd/optimization-api'
import type { BayesianTaskOverview, OrthogonalTask } from '@/services/ai-rnd/optimization-task-api'
import { goalsFor, qualityFor, resultFor } from './objective-utils'

type Cell = string | number | boolean | undefined | null
type Sheet = { name: string; headers: string[]; rows: Cell[][] }
type TrendMetric = { best: number; mean: number }
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export async function historicalReport(run: OptimizationRun, overview?: BayesianTaskOverview): Promise<Sheet[]> {
  const rounds = overview?.rounds ?? [{ number: 1, runId: run.id }]
  const files = await Promise.all(rounds.map(async round => {
    const [result, linked, pending] = await Promise.all([
      round.runId === run.id ? Promise.resolve(run) : optimizationApi.run(round.runId),
      optimizationApi.loop(round.runId),
      optimizationApi.observations(round.runId),
    ])
    return { round, result, loop: linked.runs.find(item => item.runId === round.runId), pending: pending.observations }
  }))
  const sheets: Sheet[] = [
    { name: '方案排名', headers: ['轮次', '任务运行编号', '方案编号', '方案', '名次', '折中分', '帕累托', '本轮状态'], rows: [] },
    { name: '配方与工艺', headers: ['轮次', '方案编号', '类型', '因素或原料', '字段编号', '设定值', '单位', '用量(g)', '占比(%)', '约束总量'], rows: [] },
    { name: '性能预测', headers: ['轮次', '方案编号', '性能', '单位', '方向', '目标值', '容差', '权重', '预测', '区间下限', '区间上限', '交叉评估 MAE'], rows: [] },
    { name: '读数', headers: ['轮次', '方案编号', '读数状态', '性能', '读数', '实验编号', '记录版本', '样品', '不可比原因'], rows: [] },
    { name: '逐轮趋势', headers: ['轮次', '性能', '单位', '最佳实测', '均值', '可比组数', '轮次状态'], rows: [] },
  ]
  const [ranking, settings, predictions, observations, trend] = sheets as [Sheet, Sheet, Sheet, Sheet, Sheet]
  for (const { round, result, loop, pending } of files) {
    const request = result.frozenRequest as {
      target?: string; targetName?: string; direction?: string; targetValue?: number; tolerance?: number; formulaTotal?: number
      features?: { code: string }[]
      columns?: { code: string; name: string; unit?: string; materialCode?: string }[]
      compositionGroups?: { codes: string[]; total: number }[]
    }
    const columns = new Map((request.columns ?? []).map(item => [item.code, item]))
    const targets = goalsFor(request)
    const primary = request.target ?? ''
    const goals = targets.length ? targets : [{
      code: primary, name: request.targetName ?? columns.get(primary)?.name ?? primary,
      unit: columns.get(primary)?.unit, direction: request.direction, targetValue: request.targetValue, tolerance: request.tolerance, weight: 1,
    }]
    const summary = overview?.rounds.find(item => item.runId === round.runId)
    const metrics = (summary as { metrics?: Record<string, TrendMetric> } | undefined)?.metrics
    const comparableReadings = (loop?.observations ?? []).filter(reading => reading.comparisonStatus === 'COMPARABLE')
    for (const goal of goals) {
      const metric = metrics?.[goal.code]
      const values = comparableReadings
        .map(reading => reading.metrics?.objectiveValues?.[goal.code] ?? (goal.code === primary ? reading.value : undefined))
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      const target = goal.targetValue
      const quality = (value: number) => {
        if (goal.direction === 'MINIMIZE') return -value
        if (goal.direction === 'MATCH' && target != null) return -Math.abs(value - target)
        return value
      }
      const best = values.reduce<number | undefined>((top, value) =>
        top == null || quality(value) > quality(top) ? value : top, undefined)
      const mean = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined
      trend.rows.push([round.number, goal.name, goal.unit, metric?.best ?? (goal.code === primary ? summary?.bestValue : undefined) ?? best,
        metric?.mean ?? (goal.code === primary ? summary?.mean : undefined) ?? mean,
        summary?.comparableGroups ?? loop?.comparableCount, result.executionStatus])
    }
    result.candidates.forEach((candidate, index) => {
      const quality = qualityFor(candidate)
      ranking.rows.push([round.number, result.id, candidate.id, candidate.title, index + 1,
        quality.compromiseScore ?? candidate.score, quality.pareto, result.executionStatus])
      const inputs = candidate.inputs as Record<string, Cell>
      for (const { code } of request.features ?? []) {
        const field = columns.get(code)
        const group = request.compositionGroups?.find(item => item.codes.includes(code))
        const value = inputs[code]
        const fraction = group && group.total > 0 && typeof value === 'number' ? value / group.total : undefined
        settings.rows.push([round.number, candidate.id, group ? '原料' : '工艺', field?.materialCode ?? field?.name ?? code, code,
          value, field?.unit, fraction != null && request.formulaTotal != null ? fraction * request.formulaTotal : undefined,
          fraction == null ? undefined : fraction * 100, group?.total])
      }
      for (const goal of goals) {
        const prediction = resultFor(candidate, goal.code)
        predictions.rows.push([round.number, candidate.id, goal.name, goal.unit, goal.direction, goal.targetValue, goal.tolerance,
          goal.weight ?? 1, prediction?.value, prediction?.lower, prediction?.upper, prediction?.mae])
      }
    })
    for (const reading of loop?.observations ?? []) {
      for (const goal of goals) {
        const value = reading.metrics?.objectiveValues?.[goal.code] ?? (goal.code === primary ? reading.value : undefined)
        observations.rows.push([round.number, reading.candidateId, reading.comparisonStatus, goal.name, value,
          reading.experimentId, reading.experimentVersionId, reading.sampleKey, reading.reasonCode])
      }
    }
    for (const reading of pending) {
      const code = reading.fieldCode ?? reading.targetId
      observations.rows.push([round.number, reading.candidateId, '待处理', goals.find(goal => goal.code === code)?.name ?? code, reading.value])
    }
  }
  return sheets
}

export function designReport(task: OrthogonalTask): Sheet[] {
  const { definition, matrix, multiObjective } = task
  const targets = [definition.target, ...(definition.additionalTargets ?? [])]
  const readings = new Map(task.observations.map(row => [row.number, row]))
  return [
    { name: '方案与读数', headers: ['组号', '控制组合', '噪声组合', '重复', ...definition.factors.map(f => `计划 · ${f.name}`),
      ...definition.factors.map(f => `实际 · ${f.name}`), ...targets.map(t => t.name), '偏差原因', '备注'],
    rows: matrix.map(row => {
      const actual = readings.get(row.number)
      return [row.number, row.controlCombination, row.noiseCombination, row.repetition, ...row.settings,
        ...row.settings.map((_, i) => actual?.actualSettings?.[i]), actual?.value,
        ...targets.slice(1).map(goal => actual?.additionalValues?.[goal.name]), actual?.deviation, actual?.note]
    }) },
    { name: '目标设置', headers: ['目标', '单位', '方向', '目标值', '容差', '权重'],
      rows: targets.map(t => [t.name, t.unit, t.direction, t.targetValue, t.tolerance, t.weight ?? 1]) },
    { name: '单组排名', headers: ['组号', '名次', '折中分', '帕累托'],
      rows: multiObjective?.experiments.map(r => [r.number, r.rank, r.score, r.pareto])
        ?? (task.analysis.bestRow == null ? [] : [[task.analysis.bestRow, 1]]) },
    { name: '稳健组合', headers: ['控制组合', '指标', '计分依据', '噪声覆盖', '计划噪声', '信噪比(dB)', '均方根偏差',
      '最小值', '最大值', '权重', '归一化分', '加权贡献', '稳健名次', '总分'],
    rows: Object.entries(multiObjective?.metrics ?? (task.robustness ? { [definition.target.name]: task.robustness } : {}))
      .flatMap(([goal, stats]) => stats.combinations.map(c => {
        const rank = multiObjective?.robust.find(item => item.number === c.number)
        const contribution = rank?.contributions?.[goal]
        return [c.number, goal, multiObjective?.robustCriteria?.[goal] ?? (multiObjective ? undefined : stats.ranking),
          c.coveredNoise, c.plannedNoise, c.signalToNoise, c.rootMeanSquareDeviation, c.minimum, c.maximum,
          contribution?.weight, contribution?.normalizedScore, contribution?.points,
          rank?.rank ?? (!multiObjective && stats.recommended.includes(c.number) ? 1 : undefined), rank?.score]
      })) },
  ]
}

export async function reportFile(title: string, sheets: Sheet[]) {
  const xlsx = await import('xlsx')
  const workbook = xlsx.utils.book_new()
  for (const sheet of sheets) {
    const tab = xlsx.utils.aoa_to_sheet([sheet.headers, ...sheet.rows])
    tab['!cols'] = sheet.headers.map(header => ({ wch: Math.max(14, header.length * 2 + 4) }))
    if (sheet.rows.length) tab['!autofilter'] = { ref: tab['!ref']! }
    xlsx.utils.book_append_sheet(workbook, tab, sheet.name)
  }
  const bytes = xlsx.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 100) || '实验优化'
  return new File([bytes], `${name} · 实验优化报告.xlsx`, { type: mime })
}
