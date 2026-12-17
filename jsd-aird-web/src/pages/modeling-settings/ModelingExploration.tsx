import { Alert, Button, Checkbox, Collapse, Space, InputNumber, Typography } from 'antd'
import { CheckOutlined, ExperimentOutlined, ReloadOutlined } from '@ant-design/icons'
import { useEffect, useMemo, useState } from 'react'
import type { HistoryDataset } from '@/services/ai-rnd/optimization-api'
import { modelingWorkbenchApi, type AutomaticTrainingPlan, type ExplorationField, type TrainingRequest, type WorkbenchExploration } from '@/services/ai-rnd/modeling-workbench-api'
import { FeatureRankings } from './FeatureRankings'
import { RecipeTemplateCard } from './RecipeTemplateCard'
import { workbenchRequestMessage } from './modeling-workbench-feedback'

type Props = {
  dataset: HistoryDataset
  request: TrainingRequest
  plan: AutomaticTrainingPlan
  disabled: boolean
  explored: boolean
  onChange: (value: Partial<AutomaticTrainingPlan>) => void
  onExplored: () => void
  onPreview: (result: WorkbenchExploration) => void
  applyRecipe: (value: AutomaticTrainingPlan['recipeTemplate']) => void
}

export function ModelingExploration({ dataset, request, plan, disabled, explored, onChange, onExplored, onPreview, applyRecipe }: Props) {
  const [analysis, setAnalysis] = useState<WorkbenchExploration>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // The parent keys this stage by the confirmed sample, field and split snapshot.
  const [snapshot] = useState(request)
  const [attempt, setAttempt] = useState(explored ? 1 : 0)
  useEffect(() => {
    if (disabled) return
    const controller = new AbortController()
    setBusy(true)
    setError('')
    void modelingWorkbenchApi.explore(snapshot, !attempt, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setAnalysis(result)
      onPreview(result)
      if (result.fields) onExplored()
    }).catch(reason => { if (!controller.signal.aborted) setError(workbenchRequestMessage(reason)) })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [attempt, snapshot, disabled, onExplored, onPreview])
  const { xColumns, yColumn, evaluationSettings } = snapshot
  const inputs = useMemo(() => xColumns.map(code => dataset.columns.find(c => c.code === code)!), [dataset.columns, xColumns])
  const names = inputs.map(c => c.name)
  const numeric = inputs.every(c => c.kind === 'NUMERIC') && new Set(names).size === names.length
  const samples = useMemo(() => {
    if (!analysis || !numeric) return []
    const byId = new Map(dataset.rows.map(row => [`${row.sourceDatasetId ?? dataset.id}:${row.id}`, row]))
    return analysis.rowIds.flatMap(id => {
      const row = byId.get(id)
      return row ? [{ label: row.label || row.title || row.id,
        values: Object.fromEntries(inputs.map(c => [c.name, Number(row.values[c.code])])) }] : []
    })
  }, [dataset, analysis, numeric, inputs])
  const fields = analysis?.fields
  const folds = analysis?.foldSizes
  const scheme = evaluationSettings?.splitRule === 'FIXED_FOLDS' ? '固定分组' :
    evaluationSettings?.splitRule === 'INDEPENDENT_ROWS' ? '随机' : '分组'
  const nameFor = (code: string) => dataset.columns.find(c => c.code === code)?.name ?? code
  const label = (field: ExplorationField) => {
    if (['标识符', '日期时间', '高基数类别', '自由文本'].includes(field.semantic ?? '')) return '复核用途 · 建议移出 X'
    if (field.distinct === 1) return '常量 · 删除候选'
    if (field.redundantWith) return `与 ${nameFor(field.redundantWith)} 高度相关 · 删除候选`
    if (field.skew !== undefined) return `偏度 ${field.skew.toFixed(2)} · 派生 log1p`
    if (field.distinct === analysis?.rowIds.length && inputs.find(c => c.code === field.code)?.kind === 'CATEGORICAL')
      return '每条取值唯一 · 排查标识符泄漏'
    return '保留'
  }
  const remove = fields?.filter(f => f.redundantWith || f.distinct === 1) ?? []
  const tail = fields?.filter(f => f.skew !== undefined && !f.redundantWith) ?? []
  const hasRecipe = !!plan.recipeTemplate
  const configure = (change: Partial<AutomaticTrainingPlan>) => {
    const next = { ...plan, ...change }
    const minimum = (next.compareRobust ? 2 : 1) * (next.mrmrCount ? 2 : 1) + Number(!!next.compareLongTail)
    onChange({ ...change, ...(minimum > (plan.maxCandidates ?? 20) ? { maxCandidates: minimum } : {}) })
  }
  const suggestedCount = Math.min(80, Math.max(1, Math.ceil(Math.sqrt(xColumns.length))))
  const risks = fields?.filter(f => ['标识符', '日期时间', '高基数类别', '自由文本'].includes(f.semantic ?? '')) ?? []
  const manual = <Space wrap size="large">
    <Checkbox disabled={disabled} checked={!!plan.compareRobust} onChange={e => configure({ compareRobust: e.target.checked })}>对比稳健缩放</Checkbox>
    <Space size="small"><Checkbox disabled={disabled} checked={!!plan.mrmrCount}
      onChange={e => configure({ mrmrCount: e.target.checked ? suggestedCount : undefined })}>对比折内 mRMR 筛选</Checkbox>
      {!!plan.mrmrCount && <label>保留上限 <InputNumber aria-label="mRMR 保留上限" min={1} max={80} precision={0}
        disabled={disabled} value={plan.mrmrCount} onChange={v => configure({ mrmrCount: v ?? suggestedCount })} /></label>}</Space>
    {!hasRecipe && <Checkbox disabled={disabled || analysis?.correlationAvailable === false} checked={plan.featurePolicy === 'CORRELATION'}
      onChange={e => configure({ featurePolicy: e.target.checked ? 'CORRELATION' : 'KEEP' })}>自动去除高度相关的数值特征</Checkbox>}
    {!hasRecipe && <Checkbox checked={!!plan.compareLongTail} disabled={disabled}
      onChange={e => configure({ compareLongTail: e.target.checked })}>自动识别长尾 X，并比较原始输入与 log1p</Checkbox>}
  </Space>
  return <>
    <dl className="wb-facts">
      <div><dt>分析样本</dt><dd>{analysis?.rowIds.length ?? '—'}</dd></div>
      <div><dt>CV 覆盖</dt><dd>{folds?.reduce((sum, fold) => sum + fold.validation, 0) ?? '—'}</dd></div>
      <div><dt>验证方式</dt><dd>{folds ? `${scheme} ${folds.length} 折 CV` : '—'}</dd></div>
      <div><dt>输入特征</dt><dd>{xColumns.length}</dd></div>
      <div><dt>目标变量</dt><dd>{nameFor(yColumn)}</dd></div>
    </dl>
    <div className="wb-explore wb-row">
      <div><h4>一键探索分析</h4>
        <p>基于{request.evaluationProtocol === 'GROUP_HOLDOUT' ? '开发集' : '全部有效观测'}检查字段类型、关键关系、冗余和建模风险，生成可复现的特征工程方案。</p>
        <Space size="middle" wrap>{['计算单变量特征重要性', '发现删除与派生特征候选', '建立训练折内处理步骤'].map(text =>
          <span key={text}><CheckOutlined /> {text}</span>)}</Space>
      </div>
      <Button type="primary" icon={fields ? <ReloadOutlined /> : <ExperimentOutlined />} disabled={disabled} loading={busy}
        onClick={() => setAttempt(n => n + 1)}>{fields ? '重新分析' : '开始分析'}</Button>
    </div>
    {error && <Alert type="error" showIcon message={error} />}
    {fields && <section className="wb-analysis-result">
      <div className="wb-row"><h4>特征工程方案</h4>
        <Button disabled={disabled} onClick={() => configure({
          featurePolicy: !hasRecipe && remove.some(f => f.redundantWith) ? 'CORRELATION' : 'KEEP',
          compareLongTail: !hasRecipe && !!tail.length, compareRobust: fields.some(f => f.iqr?.count),
          mrmrCount: fields.filter(f => f.mrmrRank).length > suggestedCount ? suggestedCount : undefined,
        })}>应用建议方案</Button></div>
      <p>删除候选 {remove.length} 项{remove.length > 0 && ' · ' + remove.map(f => nameFor(f.code)).join('、')}</p>
      <p>长尾变换候选 {tail.length} 项{tail.length > 0 && ' · ' + tail.map(f => nameFor(f.code)).join('、')}</p>
      {!!risks.length && <Alert type="warning" message={'疑似编号、日期或高基数文本，建议复核输入 · ' + risks.map(f => nameFor(f.code)).join('、')} />}
      {manual}
      <p>训练折内处理 · {['编码', hasRecipe && '配方计算', plan.featurePolicy === 'CORRELATION' && '去冗余',
        plan.compareLongTail && '长尾对照', plan.mrmrCount && 'mRMR 对照', '去常量',
        plan.compareRobust ? '标准与稳健缩放对照' : '按算法缩放'].filter(Boolean).join(' → ')}</p>
      {analysis?.rankingNotice && <Typography.Text type="secondary">{analysis.rankingNotice}</Typography.Text>}
      <FeatureRankings fields={fields} nameFor={nameFor} sampleCount={analysis?.rowIds.length ?? 0} recommendation={label} />
    </section>}
    <RecipeTemplateCard value={plan.recipeTemplate} disabled={disabled} onChange={applyRecipe}
      samples={samples} names={numeric ? names : []} />
    {!fields && <Collapse ghost items={[{ key: 'manual', label: '训练折内处理步骤', children: manual }]} />}
    {(hasRecipe || plan.mrmrCount || plan.compareRobust || plan.featurePolicy !== 'KEEP' || plan.compareLongTail) &&
      <Button type="link" className="wb-use-raw" disabled={disabled} onClick={() => onChange({ recipeTemplate: undefined, mrmrCount: undefined, compareRobust: false, featurePolicy: 'KEEP', compareLongTail: false })}>使用原始特征</Button>}
  </>
}
