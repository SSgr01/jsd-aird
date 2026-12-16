import { Collapse, InputNumber, Radio, Select, Typography } from 'antd'
import type { AutomaticTrainingPlan } from '@/services/ai-rnd/modeling-workbench-api'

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

export function ModelingAlgorithmParameters({ algorithms, plan, disabled, onChange }: {
  algorithms: { value: string; label: string }[]
  plan: AutomaticTrainingPlan
  disabled: boolean
  onChange: (parameters: AutomaticTrainingPlan['algorithmParameters']) => void
}) {
  const configurable = algorithms.filter(({ value }) => plan.algorithms?.includes(value) && fieldsByAlgorithm[value])
  const fixed = plan.algorithmParameters ?? {}
  const update = (key: string, parameters?: Record<string, Value>) => {
    const next = { ...fixed }
    if (parameters) next[key] = parameters
    else delete next[key]
    onChange(Object.keys(next).length ? next : undefined)
  }
  if (!configurable.length) return null

  return <Collapse className="modeling-algorithm-parameters" items={configurable.map(({ value, label }) => {
    const config = fixed[value]
    const fields = fieldsByAlgorithm[value]!
    const panelLabel = `${label} · ${config ? '固定参数' : '系统预设'}`
    return { key: value, label: panelLabel, children: <>
      <Radio.Group aria-label={`${label}参数方式`} disabled={disabled} value={config ? 'FIXED' : 'PRESET'}
        onChange={event => update(value, event.target.value === 'FIXED' ? Object.fromEntries(fields.map(field => [field.key, field.value])) : undefined)}>
        <Radio.Button value="PRESET">系统预设</Radio.Button>
        <Radio.Button value="FIXED">固定参数</Radio.Button>
      </Radio.Group>
      {config ? <div className="modeling-config-fields">
        {fields.filter(field => value !== 'SVR'
          || (field.key !== 'gammaMode' || config.kernel !== 'linear')
          && (field.key !== 'gamma' || config.kernel !== 'linear' && config.gammaMode === 'fixed')).map(field => {
          const change = (next: Value) => update(value, { ...config, [field.key]: next })
          const inputLabel = `${label} ${field.label}`
          return <label key={field.key}>{field.label}{'options' in field
            ? <Select aria-label={inputLabel} disabled={disabled} value={String(config[field.key] ?? field.value)}
              onChange={change} options={field.options.map(option => ({ value: option, label: choiceLabels[option] ?? option }))} />
            : <InputNumber aria-label={inputLabel} disabled={disabled} value={Number(config[field.key] ?? field.value)}
              min={field.min} max={field.max} step={field.step} precision={field.step === 1 ? 0 : undefined}
              onChange={next => change(next ?? field.value)} />}
          </label>
        })}
      </div> : <Typography.Paragraph type="secondary">由系统提交该算法的预设候选。切换到固定参数后只提交填写的这一组。</Typography.Paragraph>}
    </> }
  })} />
}
