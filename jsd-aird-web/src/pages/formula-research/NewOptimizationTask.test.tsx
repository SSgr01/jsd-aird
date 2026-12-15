import { App } from 'antd'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { NewOptimizationTask, type BayesianSetupHandoff } from './NewOptimizationTask'

const api = vi.hoisted(() => ({
  historyDatasets: vi.fn().mockResolvedValue({ items: [] }), historyDataset: vi.fn(),
}))
vi.mock('@/services/ai-rnd/optimization-api', () => ({ optimizationApi: api }))

function SetupState() {
  const state = useLocation().state as { setup: BayesianSetupHandoff } | null
  return <output>{JSON.stringify(state?.setup.selectedRowIdsByDataset)}</output>
}

it('keeps checked samples across pages and passes only those samples to Bayesian optimization', async () => {
  const source = { id: 'table', name: '涂层数据', rowCount: 9, updatedAt: '' }
  api.historyDatasets.mockResolvedValueOnce({ items: [source] })
  api.historyDataset.mockResolvedValueOnce({
    ...source, columns: [
      { code: 'x', name: '温度', kind: 'NUMERIC', unit: '℃', filledCount: 9 },
      { code: 'y', name: '光泽', kind: 'NUMERIC', filledCount: 9 },
    ],
    rows: Array.from({ length: 9 }, (_, i) => ({
      id: String(i), label: `样品${i}`, title: i < 5 ? '第一批' : '第二批', versionId: String(i), values: { x: 20 + i, y: 60 + i },
    })),
  })
  render(<MemoryRouter><App><NewOptimizationTask base="/assistant/experiment-optimization" /><SetupState /></App></MemoryRouter>)
  fireEvent.change(screen.getByRole('textbox', { name: '任务名称' }), { target: { value: '涂层筛选' } })
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '选择已有数据表' }))
  fireEvent.click(await screen.findByText('涂层数据'))
  fireEvent.click(await screen.findByText('清空选择'))
  const next = screen.getByRole('button', { name: /下一步：选择字段/ })
  expect(next).toBeDisabled()
  const search = screen.getByLabelText('搜索实验或样品')
  fireEvent.change(search, { target: { value: '第二批' } })
  fireEvent.click(screen.getByRole('checkbox', { name: '全选匹配记录' }))
  fireEvent.change(search, { target: { value: '' } })
  expect(screen.getByText('已选 4 条')).toBeVisible()
  fireEvent.click(screen.getByTitle('2'))
  expect(screen.getByRole('checkbox', { name: '选择实验记录 样品8' })).toBeChecked()
  fireEvent.click(next)
  fireEvent.click(screen.getByRole('button', { name: '上一步' }))
  expect(screen.getByText('已选 4 条')).toBeVisible()
  fireEvent.click(next)
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '可调整因素' }))
  fireEvent.click(await screen.findByText('温度（℃）', { selector: '.ant-select-item-option-content' }))
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '优化目标' }))
  fireEvent.click((await screen.findAllByText('光泽', { selector: '.ant-select-item-option-content' })).at(-1)!)
  fireEvent.click(screen.getByText('下一步：方法设计'))
  fireEvent.click(screen.getByText('贝叶斯优化'))
  expect(screen.getByText(/25 至 28 ℃/)).toBeVisible()
  fireEvent.click(screen.getByText('保存并继续'))
  expect(screen.getByRole('status')).toHaveTextContent('{"table":["5","6","7","8"]}')
})

it('collects the task name on the first step and keeps it when moving back', async () => {
  render(<MemoryRouter><App><NewOptimizationTask base="/assistant/experiment-optimization" /></App></MemoryRouter>)

  const title = screen.getByRole('textbox', { name: '任务名称' })
  fireEvent.change(title, { target: { value: '   ' } })
  fireEvent.click(screen.getByRole('button', { name: '直接填写因素' }))
  expect(await screen.findByText('请输入任务名称')).toBeInTheDocument()

  fireEvent.change(title, { target: { value: '涂层配方筛选' } })
  fireEvent.click(screen.getByRole('button', { name: '直接填写因素' }))
  expect(screen.getByRole('heading', { name: '因素与目标' })).toBeInTheDocument()
  expect(title).not.toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: '上一步' }))
  expect(screen.getByRole('textbox', { name: '任务名称' })).toHaveValue('涂层配方筛选')
})
