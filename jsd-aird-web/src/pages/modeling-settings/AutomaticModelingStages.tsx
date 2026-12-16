import { Alert, Button, Card, Collapse, InputNumber, Select, Table, Tag, Typography } from 'antd'
import { ApartmentOutlined, BarChartOutlined, BranchesOutlined, CheckCircleFilled, DownloadOutlined, ExperimentOutlined, ThunderboltOutlined } from '@ant-design/icons'
import type { AutomaticTrainingPlan, ExtraTreesSettings, ModelingWorkbenchRun } from '@/services/ai-rnd/modeling-workbench-api'
import { EvaluationBars } from '@/components/ai-rnd/EvaluationBars'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'
import { ModelingSplitBar } from './ModelingVisuals'
import { ModelingAlgorithmParameters } from './ModelingAlgorithmParameters'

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
  RANDOM_FOREST: '树集成', LIGHTGBM: '梯度提升树', LOGISTIC_REGRESSION: '线性分类', CATBOOST: '梯度提升分类', EXTRA_TREES: '极端随机树 · 固定参数',
}
const metricNames: Record<string, string> = { mae: 'MAE', rmse: 'RMSE', r2: 'R²', logLoss: '概率损失', accuracy: '准确率', macroF1: '宏平均 F1' }
const stopLabels: Record<string, string> = { CANDIDATES_EXHAUSTED: '已完成可用候选', CANDIDATE_LIMIT: '达到候选上限', TIME_BUDGET: '达到训练预算', NO_IMPROVEMENT: '连续候选未提升' }
const splitLabels: Record<string, string> = { INDEPENDENT_ROWS: '独立样本随机划分', RELATED_RECORDS: '同源实验及重复输入分组', GROUP_FIELD: '按指定字段分组', FIXED_FOLDS: '固定评估划分' }
const extraTreesDefaults = { nEstimators: 180, maxDepth: 0, minSamplesLeaf: 1, maxFeatures: .75, seed: 20261206, logWeight: .5 }
const treeFields: Array<{ key: keyof ExtraTreesSettings; label: string; min: number; max: number; precision: number }> = [
  { key: 'nEstimators', label: '树数量', min: 1, max: 1000, precision: 0 },
  { key: 'maxDepth', label: '最大深度（0 为不限）', min: 0, max: 128, precision: 0 },
  { key: 'minSamplesLeaf', label: '叶节点最少样本', min: 1, max: 100, precision: 0 },
  { key: 'maxFeatures', label: '特征采样比例', min: .01, max: 1, precision: 2 },
  { key: 'seed', label: '模型随机种子', min: 0, max: 4294967295, precision: 0 },
  { key: 'logWeight', label: '对数分支权重', min: .01, max: .99, precision: 2 },
]

type PlanProps = {
  plan: AutomaticTrainingPlan; onChange: (plan: AutomaticTrainingPlan) => void
  numeric: boolean; disabled: boolean; datasetName?: string; completeRows: number; featureCount: number
  formal: boolean; splitRule: string; testPercent: number; folds?: number
  fixedCounts?: { development: number; test: number; folds: number }
}
export function AutomaticModelingPlan({ plan, onChange, numeric, disabled, datasetName, completeRows, featureCount, formal, splitRule, testPercent, folds, fixedCounts }: PlanProps) {
  const patch = (update: Partial<AutomaticTrainingPlan>) => onChange({ ...plan, ...update })
  const dual = plan.targetTransform === 'DUAL_LOG'
  const hasExtraTrees = numeric && plan.algorithms?.includes('EXTRA_TREES')
  const trees = { ...extraTreesDefaults, ...plan.extraTrees }
  const derived = plan.recipeTemplate === 'NICKEL_PASTE_V1' ? 40 : plan.recipeTemplate?.outputs.length ?? 0
  const algorithms = (numeric ? regression : classification).map(([value, label]) => ({ value, label }))
  const toggleAlgorithm = (key: string) => {
    const selected = plan.algorithms ?? []
    const next = selected.includes(key) ? selected.filter(value => value !== key) : [...selected, key]
    const parameters = Object.fromEntries(Object.entries(plan.algorithmParameters ?? {}).filter(([name]) => next.includes(name)))
    patch({ algorithms: next.length ? next : undefined, extraTrees: next.includes('EXTRA_TREES') ? plan.extraTrees : undefined,
      algorithmParameters: Object.keys(parameters).length ? parameters : undefined })
  }
  const metrics = (numeric ? ['mae', 'rmse', 'r2'] : ['logLoss', 'accuracy', 'macroF1']).map(value => ({ value, label: metricNames[value] }))
  const conditions: Array<{ key: 'budgetMinutes' | 'maxCandidates' | 'patience'; label: string; maximum: number }> = [
    { key: 'budgetMinutes', label: '训练预算（分钟）', maximum: 240 },
    { key: 'maxCandidates', label: '最多候选模型', maximum: 20 },
    { key: 'patience', label: '无提升提前停止（次）', maximum: 20 },
  ]
  return <>
    <div className="workbench-panel-heading">
      <div><Typography.Title level={3}>建模配置</Typography.Title><Typography.Paragraph>选择算法后可沿用系统预设或配置一组固定参数。所有候选使用相同的开发集划分。</Typography.Paragraph></div>
      <Tag>自动模式</Tag>
    </div>
    <div className="modeling-config-grid">
      <div className="modeling-config-controls">
        <Card size="small" title="目标与主评估指标">
          <div className="modeling-config-fields">
            <label>目标值变换<Select aria-label="目标值变换" disabled={disabled || !numeric} value={numeric ? plan.targetTransform : 'ORIGINAL'}
              options={[{ value: 'ORIGINAL', label: '原始目标值' }, ...(numeric ? [
                { value: 'LOG1P', label: '对数 log(1 + Y)' }, { value: 'DUAL_LOG', label: '原值与对数融合（ExtraTrees）' },
              ] : [])]}
              onChange={targetTransform => patch(targetTransform === 'DUAL_LOG'
                ? { targetTransform, algorithms: ['EXTRA_TREES'], algorithmParameters: undefined } : { targetTransform })} /></label>
            <label>样本权重<Select aria-label="样本权重" disabled={disabled} value={plan.sampleWeight ?? 'EQUAL'}
              options={[{ value: 'EQUAL', label: '每条记录等权' }, { value: 'EQUAL_GROUPS', label: '每个独立组等权' }]}
              onChange={sampleWeight => patch({ sampleWeight })} /></label>
            <label>主评估指标<Select aria-label="主评估指标" disabled={disabled} value={plan.selectionMetric ?? 'AUTO'}
              options={[{ value: 'AUTO', label: `自动（${numeric ? 'MAE' : '概率损失'}）` }, ...metrics]}
              onChange={selectionMetric => patch({ selectionMetric: selectionMetric === 'AUTO' ? undefined : selectionMetric })} /></label>
          </div>
          <Typography.Text type="secondary">组权重按各训练折重新计算，评估仍按记录汇总。使用对数变换时，预测会转换回原始量纲后再计算误差。</Typography.Text>
        </Card>
        <Card size="small" title="算法范围" extra={<Button size="small" type="text" disabled={disabled || dual || !plan.algorithms}
          onClick={() => patch({ algorithms: undefined, extraTrees: undefined, algorithmParameters: undefined })}>恢复自动选择</Button>}>
          <div className="modeling-algorithm-options" role="group" aria-label="候选算法">
            {algorithms.map(({ value, label }) => {
              const selected = plan.algorithms?.includes(value) ?? false
              return <button type="button" key={value} disabled={disabled || dual} aria-pressed={selected} onClick={() => toggleAlgorithm(value)}>
                <span className="modeling-algorithm-icon"><BranchesOutlined aria-hidden="true" /></span>
                <span><strong>{label}</strong><small>{algorithmNotes[value]}</small></span>
                {selected && <CheckCircleFilled className="modeling-algorithm-check" aria-hidden="true" />}
              </button>
            })}
          </div>
          <Typography.Text type="secondary">{plan.algorithms ? `限定为 ${plan.algorithms.length} 种算法` : '由系统按样本条件筛选适用算法'}</Typography.Text>
          {dual && <Typography.Paragraph type="secondary">原值与对数融合仅使用 ExtraTrees。本次按所填固定参数训练一个融合候选。</Typography.Paragraph>}
          {plan.algorithms?.some(key => key === 'KNN' || key === 'PLS') && <Typography.Paragraph type="secondary">
            K 近邻和偏最小二乘使用每条记录等权。
          </Typography.Paragraph>}
          <ModelingAlgorithmParameters algorithms={algorithms} plan={plan} disabled={disabled}
            onChange={algorithmParameters => patch({ algorithmParameters })} />
        </Card>
        {hasExtraTrees && <Card size="small" title="ExtraTrees 固定参数">
          <div className="modeling-config-fields">
            {treeFields.filter(field => field.key !== 'logWeight' || dual).map(field => <label key={field.key}>{field.label}
              <InputNumber aria-label={field.label} disabled={disabled} value={trees[field.key]}
                min={field.min} max={field.max} precision={field.precision} step={field.precision ? .01 : 1}
                onChange={value => patch({ extraTrees: { ...trees, [field.key]: value ?? extraTreesDefaults[field.key] } })} />
            </label>)}
          </div>
          {dual && <Typography.Text type="secondary">两个分支使用同一训练折。对数分支还原到原始单位后，与原值分支按权重合并为一个候选。</Typography.Text>}
        </Card>}
        <Card size="small" title="搜索与终止">
          <div className="modeling-config-fields">
            {conditions.map(field => <label key={field.key}>{field.label}<InputNumber aria-label={field.label} disabled={disabled}
              min={field.key === 'maxCandidates' && plan.compareLongTail ? 2 : 1}
              max={field.maximum} precision={0} value={plan[field.key] ?? defaultTrainingPlan[field.key]}
              onChange={value => patch({ [field.key]: field.key === 'maxCandidates' && plan.compareLongTail && value !== null
                ? Math.max(value, 2) : value ?? defaultTrainingPlan[field.key] })} /></label>)}
          </div>
          <Typography.Text type="secondary">{plan.compareLongTail
            ? '同一算法预设的原始输入和长尾变换各占 1 个候选名额。时间与提前停止在完成一对比较后检查。'
            : '先比较各算法的首组预设，之后再尝试其他预设。时间预算在候选之间检查，已开始的候选会完成本次评估。'}</Typography.Text>
        </Card>
      </div>
      <Card size="small" title="本次建模摘要" className="modeling-plan-summary">
        <div className="modeling-plan-brief"><ApartmentOutlined /><div><strong>{datasetName ?? '未指定数据'}</strong><span>{numeric ? '回归' : '分类'} · {completeRows} 条记录 · {featureCount + derived} 个输入</span></div></div>
        {fixedCounts ? <ModelingSplitBar development={fixedCounts.development} test={fixedCounts.test} />
          : <ModelingSplitBar development={formal ? 100 - testPercent : 100} test={formal ? testPercent : 0} planned />}
        {formal && !fixedCounts && <small className="modeling-chart-note">计划比例 · 实际行数受分组约束</small>}
        <dl>
          <div><dt>划分</dt><dd>{splitLabels[splitRule]}{fixedCounts ? ` · 留出 ${fixedCounts.test} 条` : formal ? ` · 计划留出 ${testPercent}%` : ' · 探索评估'}</dd></div>
          <div><dt>验证</dt><dd>{fixedCounts ? `沿用 ${fixedCounts.folds} 个验证折` : folds ? `${folds} 折交叉验证` : '自动折数，最多 5 折'}</dd></div>
          <div><dt>特征工程</dt><dd>{derived ? `追加 ${derived} 项配方特征` : plan.featurePolicy === 'CORRELATION' ? '训练折内去除高度相关的数值 X' : '保留 X，按候选执行标准预处理'}</dd></div>
          {plan.compareLongTail && <div><dt>长尾输入</dt><dd>按训练折识别 · 同预设比较 log1p</dd></div>}
          <div><dt>最终拟合</dt><dd>{formal ? '仅开发集 · 独立测试评估选定模型' : '全部有效记录 · 交叉验证估计'}</dd></div>
        </dl>
      </Card>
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
  function downloadReport() {
    const content = [
      '# 模型诊断与优化建议报告', '', `训练运行 ${run.id}`, '', ...facts.map(fact => `- ${fact}`), '',
      '## 诊断与复核建议', '', ...findings.map(finding => `- ${finding}`),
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
      <div><Typography.Title level={3}>模型诊断与优化建议报告</Typography.Title><Typography.Paragraph>按当前训练运行的验证结果生成。</Typography.Paragraph></div>
      <Button icon={<DownloadOutlined />} onClick={downloadReport}>下载报告</Button>
    </div>
    <Alert showIcon type={improved === true ? 'success' : 'info'} message={outcome} />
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
    <Card size="small" className="workbench-metric-card modeling-diagnosis-actions" title={<span><ThunderboltOutlined /> 优化与复核建议</span>}>
      {findings.length > 1 ? <ul>{findings.slice(1).map(item => <li key={item}>{item}</li>)}</ul>
        : <Typography.Text>登记前核对实测容差和模型的适用条件。</Typography.Text>}
      {dropped.length > 0 && <Typography.Paragraph>最终模型去除了相关特征 {dropped.join('、')}。</Typography.Paragraph>}
      {failed > 0 && <Collapse className="modeling-stage-details" ghost items={[{
        key: 'failed', label: `失败候选明细（${failed} 个）`,
        children: <Table size="small" rowKey={row => String(row.candidateId)} dataSource={failedCandidates}
          pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 450 }} columns={[
            { title: '候选', dataIndex: 'candidateId' }, { title: '算法', dataIndex: 'algorithm' }, { title: '执行错误', dataIndex: 'errorType' },
          ]} />,
      }]} />}
    </Card>
  </>
}
