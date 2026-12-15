import { BookOutlined, DownloadOutlined, MinusCircleOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import { formatAnalysisNumber as format } from '@/utils/format-analysis-number'
import { Alert, App, Button, Descriptions, Form, Input, InputNumber, Modal, Radio, Select, Space, Spin, Table } from 'antd'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePermission } from '@/components/auth/usePermission'
import { aiActionFeedback } from '@/services/ai-rnd/action-feedback'
import { optimizationTaskApi, type Definition, type MatrixRow, type Observation, type OrthogonalTask } from '@/services/ai-rnd/optimization-task-api'
import { dataApi, type DataTemplateOption } from '@/services/data/data-api'
import { listCategories } from '@/services/experiments/experiment-api'
import { OptimizationTaskStatus } from './OptimizationTaskStatus'
import { OrthogonalTaskHistory } from './OrthogonalTaskHistory'
import { OptimizationResearchBasis } from './OptimizationResearchBasis'
import { TaguchiAnalysis } from './TaguchiAnalysis'
import { DesignObjectiveAnalysis } from './DesignObjectiveAnalysis'
import { OptimizationReportDownload } from './OptimizationReportDownload'
import { designReport, reportFile } from './optimization-report'
import { DesignSourcePicker } from './DesignSourcePicker'
import { WorkbenchSteps } from '@/components/ai-rnd/WorkbenchSteps'
import { OptimizationMethodStep } from './OptimizationMethodStep'
import { hasNominalRange, NominalTargetFields } from './NominalTargetFields'

type DraftOptions = { categoryId: string; templateVersionId: string; plannedDate: string }
type ConditionEdit = { row: MatrixRow; settings: string[]; deviation: string }
const arraySizes = { L4: { levels: 2, factors: 3, runs: 4 }, L9: { levels: 3, factors: 4, runs: 9 } }
const blankObservation = (number: number): Observation => ({ number, value: null, deviation: '', note: '' })
const withUnit = (name: string, unit: string) => unit ? `${name}（${unit}）` : name

function factorColumns(definition: Definition) {
  return definition.factors.map((factor, index) => ({
    title: <>{withUnit(factor.name.trim(), factor.unit.trim())}{factor.role && <small className="optimization-factor-role">
      {factor.role === 'CONTROL' ? '控制因素' : '噪声因素'}
    </small>}</>, key: `factor-${index}`, width: 134,
    render: (_value: unknown, row: MatrixRow) => row.settings[index],
  }))
}

export function OrthogonalOptimizationTask({ id, initialView }: { id: string; initialView?: 'analysis' | 'factors' | 'preview' | 'evidence' }) {
  const canCreateExperiment = usePermission('eln.create.create')
  const { message, modal } = App.useApp()
  const [form] = Form.useForm<DraftOptions>()
  const [task, setTask] = useState<OrthogonalTask>()
  const [title, setTitle] = useState('')
  const [definition, setDefinition] = useState<Definition>()
  const [observations, setObservations] = useState<Record<number, Observation>>({})
  const [dirty, setDirty] = useState(false)
  const [preview, setPreview] = useState<MatrixRow[]>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [draftOpen, setDraftOpen] = useState(false)
  const [draftError, setDraftError] = useState('')
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([])
  const [templates, setTemplates] = useState<DataTemplateOption[]>([])
  const [conditionEdit, setConditionEdit] = useState<ConditionEdit>()
  const [view, setView] = useState<string>()
  const [basisOpen, setBasisOpen] = useState(initialView === 'evidence')

  useEffect(() => {
    if (initialView === 'evidence') setBasisOpen(true)
  }, [initialView])

  function applyTask(current: OrthogonalTask) {
    setTask(current)
    setTitle(current.title)
    setDefinition(current.definition)
    setObservations(Object.fromEntries(current.observations.map(entry => [entry.number, entry])))
    setDirty(false)
  }

  useEffect(() => {
    const controller = new AbortController()
    void optimizationTaskApi.get(id, controller.signal).then(async current => {
      if (controller.signal.aborted) return
      applyTask(current)
      setError('')
      setPreview(undefined)
      if (initialView === 'preview' && current.status === 'DRAFT') {
        setBusy('preview')
        try {
          const matrix = await optimizationTaskApi.preview(current.definition)
          if (!controller.signal.aborted) { setPreview(matrix); setView('plan') }
        } catch (reason) {
          if (!controller.signal.aborted) setError(aiActionFeedback(reason, '无法预览排组，请检查因素水平'))
        } finally {
          if (!controller.signal.aborted) setBusy('')
        }
      }
    }).catch(reason => {
      if (!controller.signal.aborted) setError(aiActionFeedback(reason, '优化任务加载失败'))
    })
    return () => controller.abort()
  }, [id, initialView, reload])

  async function run(action: string, operation: () => Promise<void>) {
    setBusy(action)
    setError('')
    try { await operation() }
    catch (reason) { setError(aiActionFeedback(reason, '操作未完成')) }
    finally { setBusy('') }
  }

  if (!task || !definition) return <main className="optimization-tasks optimization-loading">
    {error ? <Alert type="error" showIcon message={error} action={<Button onClick={() => setReload(value => value + 1)}>重试</Button>} />
      : <Spin aria-label="加载优化任务" />}
  </main>

  const draft = task.status === 'DRAFT'
  const taguchi = task.method === 'TAGUCHI'
  const methodName = taguchi ? '田口稳健设计' : '正交实验'
  const editable = !task.archived && task.status !== 'COMPLETED'
  const activeView = view ?? (draft
    ? (initialView === 'factors' || initialView === 'preview' ? 'factors' : 'source')
    : initialView === 'analysis' || task.status === 'COMPLETED' ? 'analysis' : 'plan')
  const definitionEditable = draft && editable && !busy
  const limits = arraySizes[definition.arrayType]
  const controlCount = definition.factors.filter(factor => factor.role === 'CONTROL').length
  const noiseCount = definition.factors.length - controlCount
  const innerCount = controlCount === 1 ? limits.levels : limits.runs
  const outerCount = noiseCount === 1 ? limits.levels : limits.runs
  const planned = taguchi ? innerCount * outerCount * (definition.repetitions ?? 1)
    : definition.factors.length === 1 ? limits.levels : limits.runs
  const hasValidRoles = !taguchi || (controlCount > 0 && noiseCount > 0 && controlCount <= limits.factors && noiseCount <= limits.factors)
  const targets = [definition.target, ...(definition.additionalTargets ?? [])]
  const hasValidTarget = targets.every(goal => goal.direction !== 'MATCH' || hasNominalRange(goal))
  const completeGroups = task.multiObjective?.experiments.length ?? task.analysis.measured
  const target = withUnit(definition.target.name, definition.target.unit)
  const factors = factorColumns(definition)
  const columns = [{ title: '组号', dataIndex: 'number', width: 68, align: 'center' as const, fixed: 'left' as const },
    ...(taguchi ? [{ title: '内表 / 外表 / 重复', width: 150, render: (_: unknown, row: MatrixRow) =>
      [row.controlCombination, row.noiseCombination, row.repetition].join(' / ') }] : []), ...factors]

  function editDefinition(next: Definition) {
    setDefinition(next)
    setPreview(undefined)
    setDirty(true)
  }

  function changeArray(arrayType: Definition['arrayType']) {
    if (!definition || arrayType === definition.arrayType) return
    const size = arraySizes[arrayType]
    if (taguchi ? Math.max(controlCount, noiseCount) > size.factors : definition.factors.length > size.factors) {
      void message.warning(taguchi ? `${arrayType} 的内表和外表各支持最多 ${size.factors} 个因素。`
        : `${arrayType} 最多支持 ${size.factors} 个因素，请先移除一个因素。`)
      return
    }
    editDefinition({ ...definition, arrayType, factors: definition.factors.map(factor => ({
      ...factor, levels: Array.from({ length: size.levels }, (_, index) => factor.levels[index] ?? ''),
    })) })
  }

  const arrayControl = <Radio.Group aria-label="正交表" value={definition.arrayType} disabled={!definitionEditable}
    onChange={event => changeArray(event.target.value as Definition['arrayType'])}
    options={[{ label: 'L4 · 2 水平', value: 'L4' }, { label: 'L9 · 3 水平', value: 'L9' }]} />
  const repeatControl = <InputNumber value={definition.repetitions} min={1} max={3} precision={0} disabled={!definitionEditable}
    onChange={repetitions => { if (repetitions !== null) editDefinition({ ...definition, repetitions }) }} />

  function updateObservation(number: number, fields: Partial<Observation>) {
    setObservations(value => ({ ...value, [number]: { ...(value[number] ?? blankObservation(number)), ...fields } }))
    setDirty(true)
  }

  function changeState(action: 'COMPLETE' | 'ARCHIVE' | 'RESTORE') {
    if (!task) return
    return run(action, async () => applyTask(await optimizationTaskApi.changeState(id, task.revision, action)))
  }

  function saveObservations() {
    if (!task) return
    const pending = Object.values(observations)
    const missing = task.matrix.filter(row => {
      const current = observations[row.number]
      const saved = task.observations.find(entry => entry.number === row.number)
      return current && (current.value != null || Object.values(current.additionalValues ?? {}).some(value => value != null))
        && !current.actualSettings && !current.deviation.trim()
        && (current.value !== saved?.value || current.additionalValues !== saved?.additionalValues)
    })
    const save = (entries: Observation[]) => run('observations', async () => {
      applyTask(await optimizationTaskApi.saveObservations(id, task.revision, entries))
      void message.success('实测结果已保存')
    })
    if (!missing.length) { void save(pending); return }
    modal.confirm({
      title: '确认实际执行条件',
      content: missing.length > 12 ? `有 ${missing.length} 组尚未登记实际条件。确认后按原排组保存这些组的执行条件。`
        : `第 ${missing.map(row => row.number).join('、')} 组尚未登记实际条件。确认后按原排组保存这些组的执行条件。`,
      okText: '按原排组保存', cancelText: '返回填写',
      onOk: () => save(pending.map(entry => {
        const row = missing.find(item => item.number === entry.number)
        return row ? { ...entry, actualSettings: row.settings } : entry
      })),
    })
  }

  function exportPlan() {
    if (!task) return
    const cell = (value: string | number) => {
      const text = String(value)
      const safe = /^[\s\uFEFF]*[=+@-]/.test(text) && !/^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(text) ? "'" + text : text
      return '"' + safe.replaceAll('"', '""') + '"'
    }
    const headings = task.definition.factors.map(factor => withUnit(factor.name, factor.unit))
    const rows = [
      ['组号', ...(taguchi ? ['控制组合', '噪声组合', '重复编号'] : []), ...headings.map(name => `计划 · ${name}`),
        ...headings.map(name => `实际 · ${name}`), ...targets.map(goal => withUnit(goal.name, goal.unit)), '偏差原因', '备注'],
      ...task.matrix.map(row => {
        const actual = task.observations.find(entry => entry.number === row.number)
        return [row.number, ...(taguchi ? [row.controlCombination ?? '', row.noiseCombination ?? '', row.repetition ?? ''] : []),
          ...row.settings, ...row.settings.map((_, index) => actual?.actualSettings?.[index] ?? ''),
          actual?.value ?? '', ...(task.definition.additionalTargets ?? []).map(goal => actual?.additionalValues?.[goal.name] ?? ''),
          actual?.deviation ?? '', actual?.note ?? '']
      }),
    ]
    const url = URL.createObjectURL(new Blob(['\uFEFF', rows.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${task.title}-${task.definition.arrayType}.csv`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function openDraft() {
    setDraftError('')
    await run('draft-options', async () => {
      const [availableCategories, availableTemplates] = await Promise.all([listCategories(), dataApi.listTemplates()])
      setCategories(availableCategories)
      setTemplates(availableTemplates)
      form.resetFields()
      setDraftOpen(true)
    })
  }

  async function createDraft(options: DraftOptions) {
    if (!task) return
    setBusy('create-draft')
    setDraftError('')
    try {
      applyTask(await optimizationTaskApi.createDraft(id, task.revision, options))
      setDraftOpen(false)
      void message.success('实验草稿已生成')
    } catch (reason) {
      setDraftError(aiActionFeedback(reason, '实验草稿生成失败'))
    } finally {
      setBusy('')
    }
  }

  return <main className="optimization-tasks">
    <header className="optimization-heading">
      <div className="optimization-title">
        <h1>{task.title}</h1>
        <OptimizationTaskStatus status={task.status} archived={task.archived} />
        <span className="optimization-task-meta">{methodName}</span>
      </div>
      <div className="optimization-actions">
        <Button type="text" icon={<BookOutlined />} onClick={() => setBasisOpen(true)}>文献依据</Button>
        <Button type="text" onClick={() => setView(activeView === 'history' ? undefined : 'history')}>{activeView === 'history' ? '返回流程' : '变更记录'}</Button>
        {task.archived ? <Button disabled={Boolean(busy)} onClick={() => { void changeState('RESTORE') }}>恢复任务</Button>
          : <Button disabled={Boolean(busy) || dirty} onClick={() => { void changeState('ARCHIVE') }}>归档任务</Button>}
      </div>
    </header>
    {basisOpen && <OptimizationResearchBasis taskId={id} onClose={() => setBasisOpen(false)} />}
    {error && <Alert className="optimization-error" type="error" showIcon message={error}
      action={<Button size="small" icon={<ReloadOutlined />} disabled={Boolean(busy)} onClick={() => {
        if (dirty) modal.confirm({ title: '重新加载任务？', content: '未保存的修改将丢失。', okText: '重新加载', cancelText: '取消', onOk: () => setReload(value => value + 1) })
        else setReload(value => value + 1)
      }}>重新加载</Button>} />}
    <WorkbenchSteps label="优化流程" current={activeView} onChange={setView} steps={[
      { key: 'source', label: '任务与数据', disabled: Boolean(busy) },
      { key: 'factors', label: '因素与目标', disabled: Boolean(busy) },
      { key: 'method', label: '方法设计', disabled: Boolean(busy) },
      { key: 'plan', label: '实验方案', disabled: Boolean(busy) || draft && !preview },
      { key: 'analysis', label: '结果分析', disabled: Boolean(busy) || draft },
    ]} />
    {draft && <div hidden={activeView !== 'source'}>
      <DesignSourcePicker definition={definition} disabled={!definitionEditable}
        onApply={next => { editDefinition(next); setView('factors') }}
        onManual={() => {
          if (definition.source) editDefinition({ ...definition, source: undefined })
          setView('factors')
        }} />
    </div>}
    {activeView === 'history' ? <OrthogonalTaskHistory key={task.revision} id={id} factors={task.definition.factors} />
      : activeView === 'analysis' ? <>
        <OptimizationReportDownload build={() => reportFile(task.title, designReport(task))} />
        {task.multiObjective ? <DesignObjectiveAnalysis task={task} />
          : taguchi ? <TaguchiAnalysis task={task} /> : <OrthogonalAnalysis task={task} />}
      </>
      : activeView === 'method' ? <section>
        <div className="optimization-section-title"><h2>方法设计</h2></div>
        <OptimizationMethodStep value={task.method} disabled />
        <section className="optimization-method-card optimization-method-context" aria-labelledby="optimization-task-context-title">
          <h3 id="optimization-task-context-title">数据与目标</h3>
          <Descriptions column={1} size="small" items={[
            { key: 'source', label: '数据来源', children: definition.source?.name ?? '直接填写因素' },
            { key: 'factors', label: '因素', children: definition.factors.map(factor => factor.name.trim()).filter(Boolean).join('、') || '—' },
            { key: 'target', label: '优化目标', children: definition.target.name.trim() ? target : '—' },
          ]} />
        </section>
        <div className="optimization-method-details">
          <section className="optimization-method-card">
            <h3>{taguchi ? '田口实验设置' : '正交实验设置'}</h3>
            {arrayControl}
            {taguchi && <label className="optimization-input-label">每个内外表组合重复次数{repeatControl}</label>}
          </section>
          <section className="optimization-method-card" aria-labelledby="optimization-task-method-summary-title">
            <h3 id="optimization-task-method-summary-title">本轮设计摘要</h3>
            <Descriptions column={1} size="small" items={[
              { key: 'method', label: '方法', children: methodName },
              { key: 'array', label: '标准阵列', children: definition.arrayType },
              ...(taguchi ? [{ key: 'repeat', label: '重复次数', children: definition.repetitions }] : []),
              { key: 'runs', label: draft ? '预计组数' : '实验组数', children: draft && !hasValidRoles ? '—' : `${draft ? planned : task.matrix.length} 组` },
            ]} />
          </section>
        </div>
      </section>
      : activeView === 'source' ? (!draft && <section className="optimization-sheet">
        <div className="optimization-section-title"><h2>数据来源</h2></div>
        <Descriptions column={1} items={[
          { key: 'source', label: '来源', children: definition.source?.name || '手动填写因素' },
          ...(definition.source?.sourceVersion ? [{ key: 'version', label: '来源版本', children: definition.source.sourceVersion }] : []),
        ]} />
      </section>)
      : activeView === 'factors' ? <div className="optimization-design">
      <section className="optimization-sheet">
        <div className="optimization-section-title"><h2>因素与水平</h2>
          {arrayControl}
        </div>
        <div className="optimization-factor-scroll">
          <table className={`optimization-factor-table${taguchi ? ' optimization-taguchi-factors' : ''}`}>
            <thead><tr><th scope="col">因素名称</th><th scope="col">单位</th>
              {taguchi && <th scope="col">因素角色</th>}
              {Array.from({ length: limits.levels }, (_, index) => <th scope="col" key={index}>水平 {index + 1}</th>)}
              <th scope="col" aria-label="操作" /></tr></thead>
            <tbody>{definition.factors.map((factor, index) => {
              const changeFactor = (patch: Partial<Definition['factors'][number]>) => editDefinition({
                ...definition, factors: definition.factors.map((existing, position) => position === index ? { ...existing, ...patch } : existing),
              })
              const disabled = !definitionEditable
              return <tr key={index}>
                <td><Input aria-label={`因素 ${index + 1} 名称`} value={factor.name} disabled={disabled} maxLength={60} onChange={event => changeFactor({ name: event.target.value })} /></td>
                <td><Input aria-label={`因素 ${index + 1} 单位`} value={factor.unit} disabled={disabled} maxLength={24} onChange={event => changeFactor({ unit: event.target.value })} /></td>
                {taguchi && <td><Select aria-label={`因素 ${index + 1} 角色`} value={factor.role} disabled={disabled}
                  options={[
                    { value: 'CONTROL', label: '控制因素', disabled: factor.role !== 'CONTROL' && controlCount >= limits.factors },
                    { value: 'NOISE', label: '噪声因素', disabled: factor.role !== 'NOISE' && noiseCount >= limits.factors },
                  ]} onChange={role => changeFactor({ role })} /></td>}
                {factor.levels.map((level, levelIndex) => <td key={levelIndex}>
                  <Input aria-label={`因素 ${index + 1} 水平 ${levelIndex + 1}`} value={level} disabled={disabled} maxLength={60}
                    onChange={event => changeFactor({ levels: factor.levels.map((item, position) => position === levelIndex ? event.target.value : item) })} />
                </td>)}
                <td><Button type="text" icon={<MinusCircleOutlined />} aria-label={`移除因素 ${index + 1}`}
                  disabled={disabled || definition.factors.length <= (taguchi ? 2 : 1)}
                  onClick={() => editDefinition({ ...definition, factors: definition.factors.filter((_, position) => position !== index) })} /></td>
              </tr>
            })}</tbody>
          </table>
        </div>
        {draft && <Button icon={<PlusOutlined />} disabled={!definitionEditable || definition.factors.length >= limits.factors * (taguchi ? 2 : 1)}
          onClick={() => editDefinition({ ...definition, factors: [...definition.factors, {
            name: '', unit: '', levels: Array<string>(limits.levels).fill(''),
            ...(taguchi ? { role: controlCount >= limits.factors ? 'NOISE' : noiseCount === 0 ? 'NOISE' : 'CONTROL' } : {}),
          }] })}>添加因素</Button>}
      </section>
      <section className="optimization-sheet optimization-target">
        <div className="optimization-section-title"><h2>优化目标</h2></div>
        {draft && <label>任务名称<Input value={title} disabled={!definitionEditable} maxLength={120}
          onChange={event => { setTitle(event.target.value); setPreview(undefined); setDirty(true) }} /></label>}
        <label>目标名称<Input value={definition.target.name} disabled={!definitionEditable} maxLength={60}
          onChange={event => editDefinition({ ...definition, target: { ...definition.target, name: event.target.value } })} /></label>
        <label>目标单位<Input value={definition.target.unit} disabled={!definitionEditable} maxLength={24}
          onChange={event => editDefinition({ ...definition, target: { ...definition.target, unit: event.target.value } })} /></label>
        {taguchi && <label>每个内外表组合重复次数{repeatControl}</label>}
        <div className="optimization-input-label"><span>优化方向</span>
          <Radio.Group aria-label="优化方向" value={definition.target.direction} disabled={!definitionEditable}
            onChange={event => editDefinition({ ...definition, target: { ...definition.target,
              direction: event.target.value as Definition['target']['direction'] } })}
            options={[{ value: 'MAXIMIZE', label: '最大化' }, { value: 'MINIMIZE', label: '最小化' },
              { value: 'MATCH', label: '接近目标值' }]} />
        </div>
        {definition.target.direction === 'MATCH' && <NominalTargetFields value={definition.target} unit={definition.target.unit}
          disabled={!definitionEditable}
          onChange={values => editDefinition({ ...definition, target: { ...definition.target, ...values } })} />}
        <label>目标权重<InputNumber min={0.000001} max={1000} value={definition.target.weight ?? 1} disabled={!definitionEditable}
          onChange={weight => editDefinition({ ...definition, target: { ...definition.target, weight: weight ?? 1 } })} /></label>
        {(definition.additionalTargets ?? []).map((goal, index) => {
          const change = (value: Partial<typeof goal>) => editDefinition({ ...definition,
            additionalTargets: (definition.additionalTargets ?? []).map((item, i) => i === index ? { ...item, ...value } : item),
          })
          return <fieldset key={index} disabled={!definitionEditable}>
            <legend>目标 {index + 2}</legend>
            <Space wrap>
              <label>名称<Input disabled={!definitionEditable} value={goal.name} maxLength={60} onChange={event => change({ name: event.target.value })} /></label>
              <label>单位<Input disabled={!definitionEditable} value={goal.unit} maxLength={24} onChange={event => change({ unit: event.target.value })} /></label>
              <label>方向<Select disabled={!definitionEditable} value={goal.direction} onChange={direction => change({ direction })}
                options={[{ value: 'MAXIMIZE', label: '最大化' }, { value: 'MINIMIZE', label: '最小化' }, { value: 'MATCH', label: '接近目标值' }]} /></label>
              <label>权重<InputNumber disabled={!definitionEditable} min={0.000001} max={1000} value={goal.weight ?? 1} onChange={weight => change({ weight: weight ?? 1 })} /></label>
              {definitionEditable && <Button onClick={() => editDefinition({ ...definition,
                additionalTargets: (definition.additionalTargets ?? []).filter((_, i) => i !== index),
              })}>移除目标</Button>}
            </Space>
            {goal.direction === 'MATCH' && <NominalTargetFields value={goal} unit={goal.unit} disabled={!definitionEditable} onChange={change} />}
          </fieldset>
        })}
        {definitionEditable && targets.length < 16 && <Button onClick={() => editDefinition({ ...definition,
          additionalTargets: [...(definition.additionalTargets ?? []), { name: '', unit: '', direction: 'MAXIMIZE', weight: 1 }],
        })}>添加目标</Button>}
      </section>
      {draft && <div className="optimization-actions optimization-design-actions">
        <span>{hasValidRoles ? (taguchi
          ? `内表 ${innerCount} × 外表 ${outerCount} × 重复 ${definition.repetitions} = ${planned} 组`
          : `${definition.arrayType} · ${planned} 组实验`) : '控制因素和噪声因素各至少需要 1 个'}</span>
        <Button disabled={!editable || !dirty || !hasValidRoles || !hasValidTarget || Boolean(busy)} loading={busy === 'definition'} onClick={() => void run('definition', async () => {
          applyTask(await optimizationTaskApi.saveDefinition(id, task.revision, title, definition, false))
          void message.success('草稿已保存')
        })}>保存草稿</Button>
        <Button type="primary" disabled={!editable || !hasValidRoles || !hasValidTarget || Boolean(busy)} loading={busy === 'preview'} onClick={() => void run('preview', async () => {
          if (!title.trim()) throw new Error('请输入任务名称')
          setPreview(await optimizationTaskApi.preview(definition))
          setView('plan')
        })}>预览排组</Button>
      </div>}
    </div> : draft ? <section className="optimization-sheet">
      <div className="optimization-section-title"><div><h2>排组预览</h2>
        <span>{definition.arrayType} · {preview?.length ?? 0} 组实验</span></div></div>
      <Table<MatrixRow> rowKey="number" columns={columns} dataSource={preview ?? []}
        size="small" scroll={{ x: 'max-content' }} pagination={taguchi && (preview?.length ?? 0) > 12 ? { pageSize: 12 } : false} />
      <div className="optimization-actions optimization-result-actions">
        <Button disabled={Boolean(busy)} onClick={() => setView('factors')}>返回因素与目标</Button>
        <Button type="primary" disabled={!definitionEditable || !preview} loading={busy === 'generate'}
          onClick={() => void run('generate', async () => {
            applyTask(await optimizationTaskApi.saveDefinition(id, task.revision, title, definition, true))
            setPreview(undefined)
          })}>生成实验方案</Button>
      </div>
    </section> :
      <section className="optimization-sheet">
        <div className="optimization-section-title">
          <div><h2>原始排组</h2><span>{definition.arrayType} · {task.matrix.length} 组 · 已录齐 {completeGroups} 组</span></div>
          <div className="optimization-actions">
            <Button icon={<DownloadOutlined />} onClick={exportPlan}>导出方案</Button>
            {task.experimentId ? <Link to={`/experiments/${task.experimentId}`}
              state={{ returnTo: `/assistant/experiment-optimization?task=${id}` }}>查看实验草稿</Link>
              : canCreateExperiment && editable && <Button loading={busy === 'draft-options'} disabled={Boolean(busy) || dirty} onClick={() => void openDraft()}>生成实验草稿</Button>}
          </div>
        </div>
        <Table<MatrixRow> rowKey="number" columns={[
          ...columns,
          { title: '实际执行条件', width: 208, render: (_, row) => {
            const saved = observations[row.number]
            const description = saved?.actualSettings?.join(' / ') ?? '未登记'
            return <Button type="link" className="optimization-condition-link"
              aria-label={`第 ${row.number} 组实际执行条件`} disabled={Boolean(busy)} onClick={() =>
                setConditionEdit({ row, settings: saved?.actualSettings ?? (editable ? row.settings : row.settings.map(() => '')),
                  deviation: saved?.deviation ?? '' })}>
              {description}
            </Button>
          } },
          { title: `${target}实测值`, width: 148, render: (_, row) => <InputNumber
            aria-label={`第 ${row.number} 组实测值`} disabled={!editable || Boolean(busy)} value={observations[row.number]?.value ?? null}
            onChange={value => updateObservation(row.number, { value })} /> },
          ...(definition.additionalTargets ?? []).map(goal => ({
            title: withUnit(goal.name, goal.unit) + '实测值', width: 148,
            render: (_: unknown, row: MatrixRow) => <InputNumber aria-label={`第 ${row.number} 组 ${goal.name} 实测值`}
              disabled={!editable || Boolean(busy)} value={observations[row.number]?.additionalValues?.[goal.name] ?? null}
              onChange={value => updateObservation(row.number, { additionalValues: { ...observations[row.number]?.additionalValues, [goal.name]: value } })} />,
          })),
          { title: '偏差原因', width: 180, render: (_, row) =>
            <span className="optimization-wrap">{observations[row.number]?.deviation || '—'}</span> },
          { title: '备注', width: 160, render: (_, row) => <Input value={observations[row.number]?.note ?? ''}
            aria-label={`第 ${row.number} 组备注`} disabled={!editable || Boolean(busy)} maxLength={500}
            onChange={event => updateObservation(row.number, { note: event.target.value })} /> },
        ]} dataSource={task.matrix} size="small" scroll={{ x: 'max-content' }} pagination={taguchi && task.matrix.length > 12 ? { pageSize: 12 } : false} />
        {editable && <div className="optimization-actions optimization-result-actions">
          <Button disabled={Boolean(busy) || dirty || completeGroups !== task.matrix.length}
            onClick={() => { modal.confirm({ title: `结束${methodName}任务？`, content: '结束后实测记录将锁定。',
              okText: '结束任务', cancelText: '取消', onOk: () => changeState('COMPLETE') }) }}>结束任务</Button>
          <Button type="primary" disabled={!dirty || Boolean(busy)} loading={busy === 'observations'} onClick={saveObservations}>保存实测结果</Button>
        </div>}
      </section>}
    <Modal title={conditionEdit ? `第 ${conditionEdit.row.number} 组实际执行条件` : '实际执行条件'}
      open={Boolean(conditionEdit)} cancelText={editable ? '取消' : '关闭'} okText="确认条件"
      okButtonProps={{ disabled: !conditionEdit?.settings.every(value => value.trim())
        || Boolean(conditionEdit && conditionEdit.settings.some((value, index) => value.trim() !== conditionEdit.row.settings[index])
          && !conditionEdit.deviation.trim()), style: editable ? undefined : { display: 'none' } }}
      onCancel={() => setConditionEdit(undefined)} onOk={() => {
        if (!conditionEdit) return
        updateObservation(conditionEdit.row.number, { actualSettings: conditionEdit.settings, deviation: conditionEdit.deviation })
        setConditionEdit(undefined)
      }}>
      {conditionEdit && <div className="optimization-conditions">
        {definition.factors.map((factor, index) => <label key={index}>
          <span>{withUnit(factor.name, factor.unit)} <small>计划 {conditionEdit.row.settings[index]}</small></span>
          <Input value={conditionEdit.settings[index]} readOnly={!editable} maxLength={60}
            onChange={event => setConditionEdit({ ...conditionEdit,
              settings: conditionEdit.settings.map((value, position) => position === index ? event.target.value : value) })} />
        </label>)}
        <label>偏差原因<Input.TextArea value={conditionEdit.deviation} readOnly={!editable} maxLength={500}
          onChange={event => setConditionEdit({ ...conditionEdit, deviation: event.target.value })} /></label>
        {editable && <Button onClick={() => setConditionEdit({ ...conditionEdit, settings: conditionEdit.row.settings, deviation: '' })}>按原排组执行</Button>}
      </div>}
    </Modal>
    <Modal title="生成实验草稿" open={draftOpen} okText="生成草稿" cancelText="取消" confirmLoading={busy === 'create-draft'}
      onCancel={() => { if (!busy) setDraftOpen(false) }} onOk={() => form.submit()}>
      {draftError && <Alert type="error" showIcon message={draftError} />}
      <Form form={form} layout="vertical" onFinish={(options) => { void createDraft(options) }}>
        <Form.Item name="categoryId" label="实验分类" rules={[{ required: true, message: '请选择实验分类' }]}>
          <Select options={categories.map(category => ({ value: category.id, label: category.name }))} />
        </Form.Item>
        <Form.Item name="templateVersionId" label="实验模板" rules={[{ required: true, message: '请选择实验模板' }]}>
          <Select options={templates.map(template => ({ value: template.versionId, label: `${template.name} · V${template.versionNo}` }))} />
        </Form.Item>
        <Form.Item name="plannedDate" label="计划日期" rules={[{ required: true, message: '请选择计划日期' }]}>
          <Input type="date" />
        </Form.Item>
      </Form>
    </Modal>
  </main>
}

function OrthogonalAnalysis({ task }: { task: OrthogonalTask }) {
  const { analysis, definition } = task
  const scale = Math.max(0, ...analysis.effects.flatMap(effect => effect.levels.map(level => Math.abs(level.mean - (analysis.mean ?? 0)))))
  const priorities = analysis.priorityFactors ?? []
  const strongest = analysis.effects[0]
  return <section className="optimization-sheet">
    <div className="optimization-section-title"><h2>结果分析</h2></div>
    {priorities.length > 0 && strongest && <div className="optimization-priority">
      <strong>优先研究 {priorities.join('、')}</strong>
      <span>水平间实测均值极差最大，为 {format(strongest.range)}{definition.target.unit ? ` ${definition.target.unit}` : ''}。</span>
    </div>}
    {analysis.effects.length > 0 && priorities.length === 0 && <p className="optimization-muted">各因素的水平间均值相同。</p>}
    <h3>各水平实测均值与主效应</h3>
    {analysis.effects.length === 0 ? <p className="optimization-muted">
      原排组中 {analysis.comparable} / {task.matrix.length} 组有符合执行条件的读数，主效应分析需要完整的正交排组。
    </p>
      : <div className="optimization-effects">
        {analysis.effects.map(effect => <div className="optimization-effect" key={effect.name}>
          <div className="optimization-effect-title"><strong>{withUnit(effect.name, effect.unit)}</strong><span>极差 {format(effect.range)}</span></div>
          {effect.levels.map(level => {
            const delta = level.mean - (analysis.mean ?? 0)
            const half = scale > 0 ? Math.abs(delta) / scale * 50 : 0
            return <div className="optimization-level" key={level.level}>
              <span>{level.level}</span>
              <div className="optimization-effect-track" aria-hidden="true">
                <i style={{ left: `${delta < 0 ? 50 - half : 50}%`, width: `${half}%` }} />
              </div>
              <span>{format(level.mean)} · {level.count} 组</span>
            </div>
          })}
        </div>)}
        <p className="optimization-muted">中线为总体均值，各因素使用相同刻度。极差用于排序，统计显著性和因素交互作用需要另行判断。</p>
      </div>}
    <Descriptions className="optimization-summary" size="small" column={{ xs: 1, sm: 2, md: 3 }}
      items={[
        { key: 'best', label: definition.target.direction === 'MATCH' ? '最接近目标的实测值'
          : definition.target.direction === 'MAXIMIZE' ? '最高实测值' : '最低实测值',
          children: analysis.bestRow == null ? '—' : `${format(analysis.bestValue)} · 第 ${analysis.bestRow} 组` },
        { key: 'mean', label: withUnit('实测均值', definition.target.unit), children: format(analysis.mean) },
        { key: 'measured', label: '符合原排组的实测', children: `${analysis.comparable} / ${task.matrix.length} 组` },
      ]} />
  </section>
}
