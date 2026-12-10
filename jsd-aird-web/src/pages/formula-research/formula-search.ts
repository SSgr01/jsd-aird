import type { FormulaBasis } from '@/services/ai-rnd/formula-design-api'

export interface SearchMaterial {
  materialId: string
  fixed?: boolean
  ratio?: number
  minimum?: number
  maximum?: number
}

export function feasibleFormulaSeed(materials: SearchMaterial[], basis: FormulaBasis = 'ABSOLUTE_MASS') {
  if (!materials.length) throw new Error('请先选择模型支持的材料')
  if (new Set(materials.map(item => item.materialId)).size !== materials.length) throw new Error('配方材料不能重复')
  if (materials.every(item => item.fixed)) throw new Error('请至少选择一种可调整用量的材料')
  const percentage = basis === 'MASS_PERCENT'
  const ranges = materials.map(item => {
    const minimum = item.fixed ? item.ratio : item.minimum
    const maximum = item.fixed ? item.ratio : item.maximum
    if (minimum == null || maximum == null || !Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum < 0 || minimum > maximum)
      throw new Error('请填写有效的材料用量及范围')
    if (percentage && maximum > 100) throw new Error('材料质量百分比须在 0%～100% 之间。')
    return { materialId: item.materialId, minimum, maximum }
  })
  const minimumTotal = ranges.reduce((sum, range) => sum + range.minimum, 0)
  const maximumTotal = ranges.reduce((sum, range) => sum + range.maximum, 0)
  if (percentage && (minimumTotal > 100 + 1e-9 || maximumTotal < 100 - 1e-9))
    throw new Error('固定比例和材料范围无法合计为 100%，请调整。')
  const capacity = maximumTotal - minimumTotal
  const fraction = percentage && capacity > 0 ? Math.min(1, Math.max(0, (100 - minimumTotal) / capacity)) : 0.5
  return ranges.map(({ materialId, minimum, maximum }) => ({
    materialId, ratio: minimum + (maximum - minimum) * fraction, unit: percentage ? 'PERCENT' : 'g', amountKnown: true,
  }))
}
