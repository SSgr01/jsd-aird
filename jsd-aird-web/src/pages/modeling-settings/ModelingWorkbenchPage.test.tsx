/* eslint-disable @typescript-eslint/unbound-method */
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { renderWithoutAntdStyles } from '@/test/render-without-antd-styles'

import { AppProviders } from '@/app/providers/AppProviders'
import { modelingWorkbenchApi } from '@/services/ai-rnd/modeling-workbench-api'
import { researchSourceTableApi } from '@/services/ai-rnd/optimization-api'
import { HttpError } from '@/services/http/errors'
import { useAuthStore } from '@/stores/auth-store'
import { ModelingWorkbenchPage } from './ModelingWorkbenchPage'
import type { ReactElement } from 'react'

const workbenchDraftKey = 'ai-modeling-workbench:v2:anonymous:draft'

vi.mock('@/services/ai-rnd/modeling-workbench-api', () => ({
  modelingWorkbenchApi: {
    explore: vi.fn().mockResolvedValue({ rowIds: [], foldSizes: [] }),
    diagnose: vi.fn().mockResolvedValue({ status: 'DISABLED' }),
    datasets: vi.fn(),
    dataset: vi.fn(),
    selection: vi.fn(),
    pairedSelection: vi.fn(),
    batches: vi.fn(),
    experiments: vi.fn(),
    train: vi.fn(),
    run: vi.fn(),
    register: vi.fn(),
  },
}))

vi.mock('./ModelingExperimentSelector', () => ({ ModelingExperimentSelector: ({ id, onChange }: { id: string; onChange: (ids: string[]) => void }) => <button onClick={() => onChange([`experiment-${id}`])}>测试选中 {id}</button> }))

const dataset = {
  id: 'dataset-1', name: 'UV涂层实验', rowCount: 8,
  columns: [
    { code: 'temperature', name: '温度', kind: 'NUMERIC' as const, unit: '°C', filledCount: 8 },
    { code: 'substrate', name: '基材', kind: 'CATEGORICAL' as const, filledCount: 8 },
    { code: 'gloss', name: '60°光泽度', kind: 'NUMERIC' as const, unit: 'GU', filledCount: 8 },
  ],
  rows: Array.from({ length: 8 }, (_, index) => ({
    id: `row-${index + 1}`, sourceExperimentId: `experiment-dataset-1`, versionId: `version-${index + 1}`, label: `EXP-${index + 1}`, title: `实验 ${index + 1}`,
    values: { temperature: 20 + index, substrate: index % 2 ? 'PET' : 'PC', gloss: 60 + index * 2 },
  })),
}

const resinId = '00000000-0000-0000-0000-000000000011'
const additiveId = '00000000-0000-0000-0000-000000000012'
const formulaDataset = {
  id: 'formula-dataset', name: '配方实验', rowCount: 8,
  columns: [
    { code: `formula:${resinId}`, name: '树脂比例', kind: 'NUMERIC' as const, unit: '%', filledCount: 8,
      semanticType: 'MATERIAL_RATIO' as const, materialId: resinId, mappingStatus: 'MAPPED' as const },
    { code: `formula:${additiveId}`, name: '助剂比例', kind: 'NUMERIC' as const, unit: '%', filledCount: 8,
      semanticType: 'MATERIAL_RATIO' as const, materialId: additiveId, mappingStatus: 'MAPPED' as const },
    { code: 'unmapped-formula:legacy-filler', name: '旧填料比例（未绑定材料）', kind: 'NUMERIC' as const, unit: '%', filledCount: 8,
      semanticType: 'MATERIAL_RATIO' as const, mappingStatus: 'UNMAPPED' as const },
    { code: 'result:gloss', name: '光泽', kind: 'NUMERIC' as const, unit: 'GU', filledCount: 8 },
  ],
  rows: Array.from({ length: 8 }, (_, index) => ({
    id: `formula-row-${index + 1}`, versionId: `formula-version-${index + 1}`, label: `S-${index + 1}`, title: `配方实验 ${index + 1}`,
    values: { [`formula:${resinId}`]: 70 - index, [`formula:${additiveId}`]: 30 + index,
      'unmapped-formula:legacy-filler': index + 1, 'result:gloss': 60 + index },
  })),
}

const trainedRun = {
  datasetSnapshot: { ...dataset, sourceDatasetIds: [dataset.id] },
  selectedRowIdsByDataset: { [dataset.id]: dataset.rows.map(row => row.id) },
  id: 'run-1', datasetName: dataset.name, status: 'SUCCEEDED' as const, progress: 100, currentStage: 'SUCCEEDED', rowCount: 8,
  xColumns: [dataset.columns[0]!, dataset.columns[1]!], yColumn: dataset.columns[2]!,
  result: { rowCount: 8, excludedRowCount: 0, metrics: { selectedAlgorithm: 'RANDOM_FOREST', mae: 1.2, rmse: 1.5, r2: 0.84, comparison: [
    { algorithm: 'RANDOM_FOREST', mae: 1.2, rmse: 1.5, r2: 0.84 },
    { algorithm: 'LIGHTGBM', mae: 1.8, rmse: 2.1, r2: 0.72 },
  ] }, applicabilityDomain: {} },
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
}

async function loadChosenExperiments() {
  for (const button of await screen.findAllByRole('button', { name: /^测试选中 / })) fireEvent.click(button)
  const load = await screen.findByRole('button', { name: '加载所选实验并预览' })
  await waitFor(() => expect(load).toBeEnabled())
  fireEvent.click(load)
  await screen.findByRole('checkbox', { name: '全选实验记录' })
}

async function render(element: ReactElement) {
  const saved = JSON.parse(window.localStorage.getItem(workbenchDraftKey) ?? '{}') as { datasetId?: string; runId?: string; xColumns?: string[]; yColumn?: string; activeStep?: number }
  const result = renderWithoutAntdStyles(element)
  if (saved.runId) await act(async () => { await Promise.resolve() })
  if (saved.datasetId && !saved.runId) {
    await loadChosenExperiments()
    if (saved.activeStep === 1) {
      fireEvent.click(screen.getByRole('button', { name: /下一步：选择字段/ }))
      const data = await modelingWorkbenchApi.dataset(saved.datasetId)
      for (const code of saved.xColumns ?? []) {
        const name = data.columns.find(column => column.code === code)?.name
        if (name) fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(name) }))
      }
      const name = data.columns.find(column => column.code === saved.yColumn)?.name
      if (name) fireEvent.click(await screen.findByRole('radio', { name: new RegExp(name) }))
    }
  }
  return result
}

async function openQualityCheck() {
  fireEvent.click(await screen.findByRole('button', { name: '确认样本与变量' }))
  fireEvent.click(await screen.findByRole('button', { name: /运行质量检查/ }))
}

async function openTrainingConfig() {
  if (!screen.queryByRole('heading', { name: '数据检查与清洗' })) await openQualityCheck()
  fireEvent.click(await screen.findByRole('button', { name: '确认数据质量' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认特征方案' }))
}

describe('ModelingWorkbenchPage', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useAuthStore.setState({ user: null, status: 'anonymous' })
    vi.mocked(modelingWorkbenchApi.datasets).mockResolvedValue({ items: [{ id: dataset.id, name: dataset.name, rowCount: 8, updatedAt: '2026-10-15T00:00:00Z' }] })
    vi.mocked(modelingWorkbenchApi.dataset).mockResolvedValue(dataset)
    vi.mocked(modelingWorkbenchApi.selection).mockImplementation(id => modelingWorkbenchApi.dataset(id))
    vi.mocked(modelingWorkbenchApi.train).mockResolvedValue({ runId: 'run-1', status: 'QUEUED', pollAfterMs: 1000 })
    vi.mocked(modelingWorkbenchApi.run).mockResolvedValue(trainedRun)
  })

  afterEach(() => { vi.clearAllMocks(); window.localStorage.clear() })

  it.each(['上传表格', '手填数据'] as const)('trains from %s using the selected rows and columns', async mode => {
    const source = {
      ...dataset,
      id: 'research-source',
      name: mode === '上传表格' ? '涂层工艺.csv' : '涂层工艺登记',
      sourceType: 'RESEARCH_TABLE' as const,
      sourceVersion: 'version-001',
      rows: dataset.rows.map(row => ({
        ...row, sourceExperimentId: undefined, sourceDatasetId: 'research-source', sourceTableId: 'research-source',
      })),
    }
    const upload = vi.spyOn(researchSourceTableApi, 'upload').mockResolvedValue(source)
    const manual = vi.spyOn(researchSourceTableApi, 'manual').mockResolvedValue(source)
    onTestFinished(() => { upload.mockRestore(); manual.mockRestore() })
    const selectedIds = source.rows.slice(1).map(row => row.id)
    vi.mocked(modelingWorkbenchApi.run).mockResolvedValue({
      ...trainedRun, datasetName: source.name, datasetSnapshot: { ...source, sourceDatasetIds: [source.id] },
      rowCount: 7, selectedRowCount: 7, selectedRowIdsByDataset: { [source.id]: selectedIds },
      xColumns: [source.columns[0]!], result: { ...trainedRun.result, rowCount: 7 },
    })
    const { container } = await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    fireEvent.click(screen.getByText(mode, { exact: true }))
    if (mode === '上传表格') {
      const file = new File(['温度,光泽\n20,60'], source.name, { type: 'text/csv' })
      fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
      await waitFor(() => expect(upload).toHaveBeenCalledWith('modeling', file))
    } else {
      fireEvent.change(screen.getByRole('textbox', { name: '表格名称' }), { target: { value: source.name } })
      fireEvent.change(screen.getByRole('textbox', { name: '第 1 列表头' }), { target: { value: '温度' } })
      fireEvent.change(screen.getByRole('textbox', { name: '第 2 列表头' }), { target: { value: '光泽' } })
      fireEvent.change(screen.getByRole('textbox', { name: '第 1 行第 1 列' }), { target: { value: '20' } })
      fireEvent.change(screen.getByRole('textbox', { name: '第 1 行第 2 列' }), { target: { value: '60' } })
      fireEvent.click(screen.getByRole('button', { name: '预览手填数据' }))
      await waitFor(() => expect(manual).toHaveBeenCalledWith('modeling', expect.objectContaining({ name: source.name })))
    }
    expect(await screen.findByText('8 行 × 3 列')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: '选择实验记录 EXP-1' }))
    fireEvent.click(screen.getByRole('button', { name: /下一步：选择字段/ }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /温度/ }))
    fireEvent.click(screen.getByRole('radio', { name: /60°光泽度/ }))
    await openTrainingConfig()
    fireEvent.click(screen.getByRole('button', { name: /开始训练/ }))

    expect(await screen.findByText('训练完成')).toBeInTheDocument()
    expect(modelingWorkbenchApi.train).toHaveBeenCalledWith({
      datasetIds: [source.id], selectedRowIdsByDataset: { [source.id]: selectedIds },
      xColumns: ['temperature'], yColumn: 'gloss', trainingPlan: expect.objectContaining({ invalidRows: 'EXCLUDE', featurePolicy: 'KEEP' }),
    }, expect.any(String))
    expect(modelingWorkbenchApi.selection).not.toHaveBeenCalled()
    expect(screen.getByText(source.name)).toBeInTheDocument()
  })

  it('keeps training blocked until a Y result is selected', async () => {
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)

    fireEvent.click(await screen.findByRole('button', { name: /UV涂层实验/ }))
    await loadChosenExperiments()
    fireEvent.click(await screen.findByRole('button', { name: /下一步：选择字段/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /温度/ }))
    expect(screen.getByRole('button', { name: '确认样本与变量' })).toBeDisabled()
    expect(modelingWorkbenchApi.train).not.toHaveBeenCalled()
  })

  it('allows a partial formula X selection for ordinary performance modeling', async () => {
    vi.mocked(modelingWorkbenchApi.datasets).mockResolvedValue({ items: [{ id: formulaDataset.id, name: formulaDataset.name, rowCount: 8, updatedAt: '' }] })
    vi.mocked(modelingWorkbenchApi.dataset).mockResolvedValue(formulaDataset)
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({
      datasetId: formulaDataset.id, xColumns: [`formula:${resinId}`], yColumn: 'result:gloss', activeStep: 1,
    }))

    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)

    await screen.findByRole('checkbox', { name: /树脂比例/ }, { timeout: 10_000 })
    await openTrainingConfig()
    const train = screen.getByRole('button', { name: /开始训练/ })
    await waitFor(() => expect(train).toBeEnabled())
    expect(screen.queryByText('材料比例不完整')).not.toBeInTheDocument()
    fireEvent.click(train)
    await waitFor(() => expect(modelingWorkbenchApi.train).toHaveBeenCalledWith(expect.objectContaining({
      xColumns: [`formula:${resinId}`], yColumn: 'result:gloss',
    }), expect.any(String)))
  })

  it('checks selected rows before training and names missing fields and conflicting experiment records', async () => {
    const rows = dataset.rows.map((row, index) => ({ ...row, values: {
      ...row.values, temperature: index === 7 ? '' : index === 1 ? dataset.rows[0]!.values.temperature : row.values.temperature,
    } }))
    vi.mocked(modelingWorkbenchApi.dataset).mockResolvedValue({ ...dataset, rows })
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, xColumns: ['temperature'], yColumn: 'gloss', activeStep: 1 }))
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    await openQualityCheck()
    expect(await screen.findByText('数据检查')).toBeInTheDocument()
    expect(screen.getByText(/1 条记录因所选字段缺失或无效/)).toBeInTheDocument()
    expect(screen.getByText('X · 温度')).toBeInTheDocument()
    expect(screen.getByText(/1 组相同 X 对应不同 Y，涉及 2 条记录/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('查看相关记录'))
    expect(await screen.findByText(/EXP-1.*EXP-2/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认数据质量' })).toBeEnabled()
  })

  it('selects data, previews the table, freely assigns X/Y, trains, and shows all selected metrics', async () => {
    const goPredict = vi.fn()
    const openModel = vi.fn()
    vi.mocked(modelingWorkbenchApi.register).mockResolvedValue({ modelVersionId: 'model-1', targetId: 'target-1', version: 1, status: 'ACTIVE', registeredAt: new Date().toISOString() })
    const { container } = await render(<AppProviders><ModelingWorkbenchPage canRegister onGoPredict={goPredict} onOpenModel={openModel} /></AppProviders>)

    fireEvent.click(await screen.findByRole('button', { name: /UV涂层实验/ }))
    await loadChosenExperiments()
    expect(await screen.findByText('原表预览')).toBeInTheDocument()
    expect(await screen.findByText('EXP-1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /下一步：选择字段/ }))

    fireEvent.click(screen.getByRole('checkbox', { name: /温度/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /基材/ }))
    fireEvent.click(await screen.findByRole('radio', { name: /60°光泽度/ }))
    expect(container.querySelectorAll('.workbench-column-choice-list')).toHaveLength(2)
    expect(screen.getByRole('checkbox', { name: /温度/ }).closest('.ant-checkbox-wrapper')).toHaveClass('ant-checkbox-wrapper-checked')
    expect(screen.getByRole('radio', { name: /60°光泽度/ }).closest('.ant-radio-wrapper')).toHaveClass('ant-radio-wrapper-checked')
    expect(container.querySelector('.workbench-y-detail')).toHaveClass('workbench-selection-summary')
    expect(screen.queryByRole('button', { name: '清空 X' })).not.toBeInTheDocument()
    await openQualityCheck()
    expect(screen.getByText('8 条完整记录')).toBeInTheDocument()

    await openTrainingConfig()
    fireEvent.click(screen.getByRole('button', { name: /开始训练/ }))
    await waitFor(() => expect(modelingWorkbenchApi.train).toHaveBeenCalledWith({
      datasetIds: [dataset.id],
      selectedExperimentIdsByDataset: expect.any(Object) as Record<string, string[]>,
      selectedRowIdsByDataset: { [dataset.id]: dataset.rows.map(row => row.id) },
      xColumns: ['temperature', 'substrate'], yColumn: 'gloss', trainingPlan: expect.objectContaining({ invalidRows: 'EXCLUDE', featurePolicy: 'KEEP' }),
    }, expect.any(String)))
    expect(await screen.findByText('训练完成')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /MAE/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /验证排行榜/ })).toBeInTheDocument()
    expect(window.localStorage.getItem(workbenchDraftKey)).toContain('run-1')
    expect(screen.queryByText(/按正式配置重新训练/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '注册模型' }))
    fireEvent.click(await screen.findByRole('button', { name: '去预测' }))
    expect(modelingWorkbenchApi.register).toHaveBeenCalledWith('run-1', 'register:run-1')
    expect(goPredict).toHaveBeenCalledWith('target-1')
    fireEvent.click(screen.getByRole('button', { name: '查看模型' }))
    expect(openModel).toHaveBeenCalledWith('target-1', 'model-1')
    expect(modelingWorkbenchApi.train).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: '注册模型' })).not.toBeInTheDocument()
  })

  it('sends only the preview rows that remain checked', async () => {
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    fireEvent.click(await screen.findByRole('button', { name: /UV涂层实验/ }))
    await loadChosenExperiments()
    expect(await screen.findByText('EXP-1')).toBeInTheDocument()
    const previewCard = screen.getByText('原表预览').closest('.research-source-preview')
    expect(previewCard).not.toBeNull()
    const firstRowCheckbox = screen.getByRole('checkbox', { name: '选择实验记录 EXP-1' })
    fireEvent.click(firstRowCheckbox)
    expect(await screen.findByText('已选 7 条')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /下一步：选择字段/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /温度/ }))
    fireEvent.click(await screen.findByRole('radio', { name: /60°光泽度/ }))
    await openTrainingConfig()
    fireEvent.click(screen.getByRole('button', { name: /开始训练/ }))

    await waitFor(() => expect(modelingWorkbenchApi.train).toHaveBeenCalledWith({
      datasetIds: [dataset.id],
      selectedExperimentIdsByDataset: expect.any(Object) as Record<string, string[]>,
      selectedRowIdsByDataset: { [dataset.id]: dataset.rows.slice(1).map(row => row.id) },
      xColumns: ['temperature'], yColumn: 'gloss', trainingPlan: expect.objectContaining({ invalidRows: 'EXCLUDE', featurePolicy: 'KEEP' }),
    }, expect.any(String)))
  })

  it('selects or clears every preview row from one header checkbox across pages', async () => {
    const manyRows = Array.from({ length: 10 }, (_, index) => ({
      ...dataset.rows[index % dataset.rows.length]!,
      id: `row-many-${index + 1}`,
      versionId: `version-many-${index + 1}`,
      label: `EXP-MANY-${index + 1}`,
    }))
    const manyDataset = { ...dataset, rowCount: manyRows.length, rows: manyRows, columns: dataset.columns.map(column => ({ ...column, filledCount: manyRows.length })) }
    vi.mocked(modelingWorkbenchApi.dataset).mockResolvedValue(manyDataset)
    vi.mocked(modelingWorkbenchApi.datasets).mockResolvedValue({ items: [{ id: manyDataset.id, name: manyDataset.name, rowCount: manyRows.length, updatedAt: '' }] })
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    fireEvent.click(await screen.findByRole('button', { name: /UV涂层实验/ }))
    await loadChosenExperiments()

    const selectAll = await screen.findByRole('checkbox', { name: '全选实验记录' })
    expect(await screen.findByText('已选 10 条')).toBeInTheDocument()
    expect(selectAll).toBeChecked()
    expect(screen.queryByRole('button', { name: '全选记录' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '清空记录' })).not.toBeInTheDocument()

    fireEvent.click(selectAll)
    expect(await screen.findByText('已选 0 条')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: '全选实验记录' }))
    expect(await screen.findByText('已选 10 条')).toBeInTheDocument()
  })

  it('combines compatible experiment tables and assigns every row to its source table', async () => {
    const second = {
      ...dataset, id: 'dataset-2', name: 'UV涂层补充实验',
      rows: dataset.rows.slice(0, 3).map((row, index) => ({ ...row, id: `row-extra-${index + 1}`, versionId: `version-extra-${index + 1}`, label: `SUP-${index + 1}` })),
      rowCount: 3,
    }
    vi.mocked(modelingWorkbenchApi.datasets).mockResolvedValue({ items: [
      { id: dataset.id, name: dataset.name, rowCount: dataset.rowCount, updatedAt: '' },
      { id: second.id, name: second.name, rowCount: second.rowCount, updatedAt: '' },
    ] })
    vi.mocked(modelingWorkbenchApi.dataset).mockImplementation(id => Promise.resolve(id === dataset.id ? dataset : second))
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    fireEvent.click(await screen.findByRole('button', { name: /UV涂层实验/ }))
    await loadChosenExperiments()
    fireEvent.click(await screen.findByRole('button', { name: /UV涂层补充实验/ }))
    await loadChosenExperiments()
    expect(await screen.findByText('已选 2 张')).toBeInTheDocument()
    expect(screen.getByText('已选 11 条')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /下一步：选择字段/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /温度/ }))
    fireEvent.click(await screen.findByRole('radio', { name: /60°光泽度/ }))
    await openTrainingConfig()
    fireEvent.click(screen.getByRole('button', { name: /开始训练/ }))
    await waitFor(() => expect(modelingWorkbenchApi.train).toHaveBeenCalledWith({
      datasetIds: [dataset.id, second.id],
      selectedExperimentIdsByDataset: expect.any(Object) as Record<string, string[]>,
      selectedRowIdsByDataset: { [dataset.id]: dataset.rows.map(row => row.id), [second.id]: second.rows.map(row => row.id) },
      xColumns: ['temperature'], yColumn: 'gloss', trainingPlan: expect.objectContaining({ invalidRows: 'EXCLUDE', featurePolicy: 'KEEP' }),
    }, expect.any(String)))
  })

  it.each([
    { name: 'new selection', saved: false, normalizeMaterialAmounts: undefined, expected: true },
    { name: 'draft without a conversion preference', saved: true, normalizeMaterialAmounts: undefined, expected: true },
    { name: 'draft with conversion turned off', saved: true, normalizeMaterialAmounts: false, expected: false },
  ])('uses the expected phase conversion for a $name', async ({ saved, normalizeMaterialAmounts, expected }) => {
    const secondId = 'dataset-2'
    const datasetIds = [dataset.id, secondId]
    vi.mocked(modelingWorkbenchApi.datasets).mockResolvedValue({ items: [
      { id: dataset.id, name: dataset.name, rowCount: dataset.rowCount, updatedAt: '' },
      { id: secondId, name: '测试方案', rowCount: dataset.rowCount, updatedAt: '' },
    ] })
    vi.mocked(modelingWorkbenchApi.pairedSelection).mockResolvedValue({
      ...dataset, pairedSamples: true, sourceDatasetIds: datasetIds,
    })
    if (saved) {
      window.localStorage.setItem(workbenchDraftKey, JSON.stringify({
        datasetIds, pairedSamples: true, normalizeMaterialAmounts,
      }))
    }

    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    if (!saved) {
      fireEvent.click(await screen.findByRole('button', { name: /UV涂层实验/ }))
      fireEvent.click(await screen.findByRole('button', { name: /测试方案/ }))
      fireEvent.click(screen.getByRole('checkbox', { name: '关联合成样品与测试方案' }))
    }
    expect(await screen.findByRole('checkbox', { name: '配方按阶段换算为质量百分比' }))
      .toHaveProperty('checked', expected)
    await loadChosenExperiments()
    expect(modelingWorkbenchApi.pairedSelection).toHaveBeenCalledWith(
      datasetIds, { [dataset.id]: ['experiment-dataset-1'], [secondId]: ['experiment-dataset-2'] }, expected,
    )
  })

  it('explains insufficient selected rows and prevents moving to X/Y selection', async () => {
    const shortDataset = { ...dataset, rowCount: 5, rows: dataset.rows.slice(0, 5), columns: dataset.columns.map(column => ({ ...column, filledCount: 5 })) }
    vi.mocked(modelingWorkbenchApi.datasets).mockResolvedValue({ items: [{ id: shortDataset.id, name: shortDataset.name, rowCount: 5, updatedAt: '2026-10-15T00:00:00Z' }] })
    vi.mocked(modelingWorkbenchApi.dataset).mockResolvedValue(shortDataset)
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)

    fireEvent.click(await screen.findByRole('button', { name: /UV涂层实验/ }))
    await loadChosenExperiments()
    expect(await screen.findByText(/还差 1 条/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /下一步：选择字段/ })).toBeDisabled()
  })

  it('restores the last visited step and keeps saved result metrics when the draft Y changes', async () => {
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, xColumns: ['temperature'], yColumn: 'substrate', runId: 'run-1', activeStep: 1 }))
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    expect(await screen.findByText('训练完成')).toBeInTheDocument()
    await waitFor(() => expect(modelingWorkbenchApi.run).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: '验证结果' }))
    expect(await screen.findByText('训练完成')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /MAE/ })).toBeInTheDocument()
    expect(screen.getByText('CV 0.8400')).toBeInTheDocument()
    expect(screen.queryByText('概率损失')).not.toBeInTheDocument()
  })

  it('generates the diagnosis with optional research context and preserves computed evidence', async () => {
    const cacheKey = 'modeling-diagnosis:run-1'
    window.sessionStorage.removeItem(cacheKey)
    onTestFinished(() => window.sessionStorage.removeItem(cacheKey))
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({
      datasetIds: [dataset.id], xColumns: ['temperature'], yColumn: trainedRun.yColumn.code, runId: 'run-1', activeStep: 6,
    }))
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    expect(await screen.findByText('模型诊断与优化建议报告', {}, { timeout: 15000 })).toBeInTheDocument()
    fireEvent.click(screen.getByText('生成 AI 解读'))
    expect(modelingWorkbenchApi.diagnose).toHaveBeenLastCalledWith('run-1', { purpose: '', acceptanceCriteria: '' })
    expect(await screen.findByText(/研发解读模型未启用/, {}, { timeout: 15000 })).toBeInTheDocument()
    expect(screen.queryByText(/AI 风险提示/)).not.toBeInTheDocument()
    expect(screen.getByText('7 项证据与研发含义')).toBeInTheDocument()
    expect(screen.getByText('仅解释统计表现，不判断是否达到业务精度。')).toBeInTheDocument()
    expect(screen.getByText('下一轮研发行动')).toBeInTheDocument()

    fireEvent.click(screen.getByText('补充研发用途与验收要求（可选）'))
    fireEvent.change(await screen.findByLabelText('研发用途'), { target: { value: '筛选候选配方' } })
    fireEvent.change(screen.getByLabelText('可接受误差／验收要求'), { target: { value: '独立测试的光泽 MAE 不超过 5 GU' } })
    vi.mocked(modelingWorkbenchApi.diagnose).mockResolvedValueOnce({
      status: 'DISABLED', acceptance: { status: 'NOT_MET', detail: '本次独立测试的 MAE 为 8 GU，未达到所填要求。' },
    })
    fireEvent.click(screen.getByText('重新生成'))
    expect(modelingWorkbenchApi.diagnose).toHaveBeenLastCalledWith('run-1', {
      purpose: '筛选候选配方',
      acceptanceCriteria: '独立测试的光泽 MAE 不超过 5 GU',
    })
    expect(await screen.findByText(/研发解读模型未启用/)).toBeInTheDocument()
    expect(screen.getByText(/独立测试的光泽 MAE 不超过 5 GU/, { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('本次独立测试的 MAE 为 8 GU，未达到所填要求。')).toBeInTheDocument()
  })

  it('allows reviewing a completed run after refresh and only reuses confirmation for the same snapshot and feature plan', async () => {
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, runId: 'run-1' }))
    const page = await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    expect(await screen.findByText('训练完成', {}, { timeout: 15000 })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '数据分析' }))
    expect(screen.getByRole('heading', { name: '数据探索与特征工程' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认特征方案' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '建模配置' }))
    expect(screen.getByRole('heading', { name: '建模配置' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /开始训练/ })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '去确认数据质量' }))
    fireEvent.click(screen.getByRole('button', { name: /运行质量检查/ }))
    await openTrainingConfig()
    expect(screen.getByRole('button', { name: /开始训练/ })).toBeEnabled()
    page.unmount()

    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    expect(await screen.findByText('训练完成', {}, { timeout: 15000 })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '建模配置' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /开始训练/ })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '数据分析' }))
    fireEvent.click(screen.getByRole('button', { name: /训练折内处理步骤/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /自动识别长尾/ }))
    fireEvent.click(screen.getByRole('button', { name: '建模配置' }))
    expect(screen.getByRole('button', { name: /开始训练/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: '去确认特征方案' })).toBeInTheDocument()
    expect(modelingWorkbenchApi.train).not.toHaveBeenCalled()
  })

  it('restores a registered model after refresh without registering or training again', async () => {
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, xColumns: ['temperature'], yColumn: 'gloss', runId: 'run-1', activeStep: 2 }))
    vi.mocked(modelingWorkbenchApi.run).mockResolvedValue({ ...trainedRun, registration: { modelVersionId: 'model-1', targetId: 'target-1', version: 2, status: 'ACTIVE', registeredAt: '2026-10-15T00:00:00Z' } })
    const goPredict = vi.fn()
    await render(<AppProviders><ModelingWorkbenchPage canRegister onGoPredict={goPredict} /></AppProviders>)
    fireEvent.click(await screen.findByRole('button', { name: '去预测' }))
    expect(goPredict).toHaveBeenCalledWith('target-1')
    expect(screen.queryByRole('button', { name: '注册模型' })).not.toBeInTheDocument()
    expect(modelingWorkbenchApi.train).not.toHaveBeenCalled()
  })

  it('keeps registration retryable when the trained model file cannot be verified', async () => {
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, xColumns: ['temperature'], yColumn: 'gloss', runId: 'run-1', activeStep: 2 }))
    vi.mocked(modelingWorkbenchApi.register).mockRejectedValue(new HttpError('artifact checksum mismatch', 'AI_MODEL_ARTIFACT_INVALID', 422))
    await render(<AppProviders><ModelingWorkbenchPage canRegister /></AppProviders>)

    const register = await screen.findByRole('button', { name: '注册模型' })
    fireEvent.click(register)
    expect(await screen.findByText('模型文件无法读取或未通过检查，请重新训练后再注册。')).toBeInTheDocument()
    expect(screen.queryByText(/checksum mismatch/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '注册模型' })).toBeEnabled()
  })

  it('shows a recoverable message for a failed computation without internal service terms', async () => {
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, xColumns: ['temperature'], yColumn: 'gloss', runId: 'run-1', activeStep: 2 }))
    vi.mocked(modelingWorkbenchApi.run).mockResolvedValue({ ...trainedRun, status: 'FAILED', error: { code: 'AI_MODEL_ARTIFACT_INVALID', message: 'formula-model.v2 file URLs are disabled' } })
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    expect(await screen.findByText('训练文件无法保存或读取，请联系管理员检查训练服务。')).toBeInTheDocument()
    expect(screen.queryByText(/file URLs|formula-model/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新训练' }))
    expect(await screen.findByRole('heading', { name: '数据检查与清洗' })).toBeInTheDocument()
    expect(modelingWorkbenchApi.train).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /运行质量检查/ }))
    await openTrainingConfig()
    const train = await screen.findByRole('button', { name: /开始训练/ })
    await waitFor(() => expect(train).toBeEnabled())
    fireEvent.click(train)
    await waitFor(() => expect(modelingWorkbenchApi.train).toHaveBeenCalled())
  })

  it('does not present a missing training record as a job still waiting to run', async () => {
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, xColumns: ['temperature'], yColumn: 'gloss', runId: 'run-1', activeStep: 2 }))
    vi.mocked(modelingWorkbenchApi.run).mockRejectedValue(new HttpError('record not found', 'NOT_FOUND', 404))
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    expect(await screen.findByText('这条训练任务已不存在，已保留建模设置。')).toBeInTheDocument()
    expect(screen.queryByText('训练任务已提交')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: '选择数据' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /UV涂层实验/ })).toBeInTheDocument()
  })

  it('explains a categorical Y with too few examples in one class', async () => {
    vi.mocked(modelingWorkbenchApi.dataset).mockResolvedValue({ ...dataset, rows: dataset.rows.map((row, index) => ({ ...row, values: { ...row.values, substrate: index === 0 ? 'PC' : 'PET' } })) })
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, activeStep: 1 }))
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    await screen.findByRole('heading', { name: '选择输入 X 和预测结果 Y' })
    expect(await screen.findByText(/部分类别少于 2 条记录/)).toBeInTheDocument()
  })

  it('keeps large X and Y option sets in the same adaptive card layout', async () => {
    const extraColumns = Array.from({ length: 27 }, (_, index) => ({
      code: `factor-${index + 1}`, name: `实验因素 ${index + 1}`, kind: 'NUMERIC' as const, unit: '份', filledCount: 8,
    }))
    const manyColumnDataset = {
      ...dataset,
      columns: [...dataset.columns, ...extraColumns],
      rows: dataset.rows.map((row, rowIndex) => ({
        ...row,
        values: { ...row.values, ...Object.fromEntries(extraColumns.map((column, index) => [column.code, rowIndex + index])) },
      })),
    }
    vi.mocked(modelingWorkbenchApi.dataset).mockResolvedValue(manyColumnDataset)
    window.localStorage.setItem(workbenchDraftKey, JSON.stringify({ datasetId: dataset.id, activeStep: 1 }))
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)

    expect(await screen.findByRole('heading', { name: '选择输入 X 和预测结果 Y' })).toBeInTheDocument()
    expect(document.querySelectorAll('.workbench-column-choice-list')).toHaveLength(2)
    expect(screen.getAllByRole('checkbox')).toHaveLength(manyColumnDataset.columns.length)
    expect(screen.getAllByRole('radio', { name: /种结果/ })).toHaveLength(manyColumnDataset.columns.length)
    expect(screen.getByRole('radio', { name: '分组独立测试' })).toBeInTheDocument()
  })

  it('respects navigation performed before the training submission returns', async () => {
    let finish: (() => void) | undefined
    vi.mocked(modelingWorkbenchApi.train).mockImplementation(() => new Promise(resolve => { finish = () => resolve({ runId: 'run-2', status: 'QUEUED', pollAfterMs: 1000 }) }))
    await render(<AppProviders><ModelingWorkbenchPage /></AppProviders>)
    fireEvent.click(await screen.findByRole('button', { name: /UV涂层实验/ }))
    await loadChosenExperiments()
    expect(await screen.findByText('EXP-1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /下一步：选择字段/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /温度/ }))
    fireEvent.click(await screen.findByRole('radio', { name: /60°光泽度/ }))
    await openTrainingConfig()
    const train = await screen.findByRole('button', { name: /开始训练/ })
    await waitFor(() => expect(train).toBeEnabled())
    fireEvent.click(train)
    fireEvent.click(screen.getByRole('button', { name: '数据选择' }))
    expect(await screen.findByRole('button', { name: dataset.name })).toBeDisabled()
    await act(async () => { finish?.(); await Promise.resolve() })
    expect(screen.getByRole('region', { name: '选择数据' })).toBeInTheDocument()
    await waitFor(() => expect(window.localStorage.getItem(workbenchDraftKey)).toContain('run-2'))
  })

})
