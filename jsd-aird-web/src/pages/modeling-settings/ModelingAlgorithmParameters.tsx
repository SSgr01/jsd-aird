import { Button, InputNumber, Select } from 'antd'
import { UndoOutlined } from '@ant-design/icons'
import type { WorkbenchExploration } from '@/services/ai-rnd/modeling-workbench-api'

type Value = number | string
type NumberField = { key: string; label: string; value: number; min: number; max: number; step: number }
type Field = NumberField | { key: string; label: string; value: string; options: string[] }

const number = (key: string, label: string, value: number, min: number, max: number, step = 1): NumberField =>
  ({ key, label, value, min, max, step })
const choice = (key: string, label: string, options: string[]): Field => ({ key, label, value: options[0]!, options })
const seed = number('seed', '模型随机种子', 17, 0, 4294967295)
const alpha = number('alpha', '正则化强度 α', 1, .000001, 10000, .01)
const c = number('C', '惩罚系数 C', 1, .001, 10000, .1)
const trees = number('nEstimators', '树数量', 160, 1, 1000)
const learningRate = number('learningRate', '学习率', .05, .001, 1, .01)
const depth = number('maxDepth', '最大深度（0 为不限）', 0, 0, 128)
const leaf = number('minSamplesLeaf', '叶节点最少样本', 1, 1, 100)

const fieldsByAlgorithm: Record<string, Field[]> = {
  EXTRA_TREES: [{ ...trees, value: 180 }, depth, leaf, number('maxFeatures', '特征采样比例', .75, .01, 1, .01),
    { ...seed, value: 20261206 }, number('logWeight', '对数分支权重', .5, .01, .99, .01)],
  RIDGE: [alpha],
  LASSO: [alpha, number('maxIter', '最大迭代次数', 5000, 100, 20000)],
  ELASTIC_NET: [alpha, number('l1Ratio', 'L1 权重', .5, 0, 1, .05), number('maxIter', '最大迭代次数', 5000, 100, 20000)],
  SVR: [choice('kernel', '核函数', ['rbf', 'linear']), { ...c, value: 10 }, number('epsilon', '容许误差 ε', .1, 0, 100000, .01),
    choice('gammaMode', 'Gamma 方式', ['scale', 'auto', 'fixed']), number('gamma', 'Gamma', .1, .000001, 100, .01)],
  KNN: [number('neighbors', '邻居数量', 5, 1, 100), choice('weights', '邻居权重', ['distance', 'uniform']),
    number('p', '距离阶数 p（1 为曼哈顿，2 为欧氏）', 2, 1, 2)],
  PLS: [number('components', '成分数', 2, 1, 32), number('maxIter', '最大迭代次数', 500, 50, 5000)],
  GAUSSIAN_PROCESS: [choice('kernel', '核函数', ['matern', 'rbf']), number('lengthScale', '初始长度尺度', 1, .001, 1000, .1),
    number('noiseLevel', '初始噪声水平', .01, .000001, .5, .005), number('optimizerRestarts', '优化重启次数', 2, 0, 5), seed],
  RANDOM_FOREST: [trees, depth, leaf, number('maxFeatures', '特征采样比例', 1, .01, 1, .05), seed],
  LIGHTGBM: [{ ...trees, value: 100 }, learningRate, number('numLeaves', '最大叶节点数', 15, 2, 256),
    { ...depth, max: 64 }, number('minChildSamples', '叶节点最少样本', 10, 1, 200),
    number('regLambda', 'L2 正则化', 1, 0, 1000, .1), seed],
  HIST_GRADIENT_BOOSTING: [number('maxIter', '提升轮数', 100, 1, 1000), learningRate,
    number('maxLeafNodes', '最大叶节点数', 15, 2, 256), { ...leaf, value: 10, max: 200 },
    number('l2Regularization', 'L2 正则化', 1, 0, 1000, .1), seed],
  CATBOOST: [number('iterations', '提升轮数', 160, 1, 1000), number('depth', '树深', 4, 1, 10),
    learningRate, number('l2LeafReg', '叶节点 L2 正则化', 3, 0, 1000, .1), seed],
  LOGISTIC_REGRESSION: [c, number('maxIter', '最大迭代次数', 2000, 100, 20000), seed],
}
const choiceLabels: Record<string, string> = {
  rbf: 'RBF 径向基核', linear: '线性核', matern: 'Matérn 核', scale: '按输入尺度', auto: '按特征数',
  fixed: '固定数值', distance: '按距离加权', uniform: '等权',
}

type Values = Record<string, Value>

export function parameterLimits(preview: WorkbenchExploration | undefined, featureCount: number) {
  const minTraining = Math.min(...(preview?.foldSizes.map(fold => fold.training) ?? []))
  return { neighbors: Math.min(100, minTraining), components: Math.min(32, minTraining, featureCount) }
}

export function ModelingAlgorithmParameters({ name, label, preview, featureCount, edited, disabled, dual, onChange }: {
  name: string
  label: string
  preview?: WorkbenchExploration
  featureCount: number
  edited?: Values
  disabled: boolean
  dual: boolean
  onChange: (values?: Values) => void
}) {
  const fields = fieldsByAlgorithm[name] ?? []
  const options = preview?.candidateOptions?.[name] ?? []
  const limits = parameterLimits(preview, featureCount)
  const defaults: Values = Object.fromEntries(fields.map(field => [field.key, field.value]))
  if (name !== 'EXTRA_TREES' && 'seed' in defaults) defaults.seed = preview?.modelSeed ?? seed.value
  if (name === 'KNN') defaults.neighbors = Math.min(5, limits.neighbors)
  if (name === 'PLS') defaults.components = Math.min(2, limits.components)
  Object.assign(defaults, options[0])
  const config = { ...defaults, ...edited }
  const alternatives = fields.flatMap(field => {
    const values = [...new Set(options.map(option => option[field.key]))]
    return values.length > 1 ? [field.label + ' ' + values.join('、')] : []
  })
  return <div className="wb-param-panel">
    <div className="modeling-config-fields">
      {fields.filter(field => {
        if (field.key === 'logWeight') return dual
        if (field.key === 'gammaMode') return config.kernel !== 'linear'
        if (field.key === 'gamma') return config.kernel !== 'linear' && config.gammaMode === 'fixed'
        return true
      }).map(field => {
        const change = (value: Value) => onChange({ ...config, [field.key]: value })
        const inputLabel = label + ' ' + field.label
        return <label key={field.key}>{field.label}{'options' in field
          ? <Select aria-label={inputLabel} disabled={disabled} value={String(config[field.key])}
            onChange={change} options={field.options.map(option => ({ value: option, label: choiceLabels[option] ?? option }))} />
          : <InputNumber aria-label={inputLabel} disabled={disabled} value={Number(config[field.key])}
            min={field.min} max={field.key === 'neighbors' || field.key === 'components' ? limits[field.key] : field.max} step={field.step} precision={field.step === 1 ? 0 : undefined}
            onChange={next => change(next ?? defaults[field.key]!)} />}
        </label>
      })}
    </div>
    {edited ? <Button type="link" size="small" icon={<UndoOutlined />} disabled={disabled}
      onClick={() => onChange()}>恢复推荐值</Button>
      : alternatives.length > 0 && <small>交叉验证 · {alternatives.join('，')}</small>}
  </div>
}
