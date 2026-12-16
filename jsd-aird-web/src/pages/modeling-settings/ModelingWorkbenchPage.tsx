import { XYColumnPicker, SelectedDataIssues } from '@/components/ai-rnd/XYColumnPicker'
import { ArrowLeftOutlined, BranchesOutlined, CheckCircleFilled, ExperimentOutlined, PieChartOutlined, ReloadOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Checkbox, Empty, Input, InputNumber, Radio, Select, Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Key } from 'react'
import { generateUUID } from '@/utils/uuid'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'

import { modelingWorkbenchApi, type AutomaticTrainingPlan, type EvaluationSettings, type ModelingWorkbenchRun } from '@/services/ai-rnd/modeling-workbench-api'
import type { HistoryDataset, HistoryDatasetOption, HistoryDatasetRow } from '@/services/ai-rnd/optimization-api'
import { HttpError } from '@/services/http/errors'
import { useAuthStore } from '@/stores/auth-store'
import { TrainingEvaluation } from '@/components/ai-rnd/TrainingEvaluation'
import { WorkbenchDataChecks } from '@/components/ai-rnd/WorkbenchDataChecks'
import { checkWorkbenchData, checkedValue } from '@/services/ai-rnd/workbench-data-checks'
import { mergeHistoryDatasets, selectedRowIdsByDataset } from '@/services/ai-rnd/history-dataset-utils'
import { ResearchSourceEntry } from '@/components/ai-rnd/ResearchSourceEntry'
import { WorkbenchRunProgress } from '@/components/ai-rnd/WorkbenchRunProgress'
import { WorkbenchSteps } from '@/components/ai-rnd/WorkbenchSteps'
import { workbenchFailureMessage, workbenchRegistrationMessage, workbenchRequestMessage } from './modeling-workbench-feedback'
import { TestMetricCatalogManager } from './TestMetricCatalogManager'
import { ModelingExperimentSelector } from './ModelingExperimentSelector'
import { AutomaticModelingPlan, LongTailComparison, ModelingDiagnosis, defaultTrainingPlan } from './AutomaticModelingStages'
import { ModelingDataProfile, ModelingResultGraphics, ModelingSplitBar } from './ModelingVisuals'
import { nickelInputs, RecipeTemplateCard } from './RecipeTemplateCard'
import './modeling-workbench.css'

const { Paragraph, Text, Title } = Typography
const stepTitles = ['数据选择', '样本与变量', '数据检查与清洗', '数据分析', '建模配置', '验证结果', '诊断与优化']
const resultStep = 5
const algorithmLabels: Record<string, string> = {
  LINEAR_REGRESSION: '线性回归 Linear Regression',
  RIDGE: '岭回归 Ridge',
  LASSO: 'Lasso 回归',
  ELASTIC_NET: '弹性网络 ElasticNet',
  SVR: '支持向量回归 SVR',
  KNN: 'K 近邻回归',
  PLS: '偏最小二乘回归',
  HIST_GRADIENT_BOOSTING: '直方图梯度提升',
  GAUSSIAN_PROCESS: '高斯过程 Gaussian Process',
  RANDOM_FOREST: '随机森林 Random Forest',
  EXTRA_TREES: '极端随机树 Extra Trees',
  RECIPE_SIMILARITY: '相似配方加权',
  RECIPE_BLEND: '配方相似度与岭回归组合',
  LIGHTGBM: 'LightGBM',
  XGBOOST: 'XGBoost',
  CATBOOST: 'CatBoost',
  LOGISTIC_REGRESSION: '逻辑回归 Logistic Regression',
}
type EvaluationProtocol = 'CROSS_VALIDATION' | 'GROUP_HOLDOUT'
type SnapshotReview = { snapshotKey: string; qualityConfirmed?: boolean; analysisKey?: string }
type SavedDraft = { selectedExperimentIdsByDataset?: Record<string, string[]>; datasetId?: string; datasetIds?: string[]; selectedRowIdsByDataset?: Record<string, string[]>; xColumns?: string[]; yColumn?: string; runId?: string; activeStep?: number; pairedSamples?: boolean; normalizeMaterialAmounts?: boolean; evaluationProtocol?: EvaluationProtocol; evaluationSettings?: EvaluationSettings; trainingPlan?: AutomaticTrainingPlan; review?: SnapshotReview }
type PendingTraining = { key: string; request: Parameters<typeof modelingWorkbenchApi.train>[0]; runId?: string }

function cellText(value: unknown) {
  if (typeof value === 'number') return formatAnalysisNumber(value)
  if (typeof value === 'string' && value.trim()) return value
  return '—'
}

export type ModelingWorkbenchPageProps = {
  canManageCatalog?: boolean
  canRegister?: boolean
  onGoPredict?: (targetId: string) => void
  onOpenModel?: (targetId: string, modelId: string) => void
  canTrain?: boolean
}

export function ModelingWorkbenchPage(props: ModelingWorkbenchPageProps) {
  const user = useAuthStore(state => state.user)
  const storageKey = user ? `ai-modeling-workbench:v2:${user.organizationId}:${user.userId}` : 'ai-modeling-workbench:v2:anonymous'
  return <ModelingWorkbenchPageInner key={storageKey} storageKey={storageKey} {...props} />
}

function ModelingWorkbenchPageInner({ canManageCatalog = false, canRegister = false, onGoPredict, onOpenModel, canTrain = true, storageKey }: ModelingWorkbenchPageProps & { storageKey: string }) {
  const { message } = App.useApp()
  const draftKey = `${storageKey}:draft`
  const operationKey = `${storageKey}:pending-training`
  const [datasets, setDatasets] = useState<HistoryDatasetOption[]>([])
  const [datasetKeyword, setDatasetKeyword] = useState('')
  const [selectedDatasetIds, setSelectedDatasetIds] = useState<string[]>([])
  const [selectedExperimentIds, setSelectedExperimentIds] = useState<Record<string, string[]>>({})
  const [datasetCache, setDatasetCache] = useState<Record<string, HistoryDataset>>({})
  const [pairedSamples, setPairedSamples] = useState(false)
  const [normalizeMaterialAmounts, setNormalizeMaterialAmounts] = useState(true)
  const [pairedDataset, setPairedDataset] = useState<HistoryDataset>()
  const [frozenDataset, setFrozenDataset] = useState<HistoryDataset>()
  const [selectedRowIds, setSelectedRowIds] = useState<Record<string, string[]>>({})
  const [xColumns, setXColumns] = useState<string[]>([])
  const [yColumn, setYColumn] = useState('')
  const [evaluationProtocol, setEvaluationProtocol] = useState<EvaluationProtocol>('CROSS_VALIDATION')
  const [evaluationSettings, setEvaluationSettings] = useState<EvaluationSettings>({})
  const [trainingPlan, setTrainingPlan] = useState<AutomaticTrainingPlan>(defaultTrainingPlan)
  const [snapshotReview, setSnapshotReview] = useState<SnapshotReview>()
  const [activeStep, setActiveStep] = useState(0)
  const [runId, setRunId] = useState<string>()
  const [pendingTraining, setPendingTraining] = useState<PendingTraining | undefined>(() => {
    try { return JSON.parse(window.localStorage.getItem(operationKey) ?? 'null') as PendingTraining | null ?? undefined }
    catch { return undefined }
  })
  const restoredRun = useRef<string>()
  const restoredDraft = useRef<SavedDraft>()
  const userNavigated = useRef(false)
  const [run, setRun] = useState<ModelingWorkbenchRun>()
  const [loadingDatasets, setLoadingDatasets] = useState(false)
  const [loadingDataset, setLoadingDataset] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [registering, setRegistering] = useState(false)
  const [registrationError, setRegistrationError] = useState('')
  const registerModel = async () => {
    if (!run || run.status !== 'SUCCEEDED' || registering || !canRegister || run.registration) return
    setRegistering(true); setRegistrationError('')
    try {
      const registration = await modelingWorkbenchApi.register(run.id, `register:${run.id}`)
      setRun(current => current?.id === run.id ? { ...current, registration } : current)
      message.success('模型已注册，可用于预测')
    } catch (error) { setRegistrationError(workbenchRegistrationMessage(error)) }
    finally { setRegistering(false) }
  }
  const [loadError, setLoadError] = useState('')
  const [runLoadError, setRunLoadError] = useState('')
  const [draftReady, setDraftReady] = useState(false)

  const loadDatasets = useCallback(async (keyword = '') => {
    setLoadingDatasets(true)
    setLoadError('')
    try { setDatasets((await modelingWorkbenchApi.datasets(keyword)).items) }
    catch (error) { setLoadError(workbenchRequestMessage(error)) }
    finally { setLoadingDatasets(false) }
  }, [])

  const stageHeader = useRef<HTMLDivElement>(null)
  const navigateToStep = (step: number) => {
    userNavigated.current = true
    setActiveStep(step)
    stageHeader.current?.scrollIntoView?.({ block: 'start' })
  }

  const sourceDatasets = useMemo(() => selectedDatasetIds.map(id => datasetCache[id]).filter((item): item is HistoryDataset => Boolean(item)), [datasetCache, selectedDatasetIds])
  const liveDataset = useMemo(() => sourceDatasets.length === selectedDatasetIds.length ? mergeHistoryDatasets(sourceDatasets) : undefined, [selectedDatasetIds, sourceDatasets])
  const dataset = runId && frozenDataset ? frozenDataset : pairedSamples ? pairedDataset : liveDataset
  const standaloneTable = selectedDatasetIds.some(id => datasets.some(item => item.id === id && item.sourceType === 'RESEARCH_TABLE'))

  const toggleDataset = (ids: Key[], imported?: HistoryDataset) => {
    if (pendingTraining || loadingDataset) return
    const nextIds = ids.map(String)
    const sourceId = nextIds.find(id => datasets.some(item => item.id === id && item.sourceType === 'RESEARCH_TABLE'))
    if (sourceId && nextIds.length > 1) {
      void message.warning('导入或手填的表请单独使用')
      return
    }
    if (!imported && nextIds.join('|') === selectedDatasetIds.join('|')) return
    setSelectedDatasetIds(nextIds)
    setPairedDataset(undefined)
    setRun(undefined); setRunId(undefined); setFrozenDataset(undefined)
    setPendingTraining(undefined); window.localStorage.removeItem(operationKey)
    if (imported) {
      setPairedSamples(false)
      setDatasets(current => [{ id: imported.id, name: imported.name, rowCount: imported.rowCount, sourceType: imported.sourceType, updatedAt: '' },
        ...current.filter(item => item.id !== imported.id)])
      setDatasetCache(current => ({ ...current, [imported.id]: imported }))
      setSelectedRowIds({}); setXColumns([]); setYColumn('')
    } else if (sourceId) {
      setPairedSamples(false)
      setLoadingDataset(true)
      void modelingWorkbenchApi.dataset(sourceId)
        .then(source => setDatasetCache(current => ({ ...current, [source.id]: source })))
        .catch(error => setLoadError(workbenchRequestMessage(error)))
        .finally(() => setLoadingDataset(false))
    }
  }

  const loadSelectedExperiments = async () => {
    if (loadingDataset || pendingTraining) return
    const scope = Object.fromEntries(selectedDatasetIds.map(id => [id, selectedExperimentIds[id] ?? []]))
    if (Object.values(scope).some(ids => !ids.length)) { message.warning('请为每张表勾选实验。'); return }
    setLoadingDataset(true); setLoadError('')
    try {
      if (pairedSamples) setPairedDataset(await modelingWorkbenchApi.pairedSelection(selectedDatasetIds, scope, normalizeMaterialAmounts))
      else {
        const values = await Promise.all(selectedDatasetIds.map(id => modelingWorkbenchApi.selection(id, scope[id]!)))
        setDatasetCache(Object.fromEntries(values.map(value => [value.id, value])))
      }
      setSelectedRowIds({}); setXColumns([]); setYColumn('')
    } catch (error) { setLoadError(workbenchRequestMessage(error)) }
    finally { setLoadingDataset(false) }
  }

  const changeExperiments = (id: string, ids: string[]) => {
    setSelectedExperimentIds(current => ({ ...current, [id]: ids }))
    setDatasetCache({}); setPairedDataset(undefined); setSelectedRowIds({}); setXColumns([]); setYColumn('')
    setRunId(undefined); setRun(undefined); setFrozenDataset(undefined)
  }

  useEffect(() => {
    if (!dataset) return
    const availableCodes = new Set(dataset.columns.map(column => column.code))
    const staleRows = !runId && Object.entries(selectedRowIds).some(([id, ids]) => selectedDatasetIds.includes(id) && ids.some(rowId => !dataset.rows.some(row => row.id === rowId)))
    const staleFields = !runId && (xColumns.some(code => !availableCodes.has(code)) || Boolean(yColumn && !availableCodes.has(yColumn)))
    if (staleRows || staleFields) {
      message.warning({ key: 'modeling-sample-refresh', content: staleRows ? '实验数据已按样品重新整理，请重新勾选记录并确认 X/Y。' : '所选数据表中有字段已变化，请检查并重新确认 X/Y。' })
      setXColumns(current => current.filter(code => availableCodes.has(code)))
      setYColumn(current => availableCodes.has(current) ? current : '')
      setActiveStep(staleRows ? 0 : 1)
    }
    setSelectedRowIds(current => {
      let changed = false
      const next = { ...current }
      for (const id of dataset.sourceDatasetIds ?? []) {
        const available = dataset.rows.filter(row => (row.sourceDatasetId ?? dataset.id) === id).map(row => row.id)
        if (!Object.prototype.hasOwnProperty.call(next, id)) {
          next[id] = available
          changed = true
        } else {
          const filtered = next[id]!.filter(rowId => available.includes(rowId))
          if (filtered.length !== next[id]!.length) { next[id] = filtered; changed = true }
        }
      }
      return changed ? next : current
    })
  }, [dataset])

  useEffect(() => {
    let cancelled = false
    const restore = async () => {
      let saved: SavedDraft = {}
      try { saved = JSON.parse(window.localStorage.getItem(draftKey) ?? '{}') as SavedDraft } catch { /* discard malformed local draft */ }
      setLoadingDatasets(true)
      try {
        const response = await modelingWorkbenchApi.datasets()
        if (cancelled) return
        setDatasets(response.items)
        const savedDatasetIds = saved.datasetIds ?? (saved.datasetId ? [saved.datasetId] : [])
        const availableIds = savedDatasetIds.filter(id => response.items.some(item => item.id === id))
        if (availableIds.length) {
          restoredDraft.current = saved
          setSelectedDatasetIds(availableIds)
          setSelectedExperimentIds(saved.selectedExperimentIdsByDataset ?? {})
          setSelectedRowIds(saved.selectedRowIdsByDataset ?? {})
          setXColumns(saved.xColumns ?? [])
          setYColumn(saved.yColumn ?? '')
          setEvaluationProtocol(saved.evaluationProtocol === 'GROUP_HOLDOUT' ? 'GROUP_HOLDOUT' : 'CROSS_VALIDATION')
          setEvaluationSettings(saved.evaluationSettings ?? {})
          setTrainingPlan(saved.trainingPlan ?? defaultTrainingPlan)
          setSnapshotReview(saved.review)
          setPairedSamples(saved.pairedSamples ?? false)
          setNormalizeMaterialAmounts(saved.normalizeMaterialAmounts ?? true)
          if (!userNavigated.current) setActiveStep(saved.runId ? resultStep : 0)
          const source = response.items.find(item => availableIds.includes(item.id) && item.sourceType === 'RESEARCH_TABLE')
          if (source && !saved.runId) {
            const fetched = await modelingWorkbenchApi.dataset(source.id)
            if (!cancelled) setDatasetCache(current => ({ ...current, [source.id]: fetched }))
          }
        }
        if (saved.runId) setRunId(saved.runId)
      } catch (error) {
        if (!cancelled) setLoadError(workbenchRequestMessage(error))
      } finally {
        if (!cancelled) { setLoadingDatasets(false); setDraftReady(true) }
      }
    }
    void restore()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!draftReady) return
    const draft: SavedDraft = { selectedExperimentIdsByDataset: selectedExperimentIds, datasetIds: selectedDatasetIds, selectedRowIdsByDataset: selectedRowIds, xColumns, yColumn, runId, activeStep, pairedSamples, normalizeMaterialAmounts, evaluationProtocol, evaluationSettings, trainingPlan, review: snapshotReview }
    window.localStorage.setItem(draftKey, JSON.stringify(draft))
  }, [activeStep, draftReady, runId, selectedDatasetIds, selectedRowIds, selectedExperimentIds, xColumns, yColumn, pairedSamples, normalizeMaterialAmounts, evaluationProtocol, evaluationSettings, trainingPlan, snapshotReview])

  useEffect(() => {
    setRunLoadError('')
    if (!runId) { setRun(undefined); return }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      try {
        const current = await modelingWorkbenchApi.run(runId)
        if (cancelled) return
        setRun(current)
        setRunLoadError('')
        if (current.datasetSnapshot?.rows && restoredRun.current !== current.id) {
          restoredRun.current = current.id
          const snapshot = current.datasetSnapshot
          setFrozenDataset(snapshot)
          const ids = snapshot.sourceDatasetIds ?? [snapshot.id]
          setSelectedDatasetIds(ids)
          const draft = restoredDraft.current
          const sameDraft = draft?.runId === current.id && draft.datasetIds?.length === ids.length
            && ids.every((id, index) => id === draft.datasetIds?.[index])
          if (!sameDraft) {
            setSelectedRowIds(current.selectedRowIdsByDataset ?? {})
            setXColumns(current.xColumns.map(column => column.code)); setYColumn(current.yColumn.code)
          }
        }
        if (['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(current.status)) {
          setPendingTraining(undefined); window.localStorage.removeItem(operationKey)
        }
        if (current.status === 'QUEUED' || current.status === 'RUNNING') timer = setTimeout(() => void poll(), 1300)
      } catch (error) {
        if (!cancelled) {
          if (error instanceof HttpError && error.status === 404) {
            setRun(undefined); setRunId(undefined); setFrozenDataset(undefined); setPendingTraining(undefined); setSubmitting(false)
            window.localStorage.removeItem(operationKey)
            setLoadError('这条训练任务已不存在，已保留建模设置。')
            setActiveStep(0)
            return
          }
          setRunLoadError(workbenchRequestMessage(error))
          if (!(error instanceof HttpError && [401, 403, 404].includes(error.status ?? 0))) timer = setTimeout(() => void poll(), 2500)
        }
      }
    }
    void poll()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [runId])

  const selectedIdsByDataset = useMemo(() => selectedRowIdsByDataset(selectedDatasetIds, dataset?.rows ?? [], selectedRowIds), [dataset?.rows, selectedDatasetIds, selectedRowIds])
  const selectedRows = useMemo(() => dataset?.rows.filter(row => selectedIdsByDataset[row.sourceDatasetId ?? dataset.id]?.includes(row.id)) ?? [], [dataset, selectedIdsByDataset])
  const allRowsSelected = dataset ? dataset.rows.length > 0 && selectedRows.length === dataset.rows.length : false
  const someRowsSelected = selectedRows.length > 0 && !allRowsSelected
  const selectAllRows = (checked: boolean) => {
    if (!dataset) return
    const sourceIds = dataset.sourceDatasetIds ?? [dataset.id]
    setSelectedRowIds(current => ({
      ...current,
      ...Object.fromEntries(sourceIds.map(id => [
        id,
        checked ? dataset.rows.filter(row => (row.sourceDatasetId ?? dataset.id) === id).map(row => row.id) : [],
      ])),
    }))
  }
  const selectRow = (row: HistoryDatasetRow, checked: boolean) => {
    if (!dataset) return
    const sourceId = row.sourceDatasetId ?? dataset.id
    setSelectedRowIds(current => {
      const ids = new Set(current[sourceId] ?? dataset.rows
        .filter(item => (item.sourceDatasetId ?? dataset.id) === sourceId)
        .map(item => item.id))
      if (checked) ids.add(row.id)
      else ids.delete(row.id)
      return { ...current, [sourceId]: [...ids] }
    })
  }
  const selectedDatasetView = useMemo<HistoryDataset | undefined>(() => dataset ? ({
    ...dataset,
    rows: selectedRows,
    columns: dataset.columns.map(column => ({
      ...column,
      filledCount: selectedRows.filter(row => row.values[column.code] !== undefined && row.values[column.code] !== null && row.values[column.code] !== '').length,
    })),
  }) : undefined, [dataset, selectedRows])

  const columns = useMemo<ColumnsType<HistoryDatasetRow>>(() => [
    ...(selectedDatasetIds.length > 1 ? [{ title: '来源表', dataIndex: 'sourceDatasetName', key: 'sourceDatasetName', fixed: 'left' as const, width: 160, ellipsis: true }] : []),
    { title: '实验记录', dataIndex: 'label', key: 'label', fixed: 'left', width: 170, render: (value: string, row) => <Space direction="vertical" size={0}><Text strong>{value || row.title || '未命名'}</Text><Text type="secondary">{row.title}</Text></Space> },
    ...(dataset?.pairedSamples ? [{ title: '合成样品', key: 'synthesis', width: 205, render: (_: unknown, row: HistoryDatasetRow) => <Space direction="vertical" size={0}><Text strong>{row.synthesisSampleNo}{row.sampleBatchNo ? ` · ${row.sampleBatchNo}` : ''}</Text><Text type="secondary">{row.synthesisTitle}</Text></Space> }] : []),
    ...(dataset?.columns ?? []).map(column => ({
      title: <span>{column.name}{column.unit ? <Text type="secondary"> · {column.unit}</Text> : null}</span>,
      key: column.code, width: 150,
      render: (_: unknown, row: HistoryDatasetRow) => cellText(row.values[column.code]),
    })),
  ], [dataset?.columns, dataset?.pairedSamples, selectedDatasetIds.length])

  const dataChecks = useMemo(() => checkWorkbenchData(selectedDatasetView, xColumns, yColumn), [selectedDatasetView, xColumns, yColumn])
  const completeRows = dataChecks?.usableRowCount ?? 0
  const allXConstant = Boolean(dataChecks && dataChecks.fields.filter(field => field.role === 'X').every(field => field.distinctCount < 2))
  const yConstant = Boolean(dataChecks && (dataChecks.fields.find(field => field.role === 'Y')?.distinctCount ?? 0) < 2)
  const currentMetrics = run?.result?.metrics ?? {}
  const selectedAlgorithm = typeof currentMetrics.selectedAlgorithm === 'string' ? currentMetrics.selectedAlgorithm : ''
  const hasTest = currentMetrics.evaluationProtocol === 'GROUP_HOLDOUT'
  const minimumRows = evaluationProtocol === 'GROUP_HOLDOUT' ? 8 : 6
  const splitRule = evaluationSettings.splitRule ?? 'RELATED_RECORDS'
  const fixedSplit = splitRule === 'FIXED_FOLDS'
  const groupOptions = [
    ...(selectedRows.some(row => row.sampleBatchNo?.trim()) ? [{ code: '@batch', name: '实验批次（样品记录）' }] : []),
    ...(selectedRows.some(row => row.sampleNo?.trim()) ? [{ code: '@sample', name: '样品编号（样品记录）' }] : []),
    ...(dataset?.columns ?? []).filter(column => !xColumns.includes(column.code) && column.code !== yColumn),
  ]
  const sourceFieldOptions = groupOptions.filter(column => !column.code.startsWith('@'))
  const needsGroupField = (splitRule === 'GROUP_FIELD' || fixedSplit) && !groupOptions.some(column => column.code === evaluationSettings.groupField)
  const fixedSummary = useMemo(() => {
    const foldField = evaluationSettings.foldField
    if (!fixedSplit || !selectedDatasetView || !foldField || !xColumns.length || !yColumn) return undefined
    const variables = selectedDatasetView.columns.filter(column => column.code === yColumn || xColumns.includes(column.code))
    const usable = selectedDatasetView.rows.filter(row => variables.every(column => !checkedValue(row.values[column.code], column.kind === 'NUMERIC').problem))
    const folds = new Map<number, number>()
    const groups = new Map<string, number>()
    for (const row of usable) {
      const raw = row.values[foldField]
      const fold = Number(raw)
      const groupField = evaluationSettings.groupField
      const group = String((groupField === '@batch' ? row.sampleBatchNo : groupField === '@sample' ? row.sampleNo
        : groupField ? row.values[groupField] : undefined) ?? '').trim()
      if (raw === undefined || String(raw).trim() === '' || !Number.isInteger(fold) || fold < -1 || fold > 19 || !group)
        return { error: '有效记录须包含分组值和 -1 至 19 的整数折号。' }
      if (groups.has(group) && groups.get(group) !== fold) return { error: '同一配方组跨越了固定验证折或留出集。' }
      groups.set(group, fold)
      folds.set(fold, (folds.get(fold) ?? 0) + 1)
    }
    const test = folds.get(-1) ?? 0
    folds.delete(-1)
    const development = usable.length - test
    if (test < 2 || development < 6 || groups.size < 5 || folds.size < 2 || [...folds.keys()].some(fold => fold >= folds.size))
      return { error: '需要至少 6 条开发记录、2 条留出记录、5 个独立组及从 0 连续编号的至少 2 个验证折。' }
    return { counts: { development, test, folds: folds.size }, sizes: Array.from({ length: folds.size }, (_, index) => folds.get(index)!) }
  }, [fixedSplit, selectedDatasetView, xColumns, yColumn, evaluationSettings.foldField, evaluationSettings.groupField])
  const splitInvalid = needsGroupField || fixedSplit && !fixedSummary?.counts
  const analysisChecks = useMemo(() => {
    if (!fixedSplit || !selectedDatasetView || !evaluationSettings.foldField) return dataChecks
    const column = evaluationSettings.foldField
    const developmentRows = selectedDatasetView.rows.filter(row => Number(row.values[column]) >= 0)
    return checkWorkbenchData({ ...selectedDatasetView, rows: developmentRows }, xColumns, yColumn)
  }, [dataChecks, fixedSplit, selectedDatasetView, evaluationSettings.foldField, xColumns, yColumn])
  const patchEvaluation = (patch: EvaluationSettings) => setEvaluationSettings(current => ({ ...current, ...patch }))
  const nickelColumns = nickelInputs.map(name => dataset?.columns.find(column => column.kind === 'NUMERIC' && column.name === name)?.code)
  const canSelectNickel = nickelColumns.every((code): code is string => Boolean(code) && code !== yColumn)
  const canUseNickel = canSelectNickel && nickelColumns.every(code => xColumns.includes(code) && xColumns.length === nickelColumns.length)
  const templateBlocked = trainingPlan.recipeTemplate === 'NICKEL_PASTE_V1' && !canUseNickel
    || Boolean(trainingPlan.recipeTemplate && xColumns.some(code => dataset?.columns.find(column => column.code === code)?.kind !== 'NUMERIC'))
  const applyRecipe = (recipeTemplate: AutomaticTrainingPlan['recipeTemplate']) => setTrainingPlan(current => ({
    ...current, recipeTemplate, ...(recipeTemplate ? { featurePolicy: 'KEEP', compareLongTail: false } as const : {}),
  }))
  const checkedFields = dataChecks?.fields ?? []
  const countProblems = (problem: 'missingCount' | 'invalidCount', role?: 'X' | 'Y') =>
    checkedFields.filter(field => !role || field.role === role).reduce((sum, field) => sum + field[problem], 0)
  const requiredChecks = [
    { name: 'X / Y 配置', result: !dataChecks ? '请选择 X 和 Y' : allXConstant || yConstant ? '有效记录中的变量取值不足' : '所选输入和目标可区分有效记录',
      status: !dataChecks || allXConstant || yConstant ? '阻断' : '通过' },
    ...(['X', 'Y'] as const).map(role => ({ name: `${role} 缺失值`, result: `${countProblems('missingCount', role)} 个缺失单元格`,
      status: !dataChecks ? '待检查' : countProblems('missingCount', role) ? '警告' : '通过' })),
    { name: '数值格式', result: `${countProblems('invalidCount')} 个无效单元格`,
      status: !dataChecks ? '待检查' : countProblems('invalidCount') ? '警告' : '通过' },
    { name: '重复输入', result: `${dataChecks?.duplicateInputGroupCount ?? 0} 组重复 X`,
      status: !dataChecks ? '待检查' : dataChecks.duplicateInputGroupCount ? '警告' : '通过' },
    { name: '有效样本', result: `${completeRows} 条完整记录，至少需要 ${minimumRows} 条`,
      status: !dataChecks ? '待检查' : completeRows < minimumRows ? '阻断' : '通过' },
  ]
  const trainingActive = submitting || Boolean(pendingTraining) || Boolean(runId) && (run ? run.status === 'QUEUED' || run.status === 'RUNNING' : !runLoadError)
  const hasVariables = Boolean(dataset && yColumn && xColumns.length)
  const snapshotKey = useMemo(() => JSON.stringify([selectedDatasetIds, dataset?.sourceVersion,
    selectedRows.map(row => [row.id, row.versionId]), xColumns, yColumn, pairedSamples,
    normalizeMaterialAmounts, evaluationProtocol, evaluationSettings, trainingPlan.invalidRows]),
  [selectedDatasetIds, dataset?.sourceVersion, selectedRows, xColumns, yColumn, pairedSamples, normalizeMaterialAmounts,
    evaluationProtocol, evaluationSettings, trainingPlan.invalidRows])
  const qualityBlocked = !hasVariables || allXConstant || yConstant || splitInvalid || completeRows < minimumRows
    || trainingPlan.invalidRows === 'BLOCK' && Boolean(dataChecks?.excludedRowCount)
  const snapshotChecked = snapshotReview?.snapshotKey === snapshotKey
  const qualityConfirmed = snapshotChecked && snapshotReview?.qualityConfirmed === true && !qualityBlocked
  const analysisKey = trainingPlan.recipeTemplate
    ? JSON.stringify([trainingPlan.featurePolicy, trainingPlan.recipeTemplate])
    : `${trainingPlan.featurePolicy}:${Boolean(trainingPlan.compareLongTail)}`
  const analysisConfirmed = qualityConfirmed && !templateBlocked && snapshotReview?.analysisKey === analysisKey
  const numericTarget = dataset?.columns.find(column => column.code === yColumn)?.kind === 'NUMERIC'
  const completedRun = run?.status === 'SUCCEEDED'
  const canReviewRun = completedRun && hasVariables
  const completedRunView = activeStep >= resultStep && canReviewRun
  const steps = stepTitles.map((label, key) => ({
    key, label, disabled: key === 1 ? !dataset : key === 2 ? !hasVariables : key === 3 ? !qualityConfirmed && !canReviewRun
      : key === 4 ? !analysisConfirmed && !canReviewRun : key === resultStep ? !runId : key === 6 && !completedRun,
    disabledReason: key === 3 ? '先确认数据检查与清洗' : key === 4 ? '先确认数据质量和特征方案' : undefined,
    complete: [completedRunView || Boolean(dataset), completedRunView || hasVariables, completedRunView || qualityConfirmed,
      completedRunView || analysisConfirmed, completedRunView || analysisConfirmed,
      completedRun, false][key],
  }))

  useEffect(() => {
    if (!pendingTraining) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    if (pendingTraining.runId) {
      setRunId(pendingTraining.runId); if (!userNavigated.current) setActiveStep(resultStep); setSubmitting(false)
      return
    }
    setSubmitting(true)
    const send = async () => {
      try {
        const accepted = await modelingWorkbenchApi.train(pendingTraining.request, pendingTraining.key)
        if (cancelled) return
        setLoadError('')
        const confirmed = { ...pendingTraining, runId: accepted.runId }
        try { window.localStorage.setItem(operationKey, JSON.stringify(confirmed)) } catch { /* the saved request can still be retried with the same key */ }
        setPendingTraining(confirmed); setRunId(accepted.runId); setRun(undefined); if (!userNavigated.current) setActiveStep(resultStep); setSubmitting(false)
      } catch (error) {
        if (cancelled) return
        const retryable = !(error instanceof HttpError) || error.status == null || error.status === 408 || error.status >= 500
        if (retryable) {
          setLoadError('训练请求尚未确认，正在使用同一请求重新连接。')
          timer = setTimeout(() => { void send() }, 3000)
          return
        }
        setLoadError(workbenchRequestMessage(error)); setSubmitting(false)
        setPendingTraining(undefined); window.localStorage.removeItem(operationKey)
      }
    }
    void send()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [operationKey, pendingTraining?.key, pendingTraining?.runId])

  const startTraining = () => {
    if (submitting || trainingActive) return
    if (!analysisConfirmed) { setActiveStep(qualityConfirmed ? 3 : 2); return }
    if (!selectedDatasetIds.length || !dataset) { message.warning('先选择实验数据表。'); return }
    if (!selectedRows.length) { message.warning('请至少勾选一条实验记录。'); return }
    if (!yColumn || !xColumns.length) { message.warning('请分别选择要预测的 Y 和作为输入的 X 列。'); return }
    if (allXConstant) { message.warning('所选 X 在完整记录中都没有变化，请选择有不同取值的输入列。'); return }
    if (completeRows < minimumRows) { message.warning(`当前组合只有 ${completeRows} 条完整记录，至少需要 ${minimumRows} 条。`); return }
    if (yConstant) { message.warning('所选 Y 至少需要两种不同的实测结果。'); return }
    if (splitInvalid) { message.warning('请检查分组字段和评估划分。'); return }
    setLoadError('')
    // Navigation performed while configuring X/Y should not suppress the post-submit
    // transition. Only navigation after this submission starts should take priority.
    userNavigated.current = false
    try {
      const key = generateUUID()
      const request = {
        datasetIds: selectedDatasetIds,
        selectedExperimentIdsByDataset: dataset.sourceType === 'RESEARCH_TABLE' ? undefined : dataset.pairedSamples
          ? Object.fromEntries(selectedDatasetIds.map(id => [id, selectedExperimentIds[id] ?? []]))
          : Object.fromEntries(selectedDatasetIds.map(id => [id, [...new Set(dataset.rows.filter(row => (row.sourceDatasetId ?? dataset.id) === id).map(row => row.sourceExperimentId).filter((value): value is string => Boolean(value)))]])),
        ...(dataset.pairedSamples ? { pairedSamples: true, normalizeMaterialAmounts } : {}),
        selectedRowIdsByDataset: selectedIdsByDataset,
        xColumns,
        yColumn,
        ...(evaluationProtocol === 'GROUP_HOLDOUT' ? { evaluationProtocol } : {}),
        ...(Object.values(evaluationSettings).some(value => value != null) ? { evaluationSettings } : {}),
        trainingPlan,
      }
      const pending = { key, request }
      window.localStorage.setItem(operationKey, JSON.stringify(pending))
      setPendingTraining(pending); setSubmitting(true)
    } catch (error) {
      setLoadError(error instanceof DOMException && error.name === 'QuotaExceededError'
        ? '训练请求未提交：浏览器无法保存恢复信息，请清理本地空间后重试。'
        : workbenchRequestMessage(error))
    }
  }

  const clearRun = () => {
    setRunId(undefined)
    setRun(undefined)
    setFrozenDataset(undefined)
    setActiveStep(0)
    setXColumns([])
    setYColumn('')
    setSnapshotReview(undefined)
    setLoadError('')
    setPendingTraining(undefined); window.localStorage.removeItem(operationKey)
    window.localStorage.removeItem(draftKey)
  }

  return <main className="modeling-workbench-page">
    <div className="modeling-stage-header" ref={stageHeader}>
      <div className="modeling-stage-context">
        <div><div className="modeling-stage-kicker"><ExperimentOutlined /> 自动建模</div>
          <strong>{(activeStep >= resultStep ? run?.datasetName : dataset?.name) ?? '新建建模任务'}</strong></div>
        <span className="modeling-stage-position">第 <b>{activeStep + 1}</b> / {stepTitles.length} 阶段</span>
      </div>
      <WorkbenchSteps label="建模阶段导航" current={activeStep} onChange={navigateToStep} steps={steps} />
    </div>

    {loadError && <Alert className="modeling-workbench-error" type="error" showIcon message={loadError} closable onClose={() => setLoadError('')} />}

    {activeStep === 0 && <div className="modeling-workbench-panel">
      <ResearchSourceEntry area="modeling" dataset={dataset} selectedCount={selectedRows.length}
        disabled={trainingActive || loadingDataset} nextDisabled={selectedRows.length < 6}
        notice={trainingActive ? '训练中，可查看原表' : selectedRows.length < 6 ? `至少选择 6 条记录（还差 ${6 - selectedRows.length} 条）` : undefined}
        onNext={() => navigateToStep(1)} onSelect={source => toggleDataset([source.id], source)} existing={<>
        <Space wrap>
        <Input.Search allowClear value={datasetKeyword} placeholder="搜索数据名称" onSearch={value => { setDatasetKeyword(value); void loadDatasets(value) }} onChange={event => { setDatasetKeyword(event.target.value); if (!event.target.value) void loadDatasets('') }} style={{ maxWidth: 280 }} />
        <Button type="text" icon={<ReloadOutlined />} aria-label="刷新实验数据" onClick={() => void loadDatasets(datasetKeyword)}>刷新</Button>
        </Space>
          <Table<HistoryDatasetOption> size="small" rowKey="id" loading={loadingDatasets} dataSource={datasets} pagination={{ pageSize: 6, showSizeChanger: false }}
            rowSelection={{ selectedRowKeys: selectedDatasetIds, onChange: ids => toggleDataset(ids), getCheckboxProps: () => ({ disabled: trainingActive || loadingDataset }) }}
            rowClassName={row => selectedDatasetIds.includes(row.id) ? 'selected-dataset-row' : ''}
            columns={[
              { title: '数据名称', dataIndex: 'name', ellipsis: true, render: (value: string, row) => <Button type="link" disabled={trainingActive} className="workbench-dataset-link" onClick={() => toggleDataset(selectedDatasetIds.includes(row.id) ? selectedDatasetIds.filter(id => id !== row.id) : [...selectedDatasetIds, row.id])}>{value}</Button> },
              { title: '实验数', dataIndex: 'rowCount', width: 72, align: 'right' },
            ]}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={loadError ? '数据暂时无法读取' : '没有已完成的实验数据'} /> }} />
        {!standaloneTable && selectedDatasetIds.map(id => <Card key={id} title={`${datasets.find(item => item.id === id)?.name ?? '实验数据'} · 选择实验`}>
          <ModelingExperimentSelector id={id} selected={selectedExperimentIds[id] ?? []} onChange={ids => changeExperiments(id, ids)} disabled={trainingActive || loadingDataset} />
        </Card>)}
        {!standaloneTable && Boolean(selectedDatasetIds.length) && <Space wrap><Checkbox checked={pairedSamples} disabled={trainingActive || loadingDataset} onChange={event => {
          setPairedSamples(event.target.checked); setPairedDataset(undefined); setSelectedRowIds({}); setXColumns([]); setYColumn('')
          setRun(undefined); setRunId(undefined); setFrozenDataset(undefined)
        }}>关联合成样品与测试方案</Checkbox>{pairedSamples && <Checkbox checked={normalizeMaterialAmounts} disabled={trainingActive || loadingDataset} onChange={event => {
          setNormalizeMaterialAmounts(event.target.checked); setPairedDataset(undefined); setSelectedRowIds({}); setXColumns([]); setYColumn('')
          setRun(undefined); setRunId(undefined); setFrozenDataset(undefined)
        }}>配方按阶段换算为质量百分比</Checkbox>}<Button loading={loadingDataset} disabled={trainingActive || (pairedSamples && selectedDatasetIds.length < 2) || selectedDatasetIds.some(id => !(selectedExperimentIds[id]?.length))} onClick={() => void loadSelectedExperiments()}>加载所选实验并预览</Button></Space>}
        </>} preview={
          !selectedDatasetIds.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选好数据后在这里预览" />
            : <>
              {!dataset && <Empty description="筛选并勾选实验后，点击加载所选实验并预览" />}
              {dataset && !dataset.pairedSamples && selectedDatasetIds.length > 1 && !dataset.columns.length && <Alert type="warning" showIcon message="这些数据表没有可共同使用的字段" description="请取消不匹配的数据表，选择字段名称、单位和数据类型一致的表后再继续。" />}
              {Boolean(dataset?.pairingIssues?.length) && <details className="selected-data-issues">
                <summary>{dataset?.pairingIssues?.length} 条测试记录待配对</summary>
                {dataset?.pairingIssues?.map((issue, i) => <p key={i}><Text strong>{issue.sampleNo || issue.testRecord} · {issue.testTitle}</Text> {issue.message}
                  {issue.candidates?.length ? `（${issue.candidates.map(item => item.batchNo ? `${item.title} ${item.batchNo}` : item.title).join('、')}）` : ''}</p>)}
              </details>}
              {dataset && <Table<HistoryDatasetRow> size="small" rowKey="id" loading={loadingDataset} columns={columns} dataSource={dataset.rows}
                rowSelection={{
                  selectedRowKeys: selectedRows.map(row => row.id), preserveSelectedRowKeys: true,
                  columnTitle: <Checkbox aria-label="全选实验记录" checked={allRowsSelected} indeterminate={someRowsSelected} disabled={trainingActive || loadingDataset || !dataset.rows.length} onChange={event => selectAllRows(event.target.checked)} />,
                  renderCell: (_checked, row) => <Checkbox aria-label={`选择实验记录 ${row.label || row.title || row.id}`} checked={selectedRows.some(item => item.id === row.id)} disabled={trainingActive || loadingDataset} onChange={event => selectRow(row, event.target.checked)} />,
                  hideSelectAll: true,
                }}
                pagination={{ pageSize: 8, showSizeChanger: false, showTotal: total => `共 ${total} 条` }} scroll={{ x: 'max-content' }} />}
            </>} />
    </div>}

    {activeStep === 1 && <section className="modeling-workbench-panel">
      <div className="workbench-panel-heading">
        <div><Title level={3}>选择输入 X 和预测结果 Y</Title><Paragraph>同一列不能同时作为 X 和 Y。</Paragraph></div>
        <Space wrap>{dataset && <Tag>{dataset.name} · 已选 {selectedRows.length}/{dataset.rows.length} 条</Tag>}
          {canSelectNickel && <Button disabled={trainingActive} onClick={() => {
            setXColumns(nickelColumns)
            applyRecipe('NICKEL_PASTE_V1')
          }}>选用镍浆 26 项投料</Button>}
          <TestMetricCatalogManager canManage={canManageCatalog} /></Space>
      </div>
      {!dataset ? <Empty description="实验数据没有加载，请返回重新选择。"><Button onClick={() => navigateToStep(0)}>返回选择数据</Button></Empty> : <>
        {selectedDatasetView && <XYColumnPicker dataset={selectedDatasetView} mode="modeling" xColumns={xColumns} yColumn={yColumn} onXChange={setXColumns} onYChange={value => {
          const nextNumeric = selectedDatasetView.columns.find(column => column.code === value)?.kind === 'NUMERIC'
          if (nextNumeric !== numericTarget)
            setTrainingPlan(current => ({ ...current, algorithms: undefined, extraTrees: undefined, algorithmParameters: undefined,
              selectionMetric: undefined, targetTransform: 'ORIGINAL' }))
          setYColumn(value)
          setXColumns(current => current.filter(code => code !== value))
        }} disabled={Boolean(pendingTraining)} />}
        <Card size="small" className="workbench-metric-card" title="数据划分、验证与最终评估">
          <div className="modeling-evaluation-options">
            <section>
              <h4><BranchesOutlined aria-hidden="true" /> 数据划分规则</h4>
              <label>数据划分规则 <Select aria-label="数据划分规则" value={splitRule} disabled={trainingActive} onChange={value => {
                if (value === 'FIXED_FOLDS') {
                  const findColumn = (...names: string[]) => sourceFieldOptions.find(column => names.includes(column.name))?.code
                  setEvaluationProtocol('GROUP_HOLDOUT')
                  setEvaluationSettings({ splitRule: value, groupField: findColumn('配方组', 'recipe_group'),
                    foldField: findColumn('验证折', 'fold'), orderField: findColumn('批号', 'batch_id') })
                } else patchEvaluation({ splitRule: value, groupField: undefined, foldField: undefined, orderField: undefined })
              }} options={[
                { value: 'RELATED_RECORDS', label: '按同源实验和重复输入分组' },
                { value: 'INDEPENDENT_ROWS', label: '独立样本随机划分' },
                { value: 'GROUP_FIELD', label: '按指定字段分组' },
                { value: 'FIXED_FOLDS', label: '固定评估划分 · 使用记录中的折号' },
              ]} /></label>
              {(splitRule === 'GROUP_FIELD' || fixedSplit) && <label>分组字段 <Select aria-label="分组字段" value={needsGroupField ? undefined : evaluationSettings.groupField} placeholder="选择批次或样品编号" disabled={trainingActive} onChange={groupField => patchEvaluation({ groupField })}
                options={groupOptions.map(column => ({ label: column.name, value: column.code }))} /></label>}
              {fixedSplit ? <label>样本排序字段（可选）<Select aria-label="样本排序字段" allowClear value={evaluationSettings.orderField} disabled={trainingActive}
                onChange={orderField => patchEvaluation({ orderField })} options={sourceFieldOptions.filter(column => column.code !== evaluationSettings.foldField)
                  .map(column => ({ label: `${column.name} · 升序`, value: column.code }))} /></label>
                : <label>划分随机种子 <InputNumber aria-label="划分随机种子" min={0} max={4294967295} precision={0} value={evaluationSettings.seed ?? 17} disabled={trainingActive} onChange={value => patchEvaluation({ seed: value ?? undefined })} /></label>}
              <Text type="secondary">{splitRule === 'INDEPENDENT_ROWS' ? '预检发现同源实验或相同 X 时会阻断随机拆分。' : '同源实验、重复输入和指定分组内的记录不会跨集合。'}</Text>
            </section>
            <section>
              <h4><PieChartOutlined aria-hidden="true" /> 最终评估</h4>
              <Radio.Group aria-label="建模评估方式" value={evaluationProtocol} disabled={trainingActive || fixedSplit} onChange={event => setEvaluationProtocol(event.target.value)}>
                <Radio value="CROSS_VALIDATION">探索性交叉验证</Radio><Radio value="GROUP_HOLDOUT">分组独立测试</Radio>
              </Radio.Group>
              {!fixedSplit && evaluationProtocol === 'GROUP_HOLDOUT' && <label>测试集比例（%） <InputNumber aria-label="测试集比例" min={10} max={50} precision={0} value={evaluationSettings.testPercent ?? 20} disabled={trainingActive} onChange={value => patchEvaluation({ testPercent: value ?? undefined })} /></label>}
              {fixedSummary?.counts ? <ModelingSplitBar development={fixedSummary.counts.development} test={fixedSummary.counts.test} />
                : !fixedSplit && evaluationProtocol === 'GROUP_HOLDOUT' && <ModelingSplitBar development={100 - (evaluationSettings.testPercent ?? 20)} test={evaluationSettings.testPercent ?? 20} planned />}
              <Text type="secondary">{fixedSplit ? '按记录中的折号留出，最终模型仅用开发集拟合。'
                : evaluationProtocol === 'GROUP_HOLDOUT' ? '按独立组留出，实际行数比例可能不同。最终模型仅用开发集拟合，留出集只评估选定模型。'
                  : '交叉验证用于选模，最终模型使用全部有效记录拟合。'}</Text>
            </section>
            <section>
              <h4><SafetyCertificateOutlined aria-hidden="true" /> 训练集内验证</h4>
              {fixedSplit ? <>
                <label>固定验证折列 <Select aria-label="固定验证折列" value={evaluationSettings.foldField} disabled={trainingActive}
                  onChange={foldField => patchEvaluation({ foldField, orderField: foldField === evaluationSettings.orderField ? undefined : evaluationSettings.orderField })}
                  options={sourceFieldOptions.filter(column => column.code !== evaluationSettings.groupField)
                    .map(column => ({ label: column.name, value: column.code }))} /></label>
                <Text type="secondary">-1 为独立留出，0 起为开发集折号。</Text>
                {fixedSummary?.sizes && <Text>各折样本量 {fixedSummary.sizes.join(' / ')}</Text>}
                {fixedSummary?.error && <Text type="danger">{fixedSummary.error}</Text>}
              </> : <label>CV 折数 <InputNumber aria-label="CV 折数" min={2} max={20} precision={0} placeholder="自动（最多 5）" value={evaluationSettings.cvFolds} disabled={trainingActive} onChange={value => patchEvaluation({ cvFolds: value ?? undefined })} /></label>}
              <Text type="secondary">预处理在各折训练子集拟合，验证折只执行转换。指定折数超出可用分组时会阻断训练。</Text>
            </section>
          </div>
        </Card>
        <footer className="workbench-step-footer"><Button icon={<ArrowLeftOutlined />} onClick={() => navigateToStep(0)}>返回原表</Button>
          <Button type="primary" disabled={!hasVariables || splitInvalid} onClick={() => navigateToStep(2)}>确认样本与变量</Button>
        </footer>
      </>}
    </section>}

    {activeStep === 2 && <section className="modeling-workbench-panel">
      <div className="workbench-panel-heading"><div><Title level={3}>数据检查与清洗</Title><Paragraph>检查所选样本与字段。清洗策略只应用于本次建模快照。</Paragraph></div>
        <Button icon={<ReloadOutlined />} disabled={!hasVariables || trainingActive}
          onClick={() => setSnapshotReview(current => current?.snapshotKey === snapshotKey ? current : { snapshotKey })}>运行质量检查</Button>
      </div>
      <div className="workbench-result-summary modeling-quality-stats">
        <div data-tone="development"><span>读取记录</span><strong>{selectedRows.length}<small> 条</small></strong></div>
        <div data-tone="danger"><span>阻断规则</span><strong>{snapshotChecked ? requiredChecks.filter(check => check.status === '阻断').length + Number(trainingPlan.invalidRows === 'BLOCK' && Boolean(dataChecks?.excludedRowCount)) : '—'}</strong></div>
        <div data-tone="warning"><span>警告规则</span><strong>{snapshotChecked ? requiredChecks.filter(check => check.status === '警告').length : '—'}</strong></div>
        <div data-tone="success"><span>完整分析记录</span><strong>{snapshotChecked ? completeRows : '—'}{snapshotChecked && <small> 条</small>}</strong></div>
      </div>
      <div className="modeling-quality-layout"><div className="modeling-quality-rules">
        <SelectedDataIssues dataset={selectedDatasetView} xColumns={xColumns} yColumn={yColumn} />
        <div className="workbench-readiness-row">
          <div><Text strong>可用数据</Text><Text className={completeRows >= minimumRows ? 'workbench-ready-count' : 'workbench-warning-count'}>{completeRows} 条完整记录</Text><Text type="secondary">至少需要 {minimumRows} 条完整记录，且至少一列 X 有不同取值。</Text></div>
          <div><Text strong>质量处理规则</Text>
            <Text type="secondary">缺失或无效行会从建模快照排除，原记录保留。重复输入会合组。</Text></div>
        </div>
        <Card size="small" className="workbench-metric-card" title="建模必检">
          <Table size="small" rowKey="name" pagination={false} dataSource={requiredChecks} columns={[
            { title: '规则', dataIndex: 'name' },
            { title: '检查结果', render: (_, row) => !snapshotChecked || row.status === '待检查' ? '完成 X/Y 配置后检查' : row.result },
            { title: '状态', render: (_, row) => <Tag color={row.status === '阻断' ? 'error' : row.status === '警告' ? 'warning' : row.status === '通过' ? 'success' : 'default'}>{snapshotChecked ? row.status : '待检查'}</Tag> },
          ]} />
        </Card>
        <WorkbenchDataChecks checks={snapshotChecked ? dataChecks : undefined} />
        {yConstant && <Alert type="warning" showIcon message="所选 Y 至少需要两种不同的实测结果。" />}
      </div>
      <Card size="small" className="workbench-metric-card modeling-quality-plan" title="清洗计划">
        <Space direction="vertical">
          <Radio.Group aria-label="缺失或无效记录处理" value={trainingPlan.invalidRows} onChange={event => setTrainingPlan(current => ({ ...current, invalidRows: event.target.value }))}>
            <Radio value="EXCLUDE">排除不完整或无效行</Radio><Radio value="BLOCK">保留全部行，发现问题时阻断训练</Radio>
          </Radio.Group>
          <Text type="secondary">保留重复测量，并按划分规则将相关记录放在同一集合。数值或目标确有错误可回原数据修正。</Text>
          {snapshotChecked && <Text>{trainingPlan.invalidRows === 'EXCLUDE' ? `预计排除 ${dataChecks?.excludedRowCount ?? 0} 条，保留 ${completeRows} 条。` : `需处理 ${dataChecks?.excludedRowCount ?? 0} 条缺失或无效记录。`}</Text>}
        </Space>
      </Card>
      </div>
      <footer className="workbench-step-footer"><Button onClick={() => navigateToStep(1)}>返回样本与变量</Button>
        <Button type="primary" disabled={!snapshotChecked || qualityBlocked || trainingActive} onClick={() => {
          setSnapshotReview(current => current?.snapshotKey === snapshotKey ? { ...current, qualityConfirmed: true } : current)
          navigateToStep(3)
        }}>确认数据质量</Button>
      </footer>
    </section>}

    {activeStep === 3 && <section className="modeling-workbench-panel">
      <div className="workbench-panel-heading">
        <div><Title level={3}>数据探索与特征工程</Title><Paragraph>先核对所选记录与字段的覆盖情况，再选择训练折内的特征处理方案。</Paragraph></div>
      </div>
      {!qualityConfirmed && <Alert showIcon type="info" message="确认当前数据质量后可修改特征方案。"
        action={<Button size="small" onClick={() => navigateToStep(hasVariables ? 2 : 1)}>{hasVariables ? '去确认数据质量' : '去选择样本与变量'}</Button>} />}
      <div className="evaluation-context modeling-stage-context-tags">
        <span>预测目标 <strong>{dataset?.columns.find(column => column.code === yColumn)?.name ?? '未选择'}</strong></span>
        <span>{evaluationProtocol === 'GROUP_HOLDOUT' ? '分组独立测试' : '探索性交叉验证'}</span>
      </div>
      {analysisChecks && dataset && <ModelingDataProfile checks={analysisChecks} columns={dataset.columns} />}
      <RecipeTemplateCard value={trainingPlan.recipeTemplate} canUseNickel={canUseNickel}
        disabled={!qualityConfirmed || trainingActive} onChange={applyRecipe} />
      {templateBlocked && <Alert type="warning" showIcon message="请核对配方模板所需的数值 X。" />}
      <Radio.Group aria-label="特征工程方案" className="modeling-analysis-options" disabled={!qualityConfirmed || trainingActive || Boolean(trainingPlan.recipeTemplate)}
        value={trainingPlan.featurePolicy} onChange={event => setTrainingPlan(current => ({ ...current, featurePolicy: event.target.value }))}>
        <Radio value="KEEP"><strong>保留当前 X</strong><Text type="secondary">按候选算法执行默认编码和预处理。</Text></Radio>
        <Radio value="CORRELATION"><strong>自动去除高度相关的数值特征</strong><Text type="secondary">在各训练折内去冗余，相关系数绝对值达到 0.98 时保留先选中的特征。验证折沿用处理结果。</Text></Radio>
      </Radio.Group>
      <Card size="small" className="workbench-metric-card" title="长尾输入变换">
        <Checkbox checked={Boolean(trainingPlan.compareLongTail)} disabled={!qualityConfirmed || trainingActive || Boolean(trainingPlan.recipeTemplate)}
          onChange={event => setTrainingPlan(current => ({
            ...current, compareLongTail: event.target.checked,
            maxCandidates: event.target.checked && current.maxCandidates === 1 ? 2 : current.maxCandidates,
          }))}>
          自动识别长尾 X，并比较原始输入与 log1p
        </Checkbox>
        <Paragraph type="secondary" className="modeling-long-tail-note">每个训练折检查非负数值 X。训练折至少 12 条、字段至少 10 个不同值且偏度 ≥ 1.5 时，生成 ln(1 + X) 候选。两种输入使用相同算法、参数和验证折评分。</Paragraph>
      </Card>
      <footer className="workbench-step-footer"><Button onClick={() => navigateToStep(2)}>返回数据检查</Button>
        <Button type="primary" disabled={!qualityConfirmed || trainingActive || templateBlocked} onClick={() => {
          setSnapshotReview(current => current?.snapshotKey === snapshotKey ? { ...current, analysisKey } : current)
          navigateToStep(4)
        }}>确认特征方案</Button>
      </footer>
    </section>}

    {activeStep === 4 && <section className="modeling-workbench-panel">
      <AutomaticModelingPlan plan={trainingPlan} onChange={setTrainingPlan} numeric={numericTarget} disabled={!analysisConfirmed || trainingActive}
        datasetName={dataset?.name} completeRows={completeRows} featureCount={xColumns.length}
        formal={evaluationProtocol === 'GROUP_HOLDOUT'} splitRule={splitRule} testPercent={evaluationSettings.testPercent ?? 20}
        folds={evaluationSettings.cvFolds} fixedCounts={fixedSummary?.counts} />
      {!analysisConfirmed && <Alert showIcon type="info"
        message={qualityConfirmed ? '确认当前特征方案后可修改建模配置并重新训练。' : '确认当前数据质量和特征方案后可修改建模配置并重新训练。'}
        action={<Button size="small" onClick={() => navigateToStep(qualityConfirmed ? 3 : hasVariables ? 2 : 1)}>
          {qualityConfirmed ? '去确认特征方案' : hasVariables ? '去确认数据质量' : '去选择样本与变量'}
        </Button>} />}
      <footer className="workbench-step-footer"><Button onClick={() => navigateToStep(3)}>返回数据分析</Button>
        {canTrain && <Button type="primary" icon={<ExperimentOutlined />} loading={submitting} disabled={!analysisConfirmed || trainingActive || trainingPlan.algorithms?.length === 0}
          onClick={startTraining}>{trainingActive ? '训练中' : '开始训练'}</Button>}
      </footer>
    </section>}

    {activeStep === resultStep && <section className="modeling-workbench-panel">
      <div className="workbench-panel-heading">
        <div><Title level={3}>验证结果</Title></div>
        <Button icon={<ReloadOutlined />} onClick={() => { if (runId) void modelingWorkbenchApi.run(runId).then(current => { setRun(current); setRunLoadError('') }).catch(error => setRunLoadError(workbenchRequestMessage(error))) }}>刷新结果</Button>
      </div>
      {runLoadError && run && <Alert type="error" showIcon message={runLoadError} />}
      {!runId ? <Empty description="还没有训练任务"><Button type="primary" onClick={() => setActiveStep(dataset ? 1 : 0)}>返回选择</Button></Empty>
        : runLoadError && !run ? <div className="workbench-result-error"><Alert type="error" showIcon message="训练记录暂时无法读取" description={runLoadError} /><Button onClick={() => setActiveStep(0)}>返回选择数据</Button></div>
        : !run || run.status === 'QUEUED' || run.status === 'RUNNING' ? <WorkbenchRunProgress percent={run?.progress ?? 5}
          title={run?.status === 'RUNNING' ? '正在训练并检查模型表现' : '训练任务已提交'}
          description="进度和结果会自动保存。" /> : run.status === 'FAILED' || run.status === 'CANCELLED' ? <div className="workbench-result-error">
          <Alert type="error" showIcon message={run.status === 'CANCELLED' ? '训练已取消' : '训练没有完成'} description={run.status === 'CANCELLED' ? undefined : workbenchFailureMessage(run.error)} />
          <Space><Button onClick={() => setActiveStep(1)}>调整 X/Y</Button>{canTrain && <Button type="primary" onClick={() => void startTraining()}>重新训练</Button>}</Space>
        </div> : <>
          <div className="workbench-result-banner"><CheckCircleFilled /><div><strong>训练完成</strong><span>使用 {run.result?.rowCount ?? run.rowCount} 条完整实验记录 · {algorithmLabels[selectedAlgorithm] ?? (selectedAlgorithm || '模型方法')}</span></div><Tag color="success">已保存</Tag></div>
          <ModelingResultGraphics run={run} />
          <div className="modeling-result-features"><b>输入 X</b><span>{run.xColumns.map(column => column.name).join('、')}</span></div>
          <LongTailComparison run={run} algorithmLabels={algorithmLabels} />
          <Card className="workbench-metric-card" title="模型评估" extra={<Tag>{hasTest ? '含独立测试' : '探索性验证'}</Tag>}>
            <TrainingEvaluation metrics={currentMetrics} numeric={run.yColumn.kind === 'NUMERIC'} unit={run.yColumn.unit} />
          </Card>
          {registrationError && <Alert type="error" showIcon message={registrationError} />}
          <footer className="workbench-step-footer"><Button onClick={() => setActiveStep(1)}>返回调整 X/Y</Button><Space>
            <Button onClick={clearRun}>开始另一项建模</Button><Button onClick={() => navigateToStep(6)}>查看诊断报告</Button>
            {run.registration ? <><Tag color="success">已注册 · 第 {run.registration.version} 版</Tag>{onGoPredict && <Button type="primary" onClick={() => onGoPredict(run.registration!.targetId)}>去预测</Button>}{onOpenModel && <Button onClick={() => onOpenModel(run.registration!.targetId, run.registration!.modelVersionId)}>查看模型</Button>}</> : canRegister && <Button type="primary" loading={registering} onClick={() => void registerModel()}>注册模型</Button>}
          </Space></footer>
        </>}
    </section>}

    {activeStep === 6 && run?.status === 'SUCCEEDED' && <section className="modeling-workbench-panel">
      <ModelingDiagnosis run={run} />
      <footer className="workbench-step-footer"><Button onClick={() => navigateToStep(resultStep)}>返回验证结果</Button></footer>
    </section>}
  </main>
}
