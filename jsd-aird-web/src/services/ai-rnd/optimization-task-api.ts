import { httpClient } from '@/services/http/client'

export type ArrayTaskMethod = 'ORTHOGONAL' | 'TAGUCHI'
export type TaskMethod = ArrayTaskMethod | 'BAYESIAN' | 'HISTORICAL_SURROGATE'
export const optimizationMethodLabels: Record<TaskMethod, string> = {
  ORTHOGONAL: '正交实验',
  TAGUCHI: '田口稳健设计',
  BAYESIAN: '贝叶斯优化',
  HISTORICAL_SURROGATE: '历史数据代理推荐',
}
export type TaskStatus = 'DRAFT' | 'GENERATED' | 'IN_PROGRESS' | 'COMPLETED' | 'QUEUED' | 'RUNNING' | 'FAILED' | 'CANCELLED' | 'BLOCKED'
export const taskStatusLabels: Record<TaskStatus, string> = {
  DRAFT: '草稿', GENERATED: '方案已生成', IN_PROGRESS: '实测录入中', COMPLETED: '已结束',
  QUEUED: '排队中', RUNNING: '计算中', FAILED: '失败', CANCELLED: '已取消', BLOCKED: '无可用方案',
}
export type Factor = { name: string; unit: string; levels: string[]; role?: 'CONTROL' | 'NOISE' }
export type OptimizationDirection = 'MAXIMIZE' | 'MINIMIZE' | 'MATCH'
export type DesignTarget = { name: string; unit: string; direction: OptimizationDirection; targetValue?: number; tolerance?: number; weight?: number }
export type Definition = {
  arrayType: 'L4' | 'L9'
  factors: Factor[]
  target: DesignTarget
  additionalTargets?: DesignTarget[]
  repetitions?: number
  source?: { datasetId: string; sourceVersion?: string; name?: string; factorCodes: string[]; targetCode: string; experimentVersions?: string[] }
}
export type MatrixRow = { number: number; settings: string[]; controlCombination?: number; noiseCombination?: number; repetition?: number }
export type Observation = { number: number; value: number | null; deviation: string; note: string; actualSettings?: string[]; additionalValues?: Record<string, number | null> }
export type DesignRank = { number: number; rank: number; score: number; pareto: boolean
  contributions?: Record<string, { weight: number; normalizedScore?: number | null; points: number }> }
export type TaskSummary = {
  id: string; title: string; method: TaskMethod; status: TaskStatus; runs: number; updatedAt: string; archived: boolean
  currentRunId?: string; currentRound?: number; remainingGroups?: number; pendingGroups?: number
}
export type BayesianSkippedGroup = { candidateId: string; reason: string; skippedAt: string }
export type BayesianTaskRound = {
  runId: string; number: number; executionStatus: string; groups: number; pendingGroups: number; comparableGroups: number
  bestValue?: number; mean?: number; stopReason?: string; stopMessage?: string; skippedGroups: BayesianSkippedGroup[]
  metrics?: Record<string, { best: number; mean: number }>
}
export type BayesianTaskOverview = {
  taskId: string; currentRunId: string; title: string; targetName: string; unit: string
  direction: OptimizationDirection; remainingGroups?: number; stopReason?: string; stopMessage?: string
  endedAt?: string; rounds: BayesianTaskRound[]
}

export const optimizationRunPath = (runId: string) =>
  `/assistant/experiment-optimization?runId=${runId}`
export type OrthogonalTask = {
  id: string; title: string; status: TaskStatus; updatedAt: string; archived: boolean; revision: number
  method: ArrayTaskMethod
  definition: Definition; matrix: MatrixRow[]; observations: Observation[]; experimentId?: string | null
  multiObjective?: {
    experiments: DesignRank[]; robust: DesignRank[]
    metrics: Record<string, NonNullable<OrthogonalTask['robustness']>>
    effects?: Record<string, OrthogonalTask['analysis']>
    robustCriteria?: Record<string, NonNullable<NonNullable<OrthogonalTask['robustness']>['ranking']>>
  }
  analysis: {
    measured: number; comparable: number; bestRow?: number | null; bestValue?: number | null; mean?: number | null
    priorityFactors: string[]
    effects: Array<{ name: string; unit: string; range: number; levels: Array<{ level: string; mean: number; count: number }> }>
  }
  robustness?: {
    recommended: number[]
    ranking?: 'SIGNAL_TO_NOISE' | 'WORST_CASE' | 'TARGET_DEVIATION'
    combinations: Array<{
      number: number; settings: string[]; measured: number; comparable: number; planned: number; coveredNoise: number; plannedNoise: number
      mean?: number; variance?: number; minimum?: number; maximum?: number; signalToNoise?: number
      meanDeviation?: number; rootMeanSquareDeviation?: number; withinTolerance?: number
    }>
  }
}

type ChangeValue = string | number | string[] | Definition | null
export type TaskChange = {
  field: 'title' | 'definition' | 'runCount' | 'actualSettings' | 'value' | 'deviation' | 'note' | 'experiment'
  group?: number; before?: ChangeValue; after?: ChangeValue
}
export type HistoryEntry = {
  revision: number; actorName: string; occurredAt: string; changes: TaskChange[]
  event: 'CREATED' | 'DEFINITION_SAVED' | 'MATRIX_GENERATED' | 'OBSERVATIONS_SAVED' | 'DRAFT_LINKED' | 'COMPLETED' | 'ARCHIVED' | 'RESTORED'
}

type Response<T> = { data: T }
export type OptimizationResearchSource = { title?: string; url?: string; anchor?: { page?: number }; source_node_key?: string }
export type OptimizationResearchBasis = {
  source_ref: OptimizationResearchSource; conclusion: string; applicability: string; project_differences: string
  variables: string[]; conditions: string[]; metrics: string[]; pending_measurements: string[]
}
const root = '/api/v1/ai/rnd/optimization-tasks'
const unwrap = <T>(response: { data: Response<T> }) => response.data.data

export const optimizationTaskApi = {
  async list(params: { keyword?: string; method?: TaskMethod; status?: TaskStatus; archived: boolean; offset: number }, signal?: AbortSignal) {
    return unwrap(await httpClient.get<Response<{ items: TaskSummary[]; nextOffset?: number | null }>>(root, { params, signal }))
  },
  async create(id: string, title: string, method: ArrayTaskMethod) {
    return unwrap(await httpClient.post<Response<OrthogonalTask>>(root, { id, title, method }))
  },
  async get(id: string, signal?: AbortSignal) {
    return unwrap(await httpClient.get<Response<OrthogonalTask>>(`${root}/${id}`, { signal }))
  },
  async researchBasis(id: string, signal?: AbortSignal) {
    return unwrap(await httpClient.get<Response<{ sourceRefs?: OptimizationResearchSource[]; researchBasis?: OptimizationResearchBasis[] }>>(`${root}/${id}/research-basis`, { signal }))
  },
  async bayesian(id: string, signal?: AbortSignal) {
    return unwrap(await httpClient.get<Response<BayesianTaskOverview>>(`${root}/bayesian/${id}`, { signal }))
  },
  async skipBayesianGroup(id: string, candidateId: string, reason: string) {
    return unwrap(await httpClient.put<Response<BayesianTaskOverview>>(`${root}/bayesian/${id}/groups/${candidateId}/skip`, { reason }))
  },
  async endBayesian(id: string, reason: string) {
    return unwrap(await httpClient.put<Response<BayesianTaskOverview>>(`${root}/bayesian/${id}/end`, { reason }))
  },
  async history(id: string, offset: number, signal?: AbortSignal) {
    return unwrap(await httpClient.get<Response<{ items: HistoryEntry[]; nextOffset?: number | null }>>(`${root}/${id}/history`, { params: { offset }, signal }))
  },
  async preview(definition: Definition) {
    return unwrap(await httpClient.post<Response<MatrixRow[]>>(`${root}/preview`, definition))
  },
  async saveDefinition(id: string, revision: number, title: string, definition: Definition, generate: boolean) {
    return unwrap(await httpClient.put<Response<OrthogonalTask>>(`${root}/${id}/definition`, { revision, title, definition, generate }, { timeout: 0 }))
  },
  async saveObservations(id: string, revision: number, observations: Observation[]) {
    return unwrap(await httpClient.put<Response<OrthogonalTask>>(`${root}/${id}/observations`, { revision, observations }))
  },
  async changeState(id: string, revision: number, action: 'COMPLETE' | 'ARCHIVE' | 'RESTORE') {
    return unwrap(await httpClient.put<Response<OrthogonalTask>>(`${root}/${id}/state`, { revision, action }))
  },
  async createDraft(id: string, revision: number, options: { categoryId: string; templateVersionId: string; plannedDate: string }) {
    return unwrap(await httpClient.post<Response<OrthogonalTask>>(`${root}/${id}/experiment-draft`, { revision, ...options }))
  },
}
