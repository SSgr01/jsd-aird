import { App } from 'antd'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { NewOptimizationTask } from './NewOptimizationTask'

vi.mock('@/services/ai-rnd/optimization-api', () => ({
  optimizationApi: { historyDatasets: vi.fn().mockResolvedValue({ items: [] }) },
}))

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
