import { Alert, Button, Checkbox, Empty, Input, Modal, Select, Space, Spin, Table, Tag } from 'antd'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { formulaDesignApi, type FormulaCandidate, type FormulaTarget, type FormulaValidation, type ValidationSource } from '@/services/ai-rnd/formula-design-api'
import { listExperiments, type ExperimentSummary } from '@/services/experiments/experiment-api'
import { errorMessage } from '@/services/http/errors'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'

type Props = { runId: string; candidate: FormulaCandidate; targets: FormulaTarget[]; canCreateExperiment: boolean; onClose: () => void }
const showValue = (value: unknown, unit = '') => {
  const text = typeof value === 'number' ? formatAnalysisNumber(value) : value == null ? '—' : String(value)
  return value != null && unit ? `${text} ${unit}` : text
}

export function FormulaExperimentValidation({ runId, candidate, targets, canCreateExperiment, onClose }: Props) {
  const [validations, setValidations] = useState<FormulaValidation[]>([])
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [reload, setReload] = useState(0)
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')
  const [experiments, setExperiments] = useState<ExperimentSummary[]>([])
  const [searching, setSearching] = useState(false)
  const [experimentId, setExperimentId] = useState<string>()
  const [source, setSource] = useState<ValidationSource>()
  const [loadingSource, setLoadingSource] = useState(false)
  const [sourceError, setSourceError] = useState('')
  const [sampleKey, setSampleKey] = useState<string>()
  const [targetItems, setTargetItems] = useState<Record<string, string>>({})
  const [verified, setVerified] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [sourceReload, setSourceReload] = useState(0)
  const sample = source?.samples.find(item => item.key === sampleKey)

  useEffect(() => {
    let active = true
    setLoading(true); setListError('')
    void formulaDesignApi.validations(runId).then(rows => {
      if (active) setValidations(rows.filter(row => row.candidateId === candidate.id))
    }).catch(error => { if (active) setListError(errorMessage(error, '验证记录加载失败')) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [runId, candidate.id, reload])

  useEffect(() => {
    const controller = new AbortController()
    setSearching(true)
    void listExperiments({ status: 'COMPLETED', keyword: search || undefined, page: 1, size: 30 }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setExperiments(result.items) })
      .catch(error => { if (!controller.signal.aborted) setSourceError(errorMessage(error, '已完成实验加载失败')) })
      .finally(() => { if (!controller.signal.aborted) setSearching(false) })
    return () => controller.abort()
  }, [search, sourceReload])

  useEffect(() => {
    if (!experimentId) return
    let active = true
    setLoadingSource(true); setSourceError('')
    void formulaDesignApi.validationSource(runId, experimentId).then(value => { if (active) setSource(value) })
      .catch(error => { if (active) setSourceError(errorMessage(error, '实验读取失败')) })
      .finally(() => { if (active) setLoadingSource(false) })
    return () => { active = false }
  }, [runId, experimentId, sourceReload])

  const resetReview = () => {
    setSampleKey(undefined); setTargetItems({}); setVerified(false); setSaveError('')
  }
  const selectExperiment = (id: string) => {
    setExperimentId(id); setSource(undefined); resetReview()
  }
  const save = async () => {
    if (!source || !sample || !verified || !Object.keys(targetItems).length || saving) return
    setSaving(true); setSaveError('')
    try {
      await formulaDesignApi.recordValidation(runId, candidate.id, {
        experimentId: source.experimentId, versionId: source.versionId, sampleKey: sample.key,
        targetItems, inputsVerified: verified,
      })
      resetReview()
      setReload(value => value + 1)
    } catch (error) {
      setSaveError(errorMessage(error, '验证记录保存失败'))
    } finally {
      setSaving(false)
    }
  }

  return <Modal title={`方案 ${candidate.candidateNo} · 实验验证`} open width={900}
    onCancel={saving ? undefined : onClose} footer={<Button disabled={saving} onClick={onClose}>关闭</Button>}>
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      {listError && <Alert type="error" showIcon message={listError} action={<Button size="small" onClick={() => setReload(value => value + 1)}>重试</Button>} />}
      {loading ? <Spin /> : validations.length ? validations.map(validation => <section key={`${validation.versionId}:${validation.sampleKey}`}>
        <Space wrap>
          <Link to={`/experiments/${validation.experimentId}`} target="_blank" rel="noreferrer">{validation.title}</Link>
          {validation.sampleLabel && <span>{validation.sampleLabel}</span>}
          <Tag color={validation.current ? 'blue' : 'default'}>{validation.current ? '当前正式版本' : '历史版本 · 已失效'}</Tag>
        </Space>
        <Table size="small" rowKey="targetId" dataSource={validation.results} pagination={false} scroll={{ x: 640 }}
          columns={[
            { title: '指标 / 实测项', render: (_, row) => <>{row.targetName}<br /><small>{[row.itemName, row.method].filter(Boolean).join(' · ')}</small></> },
            { title: '预测', render: (_, row) => showValue(row.predicted, row.predictionUnit) },
            { title: '实测', render: (_, row) => showValue(row.actual, row.unit) },
            { title: '偏差（实测 − 预测）', render: (_, row) => validation.current && row.comparisonStatus === 'COMPARABLE' ? showValue(row.residual, row.unit) : '—' },
            { title: '验证结论', render: (_, row) => !validation.current ? '需核对当前版本' : row.comparisonStatus === 'EXCLUDED'
              ? row.reason : row.goalMet == null ? '可比较' : <Tag color={row.goalMet ? 'success' : 'warning'}>{row.goalMet ? '实测达标' : '实测未达标'}</Tag> },
          ]} />
      </section>) : !listError && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="此方案还没有关联的正式实测" />}

      <strong>关联正式实验</strong>
      <span>验证以保存的方案为准。使用实验模板记录样品和实测项，完成实验后回到这里关联。</span>
      <Space wrap>
        <Input.Search aria-label="按实验名称或编号搜索" placeholder="按实验名称或编号搜索" value={keyword}
          disabled={saving} onChange={event => setKeyword(event.target.value)} onSearch={value => {
            setSearch(value.trim()); setSourceError(''); setSource(undefined); resetReview(); setSourceReload(count => count + 1)
          }} />
        {canCreateExperiment && <Link to="/experiments/new" target="_blank" rel="noreferrer">新建实验</Link>}
      </Space>
      <Select aria-label="已完成实验" placeholder="选择已完成的实验" value={experimentId} loading={searching}
        disabled={saving} onChange={selectExperiment} options={experiments.map(item => ({ value: item.id, label: `${item.experimentNo} · ${item.title}` }))} />
      {loadingSource && <Spin />}
      {sourceError && <Alert type="error" showIcon message={sourceError} />}
      {source && <Space direction="vertical" style={{ width: '100%' }}>
        <Link to={`/experiments/${source.experimentId}`} target="_blank" rel="noreferrer">打开实验核对执行记录</Link>
        <Select aria-label="验证样品" placeholder="选择已记录实测值的样品" value={sampleKey} disabled={saving}
          notFoundContent="当前版本没有可关联的样品读数" onChange={key => { resetReview(); setSampleKey(key) }}
          style={{ width: '100%' }} options={source.samples.map((item, index) => ({ value: item.key, label: `${index + 1}. ${item.label}` }))} />
        {sample && <>
          {targets.map(target => <label key={target.targetId} style={{ display: 'grid', gap: 4 }}>
            <span>{target.name}{target.unit ? `（${target.unit}）` : ''}{target.testMethod ? ` · ${target.testMethod}` : ''}</span>
            <Select aria-label={`${target.name}的实测结果`} placeholder="选择对应实测项" allowClear disabled={saving}
              value={targetItems[target.targetId]} onChange={value => {
                setVerified(false); setSaveError('')
                setTargetItems(current => {
                  const next = { ...current }
                  if (value) next[target.targetId] = value
                  else delete next[target.targetId]
                  return next
                })
              }}
              options={sample.readings.map(reading => ({
                value: reading.itemId,
                label: `${reading.name} · ${showValue(reading.value, reading.unit)}${reading.method ? ` · ${reading.method}` : ''}`,
                disabled: Object.entries(targetItems).some(([key, value]) => key !== target.targetId && value === reading.itemId),
              }))} />
          </label>)}
          <Checkbox disabled={saving} checked={verified} onChange={event => setVerified(event.target.checked)}>
            我已核对该样品的实际配方、工艺及所选指标的测定条件与方案要求一致
          </Checkbox>
          {saveError && <Alert type="error" showIcon message={saveError} />}
          <Button type="primary" loading={saving} disabled={!verified || !Object.keys(targetItems).length || loadingSource} onClick={() => void save()}>保存验证记录</Button>
        </>}
      </Space>}
    </Space>
  </Modal>
}
