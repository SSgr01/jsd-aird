import type { OptimizationCandidate } from '@/services/ai-rnd/optimization-api'
import type { AdditionalTarget } from './AdditionalTargets'

export type Goal = AdditionalTarget & { name: string; unit?: string }
type Output = { value: number; lower?: number; upper?: number; mae?: number }

export function goalsFor(request: unknown): Goal[] {
  return (request as { objectives?: Goal[] } | undefined)?.objectives ?? []
}

export const qualityFor = (candidate: OptimizationCandidate) =>
  candidate.quality as { pareto?: boolean; compromiseScore?: number }

export function resultFor(candidate: OptimizationCandidate, code: string) {
  return (candidate.results as { targets?: { targetId: string; result: Output }[] })?.targets?.find(t => t.targetId === code)?.result
}

export function columnLabel({ name, unit }: { name: string; unit?: string }) {
  if (!unit || name.endsWith('（' + unit + '）') || name.endsWith('(' + unit + ')')) return name
  return name + '（' + unit + '）'
}
