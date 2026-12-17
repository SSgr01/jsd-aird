import type { RecipeTemplate } from '@/services/ai-rnd/modeling-workbench-api'

export const calculationTypes = {
  sum: '求和 / 加权求和', ratio: '比值 A ÷ B', fraction: '有界占比 A ÷ (A + B)',
  coating: '包覆比 A ÷ (A + B)', multiply: '相乘', square: '平方', ln: '自然对数', crowding: '固相拥挤度',
}
export type Calculation = keyof typeof calculationTypes

export function recipeExpression(type: Calculation, terms: string[], weights: Record<string, number>) {
  const [a, b] = terms
  if (type === 'sum') return terms.length ? ['sum', ...terms.map(key =>
    Object.hasOwn(weights, key) && weights[key] !== 1 ? ['multiply', weights[key], key] : key)] : undefined
  if (!a) return
  if (type === 'ln') return ['ln', a]
  if (type === 'square') return ['multiply', a, a]
  if (type === 'crowding') return ['clip', ['ratio', a, ['max', ['subtract', .75, a], .12]], 0, 5]
  if (!b) return
  if (type === 'fraction') return ['ratio', a, ['sum', a, b]]
  if (type === 'coating') return ['positive_ratio', a, ['sum', a, b], b]
  return [type, a, b]
}

// Same expression tree as workbench_recipe.py, including the denominator floor.
export function calculateRecipe(definitions: RecipeTemplate['definitions'], inputs: Record<string, number>) {
  const values = new Map(Object.entries(inputs))
  const visiting = new Set<string>()
  const evaluate = (node: unknown, depth = 0): number => {
    if (depth > 100) throw Error('配方计算依赖超过 100 层')
    if (typeof node === 'number' && Number.isFinite(node)) return node
    if (typeof node === 'string') {
      if (values.has(node)) return values.get(node)!
      if (visiting.has(node)) throw Error(`存在循环引用 · ${node}`)
      if (!Object.hasOwn(definitions, node)) throw Error(`引用的原料或计算项不存在 · ${node}`)
      visiting.add(node)
      const result = evaluate(definitions[node], depth + 1)
      visiting.delete(node)
      values.set(node, result)
      return result
    }
    if (!Array.isArray(node)) throw Error('计算项格式无效')
    const args = node.slice(1).map(arg => evaluate(arg, depth + 1))
    const [a = NaN, b = NaN, c = NaN] = args
    const count = args.length
    switch (node[0]) {
      case 'sum': if (count && count <= 100) return args.reduce((sum, n) => sum + n); break
      case 'multiply': if (count === 2) return a * b; break
      case 'subtract': if (count === 2) return a - b; break
      case 'max': if (count === 2) return Math.max(a, b); break
      case 'clip': if (count === 3) return Math.min(c, Math.max(b, a)); break
      case 'ratio': if (count === 2) return b > 0 ? a / Math.max(1e-12, b) : 0; break
      case 'positive_ratio': if (count === 3) return c > 0 ? a / Math.max(1e-12, b) : 0; break
      case 'ln':
        if (count !== 1) break
        if (a <= 0) throw Error('自然对数的输入必须大于 0')
        return Math.log(a)
    }
    throw Error('计算方式或参数数量无效')
  }
  for (const key of Object.keys(definitions)) {
    if (!key.trim() || Object.hasOwn(inputs, key)) throw Error(`计算项未命名或与原料重名 · ${key}`)
    if (!Number.isFinite(evaluate(key))) throw Error(`计算结果超出数值范围 · ${key}`)
  }
  return values
}

export function recipeProblem(template: RecipeTemplate, inputs: Record<string, number>[]) {
  if (Object.keys(template.definitions).length > 100 || template.outputs.length > 66 || JSON.stringify(template).length > 32000)
    return '最多 100 项计算、66 项模型输入，计算定义总长度上限 32,000 字符。'
  if (new Set(template.outputs).size !== template.outputs.length || template.outputs.some(key => !Object.hasOwn(template.definitions, key)))
    return '模型输入名称重复或缺少计算定义'
  if (!inputs.length) return '等待开发集样本'
  for (const [index, sample] of inputs.entries()) {
    try {
      calculateRecipe(template.definitions, sample)
    } catch (error) {
      return `第 ${index + 1} 条 · ${(error as Error).message}`
    }
  }
}

export function formulaText(node: unknown): string {
  if (!Array.isArray(node)) return String(node)
  const terms = node.slice(1).map(formulaText)
  const [a, b] = terms
  switch (node[0]) {
    case 'sum': return '(' + terms.join(' + ') + ')'
    case 'multiply': return a === b ? a + '²' : a + ' × ' + b
    case 'ratio': return a + ' ÷ ' + b
    case 'positive_ratio': return `${a} ÷ ${b}（${terms[2]} ≤ 0 时取 0）`
    case 'subtract': return '(' + a + ' − ' + b + ')'
    default: return node[0] + '(' + terms.join(', ') + ')'
  }
}
