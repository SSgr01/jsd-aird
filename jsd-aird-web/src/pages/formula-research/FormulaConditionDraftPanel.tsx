import { ThunderboltOutlined } from '@ant-design/icons'
import { Alert, Button, Checkbox, Input, InputNumber, Select } from 'antd'
import { useState } from 'react'
import { formulaDesignApi, type FormulaCondition, type FormulaContext } from '@/services/ai-rnd/formula-design-api'
import { fieldName, formulaBasisFor, formulaInputError, formulaMaterialName, formulaSpaceError, materialSettingError, type FormulaForm, type InputSetting, type MaterialSetting } from './formula-prediction-utils'

type DraftRow = FormulaCondition & { id: number; enabled: boolean }
const fieldKey = ({ kind, key }: Pick<FormulaCondition, 'kind' | 'key'>) => `${kind}:${key}`

export function FormulaConditionDraftPanel({ context, form, inputLabels, disabled, onApply }: {
  context: FormulaContext
  form: FormulaForm
  inputLabels: Map<string, string>
  disabled: boolean
  onApply: (patch: Pick<FormulaForm, 'materials' | 'inputs'>, sections: string[]) => void
}) {
  const [description, setDescription] = useState('')
  const [rows, setRows] = useState<DraftRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [appliedCount, setAppliedCount] = useState(0)
  const materialUnit = formulaBasisFor(context) === 'MASS_PERCENT' ? '%' : 'g'
  const fields = [
    ...context.materialIntersection.flatMap((material, index) => typeof material.fixedValue === 'number' ? [] : [{
      kind: 'MATERIAL' as const, key: material.materialId, unit: materialUnit, label: formulaMaterialName(material, index),
    }]),
    ...context.requiredInputs.filter(field => field.valueType === 'NUMBER').map(field => ({
      kind: 'INPUT' as const, key: field.code, unit: field.unit ?? '', label: inputLabels.get(field.code) ?? fieldName(field),
    })),
  ]
  const fieldsByKey = new Map(fields.map(field => [fieldKey(field), field]))
  const selected = rows.filter(row => row.enabled)
  const update = (id: number, patch: Partial<DraftRow>) => {
    setError('')
    setRows(current => current.map(row => row.id === id ? { ...row, ...patch } : row))
  }
  const generate = async () => {
    if (disabled || busy || !description.trim()) return
    setBusy(true)
    setRows([])
    setError('')
    setNotice('')
    setAppliedCount(0)
    try {
      const modelVersions = Object.fromEntries(context.selected.map(target => [target.targetId, target.modelVersionId!]))
      const draft = await formulaDesignApi.draftConditions(modelVersions, description.trim())
      if (draft.status !== 'GENERATED') {
        setError('AI 暂时无法起草，请重试或直接填写条件。')
        return
      }
      const valid = draft.conditions.filter(row => fieldsByKey.get(fieldKey(row))?.unit === row.unit)
      setRows(valid.map((row, id) => ({ ...row, id, enabled: false })))
      if (!valid.length) setNotice('未识别到当前模型可执行的固定值或完整区间。')
      else if (draft.needsReview || valid.length !== draft.conditions.length) setNotice('部分描述未形成草稿，请对照原文核对。')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'AI 起草失败，请重试。')
    } finally {
      setBusy(false)
    }
  }
  const apply = () => {
    if (disabled || busy || !selected.length) return
    const materials = { ...form.materials }, inputs = { ...form.inputs }
    const sections = new Set<string>(), seen = new Set<string>()
    for (const row of selected) {
      const key = fieldKey(row), field = fieldsByKey.get(key)
      if (!field || field.unit !== row.unit) return setError('模型条件已变化，请重新起草。')
      if (seen.has(key)) return setError(`「${field.label}」有多条条件，请勾选一条。`)
      seen.add(key)
      if (row.kind === 'MATERIAL') {
        const setting: MaterialSetting = row.mode === 'FIXED' ? { mode: 'FIXED', ratio: row.value ?? undefined }
          : { mode: 'VARIABLE', minimum: row.minimum ?? undefined, maximum: row.maximum ?? undefined }
        const validation = materialSettingError(setting)
        if (validation) return setError(`${field.label} · ${validation}`)
        materials[row.key] = setting
        sections.add('materials')
      } else {
        const input = context.requiredInputs.find(item => item.code === row.key)!
        const setting: InputSetting = row.mode === 'FIXED' ? { mode: 'FIXED', value: row.value ?? undefined }
          : { mode: 'VARIABLE', minimum: row.minimum ?? undefined, maximum: row.maximum ?? undefined, step: row.step ?? undefined }
        const validation = row.mode === 'FIXED' && !Number.isFinite(row.value) ? '请填写固定值' : formulaInputError(input, setting)
        if (validation) return setError(`${field.label} · ${validation}`)
        inputs[row.key] = setting
        sections.add('inputs')
      }
    }
    if (sections.has('materials')) {
      const conflict = formulaSpaceError({ ...form, materials }, context)
      if (conflict) return setError(conflict)
    }
    onApply({ materials, inputs }, [...sections])
    setRows(current => current.filter(row => !row.enabled))
    setAppliedCount(selected.length)
  }
  const example = materialUnit === 'g' ? '例如：树脂用量为 40～60 g。' : '例如：树脂用量为 40%～60%。'
  return <section className="formula-draft-panel" aria-labelledby="formula-experience-heading">
    <div className="formula-draft-composer">
      <h4 id="formula-experience-heading"><ThunderboltOutlined aria-hidden="true" />经验</h4>
      <label className="formula-draft-description">
        <span>条件描述</span>
        <Input.TextArea aria-label="条件描述" placeholder={example} autoSize={{ minRows: 3, maxRows: 7 }}
          maxLength={1000} value={description} disabled={disabled || busy}
          onChange={event => { setDescription(event.target.value); setRows([]); setNotice(''); setError(''); setAppliedCount(0) }} />
      </label>
      <Button type="primary" icon={<ThunderboltOutlined aria-hidden="true" />} loading={busy} disabled={disabled || !description.trim()}
        onClick={() => void generate()}>生成条件草稿</Button>
    </div>
    <div className="formula-draft-feedback">
      {notice && <Alert type="warning" showIcon message={notice} />}
      {error && <Alert type="error" showIcon message={error} />}
      {appliedCount > 0 && <Alert type="success" showIcon message={`已应用 ${appliedCount} 项条件`} />}
    </div>
    {rows.length > 0 && <section className="formula-draft-review" aria-label="条件草稿">
      <div className="formula-draft-review-heading">
        <h4>条件草稿</h4>
        <span aria-live="polite">已勾选 {selected.length} / {rows.length}</span>
      </div>
      {rows.map(row => {
        const index = row.id + 1
        const keys = row.mode === 'FIXED' ? ['value'] as const
          : row.kind === 'INPUT' ? ['minimum', 'maximum', 'step'] as const : ['minimum', 'maximum'] as const
        const labels = { value: '固定值', minimum: '下限', maximum: '上限', step: '步长' }
        return <div key={row.id} className="formula-draft-row" data-selected={row.enabled}>
          <div className="formula-draft-variable">
            <Checkbox aria-label={`启用条件 ${index}`} checked={row.enabled} disabled={disabled}
              onChange={event => update(row.id, { enabled: event.target.checked })} />
            <Select aria-label={`条件变量 ${index}`} size="small" disabled={disabled} showSearch optionFilterProp="label"
              value={fieldKey(row)} options={fields.map(field => ({ value: fieldKey(field), label: field.label }))}
              onChange={value => {
                const field = fieldsByKey.get(value)
                if (field) update(row.id, { kind: field.kind, key: field.key, unit: field.unit, step: undefined,
                  ...(field.unit !== row.unit ? { value: undefined, minimum: undefined, maximum: undefined } : {}) })
              }} />
            {row.unit && <span className="formula-draft-unit" aria-label={`单位 ${row.unit}`}>{row.unit}</span>}
          </div>
          <div className="formula-draft-values">
            <Select aria-label={`条件方式 ${index}`} size="small" disabled={disabled} value={row.mode}
              options={[{ value: 'FIXED', label: '固定值' }, { value: 'RANGE', label: '闭区间' }]}
              onChange={mode => update(row.id, { mode })} />
            {keys.map(key => <label className="formula-small-field" key={key}>
              <span>{labels[key]}</span>
              <InputNumber size="small" controls={false} disabled={disabled} aria-label={`${labels[key]} ${index}`}
                value={row[key] ?? undefined} onChange={value => update(row.id, { [key]: value ?? undefined })} />
            </label>)}
          </div>
          <small className="formula-field-hint">原文 · {row.source}</small>
        </div>
      })}
      <div className="formula-draft-apply">
        <Button disabled={disabled || !selected.length} onClick={apply}>应用勾选项</Button>
      </div>
    </section>}
  </section>
}
