import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AutomaticTrainingPlan, WorkbenchExploration } from '@/services/ai-rnd/modeling-workbench-api'
import { AutomaticModelingPlan, configurationError, defaultTrainingPlan } from './AutomaticModelingStages'

const preview: WorkbenchExploration = {
  rowIds: Array.from({ length: 201 }, (_, i) => String(i)), encodedFeatureCount: 3,
  foldSizes: [{ training: 99, validation: 102 }, { training: 102, validation: 99 }],
  candidateOptions: { LINEAR_REGRESSION: [{}], RIDGE: [{ alpha: .01 }, { alpha: 1 }, { alpha: 10 }] },
}

describe('建模配置', () => {
  it('prefills the first candidate and restores automatic search after an edit', () => {
    const changed = vi.fn()
    function Editor() {
      const [plan, setPlan] = useState(defaultTrainingPlan)
      return <AutomaticModelingPlan plan={plan} numeric preview={preview} disabled={false} completeRows={201}
        featureCount={3} formal={false} splitRule="RELATED_RECORDS" testPercent={20}
        onChange={next => { changed(next); setPlan(next) }} />
    }
    render(<Editor />)
    expect(screen.getByRole('checkbox', { name: '岭回归' })).toBeChecked()
    fireEvent.click(screen.getByText('其他算法'))
    expect(screen.getByRole('checkbox', { name: '高斯过程' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '岭回归参数' }))
    expect(screen.queryByText(/系统预设|固定参数/)).toBeNull()
    const alpha = screen.getByRole('spinbutton', { name: '岭回归 正则化强度 α' })
    expect(alpha).toHaveAttribute('aria-valuenow', '0.01')
    fireEvent.change(alpha, { target: { value: '2.5' } })
    expect(changed.mock.lastCall?.[0].algorithmParameters).toEqual({ RIDGE: { alpha: 2.5 } })
    fireEvent.click(screen.getByText('恢复推荐值'))
    expect(changed.mock.lastCall?.[0].algorithmParameters).toBeUndefined()
    expect(changed.mock.lastCall?.[0].algorithms).toBeUndefined()
    expect(alpha).toHaveAttribute('aria-valuenow', '0.01')
  })

  it('checks restored choices against the new training folds and feature width', () => {
    function error(name: string, settings: Record<string, number> = {}) {
      const plan: AutomaticTrainingPlan = { ...defaultTrainingPlan, algorithms: [name], algorithmParameters: { [name]: settings } }
      return configurationError(plan, preview, 3, true)
    }
    expect(error('KNN', { neighbors: 100 })).toContain('99')
    expect(error('PLS', { components: 4 })).toContain('3')
    expect(error('GAUSSIAN_PROCESS')).toContain('200')
    expect(error('LIGHTGBM', { maxDepth: 3, numLeaves: 9 })).toContain('8')
    expect(error('LIGHTGBM', { maxDepth: 0, numLeaves: 15 })).toBe('')
  })
})
