import { describe, expect, it } from 'vitest'
import { calculateRecipe, recipeExpression, recipeProblem } from './recipe-calculations'

describe('配方特征预览', () => {
  it('按名称求解中间量并区分占比、包覆和分母非正', () => {
    const definitions = {
      比例: recipeExpression('ratio', ['A', '总量'], {}),
      总量: recipeExpression('sum', ['A', 'B'], { B: 0.5 }),
      有界: recipeExpression('fraction', ['A', 'C'], {}),
      包覆: recipeExpression('coating', ['A', 'C'], {}),
      比值: recipeExpression('ratio', ['A', 'C'], {}),
      平方: recipeExpression('square', ['A'], {}),
      积: recipeExpression('multiply', ['A', 'B'], {}),
      对数: recipeExpression('ln', ['总量'], {}),
      拥挤: recipeExpression('crowding', ['固含'], {}),
    }
    const result = calculateRecipe(definitions, { A: 2, B: 4, C: 0, 固含: .9 })
    expect(Object.fromEntries(result)).toMatchObject({
      比例: .5, 总量: 4, 有界: 1, 包覆: 0, 比值: 0, 平方: 4, 积: 8, 对数: Math.log(4), 拥挤: 5,
    })
  })
  it('检查所有开发记录和引用关系', () => {
    expect(recipeProblem({ version: 1, outputs: ['X'], definitions: { X: ['ln', 'A'] } }, [{ A: 3 }, { A: 0 }])).toMatch(/第 2 条/)
    expect(() => calculateRecipe({ X: 'Y', Y: 'X' }, {})).toThrow(/循环/)
    expect(() => calculateRecipe({ X: ['sum', 'A', 'B'] }, { A: 1 })).toThrow(/不存在/)
    expect(() => calculateRecipe({ A: ['sum', 'B'] }, { A: 1, B: 1 })).toThrow(/重名/)
  })
})
