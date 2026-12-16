import { Alert, Button, Card, Input, Space, Tag, Typography } from 'antd'
import { useState } from 'react'
import type { AutomaticTrainingPlan, RecipeTemplate } from '@/services/ai-rnd/modeling-workbench-api'

export const nickelInputs = [
  'C052', 'BT001-T024', 'BT002-T025', 'B009a', 'E30', 'E29', 'VZ1a', 'VZ1b', 'VZ2',
  'B009b', 'B011', 'A031', 'A035', 'B029', 'B009c', 'BT003', 'E37', 'V1', 'V2',
  'V3', 'B032', 'B009', 'E38', 'STD10', 'STD300', 'STD200',
]

const example = JSON.stringify({
  version: 1,
  definitions: { 总投料: ['sum', '原料A', '原料B'], 原料A占比: ['ratio', '原料A', '总投料'] },
  outputs: ['原料A占比'],
}, null, 2)

function readTemplate(text: string): RecipeTemplate | undefined {
  if (text.length > 32000) return
  try {
    const value: unknown = JSON.parse(text)
    if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1
      || !('definitions' in value) || !value.definitions || typeof value.definitions !== 'object' || Array.isArray(value.definitions)
      || !('outputs' in value) || !Array.isArray(value.outputs) || !value.outputs.length
      || !value.outputs.every(name => typeof name === 'string' && Object.hasOwn(value.definitions as object, name))) return
    return value as RecipeTemplate
  } catch {
    return
  }
}

export function RecipeTemplateCard({ value, canUseNickel, disabled, onChange }: {
  value: AutomaticTrainingPlan['recipeTemplate']; canUseNickel: boolean; disabled: boolean
  onChange: (value: AutomaticTrainingPlan['recipeTemplate']) => void
}) {
  const custom = typeof value === 'object' ? value : undefined
  const [editing, setEditing] = useState(false)
  const [source, setSource] = useState('')
  const [error, setError] = useState(false)

  return <Card size="small" className="workbench-metric-card" title="配方特征模板"
    extra={value && <Tag>{custom ? `${custom.outputs.length} 项自定义特征` : '40 项镍浆配方特征'}</Tag>}>
    <Typography.Paragraph type="secondary">使用原始投料计算配方特征。中间量可被后续公式引用，只有选定的输出追加为模型输入。训练与预测沿用同一份模板。</Typography.Paragraph>
    <Space wrap>
      <Button disabled={disabled || !canUseNickel} onClick={() => onChange('NICKEL_PASTE_V1')}>应用镍浆配方模板</Button>
      <Button disabled={disabled} onClick={() => {
        setSource(custom ? JSON.stringify(custom, null, 2) : example); setEditing(true); setError(false)
      }}>{custom ? '编辑自定义模板' : '导入自定义模板'}</Button>
      {value && <Button disabled={disabled} onClick={() => onChange(undefined)}>移除模板</Button>}
    </Space>
    {!canUseNickel && <Typography.Paragraph type="secondary">选择镍浆 26 项投料克重后可应用内置模板。</Typography.Paragraph>}
    {editing && <div>
      <Typography.Paragraph type="secondary">字段名称匹配当前数值 X。支持 sum、multiply、subtract、ratio、max、clip、ln。ratio 在分母非正时取 0。</Typography.Paragraph>
      <Input.TextArea aria-label="自定义配方模板 JSON" rows={8} value={source} disabled={disabled} onChange={event => {
        setSource(event.target.value); setError(false)
      }} />
      {error && <Alert type="error" showIcon message="请填写有效的版本 1 模板，并指定已定义的输出名称。" />}
      <Space>
        <Button type="primary" disabled={disabled} onClick={() => {
          const template = readTemplate(source)
          if (template) { onChange(template); setEditing(false) }
          else setError(true)
        }}>应用自定义模板</Button>
        <Button onClick={() => setEditing(false)}>关闭</Button>
      </Space>
    </div>}
  </Card>
}
