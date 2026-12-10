import { Alert, Button, Select, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { ResearchSourceEntry } from '@/components/ai-rnd/ResearchSourceEntry'
import { aiActionFeedback } from '@/services/ai-rnd/action-feedback'
import { optimizationApi, type HistoryDataset, type HistoryDatasetOption } from '@/services/ai-rnd/optimization-api'
import type { Definition } from '@/services/ai-rnd/optimization-task-api'

export function DesignSourcePicker({ definition, disabled, onApply, onManual }: {
  definition: Definition; disabled: boolean; onApply: (next: Definition) => void; onManual: () => void
}) {
  const [choosingFields, setChoosingFields] = useState(false)
  const [options, setOptions] = useState<HistoryDatasetOption[]>([])
  const [dataset, setDataset] = useState<HistoryDataset>()
  const [factorCodes, setFactors] = useState<string[]>([])
  const [targetCode, setTarget] = useState<string>()
  const [levels, setLevels] = useState<Record<string, string[]>>({})
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  useEffect(() => {
    let current = true
    void optimizationApi.historyDatasets().then(result => {
      if (current) setOptions(result.items)
    }).catch(reason => {
      if (current) setError(aiActionFeedback(reason, '实验数据表无法读取'))
    })
    return () => { current = false }
  }, [])
  const requiredLevels = definition.arrayType === 'L9' ? 3 : 2
  const factorLimit = (definition.arrayType === 'L9' ? 4 : 3) * (definition.repetitions ? 2 : 1)
  const column = (code: string) => dataset?.columns.find(field => field.code === code)
  const observed = (code: string) => {
    const values = [...new Set(dataset?.rows.flatMap(row => row.values[code] == null ? [] : [String(row.values[code])]))]
    return column(code)?.kind === 'NUMERIC' ? values.sort((left, right) => Number(left) - Number(right)) : values
  }
  const toOptions = (values: string[]) => values.map(value => ({ value, label: value }))
  const fieldOptions = dataset?.columns.map(item => ({ value: item.code, label: item.unit ? `${item.name}（${item.unit}）` : item.name })) ?? []
  const tableOptions = options.map(item => ({ value: item.id, label: item.name }))
  if (dataset && !tableOptions.some(item => item.value === dataset.id)) {
    tableOptions.unshift({ value: dataset.id, label: dataset.name })
  }

  function select(next: HistoryDataset) {
    setDataset(next); setFactors([]); setTarget(undefined); setLevels({}); setError('')
  }
  function apply() {
    const target = dataset?.columns.find(item => item.code === targetCode)
    if (!dataset || !target) return
    const partition = definition.arrayType === 'L9' ? 4 : 3
    const factors = factorCodes.map((code, index): Definition['factors'][number] => ({
      name: column(code)?.name ?? code, unit: column(code)?.unit ?? '', levels: levels[code] ?? [],
      ...(definition.repetitions ? { role: index === 0 || index > partition ? 'NOISE' : 'CONTROL' } : {}),
    }))
    onApply({
      ...definition, factors, target: {
        ...(definition.source?.targetCode === target.code ? definition.target : { direction: 'MAXIMIZE' }),
        name: target.name, unit: target.unit ?? '',
      },
      source: { datasetId: dataset.id, sourceVersion: dataset.sourceVersion, name: dataset.name,
        factorCodes, targetCode: target.code },
    })
    setChoosingFields(false)
  }
  return <section className="optimization-sheet optimization-source-panel">
      <div className="optimization-section-title">
        <h2>{choosingFields ? '选择表格字段' : '选择数据'}</h2>
        {!choosingFields && <Button disabled={disabled || reading} onClick={onManual}>直接填写因素</Button>}
      </div>
      {!choosingFields && definition.source && <p className="optimization-task-meta">
        已关联 {definition.source.name}{definition.source.sourceVersion && ` · 版本 ${definition.source.sourceVersion.slice(0, 8)}`}
      </p>}
      <div hidden={choosingFields}>
        <ResearchSourceEntry area="optimization" dataset={dataset} disabled={disabled || reading} onSelect={select}
          onNext={() => setChoosingFields(true)} existing={<>
          {error && <Alert type="error" showIcon message={error} />}
          <Select showSearch optionFilterProp="label" aria-label="选择已有数据表" placeholder="选择已有数据表"
            value={dataset?.id} options={tableOptions}
            disabled={disabled || reading} loading={reading} style={{ width: '100%', maxWidth: 420 }} onChange={(id: string) => {
              setReading(true)
              void optimizationApi.historyDataset(id).then(select)
                .catch(reason => setError(aiActionFeedback(reason, '来源表无法读取'))).finally(() => setReading(false))
            }} />
        </>} />
      </div>
      {choosingFields && dataset && <div className="optimization-source-fields">
          <Typography.Text type="secondary">{dataset.name}</Typography.Text>
          <Select mode="multiple" aria-label="因素列" placeholder="选择因素列" maxCount={factorLimit}
            value={factorCodes} options={fieldOptions.filter(item => item.value !== targetCode)} onChange={codes => {
              setFactors(codes)
              setLevels(Object.fromEntries(codes.map(code => {
                const values = observed(code)
                const suggested = values.length <= requiredLevels ? values : column(code)?.kind === 'NUMERIC'
                  ? Array.from({ length: requiredLevels }, (_, i) => values[Math.round(i * (values.length - 1) / (requiredLevels - 1))]!)
                  : values.slice(0, requiredLevels)
                return [code, levels[code] ?? suggested]
              })))
            }} />
          <Select aria-label="目标列" placeholder="选择数值目标列" value={targetCode} onChange={setTarget}
            options={fieldOptions.filter(item => !factorCodes.includes(item.value) && column(item.value)?.kind === 'NUMERIC')} />
          {factorCodes.map(code => {
            const values = observed(code)
            return <label key={code}><Typography.Text>{column(code)?.name} · {requiredLevels} 个水平
              {column(code)?.kind === 'NUMERIC' && values.length > 0 && ` · 观测范围 ${values[0]} 至 ${values.at(-1)} ${column(code)?.unit ?? ''}`}
            </Typography.Text><Select mode="tags" aria-label={`${column(code)?.name}水平`} maxCount={requiredLevels}
              style={{ display: 'block' }} options={toOptions(values)} value={levels[code]}
              onChange={value => setLevels(current => ({ ...current, [code]: value }))} /></label>
          })}
          <div className="optimization-actions">
            <Button onClick={() => setChoosingFields(false)}>返回选择数据</Button>
            <Button type="primary" disabled={disabled || !targetCode || factorCodes.length < 2 || factorCodes.includes(targetCode)
              || factorCodes.some(code => levels[code]?.length !== requiredLevels)} onClick={apply}>应用字段</Button>
          </div>
      </div>}
  </section>
}
