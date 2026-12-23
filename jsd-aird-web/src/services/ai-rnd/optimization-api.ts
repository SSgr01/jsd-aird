/* eslint-disable @typescript-eslint/no-explicit-any */
import { HttpError } from '@/services/http/errors'
import { httpClient } from '@/services/http/client'

interface ApiResponse<T> { data: T; message?: string }
const root = '/api/v1/ai/rnd'
const unwrap = <T>(response: { data: ApiResponse<T> }) => response.data.data

export type HistoryDatasetOption = { id: string; name: string; rowCount: number; updatedAt: string; sourceType?: 'RESEARCH_TABLE' }
export type HistoryDatasetColumn = {
  modelingRole?: 'INPUT' | 'TARGET'
  modelingStage?: 'SYNTHESIS' | 'TEST' | 'RESIN' | 'COATING' | 'FILM'
  fieldCode?: string
  code: string
  name: string
  kind: 'NUMERIC'|'CATEGORICAL'
  unit?: string
  testMethods?: string[]
  testStage?: string
  semanticKey?: string
  semanticType?: 'MATERIAL_RATIO' | 'MATERIAL_AMOUNT'
  materialId?: string
  materialCode?: string
  mappingStatus?: 'MAPPED'|'UNMAPPED'
  compositionBasis?: string
  measurementComponent?: string
  filledCount: number
}
export type HistoryDatasetRow = { id: string; versionId: string; label: string; title: string; sourceDatasetId?: string; sourceDatasetName?: string; sourceExperimentId?: string; sourceTableId?: string; sampleKey?: string; sampleNo?: string; sourceContextKey?: string; sourceRefs?: Record<string, unknown>; synthesisTitle?: string; synthesisSampleNo?: string; resinSampleNo?: string; sampleBatchNo?: string; values: Record<string, number|string> }
export type HistoryDataset = { id: string; name: string; rowCount: number; sourceType?: 'RESEARCH_TABLE'; sourceVersion?: string; sheetName?: string; projectionVersion?: number; pairedSamples?: boolean; pairingIssues?: Array<{ sampleNo: string; batchNo?: string; testTitle: string; testRecord: string; message: string; candidates?: Array<{ title: string; batchNo: string; versionId: string }> }>; issues?: Array<{ rowId: string; sampleNo: string; columnCode: string; rawValue: string; message: string; sourceRefs?: unknown }>; sourceDatasetIds?: string[]; columns: HistoryDatasetColumn[]; rows: HistoryDatasetRow[] }

export const researchSourceTableApi = {
  async upload(area: 'optimization' | 'modeling', file: File) {
    const data = new FormData()
    data.append('file', file)
    return unwrap(await httpClient.post<ApiResponse<HistoryDataset>>(`${root}/source-tables/${area}/upload`, data, { timeout: 125_000 }))
  },
  async manual(area: 'optimization' | 'modeling', data: { name: string; headers: string[]; rows: string[][] }) {
    return unwrap(await httpClient.post<ApiResponse<HistoryDataset>>(`${root}/source-tables/${area}/manual`, data))
  },
}
export type OptimizationCandidate = { id: string; candidateNo: number; strategy: string; title: string; formula: any; inputs: any; results: any; quality: any; applicability: any; ruleCheck: any; score: number; targetTotal: number; baselineDistance: number; changes: any; strategyEvidence: any; risks: string[] }
export type OptimizationRun = { id: string; executionStatus: 'QUEUED'|'RUNNING'|'SUCCEEDED'|'FAILED'|'CANCELLED'; outcomeStatus?: 'SUCCEEDED'|'PARTIAL'|'BLOCKED'; progress: number; currentStage?: string; requestedCandidateCount: number; actualCandidateCount: number; missingStrategies: string[]; missingStrategyReasons?: Record<string,string>; candidates: OptimizationCandidate[]; error?: { code?: string; message?: string }; frozenBaseline: any; frozenRequest: any; modelBindings: Record<string,string>; requestId: string; updatedAt: string; simulation?: boolean; predictionMode?: 'FORMAL'|'SIMULATION'; searchEngine?: 'BAYBE'|'DETERMINISTIC_CANDIDATE_POOL'|'GAUSSIAN_PROCESS_EI'|'HISTORICAL_OLS'; searchStrategy?: 'CONTINUOUS_BAYBE'|'DISCRETE_DETERMINISTIC_POOL'|'EXPECTED_IMPROVEMENT'|'PREDICTED_TARGET'; searchEvidence?: Record<string, unknown> }
export type OptimizationObservation = { candidateId: string; targetId?: string; fieldCode?: string; value: number|string; updatedAt?: string }
export type LoopExperiment = { candidateId: string; experimentId: string; versionId: string; sampleKey: string; title: string; status: string; path: string }
export type BayesianRoundPolicy = {
  groupsPerRound: number
  totalGroups?: number
  maxRounds?: number
  patience?: number
  minimumImprovementPercent?: number
}
export type BayesianRoundBudget = {
  round: number; allocatedGroups: number; remainingGroups?: number; nextCandidateCount: number
  consecutiveLowImprovement: number; improvementPercent?: number; newReadings: number
  stopReason?: 'BUDGET_EXHAUSTED' | 'ROUND_LIMIT' | 'LOW_IMPROVEMENT' | 'NO_CANDIDATES' | 'TARGET_REACHED'
  targetStatus?: {
    targetValue: number; tolerance: number; lower: number; upper: number; reached: boolean
    closestReading?: { value: number; experimentId?: string; experimentVersionId?: string; sampleKey?: string }
  }
}
export type FormalReading = { experimentId: string; experimentVersionId: string; sampleKey: string; candidateId: string; value: number }
export type ExperienceReference = Pick<FormalReading, 'experimentId' | 'experimentVersionId' | 'sampleKey'>
export type ExperienceContext = { note: string; references: ExperienceReference[] }
export type ExperienceSuggestion =
  | { kind: 'BOUND'; text: string; code: string; unit: string; minimum: number; maximum: number }
  | { kind: 'GROUPS'; text: string; groups: number }
  | { kind: 'HYPOTHESIS'; text: string }
export type ExperienceConfirmation = { context: ExperienceContext; adopted: ExperienceSuggestion[] }
export type ExperienceSnapshot = { note: string; references: Array<ExperienceReference & { value: number }>; adopted: ExperienceSuggestion[] }
export type ResearchObservation = {
  candidateId: string; value: number; comparisonStatus: string; reasonCode?: string
  actualInputs?: Record<string, unknown>
  experimentId?: string; experimentVersionId?: string; sampleKey?: string
  metrics?: { residual?: number; inputChanges?: Record<string, unknown>; objectiveValues?: Record<string, number> }
}
export type ResearchLoop = {
  runId: string; comparableCount: number; experiments: LoopExperiment[]
  taskEnded?: boolean
  standaloneSource?: boolean
  observations: ResearchObservation[]
  draftDefaults: {title: string; categoryId?: string; templateVersionId: string; projectId?: string}
  draftCategories?: Array<{id: string; name: string}>
  budget?: BayesianRoundBudget; nextRoundId?: string; nextRoundStatus?: OptimizationRun['executionStatus']
  includedReadings?: FormalReading[]; nextIncludedReadings?: FormalReading[]; eligibleReadings?: FormalReading[]
  continuationBlocker?: string
}

type OptimizationSubmission = {
  executionStatus: OptimizationRun['executionStatus']; pollAfterMs?: number
} & ({ runId: string; id?: never } | { id: string; runId?: never })
type OptimizationSubmissionResponse = (OptimizationSubmission | ApiResponse<OptimizationSubmission>) & {
  code?: string; message?: string
}

async function submitOptimization(path: string, request: unknown, key: string, failureMessage: string) {
  const response = await httpClient.post<OptimizationSubmissionResponse>(`${root}${path}`, request, {
    headers: { 'Idempotency-Key': key }, timeout: 125_000, validateStatus: (status) => [200, 202, 409, 422, 503].includes(status),
  })
  if (response.status >= 400) {
    throw new HttpError(response.data.message || failureMessage, response.data.code || 'OPTIMIZATION_REJECTED', response.status)
  }
  const value = 'data' in response.data ? response.data.data : response.data
  return { runId: value.runId ?? value.id, executionStatus: value.executionStatus, pollAfterMs: value.pollAfterMs ?? 1000 }
}

export const optimizationApi = {
  async loop(runId: string) { return unwrap(await httpClient.get<ApiResponse<{runs: ResearchLoop[]}>>(`${root}/research-loop`, {params:{runId}})) },
  async createDraft(request: unknown, key: string) { return unwrap(await httpClient.post<ApiResponse<{id: string; path: string}>>(`${root}/research-loop/drafts`, request, {headers:{'Idempotency-Key':key}})) },
  async draftReceipt(key: string) { return unwrap(await httpClient.get<ApiResponse<{status: string; result?: {id:string; path:string}}>>(`${root}/research-loop/draft-receipts/${encodeURIComponent(key)}`)) },
  async historyDatasets(keyword?: string) { return unwrap(await httpClient.get<ApiResponse<{ items: HistoryDatasetOption[] }>>(`${root}/optimization-datasets`, { params: { keyword } })) },
  async historyDataset(id: string) { return unwrap(await httpClient.get<ApiResponse<HistoryDataset>>(`${root}/optimization-datasets/${id}`, { timeout: 0 })) },
  submit(request: unknown, key: string) { return submitOptimization('/experiment-optimizations', request, key, '实验优化条件不满足') },
  nextRound(id: string, key: string, experience?: ExperienceConfirmation) {
    return submitOptimization(`/research-runs/${id}/next-round`, experience ?? {}, key, '下一轮优化启动失败')
  },
  async reviewExperience(id: string, context: ExperienceContext) {
    return unwrap(await httpClient.post<ApiResponse<{ status: 'GENERATED' | 'UNAVAILABLE' | 'DISABLED'; suggestions: ExperienceSuggestion[] }>>(
      `${root}/research-runs/${id}/experience-review`, context, { timeout: 90_000 }))
  },
  async run(id: string) { return unwrap(await httpClient.get<ApiResponse<OptimizationRun>>(`${root}/experiment-optimizations/${id}`)) },
  async observations(id: string) { return unwrap(await httpClient.get<ApiResponse<{ observations: OptimizationObservation[] }>>(`${root}/research-runs/${id}/observations`)) },
  async saveObservations(id: string, observations: Array<{ candidateId: string; targetId?: string; fieldCode?: string; value: number|string }>) {
    return unwrap(await httpClient.put<ApiResponse<{ observations: OptimizationObservation[]; savedCount: number }>>(`${root}/research-runs/${id}/observations`, { observations }))
  },
}
