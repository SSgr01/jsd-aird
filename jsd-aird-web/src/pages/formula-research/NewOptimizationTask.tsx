import { AdditionalTargets, ObjectiveWeight, type AdditionalTarget } from './AdditionalTargets'
import { Alert, Button, Descriptions, Input, InputNumber, Radio, Select } from 'antd'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ResearchSourceEntry } from '@/components/ai-rnd/ResearchSourceEntry'
import { WorkbenchSteps } from '@/components/ai-rnd/WorkbenchSteps'
import { SelectedDataIssues } from '@/components/ai-rnd/XYColumnPicker'
import { aiActionFeedback } from '@/services/ai-rnd/action-feedback'
import { optimizationApi, type BayesianRoundPolicy, type HistoryDataset, type HistoryDatasetColumn, type HistoryDatasetOption } from '@/services/ai-rnd/optimization-api'
import { optimizationMethodLabels, optimizationTaskApi, type ArrayTaskMethod, type Definition, type OptimizationDirection, type TaskMethod } from '@/services/ai-rnd/optimization-task-api'
import { generateUUID } from '@/utils/uuid'
import { BayesianBudgetFields } from './BayesianBudgetPanel'
import { hasNominalRange, NominalTargetFields, type NominalTargetValues } from './NominalTargetFields'
import { HistoricalSurrogateSettings, OptimizationMethodStep } from './OptimizationMethodStep'
import { OptimizationRecordPicker } from './OptimizationRecordPicker'
import { useSelectedDataset } from './useSelectedDataset'

const workflow = ['任务与数据', '因素与目标', '方法设计', '实验方案', '结果分析']
const directions: Record<OptimizationDirection, string> = { MAXIMIZE: '最大化', MINIMIZE: '最小化', MATCH: '接近目标值' }

export type BayesianSetupHandoff = {
  handoffId: string
  taskTitle?: string
  datasetIds: string[]
  selectedRowIdsByDataset?: Record<string, string[]>
  xColumns: string[]
  yColumn: string
  direction: OptimizationDirection
  additionalTargets?: AdditionalTarget[]
  targetWeight?: number
  nominalTarget: NominalTargetValues
  roundPolicy: BayesianRoundPolicy
  recommendationCount?: number
}

export function NewOptimizationTask({ base }: { base: string }) {
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [title, setTitle] = useState('')
  const [options, setOptions] = useState<HistoryDatasetOption[]>([])
  const [source, setSource] = useState<HistoryDataset>()
  const [selection, setSelection] = useState<Record<string, string[]>>({})
  const dataset = useSelectedDataset(source, selection)
  const hasData = Boolean(dataset?.rows.length && dataset.columns.length)
  const [manual, setManual] = useState(false)
  const [manualTarget, setManualTarget] = useState('')
  const [factorCodes, setFactorCodes] = useState<string[]>([])
  const [additionalTargets, setAdditionalTargets] = useState<AdditionalTarget[]>([])
  const [targetWeight, setTargetWeight] = useState(1)
  const [targetCode, setTargetCode] = useState('')
  const [direction, setDirection] = useState<OptimizationDirection>('MAXIMIZE')
  const [nominal, setNominal] = useState<NominalTargetValues>({})
  const [method, setMethod] = useState<TaskMethod>()
  const [arrayType, setArrayType] = useState<Definition['arrayType']>()
  const [roles, setRoles] = useState<Record<string, 'CONTROL' | 'NOISE'>>({})
  const [repetitions, setRepetitions] = useState(1)
  const [budget, setBudget] = useState<BayesianRoundPolicy>({ groupsPerRound: 4 })
  const [recommendationCount, setRecommendationCount] = useState(4)
  const [reading, setReading] = useState(false)
  const [previewBlocked, setPreviewBlocked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [sourceError, setSourceError] = useState('')
  const [creation, setCreation] = useState<{ id: string; title: string; method: ArrayTaskMethod }>()

  useEffect(() => {
    let active = true
    void optimizationApi.historyDatasets().then(result => {
      if (active) setOptions(result.items)
    }).catch(reason => {
      if (active) setSourceError(aiActionFeedback(reason, '实验数据表无法读取'))
    })
    return () => { active = false }
  }, [])

  const columns = dataset?.columns ?? []
  const target = manual ? (manualTarget.trim() ? { name: manualTarget.trim(), unit: '' } : undefined)
    : columns.find(column => column.code === targetCode)
  const factors: HistoryDatasetColumn[] = manual
    ? factorCodes.map(name => ({ code: name, name, kind: 'CATEGORICAL', filledCount: 0 }))
    : factorCodes.flatMap(code => columns.filter(column => column.code === code))
  const taguchi = method === 'TAGUCHI'
  const surrogate = method === 'HISTORICAL_SURROGATE'
  const usesHistory = method === 'BAYESIAN' || surrogate
  const array = arrayType ?? (factors.length > (taguchi ? 6 : 3) ? 'L9' : 'L4')
  const levels = array === 'L9' ? 3 : 2
  const capacity = array === 'L9' ? 4 : 3
  const groupCount = levels * levels
  const factorRole = (code: string, index: number) => roles[code] ?? (index === 0 || index > capacity ? 'NOISE' : 'CONTROL')
  const noiseCount = factors.filter((factor, index) => factorRole(factor.code, index) === 'NOISE').length
  const controlCount = factors.length - noiseCount
  const innerGroups = controlCount === 1 ? levels : groupCount
  const outerGroups = noiseCount === 1 ? levels : groupCount
  const ready = Boolean(factors.length && target && additionalTargets.every(g => g.direction !== 'MATCH' || hasNominalRange(g)) && (direction !== 'MATCH' || hasNominalRange(nominal)))
  const completeRows = manual || !dataset ? 0 : dataset.rows.filter(row => [...factorCodes, targetCode, ...additionalTargets.map(g => g.code)]
    .every(code => row.values[code] != null && row.values[code] !== '')).length
  const invalidMethod = usesHistory ? (!dataset || manual ? '请从已有记录、上传表格或手填表格中选择历史实测数据'
    : completeRows < 4 ? '至少需要 4 条因素和目标都完整的历史记录' : '')
      : taguchi && factors.length < 2 ? '田口设计至少需要 2 个因素'
        : taguchi && (!noiseCount || !controlCount || Math.max(noiseCount, controlCount) > capacity) ? '请检查控制因素和噪声因素的数量'
          : method === 'ORTHOGONAL' && factors.length > capacity ? `${array} 最多支持 ${capacity} 个因素` : ''

  function observed(code: string, numeric: boolean) {
    const values = [...new Set(dataset?.rows.flatMap(row => row.values[code] == null || row.values[code] === '' ? [] : [String(row.values[code])]))]
    return numeric ? values.sort((left, right) => Number(left) - Number(right)) : values
  }

  function useTableFields() {
    setManual(false)
    setFactorCodes([])
    setAdditionalTargets([])
    setTargetCode('')
    setRoles({})
    setArrayType(undefined)
    setError('')
    setSourceError('')
  }

  function chooseSource(next: HistoryDataset) {
    setSource(next)
    setSelection({ [next.id]: next.rows.map(row => row.id) })
    useTableFields()
  }

  function hasTaskTitle() {
    if (title.trim()) return true
    setStep(0)
    setError('请输入任务名称')
    return false
  }

  async function openMethod() {
    if (!target || !method || !ready || invalidMethod || saving) return
    if (!hasTaskTitle()) return
    const taskTitle = title.trim()
    setError('')
    if (method === 'BAYESIAN' || method === 'HISTORICAL_SURROGATE') {
      if (!dataset) return
      const setup: BayesianSetupHandoff = { handoffId: generateUUID(), taskTitle, datasetIds: [dataset.id],
        selectedRowIdsByDataset: selection,
        xColumns: factorCodes, yColumn: targetCode, direction, additionalTargets, targetWeight, nominalTarget: nominal, roundPolicy: budget,
        ...(surrogate ? { recommendationCount } : {}) }
      navigate(`${base}?${surrogate ? 'surrogate' : 'bayesian'}=new`, { replace: true, state: { setup } })
      return
    }
    const request = creation?.title === taskTitle && creation.method === method
      ? creation : { id: generateUUID(), title: taskTitle, method }
    const definition: Definition = {
      arrayType: array,
      factors: factors.map((factor, index) => {
        const values = observed(factor.code, factor.kind === 'NUMERIC')
        const suggested = values.length > levels && factor.kind === 'NUMERIC'
          ? Array.from({ length: levels }, (_, i) => values[Math.round(i * (values.length - 1) / (levels - 1))]!)
          : values.slice(0, levels)
        return { name: factor.name, unit: factor.unit ?? '',
          levels: Array.from({ length: levels }, (_, i) => suggested[i] ?? ''),
          ...(taguchi ? { role: factorRole(factor.code, index) } : {}) }
      }),
      target: { name: target.name, unit: target.unit ?? '', direction, weight: targetWeight, ...(direction === 'MATCH' ? nominal : {}) },
      additionalTargets: additionalTargets.flatMap(({ code, ...goal }) => {
        const column = columns.find(item => item.code === code)
        return column ? [{ ...goal, name: column.name, unit: column.unit ?? '' }] : []
      }),
      ...(taguchi ? { repetitions } : {}),
      ...(dataset && !manual ? { source: { datasetId: dataset.id, sourceVersion: dataset.sourceVersion, name: dataset.name, factorCodes, targetCode } } : {}),
    }
    setCreation(request)
    setSaving(true)
    try {
      const task = await optimizationTaskApi.create(request.id, taskTitle, method)
      await optimizationTaskApi.saveDefinition(task.id, task.revision, taskTitle, definition, false)
      const nextView = definition.factors.every(factor => factor.levels.every(level => level.trim())) ? 'preview' : 'factors'
      navigate(`${base}?task=${task.id}&view=${nextView}`, { replace: true })
    } catch (reason) {
      setError(aiActionFeedback(reason, '无法保存实验配置'))
    } finally {
      setSaving(false)
    }
  }

  return <main className="optimization-tasks">
    <header className="optimization-heading"><h1>新建优化任务</h1></header>
    <WorkbenchSteps current={step} label="优化流程" onChange={next => { if (next === 0 || hasTaskTitle()) setStep(next) }} steps={workflow.map((label, key) => ({
      key, label, disabled: reading || saving || key > 2 || (key > 0 && !manual && (!hasData || previewBlocked)) || (key === 2 && !ready),
    }))} />
    {error && <Alert type="error" showIcon message={error} />}
    <section hidden={step !== 0} className="optimization-sheet">
      <label className="optimization-input-label optimization-task-name-input">任务名称
        <Input value={title} maxLength={120} disabled={saving} aria-required="true"
          onChange={event => { setTitle(event.target.value); setError('') }} />
      </label>
      <div className="optimization-section-title"><h2>选择数据</h2>
        <Button disabled={reading || saving} onClick={() => {
          if (!hasTaskTitle()) return
          if (!manual) { setManual(true); setAdditionalTargets([]); setFactorCodes([]); setRoles({}); setArrayType(undefined) }
          setStep(1)
        }}>直接填写因素</Button>
      </div>
      <ResearchSourceEntry area="optimization" dataset={source} selectedCount={dataset?.rows.length} nextDisabled={!hasData}
        disabled={reading || saving} onSelect={chooseSource} onPreviewBlockedChange={setPreviewBlocked}
        notice={source && !dataset?.rows.length ? '请至少勾选一条实验记录' : undefined}
        preview={source && <OptimizationRecordPicker key={source.id} dataset={source} selection={selection}
          disabled={reading || saving} xColumns={factorCodes} yColumn={targetCode}
          onChange={ids => { if (manual) useTableFields(); setSelection(ids) }} />}
        onNext={() => {
          if (!hasTaskTitle()) return
          if (manual) useTableFields()
          setStep(1)
        }} existing={<>
          {sourceError && <Alert type="error" showIcon message={sourceError} />}
          <Select showSearch optionFilterProp="label" aria-label="选择已有数据表" placeholder="选择已有数据表"
            style={{ width: '100%', maxWidth: 460 }} value={dataset?.id} loading={reading} disabled={reading || saving}
            options={options.map(item => ({ value: item.id, label: item.name }))}
            onChange={(id: string) => {
              setReading(true)
              setSourceError('')
              void optimizationApi.historyDataset(id).then(chooseSource)
                .catch(reason => setSourceError(aiActionFeedback(reason, '来源表无法读取'))).finally(() => setReading(false))
            }} />
        </>} />
    </section>
    {step === 1 && <section className="optimization-sheet optimization-source-fields">
      <div className="optimization-section-title"><h2>因素与目标</h2></div>
      <label>可调整因素
        <Select mode={manual ? 'tags' : 'multiple'} aria-label="可调整因素" value={factorCodes}
          maxCount={manual ? 8 : undefined}
          onChange={codes => setFactorCodes(manual ? [...new Set(codes.map(code => code.trim()).filter(Boolean))] : codes)}
          options={columns.filter(column => column.code !== targetCode && !additionalTargets.some(g => g.code === column.code)).map(column => ({
            value: column.code, label: column.unit ? `${column.name}（${column.unit}）` : column.name,
          }))} />
      </label>
      <label>优化目标
        {manual ? <Input aria-label="优化目标" maxLength={60} value={manualTarget} onChange={event => setManualTarget(event.target.value)} />
          : <Select aria-label="优化目标" value={targetCode || undefined} onChange={setTargetCode}
          options={columns.filter(column => column.kind === 'NUMERIC' && !factorCodes.includes(column.code) && !additionalTargets.some(g => g.code === column.code))
            .map(column => ({ value: column.code, label: column.name }))} />}
      </label>
      <div className="optimization-input-label"><span>优化方向</span>
        <Radio.Group aria-label="优化方向" value={direction} onChange={event => setDirection(event.target.value as OptimizationDirection)}
          options={Object.entries(directions).map(([value, label]) => ({ value, label }))} />
      </div>
      {direction === 'MATCH' && <NominalTargetFields value={nominal} unit={target?.unit} onChange={setNominal} />}
      {additionalTargets.length > 0 && <ObjectiveWeight name={target?.name ?? '主目标'} value={targetWeight} onChange={setTargetWeight} />}
      {!manual && targetCode && <AdditionalTargets columns={columns} excluded={[...factorCodes, targetCode]}
        value={additionalTargets} onChange={setAdditionalTargets} />}
      {!manual && <SelectedDataIssues dataset={dataset} xColumns={[...factorCodes, ...additionalTargets.map(g => g.code)]} yColumn={targetCode} />}
      <div className="optimization-actions optimization-result-actions">
        <Button onClick={() => setStep(0)}>上一步</Button>
        <Button type="primary" disabled={!ready} onClick={() => setStep(2)}>下一步：方法设计</Button>
      </div>
    </section>}
    {step === 2 && <section>
      <div className="optimization-section-title"><h2>方法设计</h2></div>
      <OptimizationMethodStep value={method} onChange={next => { setMethod(next); setArrayType(undefined); setError('') }} disabled={saving} />
      <section className="optimization-method-card optimization-method-context" aria-labelledby="optimization-method-context-title">
        <h3 id="optimization-method-context-title">数据与目标</h3>
        <Descriptions column={1} size="small" items={[
        { key: 'title', label: '任务名称', children: title.trim() },
        { key: 'source', label: '数据来源', children: manual ? '直接填写因素' : `${dataset?.name ?? '—'} · ${dataset?.rows.length ?? 0} 行` },
        { key: 'factors', label: `可调整因素与观测范围（${factors.length}）`, children: <span className="optimization-factor-values">{factors.map(factor => {
          const values = observed(factor.code, factor.kind === 'NUMERIC')
          const range = factor.kind === 'NUMERIC' && values.length ? `${values[0]} 至 ${values.at(-1)} ${factor.unit ?? ''}` : `${values.length} 个水平`
          return <span key={factor.code}>{factor.name}{!manual && ` · ${range}`}</span>
        })}</span> },
        ...additionalTargets.map(g => ({ key: g.code, label: columns.find(c => c.code === g.code)?.name,
          children: directions[g.direction] + (g.direction === 'MATCH' ? ` ${g.targetValue} ± ${g.tolerance}` : '') })),
        { key: 'target', label: '优化目标', children: `${target?.name ?? '—'} · ${directions[direction]}${direction === 'MATCH' ? ` ${nominal.targetValue} ± ${nominal.tolerance}` : ''}` },
        ]} />
      </section>
      {method && <div className="optimization-method-details">
        <section className="optimization-method-card">
          {surrogate ? <HistoricalSurrogateSettings count={recommendationCount} onChange={setRecommendationCount} disabled={saving} />
            : method === 'BAYESIAN' ? <BayesianBudgetFields value={budget} disabled={saving} onChange={setBudget} /> : <>
            <h3>{taguchi ? '田口实验设置' : '正交实验设置'}</h3>
            <Radio.Group aria-label="因素水平数" value={array} disabled={saving}
              options={[{ value: 'L4', label: '2 水平' }, { value: 'L9', label: '3 水平' }]}
              onChange={event => setArrayType(event.target.value as Definition['arrayType'])} />
            {taguchi && <>
              <div className="optimization-method-roles">
                {factors.map((factor, index) => <label key={factor.code}>{factor.name}
                  <Select aria-label={`${factor.name}的角色`} value={factorRole(factor.code, index)} disabled={saving} options={[
                    { value: 'CONTROL', label: '控制因素' }, { value: 'NOISE', label: '噪声因素' },
                  ]} onChange={role => setRoles(current => ({ ...current, [factor.code]: role }))} />
                </label>)}
              </div>
              <label className="optimization-input-label">重复次数
                <InputNumber min={1} max={3} precision={0} value={repetitions} disabled={saving}
                  onChange={value => { if (value != null) setRepetitions(value) }} />
              </label>
            </>}
          </>}
        </section>
        <section className="optimization-method-card" aria-labelledby="optimization-method-summary-title">
          <h3 id="optimization-method-summary-title">本轮设计摘要</h3><Descriptions column={1} size="small" items={[
          { key: 'method', label: '方法', children: optimizationMethodLabels[method] },
          { key: 'rows', label: '可用历史记录', children: `${completeRows} 条` },
          { key: 'factors', label: '因素', children: `${factors.length} 个` },
          ...(surrogate ? [] : [{ key: 'config', label: taguchi ? '内表 / 外表' : method === 'ORTHOGONAL' ? '标准阵列' : '总实验预算',
            children: taguchi ? `L${innerGroups} / L${outerGroups}` : method === 'ORTHOGONAL' ? array : budget.totalGroups ?? '不限' }]),
          { key: 'groups', label: surrogate ? '最多推荐' : '本轮预计', children: invalidMethod ? '—' : `${surrogate ? recommendationCount : taguchi ? innerGroups * outerGroups * repetitions : method === 'ORTHOGONAL' ? (factors.length === 1 ? levels : groupCount) : Math.min(budget.groupsPerRound, budget.totalGroups ?? budget.groupsPerRound)} 组` },
        ]} /></section>
      </div>}
      {invalidMethod && <Alert type="warning" showIcon message={invalidMethod} />}
      <div className="optimization-actions optimization-result-actions">
        <Button disabled={saving} onClick={() => setStep(1)}>上一步</Button>
        <Button type="primary" loading={saving} disabled={!method || Boolean(invalidMethod)} onClick={() => void openMethod()}>保存并继续</Button>
      </div>
    </section>}
  </main>
}
