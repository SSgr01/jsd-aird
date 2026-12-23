import { useState } from 'react'
import { modelingWorkbenchApi, type DiagnosisResponse } from '@/services/ai-rnd/modeling-workbench-api'
import { Alert, Input, Button, Card, Checkbox, Collapse, Form, InputNumber, Select, Space, Table, Tag, Typography } from 'antd'
import { BarChartOutlined, BranchesOutlined, DownOutlined, UndoOutlined, DownloadOutlined, ExperimentOutlined, ReloadOutlined } from '@ant-design/icons'
import type { AutomaticTrainingPlan, WorkbenchExploration, ModelingWorkbenchRun } from '@/services/ai-rnd/modeling-workbench-api'
import { EvaluationBars } from '@/components/ai-rnd/EvaluationBars'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'
import { ModelingAlgorithmParameters, parameterLimits } from './ModelingAlgorithmParameters'

export const defaultTrainingPlan: AutomaticTrainingPlan = {
  invalidRows: 'EXCLUDE', featurePolicy: 'KEEP', targetTransform: 'ORIGINAL', budgetMinutes: 240, maxCandidates: 20, patience: 5,
}

const regression: [string, string][] = [
  ['LINEAR_REGRESSION', '线性回归'],
  ['RIDGE', '岭回归'],
  ['LASSO', 'Lasso'],
  ['ELASTIC_NET', '弹性网络'],
  ['SVR', 'SVR'],
  ['KNN', 'K 近邻'],
  ['PLS', '偏最小二乘'],
  ['GAUSSIAN_PROCESS', '高斯过程'],
  ['RANDOM_FOREST', '随机森林'],
  ['LIGHTGBM', 'LightGBM'],
  ['HIST_GRADIENT_BOOSTING', '直方图梯度提升'],
  ['CATBOOST', 'CatBoost'],
  ['EXTRA_TREES', 'ExtraTrees'],
]
const classification: [string, string][] = [
  ['LOGISTIC_REGRESSION', '逻辑回归'], ['RANDOM_FOREST', '随机森林'], ['LIGHTGBM', 'LightGBM'], ['CATBOOST', 'CatBoost'],
]
const algorithmNotes: Record<string, string> = {
  LINEAR_REGRESSION: '固定 OLS 基线', RIDGE: 'L2 正则化', LASSO: 'L1 正则化', ELASTIC_NET: 'L1 与 L2 正则化',
  SVR: '核回归', KNN: '相近样本加权', PLS: '共线特征降维', GAUSSIAN_PROCESS: '小样本非线性',
  HIST_GRADIENT_BOOSTING: '直方图树提升',
  RANDOM_FOREST: '树集成', LIGHTGBM: '梯度提升树', LOGISTIC_REGRESSION: '线性分类', CATBOOST: '梯度提升树', EXTRA_TREES: '极端随机树',
}
const metricNames: Record<string, string> = { mae: 'MAE', rmse: 'RMSE', r2: 'R²', logLoss: '概率损失', accuracy: '准确率', macroF1: '宏平均 F1' }
const stopLabels: Record<string, string> = { CANDIDATES_EXHAUSTED: '已完成可用候选', CANDIDATE_LIMIT: '达到候选上限', TIME_BUDGET: '达到训练预算', NO_IMPROVEMENT: '连续候选未提升' }
const splitLabels: Record<string, string> = { INDEPENDENT_ROWS: '独立样本随机划分', RELATED_RECORDS: '同源实验及重复输入分组', GROUP_FIELD: '按指定字段分组', FIXED_FOLDS: '固定评估划分' }
function algorithmRestriction(key: string, plan: AutomaticTrainingPlan, development: number, width: number) {
  if (key === 'GAUSSIAN_PROCESS' && (development > 200 || width > 60)) return '最多 200 条开发记录、60 个编码后特征'
  if ((key === 'PLS' || key === 'KNN') && plan.sampleWeight === 'EQUAL_GROUPS') return '需要每条记录等权'
  return ''
}

export function configurationError(plan: AutomaticTrainingPlan, preview: WorkbenchExploration, featureCount: number, numeric: boolean) {
  if (plan.algorithms?.length === 0) return '请至少选择一种算法，或恢复推荐。'
  const width = (preview.encodedFeatureCount ?? featureCount) + (plan.recipeTemplate?.outputs.length ?? 0)
  const limits = parameterLimits(preview, width)
  for (const key of plan.algorithms ?? []) {
    const label = (numeric ? regression : classification).find(([name]) => name === key)?.[1]
    if (!label) return '已选算法不适用于当前目标，请恢复推荐。'
    const reason = algorithmRestriction(key, plan, preview.rowIds.length, width)
    if (reason) return label + ' · ' + reason
    const params = plan.algorithmParameters?.[key]
    if (!params) continue
    if (key === 'KNN' && Number(params.neighbors) > limits.neighbors) return 'K 近邻 · 邻居数量上限为 ' + limits.neighbors
    if (key === 'PLS' && Number(params.components) > limits.components) return '偏最小二乘 · 成分数上限为 ' + limits.components
    if (key === 'LIGHTGBM' && Number(params.maxDepth) > 0 && Number(params.numLeaves) > 2 ** Number(params.maxDepth))
      return 'LightGBM · 当前深度最多支持 ' + 2 ** Number(params.maxDepth) + ' 个叶节点'
  }
  return ''
}

type PlanProps = {
  preview?: WorkbenchExploration
  plan: AutomaticTrainingPlan; onChange: (plan: AutomaticTrainingPlan) => void
  numeric: boolean; disabled: boolean; datasetName?: string; completeRows: number; featureCount: number
  formal: boolean; splitRule: string; testPercent: number; folds?: number
  fixedCounts?: { development: number; test: number; folds: number }
}
export function AutomaticModelingPlan({ plan, onChange, numeric, disabled, completeRows, featureCount, formal, splitRule, testPercent, folds, fixedCounts, preview }: PlanProps) {
  const [expanded, setExpanded] = useState<string>()
  const [showAll, setShowAll] = useState(false)
  const patch = (update: Partial<AutomaticTrainingPlan>) => onChange({ ...plan, ...update })
  const dual = plan.targetTransform === 'DUAL_LOG'
  const minCandidates = (plan.compareRobust ? 2 : 1) * (plan.mrmrCount ? 2 : 1) + Number(!!plan.compareLongTail)
  const derived = plan.recipeTemplate?.outputs.length ?? 0
  const width = (preview?.encodedFeatureCount ?? featureCount) + derived
  const development = preview?.rowIds.length ?? fixedCounts?.development ?? completeRows
  const unavailable = (key: string) => algorithmRestriction(key, plan, development, width)
  const algorithms = numeric ? regression : classification
  const error = preview && configurationError(plan, preview, featureCount, numeric)
  const defaults = algorithms.map(([key]) => key).filter(key => !unavailable(key) &&
    (preview?.candidateOptions ? key in preview.candidateOptions :
      ['LINEAR_REGRESSION', 'RIDGE', 'GAUSSIAN_PROCESS', 'RANDOM_FOREST', 'LIGHTGBM', 'LOGISTIC_REGRESSION', ...(!numeric ? ['CATBOOST'] : [])].includes(key)))
  const selected = plan.algorithms ?? defaults
  const reset = () => {
    setExpanded(undefined)
    setShowAll(false)
    patch({ algorithms: undefined, algorithmParameters: undefined, extraTrees: undefined,
      targetTransform: dual ? 'ORIGINAL' : plan.targetTransform, maxCandidates: defaultTrainingPlan.maxCandidates })
  }
  const toggle = (key: string) => {
    const next = selected.includes(key) ? selected.filter(value => value !== key) : [...selected, key]
    const parameters = Object.fromEntries(Object.entries(plan.algorithmParameters ?? {}).filter(([name]) => next.includes(name)))
    if (!next.includes(key)) setExpanded(undefined)
    patch({ algorithms: next, extraTrees: next.includes('EXTRA_TREES') ? plan.extraTrees : undefined,
      maxCandidates: Math.min(20, Math.max(plan.maxCandidates ?? 20, next.length * minCandidates)),
      algorithmParameters: Object.keys(parameters).length ? parameters : undefined })
  }
  const setParameters = (key: string, values?: Record<string, string | number>) => {
    if (key === 'EXTRA_TREES') {
      patch({ extraTrees: values })
      return
    }
    const parameters = { ...plan.algorithmParameters }
    if (values) parameters[key] = values
    else delete parameters[key]
    const hasEdits = Object.keys(parameters).length > 0
    const useDefaults = !hasEdits && selected.length === defaults.length && defaults.every(name => selected.includes(name))
    patch({ algorithms: useDefaults ? undefined : selected, algorithmParameters: hasEdits ? parameters : undefined })
  }
  const metrics = (numeric ? ['mae', 'rmse', 'r2'] : ['logLoss', 'accuracy', 'macroF1']).map(value => ({ value, label: metricNames[value] }))
  const conditions: Array<{ key: 'budgetMinutes' | 'maxCandidates' | 'patience'; label: string; maximum: number }> = [
    { key: 'budgetMinutes', label: '训练预算（分钟）', maximum: 240 },
    { key: 'maxCandidates', label: '最多候选模型', maximum: 20 },
    { key: 'patience', label: '无提升提前停止（次）', maximum: 20 },
  ]
  return <>
    <div className="workbench-panel-heading">
      <div><Typography.Title level={3}>建模配置</Typography.Title></div>
    </div>
    <section className="training-plan-overview">
      <h4>本次建模摘要</h4>
      <dl className="training-plan-counts">
        <div><dt>任务类型</dt><dd>{numeric ? '回归' : '分类'}</dd></div>
        <div><dt>训练集</dt><dd>{preview ? development + ' 条' : fixedCounts ? fixedCounts.development + ' 条' : formal ? '计划 ' + (100-testPercent) + '%' : completeRows + ' 条'}</dd></div>
        <div><dt>独立测试集</dt><dd>{preview && formal ? (completeRows - development) + ' 条' : fixedCounts ? fixedCounts.test + ' 条' : formal ? '计划 ' + testPercent + '%' : '未留出'}</dd></div>
        <div><dt>有效样本</dt><dd>{completeRows} 条</dd></div>
        <div><dt>交叉验证</dt><dd>{preview ? preview.foldSizes.length + ' 折' : fixedCounts ? fixedCounts.folds + ' 折' : folds ? folds + ' 折' : '最多 5 折'}</dd></div>
        <div><dt>原始特征</dt><dd>{featureCount} 个</dd></div>
      </dl>
    </section>
    <div className="modeling-config-grid">
      <section className="wb-algorithms" aria-label="候选算法">
        <header className="wb-row">
          <h4>算法范围 <small>已选 {selected.length} 种</small></h4>
          <Button type="text" size="small" icon={<UndoOutlined />} disabled={disabled} onClick={reset}>恢复推荐</Button>
        </header>
        {algorithms.map(([key, label]) => {
          const checked = selected.includes(key)
          const reason = unavailable(key)
          if (!checked && !showAll && !defaults.includes(key)) return null
          const edited = key === 'EXTRA_TREES' ? plan.extraTrees : plan.algorithmParameters?.[key]
          const opened = expanded === key
          return <div key={key} className="wb-algorithm">
            <div className="wb-algorithm-row">
              <Checkbox checked={checked} disabled={disabled || dual || !!reason && !checked}
                onChange={() => toggle(key)}>{label}</Checkbox>
              <span>{reason || algorithmNotes[key]}</span>
              {checked && key !== 'LINEAR_REGRESSION' && <Button type="text" size="small"
                aria-label={label + '参数'} aria-expanded={opened} onClick={() => setExpanded(opened ? undefined : key)}>
                {edited ? '已调整' : '参数'} <DownOutlined rotate={opened ? 180 : 0} />
              </Button>}
            </div>
            {checked && opened && <ModelingAlgorithmParameters name={key} label={label} preview={preview}
              featureCount={width} edited={edited} disabled={disabled} dual={dual}
              onChange={values => setParameters(key, values)} />}
          </div>
        })}
        {!dual && numeric && <Button type="text" size="small" aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}>{showAll ? '收起其他算法' : '其他算法'} <DownOutlined rotate={showAll ? 180 : 0} /></Button>}
        {error && <Alert type="warning" message={error} />}
        {selected.length * minCandidates > (plan.maxCandidates ?? 20) &&
          <Alert type="warning" message="候选上限不足，部分算法可能无法参与比较。请减少算法或调整训练条件。" />}
      </section>
      <section className="wb-model-settings">
        <h4>训练设置</h4>
        <div className="modeling-config-fields">
          <label>主评估指标<Select aria-label="主评估指标" disabled={disabled} value={plan.selectionMetric ?? 'AUTO'}
            options={[{ value: 'AUTO', label: numeric ? 'MAE · 平均绝对误差（推荐）' : '概率损失（推荐）' },
              ...metrics.filter(metric => metric.value !== (numeric ? 'mae' : 'logLoss') || metric.value === plan.selectionMetric)]}
            onChange={selectionMetric => patch({ selectionMetric: selectionMetric === 'AUTO' ? undefined : selectionMetric })} /></label>
          {numeric && <label>目标值变换<Select aria-label="目标值变换" disabled={disabled} value={plan.targetTransform}
            options={[{ value: 'ORIGINAL', label: '原始目标值' }, { value: 'LOG1P', label: '对数 log(1 + Y)' },
              { value: 'DUAL_LOG', label: '原值与对数融合（ExtraTrees）' }]}
            onChange={targetTransform => {
              if (targetTransform === 'DUAL_LOG') patch({ targetTransform, algorithms: ['EXTRA_TREES'], algorithmParameters: undefined })
              else if (dual) patch({ targetTransform, algorithms: undefined, extraTrees: undefined, maxCandidates: 20 })
              else patch({ targetTransform })
            }} /></label>}
          <label>样本权重<Select aria-label="样本权重" disabled={disabled} value={plan.sampleWeight ?? 'EQUAL'}
            options={[{ value: 'EQUAL', label: '每条记录等权' }, { value: 'EQUAL_GROUPS', label: '每个独立组等权',
              disabled: selected.includes('KNN') || selected.includes('PLS') }]}
            onChange={sampleWeight => patch({ sampleWeight })} /></label>
        </div>
        <Collapse ghost size="small" items={[{ key: 'limits', label: '训练预算与早停', children:
          <div className="modeling-config-fields">
            {conditions.map(field => <label key={field.key}>{field.label}<InputNumber aria-label={field.label} disabled={disabled}
              min={field.key === 'maxCandidates' ? minCandidates : 1}
              max={field.maximum} precision={0} value={plan[field.key] ?? defaultTrainingPlan[field.key]}
              onChange={value => patch({ [field.key]: field.key === 'maxCandidates' && value !== null
                ? Math.max(value, minCandidates) : value ?? defaultTrainingPlan[field.key] })} /></label>)}
          </div> }]} />
        <p>{splitLabels[splitRule]} · {formal ? '仅开发集拟合' : '全部有效记录拟合'}</p>
      </section>
    </div>
  </>
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function LongTailComparison({ run, algorithmLabels }: { run: ModelingWorkbenchRun; algorithmLabels: Record<string, string> }) {
  const metrics = run.result?.metrics
  const comparison = record(metrics?.longTailComparison)
  if (!Object.keys(comparison).length) return null
  const eligible = Array.isArray(comparison.eligible) ? comparison.eligible.map(record) : []
  const applied = Array.isArray(comparison.applied) ? comparison.applied : []
  const pairs = Array.isArray(comparison.pairs) ? comparison.pairs.map(record) : []
  const foldCounts = Array.isArray(comparison.foldFeatureCounts) ? comparison.foldFeatureCounts : []
  const nameOf = (code: unknown) => run.xColumns.find(column => column.code === code)?.name ?? String(code)
  const metric = String(metrics?.selectionMetric ?? '')
  const label = metricNames[metric] ?? metric
  const maximize = metrics?.selectionDirection === 'MAXIMIZE'
  const display = (value: unknown) => typeof value === 'number' ? formatAnalysisNumber(value) : '评估未完成'
  return <Card className="workbench-metric-card" title="长尾输入变换 · 交叉验证对比"
    extra={<Tag color={applied.length ? 'green' : 'default'}>{applied.length ? '最终采用 log1p' : '最终保留原始输入'}</Tag>}>
    {eligible.length ? <div className="modeling-long-tail-summary">
      <div><Typography.Text type="secondary">开发集识别</Typography.Text>
        <div>{eligible.map(item => <Tag key={String(item.code)}>{nameOf(item.code)} · 偏度 {display(item.skew)}</Tag>)}</div></div>
      <div><Typography.Text type="secondary">最终模型变换字段</Typography.Text>
        <div>{applied.length ? applied.map(code => <Tag color="green" key={String(code)}>{nameOf(code)}</Tag>) : '无'}</div></div>
    </div> : <Typography.Paragraph>开发集没有识别到满足条件的长尾输入，未生成变换候选。</Typography.Paragraph>}
    {foldCounts.length > 0 && <Typography.Paragraph type="secondary">各训练折识别的长尾列数 · {foldCounts.join(' / ')}</Typography.Paragraph>}
    {pairs.length ? <>
      <p className="evaluation-section-note">{label} · 越{maximize ? '高' : '低'}越好</p>
      <div className="evaluation-card-grid">
        {pairs.map(pair => {
          const { original, log1p } = pair
          const comparable = typeof original === 'number' && typeof log1p === 'number'
          const improved = comparable && (maximize ? log1p > original : log1p < original)
          const tied = comparable && Math.abs(original - log1p) <= 1e-12
          return <div className="evaluation-score-card" key={String(pair.presetId)}>
            <h5>{algorithmLabels[String(pair.algorithm)] ?? String(pair.algorithm)}
              {comparable && <Tag color={improved && !tied ? 'green' : 'default'}>{tied ? '持平' : improved ? 'log1p 更优' : '原始 X 更优'}</Tag>}
            </h5>
            <small>{Object.entries(record(pair.parameters)).map(([key, value]) => `${key}=${String(value)}`).join(' · ') || '默认参数'}</small>
            <EvaluationBars ceiling={['accuracy', 'macroF1', 'r2'].includes(metric) ? 1 : 0} bars={[
              { label: '原始 X', value: original, text: display(original), tone: 'reference' },
              { label: 'log1p', value: log1p, text: display(log1p), tone: 'model' },
            ]} />
          </div>
        })}
      </div>
    </> : eligible.length > 0 && <Typography.Paragraph>
      {foldCounts.some(count => Number(count) > 0) ? '在本次候选范围和预算内未完成配对比较。' : '各训练折均未识别到符合条件的字段，未生成变换候选。'}
    </Typography.Paragraph>}
  </Card>
}

export function ModelingDiagnosis({ run }: { run: ModelingWorkbenchRun }) {
  const metrics = run.result?.metrics ?? {}
  const test = record(metrics.independentTest)
  const formal = typeof test.rowCount === 'number'
  const evaluated = formal ? record(test.metrics) : metrics
  const baseline = formal ? record(test.baselineMetrics) : record(metrics.baselineMetrics)
  const preprocessing = record(metrics.preprocessing)
  const search = record(metrics.searchExecution)
  const checks = record(metrics.dataChecks)
  const primary = String(metrics.selectionMetric ?? (run.yColumn.kind === 'NUMERIC' ? 'mae' : 'logLoss'))
  const label = metricNames[primary] ?? primary
  const maximize = metrics.selectionDirection ? metrics.selectionDirection === 'MAXIMIZE' : ['r2', 'accuracy', 'macroF1'].includes(primary)
  const score = evaluated[primary]
  const reference = baseline[primary]
  const improved = typeof score === 'number' && typeof reference === 'number' ? (maximize ? score > reference : score < reference) : undefined
  const associations = Array.isArray(metrics.developmentAssociations) ? metrics.developmentAssociations.map(record)
    .flatMap(row => typeof row.r === 'number' && Number.isFinite(row.r) ? [{ code: String(row.code), name: String(row.name), r: row.r }] : []) : []
  const failedCandidates = Array.isArray(metrics.failedCandidates) ? metrics.failedCandidates.map(record) : []
  const failed = failedCandidates.length
  const completed = typeof metrics.candidateCount === 'number' ? metrics.candidateCount
    : Array.isArray(metrics.comparison) ? metrics.comparison.length : undefined
  const testCount = typeof test.rowCount === 'number' ? test.rowCount : undefined
  const scoredCount = typeof test.scoredCount === 'number' ? test.scoredCount : undefined
  const residuals = Array.isArray(test.rows) ? test.rows.map(record)
    .flatMap(row => typeof row.residual === 'number' && Number.isFinite(row.residual) ? [{
      id: String(row.rowNumber ?? row.rowId ?? row.label), label: String(row.label ?? '留出样品'), group: row.group,
      residual: row.residual, actual: row.actual, predicted: row.predicted,
    }] : []).sort((a, b) => Math.abs(b.residual) - Math.abs(a.residual)) : []
  const worst = residuals[0]
  const dropped = Array.isArray(preprocessing.droppedFeatures) ? preprocessing.droppedFeatures.map(code => run.xColumns.find(column => column.code === code)?.name ?? String(code)) : []
  const evaluation = formal ? '独立测试' : '探索性交叉验证'
  const outcome = improved === true ? '所选主指标优于基线。' : improved === false ? '所选主指标未优于基线，请优先复核字段和可比样本。' : '缺少可比较的基线证据。'
  const findings = [
    outcome,
    !formal ? '需要正式验收时，启用独立测试并按应用场景留出数据。' : '',
    typeof test.scoredCount === 'number' && typeof test.rowCount === 'number' && test.scoredCount < test.rowCount
      ? `留出记录中有 ${test.rowCount - test.scoredCount} 条因未知输入类别未评分。补充对应条件的独立实验后复核。` : '',
    typeof test.groupCount === 'number' && test.groupCount < 3 ? `独立测试只覆盖 ${test.groupCount} 个组，跨批次适用性需要更多独立批次。` : '',
    typeof checks.conflictingInputGroupCount === 'number' && checks.conflictingInputGroupCount > 0
      ? `${checks.conflictingInputGroupCount} 组相同输入对应不同实测。先核对测法及未建模工艺变量。` : '',
    worst && typeof worst.residual === 'number' ? `最大绝对残差为 ${formatAnalysisNumber(Math.abs(worst.residual))}${run.yColumn.unit ? ` ${run.yColumn.unit}` : ''}（${String(worst.label ?? '留出样品')}）。优先复测对应条件，下一版用新的独立样本验收。` : '',
    failed > 0 ? `${failed} 个候选执行失败，候选比较仅汇总成功项。` : '',
  ].filter(Boolean)
  const facts = [
    `使用数据集 ${run.datasetName}，预测目标为 ${run.yColumn.name}。`,
    `采用${evaluation}。`,
    `主指标 ${label} 为 ${typeof score === 'number' ? formatAnalysisNumber(score) : '无可用值'}，基线为 ${typeof reference === 'number' ? formatAnalysisNumber(reference) : '无可用值'}。`,
    ...(dropped.length ? [`最终模型去除了相关特征 ${dropped.join('、')}。`] : []),
  ]
  const display = (value: unknown, unit?: string | null) => typeof value === 'number' && Number.isFinite(value)
    ? `${formatAnalysisNumber(value)}${unit ? ` ${unit}` : ''}` : '—'
  const scoreText = (value: unknown) => ['accuracy', 'macroF1'].includes(primary) && typeof value === 'number' && Number.isFinite(value)
    ? `${(value * 100).toFixed(1)}%` : display(value, ['mae', 'rmse'].includes(primary) ? run.yColumn.unit : undefined)
  const residualLimit = Math.abs(worst?.residual ?? 0)
  const [report, setReport] = useState<{ purpose: string; acceptanceCriteria?: string; result: DiagnosisResponse } | undefined>(() => {
    try { return JSON.parse(sessionStorage.getItem('modeling-diagnosis:' + run.id) || 'null') ?? undefined }
    catch { return }
  })
  const [purpose, setPurpose] = useState(report?.purpose ?? '')
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(report?.acceptanceCriteria ?? '')
  const [generating, setGenerating] = useState(false)
  async function generate() {
    setGenerating(true)
    const context = { purpose: purpose.trim(), acceptanceCriteria: acceptanceCriteria.trim() }
    let result: DiagnosisResponse
    try { result = await modelingWorkbenchApi.diagnose(run.id, context) }
    catch { result = { status: 'UNAVAILABLE' } }
    setGenerating(false)
    const next = { ...context, result }
    setReport(next)
    try { sessionStorage.setItem('modeling-diagnosis:' + run.id, JSON.stringify(next)) } catch { /* Report remains available on this page. */ }
  }
  const currentReport = report?.purpose === purpose.trim() && report.acceptanceCriteria === acceptanceCriteria.trim()
    ? report.result : undefined
  const ai = currentReport?.status === 'GENERATED' ? currentReport : undefined
  const folds = metrics.validationFolds
  const validation = (metrics.splitRule === 'FIXED_FOLDS' ? '固定分组 ' : metrics.validationGrouping === 'ROWS' ? '' : '分组 ') +
    (typeof folds === 'number' ? `${folds} 折 CV` : '交叉验证')
  const target = run.yColumn
  const numeric = target.kind === 'NUMERIC'
  const scores = (source: Record<string, unknown>) => numeric
    ? `R² ${typeof source.r2 === 'number' ? source.r2.toFixed(4) : '未提供'}，MAE ${display(source.mae, target.unit)}`
    : `准确率 ${display(source.accuracy)}，对数损失 ${display(source.logLoss)}`
  const cv = `${validation} · ${scores(metrics)}`
  const holdout = formal ? `独立测试 ${scoredCount ?? testCount} 条评分 · ${scores(evaluated)}` : '未留出独立测试集'
  const conflicts = Number(checks.conflictingInputGroupCount ?? 0)
  const duplicates = Number(checks.duplicateInputGroupCount ?? 0)
  const excluded = run.result?.excludedRowCount ?? checks.excludedRowCount
  const cvBase = record(metrics.baselineMetrics)[primary]
  const cvScore = metrics[primary]
  const cvImproved = typeof cvScore === 'number' && typeof cvBase === 'number' ?
    (maximize ? cvScore > cvBase : cvScore < cvBase) : undefined
  const incomplete = formal && scoredCount != null && scoredCount < (testCount ?? 0)
  const cautious = improved !== true || cvImproved !== true || !formal || incomplete
  const risk = ai?.risk ?? (cautious ? '高' : '中')
  const recommendation = ai?.summary ?? [
    cautious ? '仅供探索。' : '可辅助筛选，需实验确认。',
    `预测目标为「${target.name}」。${cv}。 ${holdout}。`,
    !formal ? '选模与评分使用了同一批开发样本。' : incomplete ? '部分留出记录无法评分。'
      : cvImproved === false ? '交叉验证主指标未超过基线。' : improved === false ? '独立测试主指标未超过基线。'
      : cvImproved === undefined || improved === undefined ? '缺少可比较的基线证据。' : '两组主指标均优于基线。',
    '当前结果只覆盖现有数据划分，未确认新批次能否满足研发要求。',
  ].join('')
  const domain = run.result?.applicabilityDomain
  const minima = Array.isArray(domain?.minimum) ? domain.minimum : []
  const maxima = Array.isArray(domain?.maximum) ? domain.maximum : []
  const ranges = Array.isArray(domain?.features) ? domain.features.map((code, i) => {
    const column = run.xColumns.find(c => c.code === code)
    return { code: String(code), name: column?.name ?? String(code), min: display(minima[i], column?.unit), max: display(maxima[i], column?.unit) }
  }) : []
  const evidence = [
    [formal ? '独立测试只代表当前划分' : '尚无独立测试支持', `开发集 ${run.result?.rowCount} 条，${validation}。 ${holdout}。`,
      formal ? '保留本次结果作参照。依据留出表现修改方案后，下一版需另选新批次验收。' : '先按实际应用场景留出整批样品，再评估定版模型。'],
    ['模型与基线的差距', `${evaluation}的${label} 为 ${scoreText(score)}，基线为 ${scoreText(reference)}。`, outcome],
    ['重复输入和实测差异', checks.duplicateInputGroupCount == null ? '未记录重复组统计。' : `完整数据中 ${duplicates} 组重复输入，其中 ${conflicts} 组实测结果不同。`,
      conflicts ? '相同输入无法区分批次差异。核对测量方法、加料顺序及工艺记录。' : '重复测量应按样品成组划分，避免相同配方跨折。'],
    ['输入条件与泛化范围', `${run.xColumns.length} 项原始输入，包括 ${run.xColumns.slice(0, 4).map(c => c.name).join('、')}。`,
      '单个输入在范围内仍可能组成未见过的配方，边界条件需单独复测。'],
    ['选模与最终评估的口径', `${cv}。 ${holdout}。`, formal ? '交叉验证用于选模。独立测试只评价选定模型，两组分数应结合样本量解读。' : '交叉验证的折间差异需要通过更多独立组复核。'],
    ['研发用途', purpose.trim() || '未填写。', '结合实际应用场景解释模型表现。'],
    [numeric ? '目标单位和验收要求' : '分类验收要求', [numeric ? target.unit ? `单位为 ${target.unit}。` : '目标未标明单位。' : '', acceptanceCriteria.trim() || '未填写可接受误差或验收要求。'].join(''),
      acceptanceCriteria.trim() ? currentReport?.acceptance?.detail ?? '生成解读时核对独立测试的指标和单位。' : '仅解释统计表现，不判断是否达到业务精度。'],
  ]
  const bounds = [
    ['适用条件', `当前数据集为「${run.datasetName}」，目标为「${target.name}」。`, '限于测定方法和原料体系一致的条件，换仪器或换体系需重新核实。'],
    ['样本覆盖', `已排除 ${excluded ?? '未知数量的'} 条记录。${incomplete ? `另有 ${Number(testCount) - Number(scoredCount)} 条独立测试记录未评分。` : ''}`,
      '未覆盖的类别、未来时段和超出训练范围的输入均需独立实验。'],
  ]
  const actions = [
    ...(ai ? [['P0', ai.action, ai.benefit, ai.verification]] : []),
    ['P0', acceptanceCriteria.trim() ? '用独立测试核实验收要求' : numeric ? '明确目标测量定义和验收规则' : '明确类别定义和误判成本',
      '让实验结果和研发决策使用同一口径。', acceptanceCriteria.trim() ? '按填写的指标和单位复核独立测试结果。'
        : numeric ? '记录单位、仪器与测定条件，预先约定允许误差，用新批次统计达标比例。' : '用独立样品统计各类别的误判和漏判。'],
    ...(conflicts ? [['P0', `核查 ${conflicts} 组相同输入下的实测差异`, '区分测量波动和缺失的工艺信息。', '按样品对照工艺记录并平行复测，比较组内误差与允许误差。']] : []),
    ...(worst ? [['P1', `优先复测 ${worst.label}`, `定位最大绝对残差 ${display(Math.abs(worst.residual), target.unit)} 的来源。`, '按原条件独立重复制样，比较复测均值、波动范围与模型预测。']] : []),
    ['P1', '用新批次复核泛化能力', '判断历史结果能否用于下一轮筛选。', `先锁定模型，按批次记录新实测值，用相同的${label}对比模型与基线。`],
  ]
  const heading = `${ai ? 'AI ' : ''}风险提示 · ${risk}风险（需人工复核）`
  const sequence = '先处理 P0，再安排 P1。将新实验结果与本次模型版本一起记录。'
  function downloadReport() {
    const content = [
      '# 模型诊断与优化建议报告', '', `训练运行 ${run.id}`, '', ...facts.map(fact => `- ${fact}`), '',
      '## ' + heading, recommendation, ai ? '' : '按评估规则生成', '', '## 结果怎么理解',
      ...evidence.map(item => '- ' + item.join(' · ')), '', '## 适用范围与限制', ...bounds.map(item => '- ' + item.join(' · ')),
      '', '## 下一轮研发行动', ...actions.map(item => '- ' + item.join(' · ')), '', sequence,
      '', '## 技术明细', ...findings.slice(1).map(finding => `- ${finding}`), ...ranges.map(r => `- ${r.name} · ${r.min} 至 ${r.max}`),
    ].join('\n')
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }))
    const link = document.createElement('a')
    link.download = `建模诊断-${run.id}.md`
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <>
    <div className="workbench-panel-heading">
      <div><Typography.Title level={3}>模型诊断与优化建议报告</Typography.Title></div>
      <Space wrap><Button icon={<DownloadOutlined />} onClick={downloadReport}>下载报告</Button>
        <Button type="primary" icon={<ReloadOutlined />} loading={generating} onClick={() => void generate()}>{report ? '重新生成' : '生成 AI 解读'}</Button></Space>
    </div>
    <Collapse ghost className="modeling-stage-details" items={[{ key: 'purpose', label: '补充研发用途与验收要求（可选）',
      children: <Form component={false} layout="vertical">
        <Typography.Paragraph type="secondary">留空也可以生成报告。未填写验收要求时，仅解释统计表现，不判断是否达到业务精度。</Typography.Paragraph>
        <Form.Item label="研发用途" htmlFor="diagnosis-purpose">
          <Input.TextArea id="diagnosis-purpose" placeholder="例如：筛选候选配方，或预测新批次的性能" rows={2} maxLength={500}
            showCount disabled={generating} value={purpose} onChange={e => setPurpose(e.target.value)} />
        </Form.Item>
        <Form.Item label="可接受误差／验收要求" htmlFor="diagnosis-acceptance">
          <Input.TextArea id="diagnosis-acceptance" placeholder={numeric ? '例如：独立测试集 MAE 不超过 500 mPa·s' : '例如：独立测试集准确率至少 95%'}
            rows={2} maxLength={500} showCount disabled={generating} value={acceptanceCriteria} onChange={e => setAcceptanceCriteria(e.target.value)} />
        </Form.Item>
      </Form> }]} />
    <dl className="wb-facts">
      <div><dt>建模样本</dt><dd>{run.result?.rowCount} 条</dd></div>
      <div><dt>输入特征</dt><dd>{run.xColumns.length} 项{record(metrics.recipeFeatures).count ? ` + ${record(metrics.recipeFeatures).count} 项派生` : ''}</dd></div>
      <div><dt>验证方式</dt><dd>{validation}</dd></div>
      <div><dt>质量检查</dt><dd>{checks.duplicateInputGroupCount == null ? '未记录' : duplicates || Number(excluded) ? '有警告' : '通过'}</dd></div>
      <div><dt>探索分析</dt><dd>{metrics.explorationRequested ? '已完成' : associations.length ? '单变量分析' : '未记录'}</dd></div>
    </dl>
    <Alert showIcon type={risk === '高' ? 'error' : risk === '中' ? 'warning' : 'info'} message={heading}
      description={<><strong>当前研发使用建议　</strong>{recommendation}
        {!ai && <div className="wb-origin">{currentReport?.status === 'DISABLED' ? '研发解读模型未启用，' :
          currentReport?.status === 'UNAVAILABLE' ? 'AI 解读暂不可用，' : ''}风险与建议依据本次评估规则生成。</div>}</>} />
    <div className="wb-report">
      <h4>结果怎么理解 <small>{evidence.length} 项证据与研发含义</small></h4>
      {evidence.map(([title, fact, meaning], i) => <article key={title}>
        <b>{i + 1}</b><div><h5>{title}</h5><p><span>依据</span>{fact}</p><p><span>研发含义</span>{meaning}</p></div>
      </article>)}
      <h4>适用范围与限制</h4>
      {bounds.map(([title, fact, limit], i) => <article key={title}>
        <b>{i + 1}</b><div><h5>{title}</h5><p><span>依据</span>{fact}</p><p><span>使用边界</span>{limit}</p></div>
      </article>)}
    </div>
    <Collapse items={[{ key: 'technical', label: '技术指标与训练范围', children: <>
      {ranges.length > 0 && <Table size="small" dataSource={ranges} rowKey="code" pagination={{ pageSize: 6, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[{ title: '特征', dataIndex: 'name' }, { title: '训练最小值', dataIndex: 'min' }, { title: '训练最大值', dataIndex: 'max' }]} />}
      {dropped.length > 0 && <Typography.Paragraph>最终模型去除了相关特征 {dropped.join('、')}。</Typography.Paragraph>}
    <div className="evaluation-context modeling-stage-context-tags">
      <span>预测目标 <strong>{run.yColumn.name}</strong></span>
      <span>{evaluation}</span>
      {typeof search.stopReason === 'string' && <span>{stopLabels[search.stopReason] ?? search.stopReason}</span>}
    </div>
    <div className="evaluation-card-grid">
      <section className="evaluation-score-card modeling-stage-chart" aria-label="主指标对比">
        <h5><BarChartOutlined aria-hidden />主指标对比 · {label}</h5>
        <EvaluationBars ceiling={['accuracy', 'macroF1', 'r2'].includes(primary) ? 1 : 0} bars={[
          { label: formal ? '最终模型' : '所选配置', value: score, text: scoreText(score), tone: 'model' },
          { label: '参考基线', value: reference, text: scoreText(reference), tone: 'reference' },
        ]} />
        <small>{evaluation} · 越{maximize ? '高' : '低'}越好</small>
      </section>
      {testCount !== undefined && scoredCount !== undefined && <section className="evaluation-score-card modeling-stage-chart" aria-label="独立测试覆盖">
        <h5><ExperimentOutlined aria-hidden />独立测试覆盖</h5>
        <EvaluationBars ceiling={testCount} bars={[
          { label: '可评分', value: scoredCount, text: `${scoredCount} 条`, tone: 'test' },
          { label: '未评分', value: testCount - scoredCount, text: `${testCount - scoredCount} 条`, tone: 'reference' },
        ]} />
        <small>{testCount} 条留出记录{typeof test.groupCount === 'number' ? ` · ${test.groupCount} 个独立组` : ''}</small>
      </section>}
      {completed !== undefined && <section className="evaluation-score-card modeling-stage-chart" aria-label="候选执行情况">
        <h5><BranchesOutlined aria-hidden />候选执行情况</h5>
        <EvaluationBars ceiling={completed + failed} bars={[
          { label: '完成', value: completed, text: `${completed} 个`, tone: 'model' },
          { label: '失败', value: failed, text: `${failed} 个`, tone: 'reference' },
        ]} />
        <small>完成的候选参与模型选择。</small>
      </section>}
    </div>
    {Boolean(associations.length || residuals.length) && <div className="evaluation-card-grid modeling-diagnosis-evidence">
      {residuals.length > 0 && <section className="evaluation-score-card modeling-stage-chart" aria-label="残差最大的独立测试记录">
        <h5>残差最大的独立测试记录</h5>
        <EvaluationBars floor={-residualLimit} ceiling={residualLimit} bars={residuals.slice(0, 5).map(row => ({
          id: row.id, label: row.label, value: row.residual, text: display(row.residual, run.yColumn.unit), tone: row.residual < 0 ? 'test' : 'model',
        }))} />
        <small>实测减预测，按绝对值排序{residuals.length > 5 ? '，显示前 5 条' : ''}。</small>
        <Collapse className="modeling-stage-details" ghost items={[{
          key: 'residuals', label: `逐条残差明细（${residuals.length} 条）`,
          children: <Table size="small" rowKey="id" dataSource={residuals} scroll={{ x: 480 }}
            pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }} columns={[
              { title: '记录', dataIndex: 'label' }, { title: '独立组', dataIndex: 'group' },
              { title: '实测', render: (_, row) => display(row.actual, run.yColumn.unit) },
              { title: '预测', render: (_, row) => display(row.predicted, run.yColumn.unit) },
              { title: '残差', render: (_, row) => display(row.residual, run.yColumn.unit) },
            ]} />,
        }]} />
      </section>}
      {associations.length > 0 && <section className="evaluation-score-card modeling-stage-chart" aria-label="开发集单变量分析">
        <h5>开发集单变量分析 · Pearson r</h5>
        <EvaluationBars floor={-1} ceiling={1} bars={associations.slice(0, 6).map(row => ({
          id: row.code, label: row.name, value: row.r, text: display(row.r), tone: row.r < 0 ? 'test' : 'model',
        }))} />
        <small>相关系数范围为 −1 至 1。请结合工艺和实验设计复核。</small>
        <Collapse className="modeling-stage-details" ghost items={[{
          key: 'association', label: `相关性明细（${associations.length} 列）`,
          children: <Table size="small" rowKey="code" dataSource={associations} pagination={false} columns={[
            { title: '输入字段', dataIndex: 'name' }, { title: 'Pearson r', render: (_, row) => display(row.r) },
          ]} />,
        }]} />
      </section>}
    </div>}
      {failed > 0 && <Collapse className="modeling-stage-details" ghost items={[{
        key: 'failed', label: `失败候选明细（${failed} 个）`,
        children: <Table size="small" rowKey={row => String(row.candidateId)} dataSource={failedCandidates}
          pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 450 }} columns={[
            { title: '候选', dataIndex: 'candidateId' }, { title: '算法', dataIndex: 'algorithm' }, { title: '执行错误', dataIndex: 'errorType' },
          ]} />,
      }]} />}
    </> }]} />
    <div className="wb-report">
      <h4>下一轮研发行动 <small>按优先级安排实验、数据检查和模型验证</small></h4>
      {actions.map(([level, title, gain, verify], i) => <article key={i}><b data-priority={level}>{level}</b>
        <div><h5>{title}</h5><p><span>预期收益</span>{gain}</p><p><span>验证方法</span>{verify}</p></div>
      </article>)}
      <h4>建议执行顺序</h4><p>{sequence}</p>
    </div>
  </>
}
