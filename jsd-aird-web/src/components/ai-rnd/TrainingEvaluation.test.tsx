import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TrainingEvaluation } from './TrainingEvaluation'

describe('training evaluation', () => {
  it('separates fitted and held-out metrics, explains units and marks the selected candidate', () => {
    render(<TrainingEvaluation numeric unit="次" metrics={{ selectedCandidateId: 'ridge-1', selectionMetric: 'mae', validationFolds: 4,
      mae: 44.4253, rmse: 60, r2: .7231, trainingMetrics: { mae: .5, rmse: .8, r2: .99 }, baselineMetrics: { mae: 80 },
      comparison: [{ candidateId: 'linear-1', algorithm: 'LINEAR_REGRESSION', mae: 70 }, { candidateId: 'ridge-1', algorithm: 'RIDGE', parameters: { alpha: .01 }, mae: 44.4253 }],
    }} />)
    expect(screen.queryByText('训练数据')).not.toBeInTheDocument()
    expect(screen.getByText('开发集交叉验证（4 折）')).toBeInTheDocument()
    expect(screen.getByText('本次选用 岭回归')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: '评分对照' })).getByText('44.425 次')).toBeInTheDocument()
    fireEvent.click(screen.getByText('训练拟合与参考基线'))
    expect(screen.getByText('训练数据')).toBeInTheDocument()
    expect(screen.getByText('0.5 次')).toBeInTheDocument()
    expect(screen.getByText(/2 组完成 · 按交叉验证平均绝对误差（MAE）从低到高选取/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('预测方法对比（2 组）'))
    expect(screen.getByText('岭回归')).toBeInTheDocument()
    expect(screen.getByText('已选')).toBeInTheDocument()
    expect(screen.getByText('正则化强度 0.01')).toBeInTheDocument()
  })

  it('shows classification scores as percentages while keeping probability loss numeric', () => {
    render(<TrainingEvaluation numeric={false} metrics={{ accuracy: .5, macroF1: .3333, logLoss: .6931,
      trainingMetrics: { accuracy: 1, macroF1: 1, logLoss: .01 }, selectionMetric: 'logLoss' }} />)
    expect(screen.getByText('50.0%')).toBeInTheDocument()
    fireEvent.click(screen.getByText('训练拟合与参考基线'))
    expect(screen.getAllByText('100.0%')).toHaveLength(2)
    expect(screen.getByText('0.693')).toBeInTheDocument()
    expect(screen.getAllByRole('rowheader')[0]).toHaveTextContent('概率损失')
    expect(screen.queryByText(/本次选用/)).not.toBeInTheDocument()
  })

  it('describes a fixed ExtraTrees blend without ranking it against other algorithms', () => {
    render(<TrainingEvaluation numeric metrics={{
      trainingPlan: { algorithms: ['EXTRA_TREES'], targetTransform: 'DUAL_LOG' },
      selectedAlgorithm: 'EXTRA_TREES', selectedCandidateId: 'EXTRA_TREES:0', candidateCount: 1,
      searchExecution: { available: 1, attempted: 1, stopReason: 'CANDIDATES_EXHAUSTED' },
      comparison: [{ candidateId: 'EXTRA_TREES:0', algorithm: 'EXTRA_TREES', parameters: { nEstimators: 180 }, r2: .4763 }],
      selectionMetric: 'r2', splitRule: 'FIXED_FOLDS', fixedFoldFieldName: '预设折号',
      r2: .4763, mae: 408.912, rmse: 564.363, trainingMetrics: { r2: .909 },
      foldSizes: [{ training: 118, validation: 30 }, { training: 30, validation: 118 }],
      independentTest: { rowCount: 34, groupCount: 33, metrics: { r2: .7685 } },
    }} />)
    expect(screen.getByText('本次选用 ExtraTrees（原值与对数融合）')).toBeInTheDocument()
    expect(screen.getByText('固定参数 · 1 组融合候选')).toBeInTheDocument()
    expect(screen.queryByText(/预测方法对比|选模指标|从高到低|预设折号|树数量/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('拟合度（R²）主指标0.47630.7685')
    fireEvent.click(screen.getByText('划分与逐折样本量（2 折）'))
    expect(screen.getByText(/折号字段 预设折号/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('模型参数与评分'))
    expect(screen.getByText('树数量 180')).toBeInTheDocument()
  })

  it('keeps a partially completed search distinct from a single fixed configuration', () => {
    render(<TrainingEvaluation numeric metrics={{ selectedAlgorithm: 'RIDGE', candidateCount: 1,
      trainingPlan: { algorithms: ['RIDGE'], algorithmParameters: { RIDGE: { alpha: 2 } } },
      searchExecution: { available: 3, attempted: 2, stopReason: 'TIME_BUDGET' },
      failedCandidates: [{ algorithm: 'RIDGE' }], selectionMetric: 'r2', r2: .18 }} />)
    expect(screen.getByText('仅 1 组完成，未作候选比较')).toBeInTheDocument()
    expect(screen.getByText('1 组失败')).toBeInTheDocument()
    expect(screen.getByText('达到时间预算')).toBeInTheDocument()
    expect(screen.queryByText(/固定参数|选模指标/)).not.toBeInTheDocument()
  })

  it('keeps extreme negative scores readable alongside four-decimal fixed-fold scores', () => {
    const outlier = -3.6670279669976206e21
    render(<TrainingEvaluation numeric metrics={{ splitRule: 'FIXED_FOLDS', selectionMetric: 'r2', r2: .4829,
      selectedAlgorithm: 'LASSO', comparison: [
        { algorithm: 'LASSO', r2: .4829 }, { algorithm: 'LINEAR_REGRESSION', r2: outlier },
      ] }} />)
    expect(screen.getByText(/按交叉验证拟合度（R²）从高到低选取/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('预测方法对比（2 组）'))
    expect(screen.getByText('-3.67e+21')).toHaveAttribute('title', String(outlier))
  })
})
