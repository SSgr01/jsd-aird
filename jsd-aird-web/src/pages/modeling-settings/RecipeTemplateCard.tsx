import { Alert, Button, Checkbox, Collapse, Input, InputNumber, Select, Space, Table, Typography } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { calculateRecipe, calculationTypes, formulaText, recipeExpression, recipeProblem, type Calculation } from './recipe-calculations'
import { useMemo, useState } from 'react'
import type { AutomaticTrainingPlan, RecipeTemplate } from '@/services/ai-rnd/modeling-workbench-api'

type Props = {
  value: AutomaticTrainingPlan['recipeTemplate']
  disabled: boolean
  names: string[]
  samples: { label: string; values: Record<string, number> }[]
  onChange: (value: AutomaticTrainingPlan['recipeTemplate']) => void
}

function display(value?: number) {
  return value === undefined ? '—' : Number(value.toPrecision(7)).toString()
}

export function RecipeTemplateCard({ value: template, disabled, onChange, names, samples }: Props) {
  const definitions = template?.definitions ?? {}
  const outputs = template?.outputs ?? []
  const [sampleIndex, setSampleIndex] = useState(0)
  const sample = samples[sampleIndex]?.values
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [operation, setOperation] = useState<Calculation>('sum')
  const [terms, setTerms] = useState<string[]>([])
  const [weights, setWeights] = useState<Record<string, number>>({})
  const [include, setInclude] = useState(true)
  const locked = disabled || !sample || !names.length
  const columns = [...names, ...Object.keys(definitions)]
  const expression = recipeExpression(operation, terms, weights)
  const preview = useMemo(() => {
    if (!sample) return
    try { return calculateRecipe(definitions, sample) } catch { return }
  }, [definitions, sample])
  let current: number | undefined
  let warning = ''
  if (expression && sample) {
    try { current = calculateRecipe({ ...definitions, '当前计算预览': expression }, sample).get('当前计算预览') }
    catch (reason) { warning = (reason as Error).message }
  }
  const save = (next: RecipeTemplate) => {
    const issue = recipeProblem(next, samples.map(s => s.values))
    setError(issue ?? '')
    if (issue) return false
    onChange(Object.keys(next.definitions).length ? next : undefined)
    return true
  }
  const add = (items: Record<string, unknown>, selected: string[]) => {
    const duplicate = Object.keys(items).find(key => columns.includes(key))
    if (duplicate) { setError(`${duplicate} 已存在，请更换名称。`); return false }
    return save({ version: 1, ...template, definitions: { ...definitions, ...items }, outputs: [...outputs, ...selected] })
  }
  const total = ['sum', ...names]
  const addShares = () => {
    const found = Object.keys(definitions).find(key => JSON.stringify(definitions[key]) === JSON.stringify(total))
    const denominator = found ?? '总投料量'
    const shares = names.map(key => [key + '占比', ['ratio', key, denominator]] as const)
    add({ ...(found ? {} : { [denominator]: total }), ...Object.fromEntries(shares) }, shares.map(([key]) => key))
  }
  const clear = () => { setTerms([]); setWeights({}); setError('') }
  const unary = ['ln', 'square', 'crowding'].includes(operation)
  return <Collapse className="wb-recipe" items={[{ key: 'recipe', label: <strong>配方特征</strong>,
    extra: template ? `${Object.keys(definitions).length} 项计算 · ${outputs.length} 项模型输入` : undefined,
    children: <div className="wb-recipe-editor">
      {!names.length && <Alert type="info" message="配方计算需要名称唯一的数值输入。" />}
      <div className="wb-row">
        <Space wrap>
          <Button disabled={locked || columns.includes('总投料量')} onClick={() => add({ 总投料量: total }, ['总投料量'])}>总投料量</Button>
          <Button disabled={locked} onClick={addShares}>批量生成组分占比</Button>
        </Space>
        <label>预览样本 <Select aria-label="预览样本" className="wb-samples" value={sample ? sampleIndex : undefined}
          onChange={setSampleIndex} options={samples.map((row, i) => ({ value: i, label: `第 ${i + 1} 条 · ${row.label}` }))} /></label>
      </div>
      <div className="wb-fields">
        <label>特征名称<Input aria-label="特征名称" placeholder="输入特征名称" disabled={locked} maxLength={80} value={name}
          onChange={event => { setName(event.target.value); setError('') }} /></label>
        <label>计算方式<Select aria-label="计算方式" disabled={locked} value={operation}
          onChange={op => { setOperation(op); clear() }} options={Object.entries(calculationTypes).map(([key, label]) => ({ value: key, label }))} /></label>
      </div>
      <div className="wb-row"><strong>原料与已有特征</strong>
        {operation === 'sum' && <Space><Button type="link" size="small" disabled={locked} onClick={() => setTerms(names)}>全选原料</Button>
          <Button type="link" size="small" disabled={locked} onClick={clear}>清空选择</Button></Space>}
      </div>
      {operation === 'sum' ? <div className="wb-materials">
        {columns.map(key => <div key={key}>
          <Checkbox disabled={locked} checked={terms.includes(key)} onChange={e =>
            setTerms(e.target.checked ? [...terms, key] : terms.filter(item => item !== key))}>{key}</Checkbox>
          {terms.includes(key) && <InputNumber size="small" aria-label={key + '权重'} disabled={locked}
            value={Object.hasOwn(weights, key) ? weights[key] : 1} onChange={v => setWeights({ ...weights, [key]: v ?? 1 })} />}
        </div>)}
      </div> : <div className="wb-fields">
        {(unary ? ['A'] : ['A', 'B']).map((id, index) => <label key={id}>{id}
          <Select showSearch aria-label={'计算项 ' + id} disabled={locked} value={terms[index]} options={columns.map(key => ({ value: key, label: key }))}
            onChange={v => { const next = [...terms]; next[index] = v; setTerms(next) }} /></label>)}
      </div>}
      {['ratio', 'coating'].includes(operation) && <Typography.Text type="secondary">B 非正时取 0</Typography.Text>}
      {warning && <Typography.Text type="danger">{warning}</Typography.Text>}
      <div className="wb-row">
        <Space wrap><Checkbox checked={include} disabled={locked} onChange={e => setInclude(e.target.checked)}>作为模型输入</Checkbox>
          <span>当前值 <strong>{display(current)}</strong></span></Space>
        <Button type="primary" icon={<PlusOutlined />} disabled={locked || !name.trim() || current === undefined} onClick={() => {
          if (add({ [name.trim()]: expression }, include ? [name.trim()] : [])) { setName(''); clear() }
        }}>添加计算项</Button>
      </div>
      {error && <Alert type="error" showIcon message={error} />}
      {template && <Table size="small" rowKey={key => key} dataSource={Object.keys(definitions)} scroll={{ x: 600 }}
        pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }} columns={[
          { title: '特征名称', width: 150, render: (_, key) => key },
          { title: '计算方式', render: (_, key) => formulaText(definitions[key]) },
          { title: '当前值', width: 120, render: (_, key) => display(preview?.get(key)) },
          { title: '模型输入', width: 96, render: (_, key) => <Checkbox checked={outputs.includes(key)} disabled={locked}
            aria-label={key + '作为模型输入'} onChange={event => save({ ...template, outputs: event.target.checked
              ? [...outputs, key] : outputs.filter(item => item !== key) })} /> },
          { title: '', width: 50, render: (_, key) => <Button type="text" aria-label={'移除' + key} title="移除计算项" icon={<DeleteOutlined />}
            disabled={locked} onClick={() => {
              const next = { ...definitions }
              delete next[key]
              if (save({ ...template, definitions: next, outputs: outputs.filter(item => item !== key) })) clear()
            }} /> },
        ]} />}
    </div>,
  }]} />
}
