/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return */
import { BulbOutlined, ReloadOutlined, RightOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Checkbox, Descriptions, Empty, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Typography } from 'antd'
import { OptimizationRecordPicker } from './OptimizationRecordPicker'
import { useSelectedDataset } from './useSelectedDataset'
import { useEffect, useMemo, useRef, useState } from 'react'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'
import type { Key } from 'react'
import { InlineNotice } from '@/components/inline-notice/InlineNotice'
import { aiActionFeedback } from '@/services/ai-rnd/action-feedback'
import { optimizationApi, type BayesianRoundPolicy, type ExperienceConfirmation, type ExperienceSnapshot, type HistoryDataset, type HistoryDatasetColumn, type HistoryDatasetOption, type OptimizationObservation, type OptimizationRun, type ResearchLoop } from '@/services/ai-rnd/optimization-api'
import { RoundExperienceDialog, SavedRoundExperience } from './RoundExperienceDialog'
import { AdditionalTargets, ObjectiveWeight, type AdditionalTarget } from './AdditionalTargets'
import { resultColumns, ObjectiveErrors, ObjectiveTrends } from './ObjectiveResults'
import { HistoricalObjectiveAnalysis } from './HistoricalObjectiveAnalysis'
import { HistoricalMeasuredAnalysis } from './HistoricalMeasuredAnalysis'
import { RoundTrendChart } from './RoundTrendChart'
import { OptimizationReportDownload } from './OptimizationReportDownload'
import { historicalReport, reportFile } from './optimization-report'
import { columnLabel, goalsFor, qualityFor } from './objective-utils'
import { FormulaComparison } from './FormulaComparison'
import { mergeHistoryDatasets, selectedRowIdsByDataset, fixedMaterial, isMappedFormulaColumn } from '@/services/ai-rnd/history-dataset-utils'
import { generateUUID } from '@/utils/uuid'
import { XYColumnPicker, SelectedDataIssues } from '@/components/ai-rnd/XYColumnPicker'
import { useAuthStore } from '@/stores/auth-store'
import { Link, useNavigate } from 'react-router-dom'
import { invalidContinuousPrediction } from '../performance-prediction/performance-prediction-utils'
import { HttpError } from '@/services/http/errors'
import { BayesianBudgetFields, BayesianBudgetOverview, BayesianGroupStatus, BayesianPredictionError } from './BayesianBudgetPanel'
import { BayesianTaskRounds } from './BayesianTaskRounds'
import { WorkbenchRunProgress } from '@/components/ai-rnd/WorkbenchRunProgress'
import { WorkbenchSteps } from '@/components/ai-rnd/WorkbenchSteps'
import { HistoricalSurrogateSettings, OptimizationMethodStep } from './OptimizationMethodStep'
import type { BayesianSetupHandoff } from './NewOptimizationTask'
import { ResearchSourceEntry } from '@/components/ai-rnd/ResearchSourceEntry'
import { optimizationMethodLabels, optimizationRunPath, optimizationTaskApi, type BayesianTaskOverview, type OptimizationDirection } from '@/services/ai-rnd/optimization-task-api'
import { hasNominalRange, NominalTargetFields, type NominalTargetValues } from './NominalTargetFields'
import './historical-optimization-workbench.css'

const { Title, Text, Paragraph } = Typography
// Older links could carry both the original run and the accepted next round.
const optimizationRunFromUrl = (query: URLSearchParams) => query.get('optimizationRun') ?? query.get('runId')
const clearOptimizationRunUrl = (id?: string) => {
  const url = new URL(window.location.href)
  if (id && optimizationRunFromUrl(url.searchParams) !== id) return
  url.searchParams.delete('optimizationRun')
  url.searchParams.delete('runId')
  window.history.replaceState(window.history.state, '', url)
}
const setOptimizationRunUrl = (id: string) => {
  const url = new URL(window.location.href)
  url.searchParams.delete('optimizationRun')
  url.searchParams.set('runId', id)
  window.history.replaceState(window.history.state, '', url)
}
const stepTitles = ['选择数据', '选择 X 和 Y', '设置范围', '查看方案']
type PendingOptimizationOperation = { kind: 'SUBMIT'; key: string; request: Record<string, unknown>; acceptedRunId?: string } | { kind: 'NEXT_ROUND'; key: string; parentRunId: string; experience?: ExperienceConfirmation; acceptedRunId?: string }

const numericValues = (dataset: HistoryDataset | undefined, code: string) => (dataset?.rows ?? [])
  .map(row => row.values[code]).filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
const uniqueValues = (dataset: HistoryDataset | undefined, code: string) => new Set((dataset?.rows ?? [])
  .map(row => row.values[code]).filter(value => value !== undefined && value !== null && value !== '')).size
const candidatePrediction = (candidate: any) => candidate?.results?.targets?.[0]?.result ?? {}
const valueText = (value: unknown, unit?: string) => {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value
  const formatted = formatAnalysisNumber(number)
  return formatted !== '—' && unit ? `${formatted} ${unit}` : formatted
}

export function HistoricalOptimizationWorkbench({ startNew = false, startSurrogate = false, initialSetup }: {
  startNew?: boolean; startSurrogate?: boolean; initialSetup?: BayesianSetupHandoff
} = {}) {
  const user = useAuthStore(state => state.user)
  const storageKey = user ? `historical-optimization:v2:${user.organizationId}:${user.userId}` : 'historical-optimization:v2:anonymous'
  return <HistoricalOptimizationWorkbenchInner key={storageKey} storageKey={storageKey} startNew={startNew} startSurrogate={startSurrogate} initialSetup={initialSetup} />
}

function HistoricalOptimizationWorkbenchInner({ storageKey, startNew, startSurrogate, initialSetup }: {
  storageKey: string; startNew: boolean; startSurrogate: boolean; initialSetup?: BayesianSetupHandoff
}) {
  const { message } = App.useApp()
  const user = useAuthStore(state => state.user)
  const navigate = useNavigate()
  const runStorageKey = `${storageKey}:run`
  const setupStorageKey = `${storageKey}:setup`
  const operationStorageKey = `${storageKey}:pending-operation`
  const [pendingOperation, setPendingOperation] = useState<PendingOptimizationOperation | undefined>(() => {
    try { return JSON.parse(localStorage.getItem(operationStorageKey) ?? 'null') as PendingOptimizationOperation | null ?? undefined }
    catch { return undefined }
  })
  const [creatingDraft, setCreatingDraft] = useState<string>()
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<Key[]>([])
  const [loop, setLoop] = useState<ResearchLoop>()
  const [taskOverview, setTaskOverview] = useState<BayesianTaskOverview>()
  const [taskError, setTaskError] = useState('')
  const [overviewRefresh, setOverviewRefresh] = useState(0)
  const [taskAction, setTaskAction] = useState<{ candidateId?: string; reason: string }>()
  const [updatingTask, setUpdatingTask] = useState(false)
  const [draftSelection, setDraftSelection] = useState<string[]>()
  const [experienceRunId, setExperienceRunId] = useState<string>()
  const [draftForm] = Form.useForm<{title:string; category_id:string; planned_date:string; plan:string}>()
  const refreshLoop = async (id: string) => { const value=(await optimizationApi.loop(id)).runs[0];setLoop(value);return value }
  const [keyword, setKeyword] = useState('')
  const [datasets, setDatasets] = useState<HistoryDatasetOption[]>([])
  const [selectedDatasetIds, setSelectedDatasetIds] = useState<string[]>([])
  const [datasetCache, setDatasetCache] = useState<Record<string, HistoryDataset>>({})
  const [selectedRowIds, setSelectedRowIds] = useState<Record<string, string[]>>({})
  const [taskTitle, setTaskTitle] = useState(initialSetup?.taskTitle ?? '')
  const [xColumns, setXColumns] = useState<string[]>([])
  const [yColumn, setYColumn] = useState<string>()
  const [formulaTotal, setFormulaTotal] = useState<number>()
  const [additionalTargets, setAdditionalTargets] = useState<AdditionalTarget[]>([])
  const [targetWeight, setTargetWeight] = useState(1)
  const [materialCodes, setMaterialCodes] = useState<string[]>([])
  const [direction, setDirection] = useState<OptimizationDirection>('MAXIMIZE')
  const [nominalTarget, setNominalTarget] = useState<NominalTargetValues>({})
  const [roundPolicy, setRoundPolicy] = useState<BayesianRoundPolicy>({ groupsPerRound: 4 })
  const [surrogate, setSurrogate] = useState(startSurrogate)
  const [recommendationCount, setRecommendationCount] = useState(initialSetup?.recommendationCount ?? 4)
  const method = surrogate ? 'HISTORICAL_SURROGATE' : 'BAYESIAN'
  const [bounds, setBounds] = useState<Record<string, {minimum?: number; maximum?: number}>>({})
  const [activeStep, setActiveStep] = useState(0)
  const [resultView, setResultView] = useState(() =>
    new URLSearchParams(window.location.search).get('view') === 'analysis' ? 'analysis' : 'plan')
  const [runId, setRunId] = useState<string>()
  const [run, setRun] = useState<OptimizationRun>()
  const [frozenDataset, setFrozenDataset] = useState<HistoryDataset>()
  const [runLoadError, setRunLoadError] = useState('')
  const [loadingDatasets, setLoadingDatasets] = useState(false)
  const [loadingDataset, setLoadingDataset] = useState(false)
  const [datasetErrors, setDatasetErrors] = useState<string[]>([])
  const [datasetRetry, setDatasetRetry] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [continuing, setContinuing] = useState(false)
  const [observations, setObservations] = useState<Record<string, number|undefined>>({})
  const [savedObservations, setSavedObservations] = useState<OptimizationObservation[]>([])
  const restoreStarted = useRef(false)
  const manualBounds = useRef(new Set<string>())
  const datasetCacheRef = useRef<Record<string, HistoryDataset>>({})
  const [setupReady, setSetupReady] = useState(false)

  const loadDatasets = async (search = keyword) => {
    setLoadingDatasets(true)
    try { setDatasets((await optimizationApi.historyDatasets(search)).items) }
    catch (error) { message.error(aiActionFeedback(error, '无法读取已完成的实验数据')) }
    finally { setLoadingDatasets(false) }
  }

  const sourceDatasets = useMemo(() => selectedDatasetIds.map(id => datasetCache[id]).filter((item): item is HistoryDataset => Boolean(item)), [datasetCache, selectedDatasetIds])
  const liveDataset = useMemo(() => sourceDatasets.length === selectedDatasetIds.length ? mergeHistoryDatasets(sourceDatasets) : undefined, [selectedDatasetIds, sourceDatasets])
  const dataset = runId && frozenDataset ? frozenDataset : liveDataset
  const factorNames = new Map((dataset?.columns ?? []).map(column => [column.code, column.name]))
  const roundExperience = run?.frozenRequest?.roundExperience as ExperienceSnapshot | undefined
  const rowIdsByDataset = useMemo(() => selectedRowIdsByDataset(selectedDatasetIds, dataset?.rows ?? [], selectedRowIds), [dataset?.rows, selectedDatasetIds, selectedRowIds])
  const selectedDatasetView = useSelectedDataset(dataset, rowIdsByDataset)
  const selectedRows = selectedDatasetView?.rows ?? []

  const toggleDatasets = (ids: Key[]) => {
    if (pendingOperation) return
    const next = ids.map(String)
    if (next.length > 1 && next.some(id => datasets.some(item => item.id === id && item.sourceType === 'RESEARCH_TABLE'))) {
      void message.warning('导入或手填的表请单独使用')
      return
    }
    if (next.join('|') === selectedDatasetIds.join('|')) return
    restoreStarted.current = false
    manualBounds.current.clear()
    setAdditionalTargets([]); setTargetWeight(1); setMaterialCodes([]); setFormulaTotal(undefined)
    setSelectedDatasetIds(next); setBounds({}); setRun(undefined); setRunId(undefined); setFrozenDataset(undefined)
    setSavedObservations([]); setObservations({}); localStorage.removeItem(runStorageKey); localStorage.removeItem(operationStorageKey); clearOptimizationRunUrl()
  }

  useEffect(() => {
    const missing = selectedDatasetIds.filter(id => !datasetCacheRef.current[id])
    setDatasetErrors([])
    setLoadingDataset(missing.length > 0)
    if (!missing.length) return
    let cancelled = false
    void Promise.allSettled(missing.map(id => optimizationApi.historyDataset(id))).then(results => {
      if (cancelled) return
      const loaded: Record<string, HistoryDataset> = {}
      const errors: string[] = []
      results.forEach(result => {
        if (result.status === 'fulfilled') loaded[result.value.id] = result.value
        else errors.push(aiActionFeedback(result.reason, '无法读取所选数据表'))
      })
      datasetCacheRef.current = { ...datasetCacheRef.current, ...loaded }
      setDatasetCache(datasetCacheRef.current)
      setDatasetErrors([...new Set(errors)])
      setLoadingDataset(false)
    })
    return () => { cancelled = true }
  }, [datasetRetry, selectedDatasetIds])

  useEffect(() => {
    if (!dataset || runId) return
    const ids = new Set(dataset.rows.map(row => row.id))
    const availableCodes = new Set(dataset.columns.map(column => column.code))
    const staleRows = Object.entries(selectedRowIds).some(([id, rows]) => selectedDatasetIds.includes(id) && rows.some(row => !ids.has(row)))
    const staleFields = xColumns.some(code => !availableCodes.has(code)) || Boolean(yColumn && !availableCodes.has(yColumn))
    if (staleRows) setSelectedRowIds(current => Object.fromEntries(Object.entries(current).map(([id, rows]) => [id, selectedDatasetIds.includes(id) ? rows.filter(row => ids.has(row)) : rows])))
    if (staleFields) {
      setXColumns(current => current.filter(code => availableCodes.has(code)))
      setYColumn(current => current && availableCodes.has(current) ? current : undefined)
    }
    if (staleRows || staleFields) {
      setActiveStep(staleRows ? 0 : 1)
      message.warning({ key: 'optimization-sample-refresh', content: staleRows ? '实验数据已按样品重新整理，请重新勾选记录并确认 X/Y。' : '所选数据表中有字段已变化，请检查并重新确认 X/Y。' })
    }
  }, [dataset])

  useEffect(() => {
    if (!dataset || !selectedRows.length) return
    setBounds(current => Object.fromEntries(dataset.columns.filter(column => column.kind === 'NUMERIC').map(column => {
      const values = numericValues(selectedDatasetView, column.code)
      const previous = current[column.code]
      const valid = previous?.minimum != null && previous.maximum != null && Number.isFinite(previous.minimum) && Number.isFinite(previous.maximum) && previous.minimum <= previous.maximum
      return [column.code, manualBounds.current.has(column.code) && valid && new Set(values).size > 1 ? previous : values.length ? { minimum: Math.min(...values), maximum: Math.max(...values) } : {}]
    })))
  }, [dataset, selectedDatasetView, selectedRows.length])


  useEffect(() => {
    void loadDatasets('')
    try {
      const previous = JSON.parse(localStorage.getItem(setupStorageKey) ?? '{}') as { handoffId?: string; taskTitle?: string; datasetIds?: string[]; selectedRowIdsByDataset?: Record<string, string[]>; xColumns?: string[]; yColumn?: string; activeStep?: number; direction?: OptimizationDirection; nominalTarget?: NominalTargetValues; additionalTargets?: AdditionalTarget[]; materialCodes?: string[]; formulaTotal?: number; bounds?: typeof bounds; manualBounds?: string[]; roundPolicy?: BayesianRoundPolicy; recommendationCount?: number }
      const saved: typeof previous = initialSetup && initialSetup.handoffId !== previous.handoffId ? { ...initialSetup, activeStep: 2 } : previous
      setTaskTitle(startNew && !initialSetup ? '' : saved.taskTitle ?? '')
      if (saved.roundPolicy) setRoundPolicy(saved.roundPolicy)
      if (saved.recommendationCount != null) setRecommendationCount(saved.recommendationCount)
      if (saved.nominalTarget) setNominalTarget(saved.nominalTarget)
      setTargetWeight((saved as { targetWeight?: number }).targetWeight ?? 1)
      if (saved.datasetIds?.length) { setSelectedDatasetIds(saved.datasetIds); setSelectedRowIds(saved.selectedRowIdsByDataset ?? {}); setXColumns(saved.xColumns ?? []); setYColumn(saved.yColumn); setActiveStep(startNew && !initialSetup ? 0 : saved.activeStep ?? 0); setDirection(saved.direction ?? 'MAXIMIZE'); setAdditionalTargets(saved.additionalTargets ?? []); setMaterialCodes(saved.materialCodes ?? []); setFormulaTotal(saved.formulaTotal); setBounds(saved.bounds ?? {}); manualBounds.current = new Set(saved.manualBounds ?? []) }
    } catch { /* ignore an incomplete local setup draft */ }
    setSetupReady(true)
  }, [])
  useEffect(() => {
    if (!setupReady) return
    localStorage.setItem(setupStorageKey, JSON.stringify({ handoffId: initialSetup?.handoffId, taskTitle, datasetIds: selectedDatasetIds, selectedRowIdsByDataset: selectedRowIds, xColumns, yColumn, activeStep, direction, nominalTarget, additionalTargets, targetWeight, materialCodes, formulaTotal, bounds, roundPolicy, recommendationCount, manualBounds: [...manualBounds.current] }))
  }, [activeStep, selectedDatasetIds, selectedRowIds, setupReady, taskTitle, xColumns, yColumn, direction, nominalTarget, additionalTargets, targetWeight, materialCodes, formulaTotal, bounds, roundPolicy, recommendationCount])
  useEffect(() => {
    const remembered = optimizationRunFromUrl(new URLSearchParams(window.location.search))
      ?? (startNew && !pendingOperation ? undefined : localStorage.getItem(runStorageKey)) ?? undefined
    if (remembered) { setRunId(remembered); setActiveStep(3) }
  }, [])

  useEffect(() => {
    if (!runId) return
    let active = true
    let timer: number | undefined
    const poll = async () => {
      try {
        const current = await optimizationApi.run(runId)
        if (!active) return
        setRun(current); setRunLoadError(''); localStorage.setItem(runStorageKey, current.id)
        const request: any = current.frozenRequest ?? {}
        if (request.mode === 'HISTORICAL_GP_BO' && !restoreStarted.current) {
          restoreStarted.current = true
          setTaskTitle(typeof request.taskTitle === 'string' ? request.taskTitle : '')
          setSurrogate(request.algorithm === 'HISTORICAL_OLS')
          if (request.algorithm === 'HISTORICAL_OLS') setRecommendationCount(current.requestedCandidateCount)
          const sourceIds: string[] = Array.isArray(request.datasetIds) ? request.datasetIds.map(String) : [String(request.datasetId)]
          setSelectedDatasetIds(sourceIds)
          setSelectedRowIds(request.selectedRowIdsByDataset ?? {})
          const snapshot = request.datasetSnapshot as HistoryDataset | undefined
          if (snapshot?.rows) {
            setFrozenDataset(snapshot)
          } else { message.warning('本任务未保存样品明细，请重新选择数据开始优化') }
          const features = Array.isArray(request.features) ? request.features : []
          manualBounds.current = new Set(features.map((feature: any) => String(feature.code)))
          setXColumns(features.map((feature: any) => String(feature.code)))
          setYColumn(String(request.target ?? ''))
          setDirection(request.direction === 'MATCH' || request.direction === 'MINIMIZE' ? request.direction : 'MAXIMIZE')
          setNominalTarget({ targetValue: request.targetValue, tolerance: request.tolerance })
          if (request.roundPolicy) setRoundPolicy(request.roundPolicy)
          setFormulaTotal(typeof request.formulaTotal === 'number' ? request.formulaTotal : undefined)
          setAdditionalTargets(request.objectives?.slice(1) ?? [])
          setTargetWeight(goalsFor(request)[0]?.weight ?? 1)
          setMaterialCodes(request.materialCodes ?? [])
          setBounds(Object.fromEntries(features.filter((feature: any) => feature.kind === 'NUMERIC').map((feature: any) => [feature.code, { minimum: feature.minimum, maximum: feature.maximum }])))
        }
        if (['QUEUED', 'RUNNING'].includes(current.executionStatus)) timer = window.setTimeout(() => { void poll() }, 1200)
        else {
          if (pendingOperation?.acceptedRunId === current.id) {
            localStorage.removeItem(operationStorageKey); setPendingOperation(undefined); setSubmitting(false); setContinuing(false)
          }
          try {
            const saved = (await optimizationApi.observations(runId)).observations
            if (active) {
              setSavedObservations(saved)
              setObservations(Object.fromEntries(saved.map(item => [`${item.candidateId}:${item.fieldCode ?? item.targetId}`, Number(item.value)])))
            }
          } catch { /* observation form remains available */ }
        }
      } catch (error) {
        if (!active) return
        if (error instanceof HttpError && [404, 410].includes(error.status ?? 0)) {
          setRun(undefined); setRunId(undefined); setFrozenDataset(undefined); setRunLoadError('这条优化任务已不存在，已保留设置')
          localStorage.removeItem(runStorageKey); localStorage.removeItem(operationStorageKey); setPendingOperation(undefined); clearOptimizationRunUrl(runId)
          return
        }
        setRunLoadError('连接暂时中断，正在重新读取优化进度。')
        if (!(error instanceof HttpError && [401, 403].includes(error.status ?? 0))) timer = window.setTimeout(() => { void poll() }, 3000)
      }
    }
    void poll()
    return () => { active = false; if (timer) window.clearTimeout(timer) }
  }, [runId])

  const numericColumns = useMemo(() => (selectedDatasetView?.columns ?? []).filter(column => column.kind === 'NUMERIC'), [selectedDatasetView])
  const completeRowCount = useMemo(() => {
    if (!selectedDatasetView || !yColumn || !xColumns.length) return 0
    return selectedDatasetView.rows.filter(row => {
      const y = row.values[yColumn]
      return additionalTargets.every(g => typeof row.values[g.code] === 'number') && typeof y === 'number' && Number.isFinite(y) && xColumns.every(code => {
        const value = row.values[code]
        return value !== undefined && value !== null && value !== '' && (typeof value !== 'number' || Number.isFinite(value))
      })
    }).length
  }, [selectedDatasetView, xColumns, yColumn, additionalTargets])
  const yMeta = numericColumns.find(column => column.code === yColumn)
  const selectedFeatureColumns = xColumns.map(code => selectedDatasetView?.columns.find(column => column.code === code)).filter((column): column is HistoryDatasetColumn => Boolean(column))
  const materialOptions = selectedDatasetIds.length === 1 ? selectedFeatureColumns.filter(c => c.kind === 'NUMERIC' && (
    c.mappingStatus === 'UNMAPPED' || (dataset?.sourceType === 'RESEARCH_TABLE' && ['g', '%'].includes(c.unit?.toLowerCase() ?? ''))
  )) : []
  const localCodes = materialCodes.filter(code => materialOptions.some(c => c.code === code))
  const formulaCodes = [...(selectedDatasetView?.columns ?? []).filter(isMappedFormulaColumn).map(column => column.code), ...localCodes]
  const missingFormulaColumns = (selectedDatasetView?.columns ?? []).filter(column => formulaCodes.includes(column.code) && !xColumns.includes(column.code) && !fixedMaterial(selectedDatasetView, column))
  const partialFormulaSelection = (localCodes.length > 0 || selectedFeatureColumns.some(isMappedFormulaColumn)) && missingFormulaColumns.length > 0
  const fixedCodes = selectedDatasetView?.columns.filter(column => column.code !== yColumn && fixedMaterial(selectedDatasetView, column) && column.filledCount >= 4).map(column => column.code) ?? []
  const formulaSelected = xColumns.some(code => formulaCodes.includes(code))
  useEffect(() => {
    if (!formulaSelected) return
    setXColumns(current => fixedCodes.some(code => !current.includes(code)) ? [...new Set([...current, ...fixedCodes])] : current)
  }, [formulaSelected, fixedCodes.join('|')])
  const adjustable = (column: HistoryDatasetColumn) => column.kind !== 'NUMERIC' ? uniqueValues(selectedDatasetView,column.code) > 1 : (bounds[column.code]?.minimum ?? 0) < (bounds[column.code]?.maximum ?? 0)
  const recipeFeatures = selectedFeatureColumns.filter(column => formulaCodes.includes(column.code)).map(c =>
    localCodes.includes(c.code) && dataset?.sourceType === 'RESEARCH_TABLE'
      ? { ...c, compositionBasis: c.unit === '%' ? 'MASS_PERCENT' : 'MASS_AMOUNT' } : c)
  const recipeMin = recipeFeatures.reduce((sum, column) => sum + (bounds[column.code]?.minimum ?? 0), 0)
  const recipeMax = recipeFeatures.reduce((sum, column) => sum + (bounds[column.code]?.maximum ?? 0), 0)
  const recipeVariable = recipeFeatures.some(adjustable)
  const unsupportedMaterial = recipeFeatures.find(column => !((column.compositionBasis === 'MASS_PERCENT' && ['', '%', 'PERCENT'].includes(column.unit ?? '')) || (column.compositionBasis === 'MASS_AMOUNT' && (column.unit ?? '').toLowerCase() === 'g')))
  const massFormula = recipeFeatures.some(column => column.compositionBasis === 'MASS_AMOUNT')
  const mixedFormula = massFormula && recipeFeatures.some(column => column.compositionBasis === 'MASS_PERCENT')
  const compositionProblem = localCodes.length && formulaCodes.length < 2 ? '请至少选择两种配方原料。'
    : materialOptions.some(c => c.mappingStatus === 'UNMAPPED' && !localCodes.includes(c.code)) ? '请确认未绑定的原料编号，或返回取消对应因素。'
    : unsupportedMaterial ? `材料“${unsupportedMaterial.name}”的计量基准不是质量百分比或克数，请先确认原始记录的单位和计量基准。`
    : mixedFormula ? '同一配方的材料用量需要使用一致的计量基准。'
    : massFormula && (formulaTotal == null || !Number.isFinite(formulaTotal) || formulaTotal <= 0) ? '请填写本轮配方总量，单位为 g。'
    : massFormula && (recipeMin > formulaTotal! + 1e-9 || recipeMax < formulaTotal! - 1e-9) ? '材料上下限无法合计为本轮配方总量，请调整总量或材料范围。'
    : !massFormula && formulaSelected && !partialFormulaSelection && (recipeMin > 100 + (recipeVariable ? 1e-9 : 0.001) || recipeMax < 100 - (recipeVariable ? 1e-9 : 0.001))
    ? '当前材料比例范围无法合计为 100%，请调整对应材料的上下限或固定值。' : ''
  const hasAdjustment = selectedFeatureColumns.some(column => !formulaCodes.includes(column.code) && adjustable(column))
    || recipeFeatures.some(column => {
      const range = bounds[column.code]
      return range?.minimum != null && range.maximum != null && Math.min(range.maximum, (massFormula ? formulaTotal ?? 0 : 100) - recipeMin + range.minimum) - Math.max(range.minimum, (massFormula ? formulaTotal ?? 0 : 100) - recipeMax + range.maximum) > 1e-9
    })
  const rangeError = (column: HistoryDatasetColumn) => {
    if (column.kind !== 'NUMERIC') return ''
    const range = bounds[column.code]
    if (range?.minimum == null || range.maximum == null || !Number.isFinite(range.minimum) || !Number.isFinite(range.maximum)) return '请填写有限的数值范围'
    if (range.minimum > range.maximum) return '最小值不能大于最大值'
    if (formulaCodes.includes(column.code) && range.minimum < 0) return '材料用量不能为负数'
    return ''
  }
  const budget = loop?.runId === runId ? loop?.budget : undefined
  const nextRoundId = loop?.runId === runId ? loop?.nextRoundId : undefined
  const currentLoop = loop?.runId === runId ? loop : undefined
  const selectedRound = taskOverview?.rounds.find(round => round.runId === runId)
  const skippedGroups = selectedRound?.skippedGroups ?? []
  const taskEnded = Boolean(taskOverview?.endedAt || currentLoop?.taskEnded)
  const canManageRound = Boolean(selectedRound && taskOverview?.currentRunId === runId && !taskEnded
    && !pendingOperation && !['QUEUED', 'RUNNING'].includes(selectedRound.executionStatus))
  const budgeted = Boolean(run?.frozenRequest?.roundPolicy)
  const hasSavedMeasurement = !taskEnded && !nextRoundId && (budgeted
    ? Boolean(budget && !budget.stopReason && !loop?.continuationBlocker && budget.newReadings > 0)
    : (loop?.comparableCount ?? 0) > 0)
  const completedRunId = run?.executionStatus === 'SUCCEEDED' && run.id === runId ? runId : undefined
  useEffect(() => {
    if (!runId || !run || run.id !== runId || run.frozenRequest?.algorithm === 'HISTORICAL_OLS') return
    const controller = new AbortController()
    void optimizationTaskApi.bayesian(runId, controller.signal).then(task => {
      if (!controller.signal.aborted) {
        setTaskOverview(task)
        setTaskError('')
      }
    }).catch(error => {
      if (!controller.signal.aborted) setTaskError(aiActionFeedback(error, '轮次总览加载失败'))
    })
    return () => controller.abort()
  }, [runId, run?.id, run?.executionStatus, overviewRefresh])
  useEffect(() => {
    let active = true
    setLoop(undefined)
    if (completedRunId) {
      void optimizationApi.loop(completedRunId).then(result => {
        if (active) setLoop(result.runs[0])
      }).catch(error => {
        if (active) void message.error(aiActionFeedback(error, '无法读取实验关联'))
      })
    }
    return () => { active = false }
  }, [completedRunId, message])
  const configurationLocked = Boolean(pendingOperation || runId && frozenDataset)
  const nominalReady = (direction !== 'MATCH' || hasNominalRange(nominalTarget))
    && additionalTargets.every(g => g.code !== yColumn && !xColumns.includes(g.code) && (g.direction !== 'MATCH' || hasNominalRange(g)))
  const canChooseFields = !loadingDataset && selectedRows.length >= 4 && Boolean(dataset?.columns.length)
  const canSetRange = Boolean(xColumns.length && yColumn && completeRowCount >= 4 && !partialFormulaSelection && nominalReady)
  const canSubmit = Boolean(selectedDatasetView && selectedRows.length && yColumn && xColumns.length && completeRowCount >= 4 && nominalReady && hasAdjustment && !partialFormulaSelection && !compositionProblem && !selectedFeatureColumns.some(column => rangeError(column)))

  const detachRunForEditing = () => {
    setRunId(undefined); setRun(undefined); setFrozenDataset(undefined); setPendingOperation(undefined)
    localStorage.removeItem(operationStorageKey); localStorage.removeItem(runStorageKey); clearOptimizationRunUrl()
  }

  useEffect(() => {
    if (!pendingOperation) return
    let cancelled = false
    let timer: number | undefined
    if (pendingOperation.acceptedRunId) {
      setRunId(pendingOperation.acceptedRunId); setRun(undefined); setActiveStep(3); setRunLoadError('')
      localStorage.setItem(runStorageKey, pendingOperation.acceptedRunId)
      setOptimizationRunUrl(pendingOperation.acceptedRunId)
      setSubmitting(false); setContinuing(false)
      return
    }
    if (pendingOperation.kind === 'SUBMIT') setSubmitting(true); else setContinuing(true)
    const send = async () => {
      try {
        const accepted = pendingOperation.kind === 'SUBMIT'
          ? await optimizationApi.submit(pendingOperation.request, pendingOperation.key)
          : pendingOperation.experience
            ? await optimizationApi.nextRound(pendingOperation.parentRunId, pendingOperation.key, pendingOperation.experience)
            : await optimizationApi.nextRound(pendingOperation.parentRunId, pendingOperation.key)
        if (cancelled) return
        const confirmed = { ...pendingOperation, acceptedRunId: accepted.runId } as PendingOptimizationOperation
        try { localStorage.setItem(operationStorageKey, JSON.stringify(confirmed)) } catch { /* the original command remains retryable with the same key */ }
        setPendingOperation(confirmed); setRunId(accepted.runId); setRun(undefined); setActiveStep(3); setRunLoadError('')
        localStorage.setItem(runStorageKey, accepted.runId); setOptimizationRunUrl(accepted.runId)
        setSavedObservations([]); setObservations({}); restoreStarted.current = false
        setSubmitting(false); setContinuing(false)
      } catch (error) {
        if (cancelled) return
        const retryable = !(error instanceof HttpError) || error.status == null || error.status === 408 || error.status >= 500
        if (retryable) {
          setRunLoadError('请求尚未确认，正在使用同一请求重新连接。')
          timer = window.setTimeout(() => { void send() }, 3000)
          return
        }
        setRunLoadError(aiActionFeedback(error, '优化请求未能提交，请检查数据和选择范围。'))
        setPendingOperation(undefined); localStorage.removeItem(operationStorageKey)
        setSubmitting(false); setContinuing(false)
      }
    }
    void send()
    return () => { cancelled = true; if (timer) window.clearTimeout(timer) }
  }, [pendingOperation?.key, pendingOperation?.acceptedRunId])

  const submit = () => {
    if (!dataset || !selectedRows.length || !yColumn || !xColumns.length) { message.warning('先选择数据表、记录和 X/Y 列'); return }
    if (completeRowCount < 4) { message.warning(`当前 X/Y 组合只有 ${completeRowCount} 条完整记录，至少需要 4 条`); return }
    if (!canSubmit) { message.warning(nominalReady ? '请检查每个数值 X 因素的最小值和最大值' : '请填写目标值和大于 0 的容差'); return }
    const request = {
        mode: 'HISTORICAL_GP_BO', datasetId: selectedDatasetIds[0], datasetIds: selectedDatasetIds,
        selectedRowIdsByDataset: rowIdsByDataset, xColumns, yColumn, direction, bounds,
        ...(additionalTargets.length ? { additionalTargets, targetWeight } : {}),
        ...(taskTitle ? { taskTitle } : {}),
        ...(direction === 'MATCH' ? nominalTarget : {}),
        ...(surrogate ? { algorithm: 'HISTORICAL_OLS', candidateCount: recommendationCount }
          : { candidateCount: roundPolicy.groupsPerRound, roundPolicy }),
        ...(localCodes.length ? { materialCodes: localCodes } : {}),
        ...(massFormula ? { formulaTotal } : {}),
      }
    const operation: PendingOptimizationOperation = { kind: 'SUBMIT', key: generateUUID(), request }
    try { localStorage.setItem(operationStorageKey, JSON.stringify(operation)) }
    catch { setRunLoadError('优化未提交：浏览器无法保存恢复信息，请清理本地空间后重试。'); return }
    setFrozenDataset(dataset); setRun(undefined); setRunId(undefined); localStorage.removeItem(runStorageKey); clearOptimizationRunUrl()
    setPendingOperation(operation); setSubmitting(true); setRunLoadError('')
  }

  const saveMeasurements = async () => {
    if (!runId || !yColumn) return
    const values = (run?.candidates ?? []).map(candidate => ({ candidateId: candidate.id, fieldCode: yColumn, value: observations[`${candidate.id}:${yColumn}`] }))
      .filter((item): item is {candidateId: string; fieldCode: string; value: number} => Number.isFinite(item.value))
    if (!values.length) { message.warning('至少填写一个方案的 Y 实测值'); return }
    setSaving(true)
    try {
      const result = await optimizationApi.saveObservations(runId, values)
      setSavedObservations(result.observations)
      message.success(`已暂存 ${result.savedCount} 条待处理读数，请在关联实验中补齐正式记录`)
    } catch (error) { message.error(aiActionFeedback(error, '保存实测值失败')) }
    finally { setSaving(false) }
  }

  const startNextRound = (experience?: ExperienceConfirmation) => {
    if (!runId || !hasSavedMeasurement || pendingOperation) return
    const operation: PendingOptimizationOperation = { kind: 'NEXT_ROUND', key: generateUUID(), parentRunId: runId, experience }
    try { localStorage.setItem(operationStorageKey, JSON.stringify(operation)) }
    catch { setRunLoadError('下一轮未提交：浏览器无法保存恢复信息，请清理本地空间后重试。'); return }
    setPendingOperation(operation); setContinuing(true); setRunLoadError('')
  }


  const createDraft = async () => {
    if (!run || !user || creatingDraft) return
    const candidates = run.candidates.filter(candidate => selectedCandidateIds.includes(candidate.id))
    if (!candidates.length) { message.warning('请先勾选方案'); return }
    try {
      const current=await refreshLoop(run.id)
      const ids=candidates.map(candidate=>candidate.id).sort()
      const linked=current?.experiments.find(item=>ids.every(id=>current.experiments.some(other=>other.candidateId===id&&other.experimentId===item.experimentId)))
      if(linked){navigate(linked.path);return}
      if(!current?.draftDefaults)throw new Error('无法读取推荐来源，请重新打开本轮方案')
      draftForm.setFieldsValue({title:current.draftDefaults.title,category_id:current.draftDefaults.categoryId,planned_date:'',plan:`按本轮推荐方案开展实验，目标为${yMeta?.name ?? '所选指标'}；记录实际配方、工艺与实测读数。`})
      setDraftSelection(ids)
    } catch (error) { message.error(aiActionFeedback(error, '无法读取推荐来源')) }
  }

  const confirmDraft = async () => {
    if(!run||!loop||!draftSelection)return
    const values=await draftForm.validateFields()
    const key=`recommendation:${run.id}:${draftSelection.join(',')}`
    setCreatingDraft(key)
    try {
      const receipt=await optimizationApi.draftReceipt(key)
      const result=receipt.result ?? await optimizationApi.createDraft({title:values.title,planned_date:values.planned_date,
        category_id:values.category_id,template_version_id:loop.draftDefaults.templateVersionId,
        ...(loop.draftDefaults.projectId?{project_id:loop.draftDefaults.projectId}:{}),edit_model:{plan:values.plan},
        recommendation:{run_id:run.id,candidate_ids:draftSelection}},key)
      setDraftSelection(undefined);message.success('实验草稿已生成');navigate(result.path)
    } catch(error){message.error(aiActionFeedback(error,'草稿结果尚未确认，请保留当前方案并重试'))}
    finally{setCreatingDraft(undefined)}
  }

  const finishTaskAction = async () => {
    if (!runId || !taskAction || !taskAction.reason.trim()) return
    setUpdatingTask(true)
    setTaskError('')
    try {
      const { candidateId, reason } = taskAction
      const result = candidateId ? await optimizationTaskApi.skipBayesianGroup(runId, candidateId, reason)
        : await optimizationTaskApi.endBayesian(runId, reason)
      setOverviewRefresh(value => value + 1)
      setTaskOverview(result)
      setSelectedCandidateIds(current => candidateId ? current.filter(id => id !== candidateId) : [])
      setTaskAction(undefined)
      if (run?.executionStatus === 'SUCCEEDED') await refreshLoop(runId)
    } catch (reason) {
      setTaskError(aiActionFeedback(reason, '任务更新失败'))
    } finally {
      setUpdatingTask(false)
    }
  }

  const [frontOnly, setFrontOnly] = useState(false)
  const objectives = goalsFor(run?.frozenRequest)
  const analysisGoals = objectives.length ? objectives : yColumn && yMeta
    ? [{ code: yColumn, name: yMeta.name, unit: yMeta.unit, direction }] : []
  const pareto = objectives.length ? run?.candidates.filter(c => qualityFor(c).pareto) ?? [] : []
  const visibleCandidates = objectives.length && frontOnly ? pareto : run?.candidates ?? []
  const candidateColumns = [
    { title: '方案', dataIndex: 'title', fixed: 'left' as const, width: 110, render: (_: string, candidate: any) => <Text strong>{candidate.title}</Text> },
    ...resultColumns(objectives, currentLoop?.observations),
    ...selectedFeatureColumns.map(column => ({
      title: columnLabel(column), width: 140,
      render: (_: unknown, candidate: any) => {
        const value = candidate.inputs?.[column.code]
        const nearBoundary = candidate.applicability?.nearSearchBoundary?.includes(column.code)
        const outsideObserved = candidate.applicability?.outsideObservedRange?.includes(column.code)
        return <div>
          <Text>{column.kind === 'NUMERIC' ? valueText(value) : value ?? '—'}</Text>
          {nearBoundary && <div><Text type="warning">接近搜索边界</Text></div>}
          {outsideObserved && <div><Text type="warning">超出历史实测范围</Text></div>}
        </div>
      },
    })),
    ...(objectives.length ? [] : [{ title: <span>预测 {yMeta?.name ?? 'Y'}{yMeta?.unit ? `（${yMeta.unit}）` : ''}</span>, width: 210, render: (_: unknown, candidate: any) => { const prediction = candidatePrediction(candidate); const hasPrediction = Number.isFinite(Number(prediction.value)); const invalid = hasPrediction && invalidContinuousPrediction(Number(prediction.value), yMeta?.unit); return <Space direction="vertical" size={0}><Text strong>{invalid ? '未展示：结果不合理' : valueText(prediction.value)}</Text>{invalid ? <Text type="danger">核对单位并补充相近实验后重新优化</Text> : !surrogate && <Text type="secondary">范围 {valueText(prediction.lower)}～{valueText(prediction.upper)}</Text>}</Space> } }]),
    { title: objectives.length ? `正式结果 · ${yMeta?.name}` : '正式结果', width: 185, render: (_: unknown, candidate: { id: string }) => {
      const skipped = skippedGroups.find(group => group.candidateId === candidate.id)
      const completed = currentLoop?.experiments.some(link => link.candidateId === candidate.id && link.status === 'COMPLETED')
      if (skipped) return <Space direction="vertical" size={2}><Text type="secondary">已跳过</Text><Text>{skipped.reason}</Text></Space>
      return <div><BayesianGroupStatus candidateId={candidate.id} loop={currentLoop} unit={yMeta?.unit} />
        {canManageRound && currentLoop && !completed && <Button size="small" type="link"
          onClick={() => { setTaskError(''); setTaskAction({ candidateId: candidate.id, reason: '' }) }}>跳过此组</Button>}
      </div>
    } },
    { title: <span>待处理读数{yMeta?.unit ? `（${yMeta.unit}）` : ''}</span>, width: 180, render: (_: unknown, candidate: any) => <InputNumber aria-label={`${candidate.title}待处理读数`} className="history-observation-input" disabled={Boolean(pendingOperation)} value={observations[`${candidate.id}:${yColumn}`]} onChange={value => setObservations(current => ({ ...current, [`${candidate.id}:${yColumn}`]: value ?? undefined }))} placeholder="正式值请在实验中记录" /> },
  ]

  const steps = <div className="history-steps-card"><WorkbenchSteps label="优化流程" current={activeStep} onChange={setActiveStep}
    steps={stepTitles.flatMap((label, key) => [
      ...(key === 2 ? [{ key: -1, label: '方法设计', disabled: !canSetRange }] : []),
      {
      key, label, disabled: (key === 1 && !canChooseFields) || (key === 2 && !canSetRange) || (key === 3 && !runId),
      },
    ])} /></div>

  return <main className="historical-optimization-page">
    <Modal title={taskAction?.candidateId ? '跳过实验组' : '结束贝叶斯任务'} open={Boolean(taskAction)}
      okText={taskAction?.candidateId ? '确认跳过' : '确认结束'} confirmLoading={updatingTask}
      okButtonProps={{ disabled: !taskAction?.reason.trim(), danger: !taskAction?.candidateId }}
      onCancel={() => { if (!updatingTask) { setTaskAction(undefined); setTaskError('') } }}
      onOk={() => void finishTaskAction()}>
      {taskAction && <>
        {taskError && <Alert type="error" showIcon message={taskError} />}
        <label>{taskAction.candidateId ? '跳过原因' : '结束原因'}
          <Input.TextArea rows={3} maxLength={500} value={taskAction.reason}
            onChange={event => setTaskAction({ ...taskAction, reason: event.target.value })} />
        </label>
      </>}
    </Modal>
    {experienceRunId && experienceRunId === runId && <RoundExperienceDialog key={experienceRunId} runId={experienceRunId}
      loop={loop} names={factorNames} canContinue={hasSavedMeasurement && !pendingOperation}
      submitting={continuing} submissionError={runLoadError}
      onClose={() => setExperienceRunId(undefined)} onSubmit={startNextRound} />}
    <Modal title="生成实验草稿" open={Boolean(draftSelection)} confirmLoading={Boolean(creatingDraft)} onCancel={()=>setDraftSelection(undefined)} onOk={()=>void confirmDraft()} okText="生成草稿">
      <Form form={draftForm} layout="vertical"><Form.Item name="title" label="实验名称" rules={[{required:true}]}><Input /></Form.Item><Form.Item name="category_id" label="实验分类" rules={[{required:true,message:'请选择实验分类'}]}><Select options={loop?.draftCategories?.map(item=>({value:item.id,label:item.name}))} /></Form.Item><Form.Item name="planned_date" label="计划日期" rules={[{required:true,message:'请选择计划日期'}]}><Input type="date" /></Form.Item><Form.Item name="plan" label="实验方案" rules={[{required:true}]}><Input.TextArea rows={4} /></Form.Item></Form>
    </Modal>
    <header className="historical-page-header">
      <div><Title level={2}>{taskTitle || optimizationMethodLabels[method]}</Title></div>
      <Button icon={<ReloadOutlined />} onClick={() => void loadDatasets()}>刷新数据</Button>
    </header>
    {steps}
    {runLoadError && <Alert className="history-range-note" type={runLoadError.includes('不存在') ? 'warning' : 'error'} showIcon message={runLoadError} />}

    {activeStep === -1 && <section>
      <div className="optimization-section-title"><h2>方法设计</h2></div>
      <OptimizationMethodStep value={method} disabled />
      <section className="optimization-method-card optimization-method-context" aria-labelledby="optimization-bayesian-context-title">
        <h3 id="optimization-bayesian-context-title">数据与目标</h3>
        <Descriptions column={1} size="small" items={[
          { key: 'source', label: '数据来源', children: dataset?.name ?? '—' },
          { key: 'factors', label: '因素', children: selectedFeatureColumns.map(column => column.name).join('、') || '—' },
          { key: 'target', label: '优化目标', children: yMeta?.name ?? '—' },
        ]} />
      </section>
      <div className="optimization-method-details">
        <section className="optimization-method-card">{surrogate
          ? <HistoricalSurrogateSettings count={recommendationCount} onChange={setRecommendationCount} disabled={configurationLocked} />
          : <BayesianBudgetFields value={roundPolicy} disabled={configurationLocked} onChange={setRoundPolicy} />}</section>
        <section className="optimization-method-card" aria-labelledby="optimization-bayesian-method-summary-title">
          <h3 id="optimization-bayesian-method-summary-title">本轮设计摘要</h3>
          <Descriptions column={1} size="small" items={[
            { key: 'method', label: '方法', children: optimizationMethodLabels[method] },
            { key: 'rows', label: '可用记录', children: `${completeRowCount} 条` },
            { key: 'groups', label: surrogate ? '最多推荐' : '每轮计划组数', children: `${surrogate ? recommendationCount : roundPolicy.groupsPerRound} 组` },
            ...(!surrogate ? [{ key: 'budget', label: '总实验预算', children: roundPolicy.totalGroups == null ? '不限' : `${roundPolicy.totalGroups} 组` }] : []),
          ]} />
        </section>
      </div>
      <div className="optimization-actions optimization-result-actions">
        <Button onClick={() => setActiveStep(1)}>上一步</Button>
        <Button type="primary" disabled={!canSetRange} onClick={() => setActiveStep(2)}>下一步：设置范围</Button>
      </div>
    </section>}

    {activeStep === 0 && <div className="history-data-layout optimization-sheet">
      <ResearchSourceEntry area="optimization" dataset={dataset} selectedCount={selectedRows.length}
        disabled={Boolean(pendingOperation) || loadingDataset} nextDisabled={selectedRows.length < 4}
        notice={selectedRows.length < 4 ? `至少勾选 4 条记录后继续（还差 ${4 - selectedRows.length} 条）` : undefined}
        onNext={() => setActiveStep(1)} onSelect={source => {
          datasetCacheRef.current = { ...datasetCacheRef.current, [source.id]: source }
          setDatasetCache(datasetCacheRef.current)
          setDatasets(current => [{ ...source, updatedAt: '' }, ...current.filter(item => item.id !== source.id)])
          toggleDatasets([source.id])
        }} existing={<>
        <Space.Compact className="history-search"><Input value={keyword} onChange={event => setKeyword(event.target.value)} onPressEnter={() => void loadDatasets()} placeholder="搜索实验模板"/><Button onClick={() => void loadDatasets()}>搜索</Button></Space.Compact>
        <div className="history-dataset-list">{datasets.length ? datasets.map(item => <button key={item.id} type="button" role="checkbox" aria-checked={selectedDatasetIds.includes(item.id)} disabled={Boolean(pendingOperation)} className={`history-dataset-option ${selectedDatasetIds.includes(item.id) ? 'selected' : ''}`} onClick={() => toggleDatasets(selectedDatasetIds.includes(item.id) ? selectedDatasetIds.filter(id => id !== item.id) : [...selectedDatasetIds, item.id])}>
          <span className="history-selection-mark" aria-hidden="true">{selectedDatasetIds.includes(item.id) ? '✓' : ''}</span>
          <span><Text strong>{item.name}</Text><Text type="secondary">{item.rowCount} 条已完成实验</Text></span><RightOutlined />
        </button>) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={loadingDatasets ? '正在读取数据' : '没有可用的已完成实验数据'} />}</div>
        </>} preview={
        dataset ? <>
          {selectedDatasetIds.length > 1 && !dataset.columns.length && <Alert type="warning" showIcon message="所选数据表没有共同字段" description="请取消不匹配的数据表，选择字段和单位一致的数据表后再继续。" />}
          <OptimizationRecordPicker key={selectedDatasetIds.join('|')} dataset={dataset} selection={rowIdsByDataset}
            disabled={loadingDataset || Boolean(pendingOperation) || Boolean(runId && frozenDataset)}
            xColumns={xColumns} yColumn={yColumn}
            onChange={ids => setSelectedRowIds(current => ({ ...current, ...ids }))} />
          </>
          : loadingDataset ? <InlineNotice busy>正在读取所选实验数据…</InlineNotice>
          : datasetErrors.length ? <InlineNotice tone="error" action={<Button size="small" icon={<ReloadOutlined />} onClick={() => setDatasetRetry(value => value + 1)}>重新读取</Button>}>
            <div>所选数据暂时无法读取，已保留选择。</div>{datasetErrors.map(error => <div key={error}>{error}</div>)}
          </InlineNotice>
          : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选好数据后在这里预览" />} />
    </div>}

    {activeStep === 1 && <div className="history-step-panel">
      {!selectedDatasetView ? <Card className="history-card"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="先选择实验数据并勾选要使用的记录"><Button onClick={() => setActiveStep(0)}>选择数据</Button></Empty></Card> : <>
        <XYColumnPicker dataset={selectedDatasetView} mode="optimization" xColumns={xColumns} yColumn={yColumn} onXChange={setXColumns} disabled={Boolean(pendingOperation) || Boolean(runId && frozenDataset)}
          lockedXCodes={formulaSelected ? fixedCodes : []}
          onYChange={value => { setYColumn(value); setXColumns(current => current.filter(code => code !== value)) }}
          yExtra={yColumn ? <Space direction="vertical">
            <div className="history-direction-control"><Text>优化方向</Text><Select aria-label="优化方向"
              disabled={configurationLocked} value={direction} onChange={setDirection}
              options={[{ value: 'MAXIMIZE', label: '越高越好' }, { value: 'MINIMIZE', label: '越低越好' },
                { value: 'MATCH', label: '接近目标值' }]} /></div>
            {direction === 'MATCH' && <NominalTargetFields value={nominalTarget} unit={yMeta?.unit}
              disabled={configurationLocked} onChange={setNominalTarget} />}
          </Space> : null} />
        {partialFormulaSelection && <Alert className="history-range-note" type="warning" showIcon message={`配方还缺少材料：${missingFormulaColumns.map(column => column.name).join('、')}`} />}
        {additionalTargets.length > 0 && <ObjectiveWeight name={yMeta?.name ?? '主目标'} value={targetWeight}
          onChange={setTargetWeight} disabled={configurationLocked} />}
        <AdditionalTargets columns={numericColumns} excluded={[...xColumns, yColumn ?? '']} value={additionalTargets}
          onChange={setAdditionalTargets} disabled={Boolean(pendingOperation || (runId && frozenDataset))} />
        <SelectedDataIssues dataset={selectedDatasetView} xColumns={xColumns} yColumn={yColumn} />
        <div className="history-step-footer"><Button onClick={() => setActiveStep(0)}>上一步</Button><Space><Text type="secondary">{nominalReady
          ? `当前选择可用 ${completeRowCount} 条完整记录` : '请填写目标值和大于 0 的容差'}</Text><Button type="primary" disabled={!canSetRange} onClick={() => setActiveStep(2)}>下一步：设置范围<RightOutlined /></Button></Space></div>
      </>}
    </div>}

    {activeStep === 2 && <div className="history-step-panel">
      {!selectedDatasetView || !yColumn || !xColumns.length ? <Card className="history-card"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="先选择数据记录、X 因素和 Y 指标"><Button onClick={() => setActiveStep(1)}>返回选择</Button></Empty></Card> : <>
        <Card className="history-card" title="X 因素可搜索范围" extra={<Text type="secondary">默认取历史数据中的最小值和最大值</Text>}>
          {materialOptions.length > 0 && <Form layout="vertical"><Form.Item label="配方原料" extra="选中作为原料的 X 因素，按当前表的编号或列名识别。其余因素作为工艺参数。">
            <Select aria-label="配方原料" mode="multiple" allowClear disabled={configurationLocked} value={localCodes}
              placeholder="选择原料编号或名称" onChange={setMaterialCodes} optionFilterProp="label"
              options={materialOptions.map(c => ({ value: c.code, label: c.materialCode || c.name }))} />
          </Form.Item></Form>}
          {massFormula && <Form layout="vertical"><Form.Item label="本轮配方总量（g）" required extra="各材料用量将合计为该总量；历史配方总量不同时，请按本轮计划填写。">
            <InputNumber aria-label="本轮配方总量（g）" disabled={configurationLocked} value={formulaTotal} onChange={value => setFormulaTotal(value ?? undefined)} placeholder="填写配方总量" />
          </Form.Item></Form>}
          <Table size="small" pagination={false} rowKey="code" dataSource={selectedFeatureColumns} columns={[
            { title: 'X 因素', dataIndex: 'name', render: (name: string, column: HistoryDatasetColumn) => <Space direction="vertical" size={0}><Text strong>{name}</Text><Text type="secondary">{column.kind === 'NUMERIC' ? '数值因素' : '分类因素'}{column.unit ? ` · ${column.unit}` : ''}</Text>{rangeError(column) && <Text type="danger">{rangeError(column)}</Text>}</Space> },
            { title: '历史取值', render: (_: unknown, column: HistoryDatasetColumn) => column.kind === 'NUMERIC' ? fixedMaterial(selectedDatasetView, column) ? <Text>固定 {numericValues(selectedDatasetView,column.code)[0]}{column.unit ?? ''}</Text> : <Space><InputNumber aria-label={`${column.name}最小值`} disabled={configurationLocked} value={bounds[column.code]?.minimum} onChange={value => { manualBounds.current.add(column.code); setBounds(current => ({ ...current, [column.code]: { ...current[column.code], minimum: value ?? undefined } })) }} /><Text type="secondary">至</Text><InputNumber aria-label={`${column.name}最大值`} disabled={configurationLocked} value={bounds[column.code]?.maximum} onChange={value => { manualBounds.current.add(column.code); setBounds(current => ({ ...current, [column.code]: { ...current[column.code], maximum: value ?? undefined } })) }} /></Space> : <Text>{[...new Set(selectedDatasetView.rows.map(row => row.values[column.code]).filter(value => value !== undefined && value !== null && value !== ''))].join('、')}</Text> },
          ]} />
          <Alert className="history-range-note" type="info" showIcon message={`将用 ${completeRowCount} 条完整实验记录学习 ${[yMeta?.name, ...additionalTargets.map(g => numericColumns.find(c => c.code === g.code)?.name)].join('、')}，再生成满足范围和配方总量的新实验组合。`} />
          {surrogate
            ? <HistoricalSurrogateSettings count={recommendationCount} onChange={setRecommendationCount} disabled={configurationLocked} />
            : <BayesianBudgetFields value={roundPolicy} disabled={configurationLocked} onChange={setRoundPolicy} />}
        </Card>
        {compositionProblem ? <Text type="warning">{compositionProblem}</Text> : !hasAdjustment && <Text type="warning">当前范围与配方总量约束没有留下可调整空间，请调整因素范围。</Text>}
        <div className="history-step-footer"><Button onClick={() => setActiveStep(surrogate ? -1 : 1)}>上一步</Button><Button type="primary" loading={submitting} disabled={!canSubmit || Boolean(runId) || Boolean(pendingOperation)} onClick={() => void submit()}>{surrogate ? '生成推荐方案' : '开始优化'}</Button></div>
      </>}
    </div>}

    {activeStep === 3 && <div className="history-step-panel">
      {taskError && !taskAction && <Alert type="error" showIcon message={taskError}
        action={<Button size="small" onClick={() => setOverviewRefresh(value => value + 1)}>重试</Button>} />}
      {!runId ? runLoadError ? <Card className="history-card"><Alert type="warning" showIcon message={runLoadError} /><div className="history-step-footer"><Button onClick={() => setActiveStep(2)}>返回保留的设置</Button><Button type="primary" onClick={() => { setRunLoadError(''); setActiveStep(2) }}>重新开始优化</Button></div></Card> : <Card className="history-card"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有优化结果"><Button type="primary" onClick={() => setActiveStep(dataset ? 1 : 0)}>选择数据并开始</Button></Empty></Card> : !run ? <Card className="history-card">{runLoadError ? <Alert type="warning" showIcon message={runLoadError} description="任务设置已保留。可稍后刷新进度，或返回设置重新优化。" /> : <Text type="secondary">已提交，正在读取优化任务状态…</Text>}<div className="history-step-footer"><Button icon={<ReloadOutlined />} onClick={() => { setRunLoadError(''); void optimizationApi.run(runId).then(current => { setRun(current); setRunLoadError('') }).catch(error => setRunLoadError(aiActionFeedback(error, '读取优化进度失败，请重试。'))) }}>重试读取</Button><Button onClick={() => setActiveStep(2)}>返回设置</Button></div></Card> : run.executionStatus === 'FAILED' ? <Card className="history-card"><Alert type="error" showIcon message="优化没有完成" description={aiActionFeedback(run.error, '检查 X/Y 是否有足够的完整且不同的历史记录，然后重新提交。')} /><div className="history-step-footer"><Button onClick={() => { detachRunForEditing(); setActiveStep(2) }}>调整条件后重试</Button></div></Card> : ['QUEUED','RUNNING'].includes(run.executionStatus) ? <WorkbenchRunProgress percent={run.progress}
        title={run.executionStatus === 'RUNNING' ? '正在计算优化方案' : '优化任务已提交'}
        description={run.executionStatus === 'RUNNING' ? `正在使用 ${run.frozenRequest?.rows?.length ?? 0} 条记录计算` : '正在等待计算'} /> : <>
        <section className="history-results" aria-label="优化结果">
          <div className="history-results-nav">
            <Tabs activeKey={resultView} onChange={setResultView}
              items={[{ key: 'plan', label: '实验方案' }, { key: 'analysis', label: '结果分析' }]} />
            <OptimizationReportDownload build={async () => {
              const overview = budgeted ? await optimizationTaskApi.bayesian(run.id) : taskOverview
              return reportFile(taskTitle, await historicalReport(run, overview))
            }} />
          </div>
          {resultView === 'analysis' ? <div className="history-analysis">
          {taskOverview && <div className="history-analysis-section"><ObjectiveTrends goals={objectives} rounds={taskOverview.rounds} />
            <RoundTrendChart goals={analysisGoals} rounds={taskOverview.rounds} primaryCode={yColumn} />
            <BayesianTaskRounds task={taskOverview} selectedRunId={runId}
              onEnd={canManageRound ? () => { setTaskError(''); setTaskAction({ reason: '' }) } : undefined} /></div>}
          <div className="history-analysis-section">
          <HistoricalObjectiveAnalysis run={run} goals={analysisGoals} paretoOnly={false} />
          </div>
          <div className="history-analysis-section">
            <HistoricalMeasuredAnalysis run={run} loop={currentLoop} rounds={taskOverview?.rounds} goals={analysisGoals} />
          </div>
          {run.frozenRequest?.compositionGroups?.length > 0 && <div className="history-analysis-section"><FormulaComparison run={run} /></div>}
          <div className="history-analysis-section">
          {budget && loop && <BayesianBudgetOverview budget={budget} policy={run.frozenRequest.roundPolicy ?? roundPolicy}
            loop={loop} groupCount={run.candidates.length} pendingGroups={selectedRound?.pendingGroups} unit={yMeta?.unit} />}
          {surrogate ? <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 3 }} items={[
            { key: 'conditions', label: '用于拟合的实验条件', children: valueText(run.searchEvidence?.trainingConditionCount) },
            { key: 'duplicates', label: '合并的同条件记录', children: valueText(run.searchEvidence?.duplicateTrainingRowCount) },
            { key: 'error', label: '留一平均绝对误差', children: valueText(run.searchEvidence?.crossValidationMae, yMeta?.unit) },
          ]} /> : <Paragraph className="history-result-explainer">高斯过程使用 {run.searchEvidence?.trainingRowCount ?? run.frozenRequest?.rows?.length ?? '历史'} 条实验记录学习 X 与 Y 的关系。将方案生成实验草稿，记录实际配方、工艺和读数；完成实验后，可用于下一轮计算。</Paragraph>}
          {currentLoop && (objectives.length
            ? <ObjectiveErrors goals={objectives} candidates={run.candidates} observations={currentLoop.observations} />
            : <BayesianPredictionError loop={currentLoop} unit={yMeta?.unit} />)}
          </div>
          </div> : <div className="history-plan">
          {taskOverview && <nav className="history-round-strip" aria-label="切换实验轮次">
            {taskOverview.rounds.map(round => <Link key={round.runId} to={optimizationRunPath(round.runId)}
              aria-current={round.runId === runId ? 'page' : undefined}>
              <strong>第 {round.number} 轮</strong><span>{round.comparableGroups}/{round.groups} 已回填</span>
            </Link>)}
          </nav>}
          <dl className="history-result-stats">
            <div><dt>实验方法</dt><dd>{surrogate ? '历史数据代理推荐' : '贝叶斯优化'}</dd></div>
            <div><dt>候选方案</dt><dd>{run.candidates.length} <small>组</small></dd></div>
            <div><dt>正式可比</dt><dd>{currentLoop?.comparableCount ?? selectedRound?.comparableGroups ?? '—'} <small>组</small></dd></div>
            <div><dt>{budgeted ? '剩余预算' : '优化目标'}</dt><dd>{budgeted ? budget?.remainingGroups ?? taskOverview?.remainingGroups ?? '不限' : objectives.length || 1} <small>{budgeted ? '' : '项'}</small></dd></div>
          </dl>
          {taskOverview?.stopMessage && <p className="history-result-stop" role="status">{taskOverview.stopMessage}</p>}
          <div className="history-table-toolbar"><h3>候选方案与实验读数</h3><Space wrap>
          {objectives.length > 0 && <>
            <Checkbox checked={frontOnly} onChange={event => { setFrontOnly(event.target.checked); setSelectedCandidateIds([]) }}>
              仅看帕累托方案（{pareto.length}/{run.candidates.length}）
            </Checkbox>
          </>}
          {canManageRound && <Button size="small" onClick={() => { setTaskError(''); setTaskAction({ reason: '' }) }}>结束任务</Button>}
          </Space></div>
          {run.candidates.length ? <><Table className="history-candidate-table" size="small" rowKey="id" pagination={visibleCandidates.length > 12 ? { pageSize: 12, showSizeChanger: false } : false} scroll={{ x: 'max-content' }} columns={candidateColumns} dataSource={visibleCandidates} rowSelection={!taskEnded && !currentLoop?.standaloneSource && user?.permissions.includes('eln.create.create') ? {
            selectedRowKeys: selectedCandidateIds, onChange: setSelectedCandidateIds,
            getCheckboxProps: candidate => ({ disabled: skippedGroups.some(group => group.candidateId === candidate.id) }),
          } : undefined} />{!taskEnded && !currentLoop?.standaloneSource && user?.permissions.includes('eln.create.create') && <div className="history-step-footer"><Text type="secondary">已选 {run.candidates.filter(candidate => selectedCandidateIds.includes(candidate.id)).length} 个方案，将写入同一实验表的不同对照组。</Text><Button type="primary" loading={Boolean(creatingDraft)} disabled={!run.candidates.some(candidate => selectedCandidateIds.includes(candidate.id))} onClick={() => void createDraft()}>生成一组实验草稿</Button></div>}</> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={run.searchEvidence?.stopReason === 'DUPLICATE_CONDITIONS' ? '当前范围内的候选均与历史或已排方案重复或过于接近' : '当前数据无法生成新的实验组合'} />}
          {roundExperience && <SavedRoundExperience snapshot={roundExperience} names={factorNames} />}
          {(run.candidates.length > 0 || budgeted || nextRoundId) && <div className="history-measurement-footer">
            {!budgeted && <Text type="secondary">已完成且可比较的关联样品：{loop?.comparableCount ?? 0}</Text>}
            <Space wrap>{run.candidates.length > 0 && <Button loading={saving} disabled={Boolean(pendingOperation)} onClick={() => void saveMeasurements()}>暂存读数</Button>}
              <Button onClick={()=>{ setOverviewRefresh(value => value + 1); void refreshLoop(runId).catch(error=>message.error(aiActionFeedback(error,'无法刷新实验关联'))) }}>刷新实验关联</Button>
              {!surrogate && (nextRoundId ? <Button type="primary" onClick={() => navigate(optimizationRunPath(nextRoundId))}>查看已生成的下一轮</Button>
                : <>
                  <Button icon={<BulbOutlined />} disabled={!hasSavedMeasurement || Boolean(pendingOperation)}
                    onClick={() => setExperienceRunId(run.id)}>补充本轮依据</Button>
                  <Button type="primary" disabled={!hasSavedMeasurement || Boolean(pendingOperation)} loading={continuing}
                    onClick={() => void startNextRound()}>用正式结果优化下一轮</Button>
                </>)}
            </Space>
          </div>}
          </div>}
        </section>
        {loop?.experiments.length ? <Card className="history-card" title="关联实验"><Space direction="vertical">{Array.from(new Map(loop.experiments.map(item=>[item.experimentId,item])).values()).map(item=><Button key={item.experimentId} type="link" onClick={()=>navigate(item.path)}>{item.title} · {item.status}</Button>)}</Space></Card> : null}
        {savedObservations.length > 0 && <Card className="history-card" title="待处理读数"><Text type="secondary">已暂存 {savedObservations.length} 条读数。请在关联实验中记录样品、实际执行条件和读数，完成后继续优化。</Text></Card>}
      </>}
      <div className="history-step-footer"><Button onClick={() => setActiveStep(0)}>查看数据</Button>{dataset && <Button onClick={() => { detachRunForEditing(); setActiveStep(1) }}>修改 X/Y 选择</Button>}</div>
    </div>}
  </main>
}
