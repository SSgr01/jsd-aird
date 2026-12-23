import { httpClient } from '@/services/http/client'
import type { HistoryDataset, HistoryDatasetOption } from '@/services/ai-rnd/optimization-api'

interface ApiResponse<T> { data: T; message?: string }
const root = '/api/v1/ai/rnd/modeling-workbench'
const unwrap = <T>(response: { data: ApiResponse<T> }) => response.data.data

export type WorkbenchMetric = number | string | Record<string, unknown> | Array<unknown>
export type EvaluationSettings = {
  splitRule?: 'RELATED_RECORDS' | 'INDEPENDENT_ROWS' | 'GROUP_FIELD' | 'FIXED_FOLDS'
  groupField?: string
  foldField?: string
  orderField?: string
  seed?: number
  testPercent?: number
  cvFolds?: number
}
export type ExtraTreesSettings = { nEstimators?: number; maxDepth?: number; minSamplesLeaf?: number; maxFeatures?: number; seed?: number; logWeight?: number }
export type RecipeTemplate = { version: 1; definitions: Record<string, unknown>; outputs: string[]; requirePositiveTotal?: boolean }
export type ExplorationField = { code: string; distinct: number; measure?: string; strength?: number; redundantWith?: string; skew?: number
  semantic?: string; dataType?: string; profileSkew?: number; mi?: number; mrmr?: number; mrmrRank?: number
  iqr?: { lower: number; upper: number; count: number; rows: { rowId: string; label: string; value: number }[] }
}
export type WorkbenchExploration = {
  candidateOptions?: Record<string, Record<string, number | string>[]>
  encodedFeatureCount?: number
  modelSeed?: number
  rowIds: string[]
  foldSizes: { training: number; validation: number }[]
  fields?: ExplorationField[]
  rankingNotice?: string
  correlationAvailable?: boolean
}
export type DiagnosisResponse = ({ status: 'DISABLED' | 'UNAVAILABLE' } | {
  status: 'GENERATED'; risk: string; summary: string; action: string; benefit: string; verification: string
}) & { acceptance?: { status: 'NOT_REQUESTED' | 'INSUFFICIENT' | 'MET' | 'NOT_MET'; detail: string } }
export type AutomaticTrainingPlan = {
  invalidRows: 'EXCLUDE' | 'BLOCK'
  featurePolicy: 'KEEP' | 'CORRELATION'
  compareLongTail?: boolean
  compareRobust?: boolean
  mrmrCount?: number
  targetTransform: 'ORIGINAL' | 'LOG1P' | 'DUAL_LOG'
  recipeTemplate?: RecipeTemplate
  extraTrees?: ExtraTreesSettings
  algorithmParameters?: Record<string, Record<string, number | string>>
  sampleWeight?: 'EQUAL' | 'EQUAL_GROUPS'
  selectionMetric?: string
  algorithms?: string[]
  budgetMinutes?: number
  maxCandidates?: number
  patience?: number
}
export type ModelingExperiment = { id: string; versionId: string; label: string; title: string; owner: string; date: string }
export type WorkbenchRegistration = { modelVersionId: string; targetId: string; version: number; status: string; registeredAt: string }
export type ModelingWorkbenchRun = {
  datasetSnapshot?: HistoryDataset
  selectedRowIdsByDataset?: Record<string, string[]>
  registration?: WorkbenchRegistration | null
  id: string
  datasetName: string
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED'
  progress: number
  currentStage: string
  rowCount: number
  selectedRowCount?: number
  xColumns: Array<{ code: string; name: string; kind: 'NUMERIC' | 'CATEGORICAL'; unit?: string | null }>
  yColumn: { code: string; name: string; kind: 'NUMERIC' | 'CATEGORICAL'; unit?: string | null }
  result?: {
    rowCount: number
    excludedRowCount: number
    metrics: Record<string, WorkbenchMetric>
    applicabilityDomain: Record<string, unknown>
  }
  error?: { code?: string; message?: string } | null
  createdAt: string
  updatedAt: string
}

export type TrainingRequest = { datasetIds: string[]; selectedRowIdsByDataset: Record<string, string[]>; selectedExperimentIdsByDataset?: Record<string, string[]>; xColumns: string[]; yColumn: string; pairedSamples?: boolean; normalizeMaterialAmounts?: boolean; evaluationProtocol?: 'CROSS_VALIDATION' | 'GROUP_HOLDOUT'; evaluationSettings?: EvaluationSettings; trainingPlan?: AutomaticTrainingPlan }

export const modelingWorkbenchApi = {
  async explore(command: TrainingRequest, splitOnly: boolean, signal: AbortSignal) {
    return unwrap(await httpClient.post<ApiResponse<WorkbenchExploration>>(`${root}/explore`, command,
      { params: { splitOnly }, signal, timeout: 125_000 }))
  },
  async diagnose(id: string, context: { purpose: string; acceptanceCriteria: string }) {
    return unwrap(await httpClient.post<ApiResponse<DiagnosisResponse>>(`${root}/runs/${encodeURIComponent(id)}/diagnosis`, context, { timeout: 90_000 }))
  },
  async datasets(keyword?: string) {
    return unwrap(await httpClient.get<ApiResponse<{ items: HistoryDatasetOption[] }>>(`${root}/datasets`, { params: { keyword } }))
  },
  async dataset(id: string) {
    return unwrap(await httpClient.get<ApiResponse<HistoryDataset>>(`${root}/datasets/${encodeURIComponent(id)}`, { timeout: 125_000 }))
  },
  async batches(id: string) {
    return unwrap(await httpClient.get<ApiResponse<{ items: Array<{ id: string; count: number }> }>>(`${root}/datasets/${encodeURIComponent(id)}/batches`))
  },
  async experiments(id: string, params: { batch?: string; keyword?: string; page: number; size: number }, signal?: AbortSignal) {
    return unwrap(await httpClient.get<ApiResponse<{ items: ModelingExperiment[]; total: number }>>(`${root}/datasets/${encodeURIComponent(id)}/experiments`, { params, signal }))
  },
  async selection(id: string, experimentIds: string[]) {
    return unwrap(await httpClient.post<ApiResponse<HistoryDataset>>(`${root}/datasets/${encodeURIComponent(id)}/selection`, { experimentIds }, { timeout: 125_000 }))
  },
  async pairedSelection(datasetIds: string[], selectedExperimentIdsByDataset: Record<string, string[]>, normalizeMaterialAmounts: boolean) {
    return unwrap(await httpClient.post<ApiResponse<HistoryDataset>>(`${root}/paired-selection`, { datasetIds, selectedExperimentIdsByDataset, normalizeMaterialAmounts }, { timeout: 125_000 }))
  },
  async train(command: TrainingRequest, idempotencyKey: string) {
    return unwrap(await httpClient.post<ApiResponse<{ runId: string; status: string; pollAfterMs: number }>>(
      `${root}/runs`, command, { headers: { 'Idempotency-Key': idempotencyKey }, timeout: 125_000 },
    ))
  },
  async register(id: string, idempotencyKey: string) {
    return unwrap(await httpClient.post<ApiResponse<WorkbenchRegistration>>(`${root}/runs/${encodeURIComponent(id)}/register`, {}, { headers: { 'Idempotency-Key': idempotencyKey } }))
  },
  async run(id: string) {
    return unwrap(await httpClient.get<ApiResponse<ModelingWorkbenchRun>>(`${root}/runs/${encodeURIComponent(id)}`))
  },
}
