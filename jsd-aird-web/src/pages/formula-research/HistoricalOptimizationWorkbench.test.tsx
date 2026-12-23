import { App } from 'antd'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError } from '@/services/http/errors'
import { HistoricalOptimizationWorkbench } from './HistoricalOptimizationWorkbench'

const api = vi.hoisted(() => ({
  historyDatasets: vi.fn(), historyDataset: vi.fn(), submit: vi.fn(), run: vi.fn(),
  observations: vi.fn(), saveObservations: vi.fn(), nextRound: vi.fn(), loop: vi.fn(), draftReceipt: vi.fn(), createDraft: vi.fn(), reviewExperience: vi.fn(),
}))

vi.mock('@/services/ai-rnd/optimization-api', () => ({ optimizationApi: api }))

const dataset = {
  id: 'template-version-1', name: '涂层历史数据', rowCount: 8,
  columns: [
    { code: 'input:temperature', name: '烘烤温度', kind: 'NUMERIC', unit: '℃', filledCount: 8 },
    { code: 'input:time', name: '烘烤时间', kind: 'NUMERIC', unit: 'min', filledCount: 8 },
    { code: 'result:gloss', name: '60°光泽', kind: 'NUMERIC', unit: 'GU', filledCount: 8 },
  ],
  rows: Array.from({ length: 8 }, (_, index) => ({
    id: `experiment-${index}`, versionId: `version-${index}`, label: `EXP-${index + 1}`, title: `涂层实验 ${index + 1}`,
    values: { 'input:temperature': 20 + index * 2, 'input:time': 5 + index, 'result:gloss': 35 + index * 1.4 },
  })),
}

const compositionDataset = {
  ...dataset,
  id: 'formula-template-version',
  name: '树脂配方历史数据',
  columns: [
    { code: 'formula:00000000-0000-0000-0000-000000000001', name: '助剂比例', kind: 'NUMERIC', unit: '%', compositionBasis: 'MASS_PERCENT', filledCount: 8, semanticType: 'MATERIAL_RATIO', materialId: '00000000-0000-0000-0000-000000000001', mappingStatus: 'MAPPED' },
    { code: 'formula:00000000-0000-0000-0000-000000000002', name: '树脂 A 比例', kind: 'NUMERIC', unit: '%', compositionBasis: 'MASS_PERCENT', filledCount: 8, semanticType: 'MATERIAL_RATIO', materialId: '00000000-0000-0000-0000-000000000002', mappingStatus: 'MAPPED' },
    { code: 'formula:00000000-0000-0000-0000-000000000003', name: '树脂 B 比例', kind: 'NUMERIC', unit: '%', compositionBasis: 'MASS_PERCENT', filledCount: 8, semanticType: 'MATERIAL_RATIO', materialId: '00000000-0000-0000-0000-000000000003', mappingStatus: 'MAPPED' },
    { code: 'result:wear', name: '耐磨次数', kind: 'NUMERIC', unit: '次', filledCount: 8 },
  ],
  rows: Array.from({ length: 8 }, (_, index) => ({
    id: `formula-experiment-${index}`, versionId: `formula-version-${index}`, label: `配方实验 ${index + 1}`, title: `配方实验 ${index + 1}`,
    values: {
      'formula:00000000-0000-0000-0000-000000000001': 52 + index * 0.2,
      'formula:00000000-0000-0000-0000-000000000002': 3 + index * 0.1,
      'formula:00000000-0000-0000-0000-000000000003': 45 - index * 0.3,
      'result:wear': 850 + index * 15,
    },
  })),
}

const sparseDataset = {
  ...dataset,
  id: 'sparse-template',
  name: '稀疏配方记录',
  rowCount: 1,
  rows: dataset.rows.slice(0, 1),
}

const completedRun = {
  id: 'run-1', executionStatus: 'SUCCEEDED', outcomeStatus: 'SUCCEEDED', progress: 100,
  requestedCandidateCount: 1, actualCandidateCount: 1, missingStrategies: [], missingStrategyReasons: {},
  candidates: [{ id: 'candidate-1', candidateNo: 1, strategy: 'HISTORICAL_BO', title: '候选方案 1',
    formula: {}, inputs: { 'input:temperature': 29.123456, 'input:time': 8.54321 },
    results: { targets: [{ targetId: 'result:gloss', targetName: '60°光泽', status: 'SUCCEEDED', result: { resultType: 'CONTINUOUS', value: 49.1, lower: 45.2, upper: 53, unit: 'GU' } }] },
    quality: {}, applicability: {}, ruleCheck: {}, score: 0, targetTotal: 0, baselineDistance: 0, changes: {}, strategyEvidence: {}, risks: [],
  }],
  frozenBaseline: {}, frozenRequest: { datasetSnapshot: dataset, mode: 'HISTORICAL_GP_BO', datasetId: dataset.id, datasetName: dataset.name,
    target: 'result:gloss', targetName: '60°光泽', direction: 'MAXIMIZE', candidateCount: 1,
    features: [{ code: 'input:temperature', kind: 'NUMERIC', minimum: 20, maximum: 34 }, { code: 'input:time', kind: 'NUMERIC', minimum: 5, maximum: 12 }],
    rows: dataset.rows.map(row => ({ ...row.values })), columns: dataset.columns },
  modelBindings: {}, requestId: 'request-1', updatedAt: new Date().toISOString(), searchEngine: 'GAUSSIAN_PROCESS_EI',
  searchStrategy: 'EXPECTED_IMPROVEMENT', searchEvidence: { trainingRowCount: 8 },
}

const chooseXYButton = () => screen.getByRole('button', { name: /下一步：选择字段/ })

describe('HistoricalOptimizationWorkbench', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    window.history.replaceState({}, '', '/')
    api.historyDatasets.mockResolvedValue({ items: [
      { id: dataset.id, name: dataset.name, rowCount: dataset.rowCount, updatedAt: '' },
      { id: 'sparse-template', name: '稀疏配方记录', rowCount: 1, updatedAt: '' },
    ] })
    api.historyDataset.mockImplementation((id: string) => id === sparseDataset.id ? sparseDataset : dataset)
    api.submit.mockResolvedValue({ runId: completedRun.id, executionStatus: 'QUEUED', pollAfterMs: 1000 })
    api.run.mockResolvedValue(completedRun)
    api.observations.mockResolvedValue({ observations: [] })
    api.loop.mockResolvedValue({runs: []})
  })

  it('shows boundary factors and evaluates prediction error only on current same-condition readings', async () => {
    const first = { ...completedRun.candidates[0], applicability: {
      nearSearchBoundary: ['input:time'], outsideObservedRange: ['input:temperature'],
    } }
    const second = { ...first, id: 'candidate-2', title: '候选方案 2', applicability: {} }
    api.run.mockResolvedValue({ ...completedRun, candidates: [first, second] })
    api.loop.mockResolvedValue({ runs: [{
      runId: completedRun.id, comparableCount: 2, experiments: [],
      observations: [
        { candidateId: first.id, value: 51.1, comparisonStatus: 'COMPARABLE', metrics: { residual: 2, inputChanges: {} } },
        { candidateId: second.id, value: 44.1, comparisonStatus: 'COMPARABLE', metrics: { residual: -5, inputChanges: { 'input:time': {} } } },
        { candidateId: first.id, value: 31.1, comparisonStatus: 'NOT_CURRENT', metrics: { residual: -18, inputChanges: {} } },
      ],
    }] })

    window.history.replaceState({}, '', '/assistant/experiment-optimization?runId=run-1')
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    fireEvent.click(await screen.findByRole('button', { name: '刷新实验关联' }))
    expect((await screen.findAllByText('实测 − 预测 +2 GU')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('执行条件已调整').length).toBeGreaterThan(0)
    expect(screen.getAllByText('接近搜索边界').length).toBeGreaterThan(0)
    expect(screen.getAllByText('超出历史实测范围').length).toBeGreaterThan(0)
    expect(screen.queryByText(/实测 − 预测 [-−](5|18) GU/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '结果分析' }))
    expect(screen.getByText('2 GU')).toBeInTheDocument()
    expect(screen.getByText(/1 条同条件正式读数/)).toBeInTheDocument()
  })

  it('filters the Pareto batch and compares each target only under matching conditions', async () => {
    const objectives = [
      { code: 'result:gloss', name: '光泽', unit: 'GU', direction: 'MAXIMIZE' },
      { code: 'result:size', name: '细度（μm）', unit: 'μm', direction: 'MATCH', targetValue: 9, tolerance: 1 },
    ]
    const first = { ...completedRun.candidates[0], quality: { pareto: true, compromiseScore: 96 },
      results: { targets: [...completedRun.candidates[0]!.results.targets,
        { targetId: 'result:size', result: { value: 10, lower: 8, upper: 12 } }] } }
    const second = { ...first, id: 'candidate-2', title: '候选方案 2', quality: { pareto: false, compromiseScore: 80 } }
    api.run.mockResolvedValue({ ...completedRun, frozenRequest: { ...completedRun.frozenRequest, objectives }, candidates: [first, second] })
    api.loop.mockResolvedValue({ runs: [{ runId: completedRun.id, comparableCount: 2, experiments: [], observations: [
      { candidateId: first.id, value: 51.1, comparisonStatus: 'COMPARABLE',
        metrics: { objectiveValues: { 'result:gloss': 51.1, 'result:size': 7 } } },
      { candidateId: second.id, value: 40, comparisonStatus: 'COMPARABLE',
        metrics: { inputChanges: { time: {} }, objectiveValues: { 'result:gloss': 40, 'result:size': 15 } } },
    ] }] })
    window.history.replaceState({}, '', '/assistant/experiment-optimization?runId=run-1')
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    fireEvent.click(await screen.findByRole('button', { name: '刷新实验关联' }, { timeout: 15000 }))
    expect(await screen.findByText('实测 7 · 偏差 -3', {}, { timeout: 15000 })).toBeInTheDocument()
    expect(screen.getByText('实测 15 · 条件已调整')).toBeInTheDocument()
    expect(screen.queryByText('细度（μm）（μm）')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /仅看帕累托方案/ }))
    expect(screen.queryByText('候选方案 2')).not.toBeInTheDocument()
    expect(screen.getByText('候选方案 1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '结果分析' }))
    expect(screen.getByText('3', { selector: 'strong' })).toBeInTheDocument()
  })

  it('submits a one-time historical surrogate recommendation and shows its diagnostics', async () => {
    api.run.mockResolvedValue({ ...completedRun, requestedCandidateCount: 3,
      frozenRequest: { ...completedRun.frozenRequest, algorithm: 'HISTORICAL_OLS', taskTitle: '涂层配方筛选' },
      searchEvidence: { trainingConditionCount: 6, duplicateTrainingRowCount: 2, crossValidationMae: 0.74 },
    })
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench startNew startSurrogate initialSetup={{
      handoffId: 'surrogate-setup', taskTitle: '涂层配方筛选', datasetIds: [dataset.id], xColumns: ['input:temperature'],
      selectedRowIdsByDataset: { [dataset.id]: dataset.rows.slice(1).map(row => row.id) },
      yColumn: 'result:gloss', direction: 'MAXIMIZE', nominalTarget: {}, roundPolicy: { groupsPerRound: 4 }, recommendationCount: 3,
    }} /></MemoryRouter></App>)
    const generate = await screen.findByRole('button', { name: '生成推荐方案' })
    await waitFor(() => expect(generate).toBeEnabled())
    expect(screen.getByText('推荐设置')).toBeInTheDocument()
    expect(screen.queryByText('实验预算')).not.toBeInTheDocument()
    fireEvent.click(generate)
    fireEvent.click(await screen.findByRole('tab', { name: '结果分析' }))
    expect(await screen.findByText('0.74 GU')).toBeInTheDocument()
    expect(screen.getByText('合并的同条件记录')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '用正式结果优化下一轮' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '涂层配方筛选' })).toBeInTheDocument()
    expect(api.submit.mock.calls[0]?.[0]).toMatchObject({ algorithm: 'HISTORICAL_OLS', candidateCount: 3, taskTitle: '涂层配方筛选' })
    expect(api.submit.mock.calls[0]?.[0]).not.toHaveProperty('roundPolicy')
    expect(api.submit.mock.calls[0]?.[0]).toMatchObject({
      selectedRowIdsByDataset: { [dataset.id]: dataset.rows.slice(1).map(row => row.id) },
      bounds: { 'input:temperature': { minimum: 22, maximum: 34 } },
    })
  })

  it('keeps a failed selection visible and retries only the unread table', async () => {
    const second = { ...dataset, id: 'second-table', name: '耐水性记录' }
    api.historyDatasets.mockResolvedValue({ items: [dataset, second] })
    api.historyDataset.mockImplementation((id: string) =>
      id === second.id ? Promise.reject(new Error('读取失败')) : Promise.resolve(dataset))
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    fireEvent.click(await screen.findByText(dataset.name))
    await waitFor(() => expect(chooseXYButton()).toBeEnabled())
    fireEvent.click(screen.getByText(second.name))
    expect(await screen.findByText('所选数据暂时无法读取，已保留选择。')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: new RegExp(second.name) })).toBeChecked()
    expect(api.historyDataset).toHaveBeenCalledTimes(2)
    api.historyDataset.mockResolvedValue(second)
    fireEvent.click(screen.getByRole('button', { name: /重新读取/ }))
    await waitFor(() => expect(chooseXYButton()).toBeEnabled())
    expect(api.historyDataset).toHaveBeenCalledTimes(3)
    expect(api.historyDataset.mock.calls[2]?.[0]).toBe(second.id)
    expect(screen.queryByText('所选数据暂时无法读取，已保留选择。')).not.toBeInTheDocument()
  })

  it('shows loading and ignores a late failure after the table is deselected', async () => {
    let reject!: (reason: Error) => void
    api.historyDataset.mockReturnValue(new Promise((_, fail) => { reject = fail }))
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    fireEvent.click(await screen.findByText(dataset.name))
    expect(await screen.findByText('正在读取所选实验数据…')).toBeInTheDocument()
    fireEvent.click(screen.getByText(dataset.name))
    reject(new Error('读取失败'))
    await waitFor(() => expect(screen.queryByText('正在读取所选实验数据…')).not.toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('选好数据后在这里预览')).toBeInTheDocument()
  })

  it('selects arbitrary measured X/Y columns and submits a direct historical GP optimization', async () => {
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    await screen.findByText('涂层历史数据')
    fireEvent.click(screen.getByText('涂层历史数据'))
    await waitFor(() => expect(chooseXYButton()).toBeEnabled())
    fireEvent.click(chooseXYButton())

    fireEvent.click(screen.getByRole('checkbox', { name: /烘烤温度/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /烘烤时间/ }))
    fireEvent.click(screen.getByRole('radio', { name: /60°光泽/ }))
    const setRangeButton = screen.getByRole('button', { name: /下一步：设置范围/ })
    expect(setRangeButton).toBeDefined()
    fireEvent.click(setRangeButton)
    fireEvent.click(screen.getByRole('button', { name: '开始优化' }))

    await waitFor(() => expect(api.submit).toHaveBeenCalledOnce())
    expect(api.submit.mock.calls[0]?.[0]).toMatchObject({
      mode: 'HISTORICAL_GP_BO', datasetId: dataset.id, datasetIds: [dataset.id],
      selectedRowIdsByDataset: { [dataset.id]: dataset.rows.map(row => row.id) },
      yColumn: 'result:gloss', direction: 'MAXIMIZE',
      xColumns: ['input:temperature', 'input:time'],
    })
    expect(await screen.findByRole('heading', { name: '候选方案与实验读数' })).toBeInTheDocument()
    expect(screen.getByText('49.1')).toBeInTheDocument()
    expect(screen.getByText('29.123')).toBeInTheDocument()
    expect(screen.getByText('8.543')).toBeInTheDocument()
    expect(screen.queryByText('49.1 GU')).not.toBeInTheDocument()
  })

  it('allows a small table to be combined and explains the minimum selected row count', async () => {
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    const sparseName = await screen.findByText('稀疏配方记录')
    const sparseDataset = sparseName.closest('button')
    expect(sparseDataset).not.toBeNull()
    expect(sparseDataset).toBeEnabled()
    fireEvent.click(sparseDataset!)
    expect(await screen.findByText(/至少勾选 4 条记录后继续/)).toBeInTheDocument()
    expect(chooseXYButton()).toBeDisabled()
  })

  it('merges multiple tables and submits only the rows that remain checked', async () => {
    const second = {
      ...dataset, id: 'template-version-2', name: '涂层补充数据', rowCount: 8,
      rows: dataset.rows.map((row, index) => ({ ...row, id: `experiment-extra-${index}`, versionId: `version-extra-${index}`, label: `SUP-${index + 1}` })),
    }
    api.historyDatasets.mockResolvedValue({ items: [
      { id: dataset.id, name: dataset.name, rowCount: dataset.rowCount, updatedAt: '' },
      { id: second.id, name: second.name, rowCount: second.rowCount, updatedAt: '' },
    ] })
    api.historyDataset.mockImplementation((id: string) => id === dataset.id ? dataset : second)
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    fireEvent.click(await screen.findByText('涂层历史数据'))
    fireEvent.click(await screen.findByText('涂层补充数据'))
    expect(await screen.findByText('已选 2 张')).toBeInTheDocument()
    expect(await screen.findByText('已选 16 条')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: /^选择实验记录 EXP-1$/ }))
    expect(await screen.findByText('已选 15 条')).toBeInTheDocument()
    fireEvent.click(chooseXYButton())
    fireEvent.click(screen.getByRole('checkbox', { name: /烘烤温度/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /烘烤时间/ }))
    fireEvent.click(screen.getByRole('radio', { name: /60°光泽/ }))
    fireEvent.click(screen.getByRole('button', { name: /下一步：设置范围/ }))
    fireEvent.click(screen.getByRole('button', { name: '开始优化' }))

    await waitFor(() => expect(api.submit).toHaveBeenCalledOnce())
    expect(api.submit.mock.calls[0]?.[0]).toMatchObject({
      datasetIds: [dataset.id, second.id],
      selectedRowIdsByDataset: { [dataset.id]: dataset.rows.slice(1).map(row => row.id), [second.id]: second.rows.map(row => row.id) },
    })
  })

  it('requires all material proportions when optimizing a formula', async () => {
    api.historyDatasets.mockResolvedValue({ items: [
      { id: compositionDataset.id, name: compositionDataset.name, rowCount: compositionDataset.rowCount, updatedAt: '' },
    ] })
    api.historyDataset.mockResolvedValue(compositionDataset)
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    await screen.findByText('树脂配方历史数据')
    fireEvent.click(screen.getByText('树脂配方历史数据'))
    await waitFor(() => expect(chooseXYButton()).toBeEnabled())
    fireEvent.click(chooseXYButton())

    fireEvent.click(screen.getByRole('checkbox', { name: /助剂比例/ }))
    fireEvent.click(screen.getByRole('radio', { name: /耐磨次数/ }))
    expect(await screen.findByText(/配方还缺少材料/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /下一步：设置范围/ })).toBeDisabled()

    fireEvent.click(screen.getByRole('checkbox', { name: /树脂 A 比例/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /树脂 B 比例/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /下一步：设置范围/ })).toBeEnabled())
    expect(screen.queryByText('请同时选择所有材料比例列')).not.toBeInTheDocument()
  })

  it('retains fixed zero materials and prevents infeasible recipe bounds before submission', async () => {
    const stabilizerId = '00000000-0000-0000-0000-000000000004'
    const source = { ...compositionDataset, columns: [...compositionDataset.columns,
      { code: `formula:${stabilizerId}`, name: '稳定剂比例', kind: 'NUMERIC', unit: '%', compositionBasis: 'MASS_PERCENT', semanticType: 'MATERIAL_RATIO', mappingStatus: 'MAPPED', materialId: stabilizerId, filledCount: 8 }],
      rows: compositionDataset.rows.map(row => ({ ...row, values: { ...row.values, [`formula:${stabilizerId}`]: 0 } })) }
    api.historyDataset.mockResolvedValue(source)
    api.historyDatasets.mockResolvedValue({ items: [{ id: source.id, name: source.name, rowCount: 8, updatedAt: '' }] })
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    fireEvent.click(await screen.findByText(source.name))
    await waitFor(() => expect(chooseXYButton()).toBeEnabled())
    fireEvent.click(chooseXYButton())
    fireEvent.click(screen.getByRole('checkbox', { name: /助剂比例/ }))
    expect(screen.getByRole('checkbox', { name: /稳定剂比例/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /稳定剂比例/ })).toBeDisabled()
    expect(screen.getByText('固定 0% · 已纳入配方')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /树脂 A 比例/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /树脂 B 比例/ }))
    fireEvent.click(screen.getByRole('radio', { name: /耐磨次数/ }))
    fireEvent.click(screen.getByRole('button', { name: /下一步：设置范围/ }))
    fireEvent.change(screen.getByRole('spinbutton', { name: '助剂比例最小值' }), { target: { value: '90' } })
    fireEvent.change(screen.getByRole('spinbutton', { name: '助剂比例最大值' }), { target: { value: '95' } })
    expect(screen.getByText(/当前材料比例范围无法合计为 100%/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '开始优化' })).toBeDisabled()
    expect(api.submit).not.toHaveBeenCalled()
  })

  it('keeps mass parts visible but blocks material optimization until the mass percentage basis is confirmed', async () => {
    const source = { ...compositionDataset, columns: compositionDataset.columns.map(column => column.materialId
      ? { ...column, unit: '份', compositionBasis: 'UNSPECIFIED' } : column) }
    api.historyDataset.mockResolvedValue(source)
    api.historyDatasets.mockResolvedValue({ items: [{ id: source.id, name: source.name, rowCount: 8, updatedAt: '' }] })
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    fireEvent.click(await screen.findByText(source.name))
    await waitFor(() => expect(chooseXYButton()).toBeEnabled())
    fireEvent.click(chooseXYButton())
    for (const material of ['助剂比例', '树脂 A 比例', '树脂 B 比例']) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(material) }))
    fireEvent.click(screen.getByRole('radio', { name: /耐磨次数/ }))
    fireEvent.click(screen.getByRole('button', { name: /下一步：设置范围/ }))
    expect(screen.getByText(/计量基准不是质量百分比/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '开始优化' })).toBeDisabled()
    expect(api.submit).not.toHaveBeenCalled()
  })

  it('requires a feasible gram total and submits it with the material ranges', async () => {
    const source = { ...compositionDataset, columns: compositionDataset.columns.map(column => column.materialId
      ? { ...column, unit: 'g', compositionBasis: 'MASS_AMOUNT', semanticType: 'MATERIAL_AMOUNT' } : column) }
    api.historyDataset.mockResolvedValue(source)
    api.historyDatasets.mockResolvedValue({ items: [{ id: source.id, name: source.name, rowCount: 8, updatedAt: '' }] })
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    fireEvent.click(await screen.findByText(source.name))
    await waitFor(() => expect(chooseXYButton()).toBeEnabled())
    fireEvent.click(chooseXYButton())
    for (const material of ['助剂比例', '树脂 A 比例', '树脂 B 比例']) fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(material) }))
    fireEvent.click(screen.getByRole('radio', { name: /耐磨次数/ }))
    fireEvent.click(screen.getByRole('button', { name: /下一步：设置范围/ }))
    fireEvent.change(screen.getByRole('spinbutton', { name: '助剂比例最小值' }), { target: { value: '110' } })
    fireEvent.change(screen.getByRole('spinbutton', { name: '助剂比例最大值' }), { target: { value: '150' } })
    const start = screen.getByRole('button', { name: '开始优化' })
    expect(start).toBeDisabled()
    const total = screen.getByRole('spinbutton', { name: '本轮配方总量（g）' })
    fireEvent.change(total, { target: { value: '100' } })
    expect(start).toBeDisabled()
    expect(screen.getByText(/材料上下限无法合计/)).toBeInTheDocument()
    fireEvent.change(total, { target: { value: '180' } })
    expect(start).toBeEnabled()
    expect(screen.queryByText(/合计为 100%/)).not.toBeInTheDocument()
    fireEvent.click(start)
    await waitFor(() => expect(api.submit).toHaveBeenCalledOnce())
    expect(api.submit.mock.calls[0]?.[0]).toMatchObject({ formulaTotal: 180 })
  })

  it('submits only the selected experience suggestions', async () => {
    const hypothesis = { kind: 'HYPOTHESIS', text: '对照确认温度影响' }
    api.reviewExperience.mockResolvedValue({ status: 'GENERATED', suggestions: [
      { kind: 'GROUPS', text: '本轮安排两组实验', groups: 2 }, hypothesis,
    ] })
    api.loop.mockResolvedValue({ runs: [{ runId: 'run-1', comparableCount: 1, experiments: [], observations: [] }] })
    api.nextRound.mockResolvedValue({ runId: 'run-2', executionStatus: 'QUEUED', pollAfterMs: 1000 })
    api.run.mockImplementation((id: string) => Promise.resolve({ ...completedRun, id }))
    window.history.replaceState({}, '', '/assistant/experiment-optimization?runId=run-1')
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    const experienceButton = await screen.findByText('补充本轮依据')
    await waitFor(() => expect(experienceButton.closest('button')).toBeEnabled())
    fireEvent.click(experienceButton)
    fireEvent.change(screen.getByLabelText('本轮判断或观察'), { target: { value: '温度可能有影响' } })
    fireEvent.click(screen.getByText('AI 整理建议'))
    fireEvent.click(await screen.findByRole('checkbox', { name: /对照确认温度影响/ }))
    fireEvent.click(screen.getByText('确认并生成下一轮'))
    await waitFor(() => expect(api.nextRound).toHaveBeenCalledWith('run-1', expect.any(String), {
      context: { note: '温度可能有影响', references: [] }, adopted: [hypothesis],
    }))
  })

  it('saves measured results, starts the next round, and restores it after a refresh', async () => {
    const secondRun = {
      ...completedRun,
      id: 'run-2',
      frozenRequest: {
        ...completedRun.frozenRequest,
        rows: [...dataset.rows.map(row => row.values), {
          'input:temperature': 29, 'input:time': 8, 'result:gloss': 51.2,
        }],
      },
      searchEvidence: { trainingRowCount: 9 },
    }
    api.run.mockImplementation((id: string) => id === 'run-2' ? secondRun : completedRun)
    api.saveObservations.mockResolvedValue({ observations: [
      { candidateId: 'candidate-1', fieldCode: 'result:gloss', value: 51.2, updatedAt: new Date().toISOString() },
    ], savedCount: 1 })
    api.nextRound.mockResolvedValue({ runId: 'run-2', executionStatus: 'QUEUED', pollAfterMs: 1000 })

    window.history.replaceState({}, '', '/assistant/experiment-optimization?runId=run-1')
    const view = render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)

    await screen.findByRole('heading', { name: '候选方案与实验读数' })
    const nextRoundButton = screen.getByRole('button', { name: '用正式结果优化下一轮' })
    expect(nextRoundButton).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '暂存读数' }))
    expect(await screen.findByText('至少填写一个方案的 Y 实测值')).toBeInTheDocument()
    expect(api.saveObservations).not.toHaveBeenCalled()

    const observedValue = screen.getByRole('spinbutton', { name: /候选方案 1待处理读数/ })
    fireEvent.change(observedValue, { target: { value: '51.2' } })
    fireEvent.blur(observedValue)
    fireEvent.click(screen.getByRole('button', { name: '暂存读数' }))
    await waitFor(() => expect(api.saveObservations).toHaveBeenCalledWith('run-1', [
      { candidateId: 'candidate-1', fieldCode: 'result:gloss', value: 51.2 },
    ]))
    expect(screen.getByRole('button', { name: '用正式结果优化下一轮' })).toBeDisabled()
    api.loop.mockResolvedValue({runs: [{comparableCount:1,experiments:[]}]})
    fireEvent.click(screen.getByRole('button', {name: '刷新实验关联'}))
    await waitFor(() => expect(screen.getByRole('button', { name: '用正式结果优化下一轮' })).toBeEnabled())

    fireEvent.click(screen.getByRole('button', { name: '用正式结果优化下一轮' }))
    await waitFor(() => expect(api.nextRound).toHaveBeenCalledOnce())
    await waitFor(() => expect(window.location.search).toBe('?runId=run-2'))
    fireEvent.click(await screen.findByRole('tab', { name: '结果分析' }))
    await screen.findByText(/使用 9 条实验记录学习/)
    expect(api.nextRound).toHaveBeenCalledWith('run-1', expect.any(String))
    expect(window.location.search).toBe('?runId=run-2')

    view.unmount()
    localStorage.clear()
    api.run.mockClear()
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    expect(await screen.findByRole('spinbutton', { name: /候选方案 1待处理读数/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '结果分析' }))
    await screen.findByText(/使用 9 条实验记录学习/)
    expect(api.run).toHaveBeenCalledWith('run-2')
  })

  it('keeps the setup editable and explains structured data shortage when optimization is rejected', async () => {
    api.submit.mockRejectedValueOnce(new HttpError('internal details', 'INSUFFICIENT_DATA', 400))
    render(<App><MemoryRouter><HistoricalOptimizationWorkbench /></MemoryRouter></App>)
    await screen.findByText('涂层历史数据')
    fireEvent.click(screen.getByText('涂层历史数据'))
    await waitFor(() => expect(chooseXYButton()).toBeEnabled())
    fireEvent.click(chooseXYButton())
    fireEvent.click(screen.getByRole('checkbox', { name: /烘烤温度/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /烘烤时间/ }))
    fireEvent.click(screen.getByRole('radio', { name: /60°光泽/ }))
    fireEvent.click(screen.getByRole('button', { name: /下一步：设置范围/ }))
    fireEvent.click(screen.getByRole('button', { name: '开始优化' }))

    expect(await screen.findByText('符合条件的完整实验记录不足，请补齐记录或调整 X/Y。')).toBeInTheDocument()
    expect(api.submit).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: '开始优化' })).toBeEnabled()
  })
})
