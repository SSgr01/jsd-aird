import { httpClient } from '@/services/http/client'
import { HttpError } from '@/services/http/errors'
import type { PredictionInputField, TypedPrediction } from './ai-rnd-types'

interface ApiResponse<T> { data: T }
const root = '/api/v1/ai/rnd'
const unwrap = <T>(response: { data: ApiResponse<T> }) => response.data.data

export async function readFormulaContext<T>(path: string, targetIds: string[] = [], signal?: AbortSignal): Promise<T> {
  const read = async () => unwrap(await httpClient.get<ApiResponse<T>>(path, {
    params: targetIds.length ? { targetId: targetIds } : undefined,
    paramsSerializer: { indexes: null },
    timeout: 25_000,
    signal,
  }))
  try {
    return await read()
  } catch (error) {
    if (signal?.aborted || !(error instanceof HttpError)
      || (error.status != null && ![408, 502, 503, 504].includes(error.status)
        && error.code !== 'OPERATION_TIMEOUT')) throw error
    return read()
  }
}

export type FormulaBasis = 'MASS_PERCENT' | 'ABSOLUTE_MASS'

export type FormulaTarget = {
  formulaBasis?: FormulaBasis
  missingFormulaMaterials?: string[]; formulaIssues?: string[]
  targetId: string; code: string; name: string; category?: string; modelSource?: { datasetName: string; xColumns: Array<{ name: string }> }; valueType: 'CONTINUOUS'|'ORDINAL'|'BINARY'|'CATEGORICAL'
  available: boolean; simulation?: boolean; testOnlySimulation?: boolean; modelVersionId?: string; operators?: string[]; unavailableReasons: string[]; unit?: string; classes?: string[]; positiveClass?: string; registered?: boolean; statusLabel?: string; decisionThreshold?: number; testMethod?: string; testStage?: string; targetStatus?: string; formalPredictionAvailable?: boolean
}
export type FormulaMaterial = { materialId: string; code?: string; name?: string; sourceColumnName?: string; fixedValue?: number; category?: string; role?: string; encoderIndex?: number; supportedRanges?: Array<{ targetId: string; targetName: string; minimum: number; maximum: number }> }
export type FormulaContext = {
  formulaBasis?: FormulaBasis
  targets: FormulaTarget[]
  selected: Array<FormulaTarget & { modelVersionId?: string }>
  requiredInputs: PredictionInputField[]
  materialIntersection: FormulaMaterial[]
  candidateCountDefault: number; simulationAuthorized?: boolean; configurationConflicts?: Array<{ fieldCode: string; definitions?: string[] }>
}
export type GoalValue = number | [number | undefined, number | undefined] | { target?: number; tolerance?: number; label?: string }
export type FormulaGoal = { targetId: string; valueType: FormulaTarget['valueType']; expectedModelVersionId?: string; operator: string; value?: GoalValue; mandatory: boolean; weight: number; minimumProbability?: number }
export type FormulaCondition = {
  kind: 'MATERIAL' | 'INPUT'; key: string; unit: string; mode: 'FIXED' | 'RANGE'
  value?: number | null; minimum?: number | null; maximum?: number | null; step?: number | null
  source: string
}
export type FormulaConditionDraft = { status: 'GENERATED' | 'UNAVAILABLE'; conditions: FormulaCondition[]; needsReview: boolean }
export type FormulaRequest = {
  typedGoals: FormulaGoal[]; targetTotal: number; formulaBasis: FormulaBasis
  baselineFormula: { basis: FormulaBasis; compositionComplete: boolean; components: Array<{ materialId: string; ratio: number; unit: string; amountKnown: boolean }>; recordedTotal: number }
  fixedInputs: Record<string, string | number | boolean>; searchSpace: { allowedMaterialIds: string[]; variableMaterials: Array<{ materialId: string; minimum: number; maximum: number }>; variableInputs: Record<string, { minimum: number; maximum: number; step?: number }> }; constraints: Record<string, unknown>; candidateCount: number
}
export type FormulaTargetResult = { targetId: string; targetName?: string; status: string; result?: TypedPrediction; prediction?: TypedPrediction; code?: string; errorCode?: string; applicability?: { status?: string } }
export type FormulaCandidate = { id: string; candidateNo: number; title: string; formula: { components?: Array<{ materialId: string; ratio?: number; name?: string; code?: string; role?: string }> }; inputs?: Record<string, string | number | boolean>; targetResults: { targets?: FormulaTargetResult[] }; quality?: unknown; applicability?: { status?: string }; ruleCheck?: unknown; score: number }
export type ResearchRun = {
  id: string; runType: string; executionStatus: 'QUEUED'|'RUNNING'|'SUCCEEDED'|'FAILED'|'CANCELLED'; outcomeStatus?: 'SUCCEEDED'|'PARTIAL'|'BLOCKED'
  progress: number; currentStage?: string; requestedCandidateCount: number; actualCandidateCount: number; candidates: FormulaCandidate[]; shortfallReason?: string | { code?: string; message?: string }; modelBindings: Record<string,string>; frozenEvidence?: Partial<FormulaRequest> & { displayContext?: FormulaContext; simulation?: boolean }; requestId: string; updatedAt?: string
  rejectionSummary?: Record<string,number>; actionHints?: string[]; simulation?: boolean; predictionMode?: 'FORMAL'|'SIMULATION'
}
export type RunAccepted = { runId: string; asyncJobId?: string; executionStatus: string; modelBindings: Record<string,string>; pollAfterMs: number }
export type ValidationReading = { itemId: string; name: string; value: number | string | boolean; unit: string; method: string; stage: string; exact: boolean }
export type ValidationSource = { experimentId: string; versionId: string; title: string; samples: Array<{ key: string; label: string; readings: ValidationReading[] }> }
export type FormulaValidation = {
  candidateId: string; experimentId: string; versionId: string; sampleKey: string; sampleLabel: string; title: string; current: boolean
  results: Array<{ targetId: string; targetName: string; itemName: string; actual: unknown; predicted: unknown; unit: string; predictionUnit: string; method: string; stage: string; residual?: number;
    comparisonStatus: 'COMPARABLE' | 'EXCLUDED'; reason?: string; goalMet?: boolean }>
}
const validationPath = (runId: string) => `${root}/research-runs/${runId}/formula-validations`

export const formulaDesignApi = {
  async context(targetIds: string[] = []) {
    return readFormulaContext<FormulaContext>(`${root}/formula-design-context`, targetIds)
  },
  async draftConditions(modelVersions: Record<string, string>, description: string) {
    return unwrap(await httpClient.post<ApiResponse<FormulaConditionDraft>>(
      `${root}/formula-designs/condition-draft`, { modelVersions, description }, { timeout: 90_000 },
    ))
  },
  async submit(request: unknown, idempotencyKey: string) {
    const response = await httpClient.post<ApiResponse<RunAccepted> | RunAccepted | ResearchRun>(`${root}/formula-designs`, request, { headers: { 'Idempotency-Key': idempotencyKey }, validateStatus: (status) => [202, 200, 409, 422].includes(status) })
    if (response.status >= 400) {
      const error = response.data as { code?: string; message?: string; data?: { message?: string } }
      throw new HttpError(error?.message || error?.data?.message || '配方搜索条件存在冲突', error?.code || 'FORMULA_SEARCH_REJECTED', response.status)
    }
    const payload = response.data
    const value = 'data' in payload ? payload.data : payload
    if ('runId' in value) return value
    return { runId: value.id, executionStatus: value.executionStatus, modelBindings: value.modelBindings, pollAfterMs: 1000 }
  },
  async run(id: string) { return unwrap(await httpClient.get<ApiResponse<ResearchRun>>(`${root}/research-runs/${id}`)) },
  async validationSource(runId: string, experimentId: string) {
    return unwrap(await httpClient.get<ApiResponse<ValidationSource>>(`${validationPath(runId)}/source`, { params: { experimentId } }))
  },
  async validations(runId: string) {
    return unwrap(await httpClient.get<ApiResponse<FormulaValidation[]>>(validationPath(runId)))
  },
  async recordValidation(runId: string, candidateId: string, review: { experimentId: string; versionId: string; sampleKey: string; targetItems: Record<string, string>; inputsVerified: boolean }) {
    return unwrap(await httpClient.post<ApiResponse<boolean>>(`${validationPath(runId)}/${candidateId}`, review))
  },
}
