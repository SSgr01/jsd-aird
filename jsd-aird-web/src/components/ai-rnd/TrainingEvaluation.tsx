import { Collapse, Table, Tag } from 'antd'
import type { CollapseProps } from 'antd'
import type { WorkbenchDataChecks as DataChecks } from '@/services/ai-rnd/workbench-data-checks'
import { WorkbenchDataChecks } from './WorkbenchDataChecks'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'
import './training-evaluation.css'

export const algorithms: Record<string, string> = {
  LINEAR_REGRESSION: '线性回归', RIDGE: '岭回归', GAUSSIAN_PROCESS: '高斯过程', RANDOM_FOREST: '随机森林',
  LIGHTGBM: 'LightGBM', XGBOOST: 'XGBoost', CATBOOST: 'CatBoost', LOGISTIC_REGRESSION: '逻辑回归', EXTRA_TREES: 'ExtraTrees',
  LASSO: 'Lasso', ELASTIC_NET: '弹性网络', SVR: 'SVR', KNN: 'K 近邻', PLS: '偏最小二乘', HIST_GRADIENT_BOOSTING: '直方图梯度提升',
}
const labels: Record<string, string> = {
  mae: '平均绝对误差（MAE）', rmse: '均方根误差（RMSE）', r2: '拟合度（R²）', accuracy: '准确率', macroF1: '宏平均 F1', logLoss: '概率损失', bias: '平均残差',
}
const hints: Record<string, string> = {
  mae: '预测与实测平均相差多少，越小越好。', rmse: '对较大的误差更敏感，越小越好。',
  r2: '越接近 1 越好。负值表示误差大于均值基线。', accuracy: '预测类别正确的比例，越高越好。',
  macroF1: '综合各类别的识别表现，越高越好。', logLoss: '预测概率与实测类别的偏差，越小越好。',
}
export const parameterLabels: Record<string, string> = {
  alpha: '正则化强度', noiseLevel: '噪声', optimizerRestarts: '参数优化重启次数',
  minSamplesLeaf: '叶节点最少记录', minChildSamples: '叶节点最少记录', numLeaves: '叶节点数',
  depth: '树深', nEstimators: '树数量', maxDepth: '最大深度', maxFeatures: '特征采样比例',
  seed: '模型随机种子', logWeight: '对数分支权重',
  maxIter: '最大迭代次数', l1Ratio: 'L1 权重', kernel: '核函数', epsilon: '容许误差 ε', gammaMode: 'Gamma 方式',
  gamma: 'Gamma', neighbors: '邻居数量', weights: '邻居权重', p: '距离阶数', components: '成分数',
  lengthScale: '初始长度尺度', learningRate: '学习率', regLambda: 'L2 正则化', maxLeafNodes: '最大叶节点数',
  l2Regularization: 'L2 正则化', iterations: '提升轮数', l2LeafReg: '叶节点 L2 正则化',
}
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function metricValue(key: string, value: unknown, unit?: string | null, fixed = false) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (key === 'accuracy' || key === 'macroF1') return `${(value * 100).toFixed(1)}%`
  if (fixed && key === 'r2') {
    return Math.abs(value) >= 1e9
      ? <span title={String(value)}>{formatAnalysisNumber(value)}</span>
      : value.toFixed(4)
  }
  const text = formatAnalysisNumber(value)
  return (key === 'mae' || key === 'rmse' || key === 'bias') && unit ? `${text} ${unit}` : text
}

export function TrainingEvaluation({ metrics, numeric, unit, detailsOnly }: { detailsOnly?: boolean; metrics: Record<string, unknown>; numeric: boolean; unit?: string | null }) {
  const training = asRecord(metrics.trainingMetrics)
  const baseline = asRecord(metrics.baselineMetrics)
  const independent = asRecord(metrics.independentTest)
  const testMetrics = asRecord(independent.metrics)
  const testBaseline = asRecord(independent.baselineMetrics)
  const testRows = Array.isArray(independent.rows) ? independent.rows.map(asRecord) : []
  const fixedSplit = metrics.splitRule === 'FIXED_FOLDS'
  const splitLabel = ({ RELATED_RECORDS: '同源实验及重复输入分组', INDEPENDENT_ROWS: '独立样本随机划分', GROUP_FIELD: '指定字段分组', FIXED_FOLDS: '固定评估划分' } as Record<string, string>)[String(metrics.splitRule)]
  const recipeFeatures = asRecord(metrics.recipeFeatures)
  const preprocessor = asRecord(metrics.preprocessing)
  const foldSizes = Array.isArray(metrics.foldSizes) ? metrics.foldSizes.map(asRecord) : []
  const selectionMetric = typeof metrics.selectionMetric === 'string' ? metrics.selectionMetric : numeric ? 'mae' : 'logLoss'
  const keys = (numeric ? ['mae', 'rmse', 'r2'] : ['accuracy', 'macroF1', 'logLoss'])
    .sort((a, b) => Number(b === selectionMetric) - Number(a === selectionMetric))
  const maximize = metrics.selectionDirection ? metrics.selectionDirection === 'MAXIMIZE' : ['r2', 'accuracy', 'macroF1'].includes(selectionMetric)
  const comparisons: Array<Record<string, unknown> & { key: string }> = Array.isArray(metrics.comparison) ? metrics.comparison.map((item, index) => {
    const row = asRecord(item)
    return { ...row, key: typeof row.candidateId === 'string' ? row.candidateId : `${String(row.algorithm)}:${index}` }
  }) : []
  const selectedId = metrics.selectedCandidateId
  const selected = selectedId ? comparisons.find(row => row.candidateId === selectedId) : undefined
  const selectedAlgorithm = typeof metrics.selectedAlgorithm === 'string' ? metrics.selectedAlgorithm
    : typeof selected?.algorithm === 'string' ? selected.algorithm : undefined
  const execution = asRecord(metrics.searchExecution)
  const plan = asRecord(metrics.trainingPlan)
  const completed = typeof metrics.candidateCount === 'number' ? metrics.candidateCount : comparisons.length
  const failed = Array.isArray(metrics.failedCandidates) ? metrics.failedCandidates.length : 0
  const dual = (preprocessor.targetTransform ?? plan.targetTransform) === 'DUAL_LOG'
  const fixed = completed === 1 && execution.available === 1 && !failed && selectedAlgorithm &&
    Array.isArray(plan.algorithms) && plan.algorithms.length === 1 && plan.algorithms[0] === selectedAlgorithm &&
    (selectedAlgorithm === 'EXTRA_TREES' || !!asRecord(plan.algorithmParameters)[selectedAlgorithm])
  const reason = fixed ? `固定参数 · 1 组${dual ? '融合' : ''}候选`
    : completed === 1 ? '仅 1 组完成，未作候选比较'
    : completed > 1 ? `${completed} 组完成 · 按交叉验证${labels[selectionMetric] ?? selectionMetric}从${maximize ? '高到低' : '低到高'}选取`
    : undefined
  const stop = ({ CANDIDATE_LIMIT: '达到候选上限', TIME_BUDGET: '达到时间预算', NO_IMPROVEMENT: '连续未提升，提前停止' } as Record<string, string>)[String(execution.stopReason)]
  const baselineName = numeric ? '均值基线' : '类别频率基线'
  const independentCount = typeof independent.rowCount === 'number' ? independent.rowCount : undefined
  const hasIndependent = independentCount !== undefined
  const availableKeys = keys.filter(key => [metrics, training, testMetrics].some(source => typeof source[key] === 'number'))
  const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
  const details: NonNullable<CollapseProps['items']> = []
  const detailColumns = [
    { label: '训练数据', values: training },
    { label: `开发集 · ${baselineName}`, values: baseline },
    { label: `留出集 · ${baselineName}`, values: testBaseline },
  ].filter(column => Object.values(column.values).some(value => typeof value === 'number'))
  if (detailColumns.length || typeof testMetrics.bias === 'number') details.push({
    key: 'scores', label: '训练拟合与参考基线', children: <>
      {detailColumns.length > 0 && <div className="evaluation-table-scroll"><table className="evaluation-summary-table">
        <thead><tr><th scope="col">指标</th>{detailColumns.map(column => <th scope="col" key={column.label}>{column.label}</th>)}</tr></thead>
        <tbody>{availableKeys.map(key => <tr key={key}><th scope="row">{labels[key]}</th>
          {detailColumns.map(column => <td key={column.label}>{metricValue(key, column.values[key], unit, fixedSplit)}</td>)}
        </tr>)}</tbody>
      </table></div>}
      {typeof testMetrics.bias === 'number' && <p className="evaluation-section-note">
        留出平均残差（实测减预测） {metricValue('bias', testMetrics.bias, unit)}
        {typeof testBaseline.bias === 'number' && ` · 参考基线 ${metricValue('bias', testBaseline.bias, unit)}`}
      </p>}
    </>,
  })
  const splitDetails = [
    splitLabel && `${splitLabel}${typeof metrics.groupFieldName === 'string' ? `（${metrics.groupFieldName}）` : ''}`,
    fixedSplit && typeof metrics.fixedFoldFieldName === 'string' && `折号字段 ${metrics.fixedFoldFieldName}`,
    !fixedSplit && typeof metrics.evaluationSeed === 'number' && `随机种子 ${metrics.evaluationSeed}`,
    !fixedSplit && typeof metrics.requestedTestPercent === 'number' && `计划留出 ${metrics.requestedTestPercent}%`,
  ].filter(Boolean).join(' · ')
  if (foldSizes.length || splitDetails) details.push({
    key: 'folds', label: foldSizes.length ? `划分与逐折样本量（${foldSizes.length} 折）` : '样本划分',
    children: <>
    {splitDetails && <p className="evaluation-section-note">{splitDetails}</p>}
    {foldSizes.length > 0 && <div className="evaluation-table-scroll"><table className="evaluation-summary-table">
      <thead><tr><th scope="col">折号</th><th scope="col">训练记录</th><th scope="col">验证记录</th></tr></thead>
      <tbody>{foldSizes.map((fold, index) => <tr key={index}><th scope="row">{fixedSplit ? index : index + 1}</th>
        <td>{count(fold.training)}</td><td>{count(fold.validation)}</td></tr>)}</tbody>
    </table></div>}
    </>,
  })
  if (Array.isArray(recipeFeatures.outputs)) details.push({
    key: 'recipe-outputs', label: `配方派生特征（${recipeFeatures.outputs.length} 项）`, children: <p>{recipeFeatures.outputs.join('、')}</p>,
  })
  return <div className="training-evaluation">
    {!detailsOnly && (selectedAlgorithm || reason) && <div className="evaluation-context">
      {selectedAlgorithm && <strong>本次选用 {algorithms[selectedAlgorithm] ?? selectedAlgorithm}{dual && '（原值与对数融合）'}</strong>}
      {reason && <span>{reason}</span>}
      {failed > 0 && <span>{failed} 组失败</span>}
      {stop && <span>{stop}</span>}
    </div>}
    {!detailsOnly && availableKeys.length > 0 && <section className="evaluation-section" aria-label="评分对照">
      <div className="evaluation-table-scroll"><table className="evaluation-summary-table">
        <thead><tr><th scope="col">指标</th><th scope="col">开发集交叉验证{typeof metrics.validationFolds === 'number' && `（${metrics.validationFolds} 折）`}</th>
          {hasIndependent && <th scope="col">独立留出</th>}</tr></thead>
        <tbody>{availableKeys.map(key => <tr key={key} data-primary={key === selectionMetric}>
          <th scope="row" title={hints[key]}>{labels[key]}{key === selectionMetric && <Tag>{completed > 1 ? '选模指标' : '主指标'}</Tag>}</th>
          <td>{metricValue(key, metrics[key], unit, fixedSplit)}</td>
          {hasIndependent && <td>{metricValue(key, testMetrics[key], unit, fixedSplit)}</td>}
        </tr>)}</tbody>
      </table></div>
    </section>}
    {hasIndependent && <section className="evaluation-section" aria-label="独立留出明细">
      <p className="evaluation-section-note">{independentCount} 条留出记录{typeof independent.groupCount === 'number' && ` · ${independent.groupCount} 个独立组`}，仅用于评估选定模型。
        {typeof independent.scoredCount === 'number' && independent.scoredCount < independentCount
          ? `其中 ${independent.scoredCount} 条可评分，其余含开发集未覆盖的输入类别。指标仅汇总可评分记录。` : ''}
        {numeric && testMetrics.r2 == null ? '可评分记录不足或实测值恒定，无法报告 R²。' : ''}</p>
      {testRows.length > 0 && <Collapse ghost items={[{ key: 'test-rows', label: `逐条测试记录（${testRows.length} 条）`, children: <Table
        size="small" rowKey={row => String(row.rowNumber)} dataSource={testRows} pagination={{ pageSize: 10, hideOnSinglePage: true }}
        columns={[
          { title: '实验记录', dataIndex: 'label' }, { title: '独立组', dataIndex: 'group' },
          { title: '实测', dataIndex: 'actual', render: value => numeric ? metricValue('value', value) : value },
          { title: '预测', dataIndex: 'predicted', render: (value, row) => row.status === 'UNKNOWN_CATEGORY' ? '训练未覆盖输入类别' : numeric ? metricValue('value', value) : value },
          ...(numeric ? [{ title: '残差', dataIndex: 'residual', render: (value: unknown) => metricValue('bias', value, unit) }] : []),
        ]} /> }]} />}
    </section>}
    {details.length > 0 && <Collapse className="training-method-comparison" ghost items={details} />}
    {!detailsOnly && comparisons.length > 0 && <section className="evaluation-section" aria-label="候选方法评估">
      <Collapse className="training-method-comparison" ghost items={[{ key: 'methods', label: comparisons.length === 1 ? '模型参数与评分' : `预测方法对比（${comparisons.length} 组）`, children: <Table
        size="small" rowKey="key" pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }} dataSource={comparisons} scroll={{ x: 680 }} columns={[
      { title: '预测方法', width: 170, render: (_, row) => <>{algorithms[String(row.algorithm)] ?? String(row.algorithm)}{selectedId && row.candidateId === selectedId ? <Tag>已选</Tag> : null}{row.xTransform === 'LOG1P' && <Tag>log1p X</Tag>}</> },
      { title: '参数', width: 220, render: (_, row) => Object.entries(asRecord(row.parameters)).map(([key, value]) =>
        `${parameterLabels[key] ?? key} ${key === 'maxDepth' && value === 0 ? '不限' : typeof value === 'number' ? formatAnalysisNumber(value) : String(value)}`).join(' · ') || '默认' },
      ...keys.map(key => ({ title: labels[key], width: 150, render: (_: unknown, row: Record<string, unknown>) => metricValue(key, row[key], unit, fixedSplit) })),
      ]} /> }]} />
    </section>}
    {Boolean(metrics.dataChecks) && <Collapse className="training-method-comparison" ghost items={[{
      key: 'checks', label: '数据检查明细', children: <WorkbenchDataChecks checks={metrics.dataChecks as DataChecks} />,
    }]} />}
  </div>
}
