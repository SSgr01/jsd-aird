import { Button, Modal, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import { conditionFieldLabels, targetLabels } from '../performance-prediction/performance-prediction-utils'
import { candidateNote, conditionText, fieldName, formatPredictionNumber, formulaMaterialName, goalMet, resultPrediction, resultText, type FormulaCompleted } from './formula-prediction-utils'
import type { FormulaCandidate, FormulaMaterial } from '@/services/ai-rnd/formula-design-api'
import { FormulaExperimentValidation } from './FormulaExperimentValidation'

type ConditionCheck = {
  key: string; name: string; actual: unknown; unit?: string
  fixed?: string | number | boolean; range?: { minimum: number; maximum: number; step?: number }
}

function conditionMatches({ actual, fixed, range }: ConditionCheck) {
  if (range) {
    if (typeof actual !== 'number' || !Number.isFinite(actual)) return false
    const offset = actual - range.minimum
    if (offset < -1e-6 || actual > range.maximum + 1e-6) return false
    if (range.step == null) return true
    const nearest = Math.round(offset / range.step) * range.step
    return Math.abs(offset - nearest) <= Math.min(1e-6, range.step * 1e-4)
  }
  if (typeof fixed === 'number') return typeof actual === 'number' && Math.abs(actual - fixed) <= 1e-6
  return actual === fixed
}

export function FormulaCandidateTable({ completed, stale = false, canVerify = false, canCreateExperiment = false }: {
  completed: FormulaCompleted; stale?: boolean; canVerify?: boolean; canCreateExperiment?: boolean
}) {
  const [selected, setSelected] = useState<FormulaCandidate>()
  const [review, setReview] = useState<FormulaCandidate>()
  const { run, context, form } = completed
  const formulaUnit = (run.frozenEvidence?.formulaBasis ?? context.formulaBasis) === 'MASS_PERCENT' ? '%' : 'g'
  const materials = new Map<string, FormulaMaterial>(context.materialIntersection.map(material => [material.materialId, material]))
  run.candidates.forEach(candidate => candidate.formula.components?.forEach(component => { if (!materials.has(component.materialId)) materials.set(component.materialId, component) }))
  const labels = targetLabels(context.selected, false)
  const conditionLabels = conditionFieldLabels(context.requiredInputs, context.selected)
  const notes = run.candidates.map(candidateNote)
  const sharedNote = notes.length > 0 && notes[0] && notes.every(note => note === notes[0]) ? notes[0] : ''
  const hasNotes = !sharedNote && notes.some(Boolean)
  const evidence = run.frozenEvidence
  const checks: ConditionCheck[] = review ? [
    ...(evidence?.baselineFormula?.components ?? []).map((item, index) => {
      const range = evidence?.searchSpace?.variableMaterials?.find(material => material.materialId === item.materialId)
      return { key: `material:${item.materialId}`, name: formulaMaterialName(materials.get(item.materialId), index),
        actual: review.formula.components?.find(material => material.materialId === item.materialId)?.ratio,
        unit: formulaUnit, fixed: item.ratio, range }
    }),
    ...context.requiredInputs.flatMap(field => {
      const fixed = evidence?.fixedInputs?.[field.code], range = evidence?.searchSpace?.variableInputs?.[field.code]
      return fixed == null && !range ? [] : [{
        key: `input:${field.code}`, name: conditionLabels.get(field.code) ?? fieldName(field),
        actual: review.inputs?.[field.code], unit: field.unit, fixed, range,
      }]
    }),
  ] : []
  const hasChecks = Boolean(evidence?.baselineFormula?.components.length
    || Object.keys(evidence?.fixedInputs ?? {}).length || Object.keys(evidence?.searchSpace?.variableInputs ?? {}).length)
  const columns: ColumnsType<FormulaCandidate> = [
    { title: '方案', width: 75, fixed: 'left', render: (_, candidate) => <strong>方案 {candidate.candidateNo}</strong> },
    ...Array.from(materials.values()).map((material, index) => ({ title: `${formulaMaterialName(material, index)}（${formulaUnit}）`, width: 120, render: (_: unknown, candidate: FormulaCandidate) => {
      const component = candidate.formula.components?.find(item => item.materialId === material.materialId)
      return component?.ratio == null ? '未记录' : formatPredictionNumber(component.ratio)
    } })),
    ...context.requiredInputs.map(field => ({ title: `${conditionLabels.get(field.code) ?? fieldName(field)}${field.unit ? `（${field.unit}）` : ''}`, width: 130, render: (_: unknown, candidate: FormulaCandidate) => conditionText(candidate.inputs?.[field.code] ?? run.frozenEvidence?.fixedInputs?.[field.code]) })),
    ...context.selected.map(target => ({ title: `预测 ${labels.get(target.targetId) ?? target.name}${target.unit ? `（${target.unit}）` : ''}`, width: 155, fixed: 'right' as const, render: (_: unknown, candidate: FormulaCandidate) => {
      const result = candidate.targetResults.targets?.find(item => item.targetId === target.targetId), value = resultPrediction(result)
      const met = goalMet(form.goals[target.targetId], target, result)
      return <div className="formula-predicted-value"><strong>{resultText(result)}</strong>{value?.resultType === 'BINARY' && <small>{value.positiveClass}概率 {(value.probability * 100).toFixed(1)}%</small>}{!stale && met !== undefined && <small className={met ? 'formula-goal-met' : 'formula-field-error'}>{met ? '达到目标' : '未达到目标'}</small>}</div>
    } })),
    ...(hasNotes ? [{ title: '说明', width: 170, render: (_: unknown, candidate: FormulaCandidate) => <span className="formula-range-notice">{candidateNote(candidate)}</span> }] : []),
    ...(hasChecks ? [{ title: '条件', width: 110, fixed: 'right' as const,
      render: (_: unknown, candidate: FormulaCandidate) => <Button type="link" onClick={() => setReview(candidate)}>核对条件</Button>,
    }] : []),
    ...(canVerify && !run.simulation && run.executionStatus === 'SUCCEEDED' ? [{
      title: '验证', width: 110, fixed: 'right' as const,
      render: (_: unknown, candidate: FormulaCandidate) => <Button type="link" onClick={() => setSelected(candidate)}>实验验证</Button>,
    }] : []),
  ]
  return <>{sharedNote && <div className="formula-shared-note formula-range-notice">{sharedNote}</div>}
    <Table rowKey="id" size="middle" pagination={false} columns={columns} dataSource={run.candidates} scroll={{ x: 'max-content' }} />
    {review && <Modal open title={`方案 ${review.candidateNo} · 条件核对`} footer={null} onCancel={() => setReview(undefined)}>
      <Table size="small" pagination={false} rowKey="key" dataSource={checks} columns={[
        { title: '变量', dataIndex: 'name' }, { title: '单位', render: (_, check) => check.unit || '—' },
        { title: '提交条件', render: (_, { fixed, range }) => range
          ? `${range.minimum}～${range.maximum}${range.step != null ? `（步长 ${range.step}）` : ''}` : conditionText(fixed) },
        { title: '方案值', render: (_, check) => conditionText(check.actual) },
        { title: '核对结果', render: (_, check) => check.actual == null ? '缺少方案值'
          : conditionMatches(check) ? <span className="formula-goal-met">满足</span> : <span className="formula-field-error">不满足</span> },
      ]} />
    </Modal>}
    {selected && <FormulaExperimentValidation runId={run.id} candidate={selected} targets={context.selected}
      canCreateExperiment={canCreateExperiment} onClose={() => setSelected(undefined)} />}
  </>
}
