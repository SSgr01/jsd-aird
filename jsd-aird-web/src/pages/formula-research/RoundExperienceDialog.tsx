import { useState } from 'react'
import { Alert, Button, Checkbox, Form, Input, Modal, Select, Space, Typography } from 'antd'
import { BulbOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import {
  optimizationApi, type ExperienceConfirmation, type ExperienceReference, type ExperienceSnapshot,
  type ExperienceSuggestion, type ResearchLoop,
} from '@/services/ai-rnd/optimization-api'

const referenceKey = (reference: ExperienceReference) => JSON.stringify([
  reference.experimentId, reference.experimentVersionId, reference.sampleKey,
])

const suggestionDetail = (item: ExperienceSuggestion, names: ReadonlyMap<string, string>) => {
  if (item.kind === 'BOUND') {
    const values = item.minimum === item.maximum ? item.minimum : `${item.minimum} ～ ${item.maximum}`
    return `${names.get(item.code) ?? item.code} · ${values} ${item.unit}`.trim()
  }
  return item.kind === 'GROUPS' ? `本轮最多 ${item.groups} 组` : '待验证假设'
}

export function RoundExperienceDialog({ runId, loop, names, canContinue, submitting, submissionError, onClose, onSubmit }: {
  runId: string; loop?: ResearchLoop; names: ReadonlyMap<string, string>; canContinue: boolean; submitting: boolean; submissionError: string
  onClose: () => void; onSubmit: (confirmation: ExperienceConfirmation) => void
}) {
  const [note, setNote] = useState('')
  const [references, setReferences] = useState<string[]>([])
  const [suggestions, setSuggestions] = useState<ExperienceSuggestion[]>([])
  const [checked, setChecked] = useState<number[]>([])
  const [reviewing, setReviewing] = useState(false)
  const [notice, setNotice] = useState('')
  const options = new Map<string, { reference: ExperienceReference; label: string }>()
  for (const row of loop?.observations ?? []) {
    if (row.comparisonStatus !== 'COMPARABLE' || !row.experimentId || !row.experimentVersionId || !row.sampleKey) continue
    const reference = { experimentId: row.experimentId, experimentVersionId: row.experimentVersionId, sampleKey: row.sampleKey }
    const title = loop?.experiments.find(experiment => experiment.experimentId === row.experimentId)?.title ?? '实验记录'
    options.set(referenceKey(reference), { reference, label: `${title} · ${row.sampleKey} · 实测 ${row.value}` })
  }
  const context = { note: note.trim(), references: references.flatMap(key => options.get(key)?.reference ?? []) }
  const hasContext = Boolean(context.note || context.references.length)
  const busy = reviewing || submitting
  const clearReview = () => { setSuggestions([]); setChecked([]); setNotice('') }
  const review = async () => {
    setReviewing(true)
    clearReview()
    try {
      const result = await optimizationApi.reviewExperience(runId, context)
      setSuggestions(result.suggestions)
      if (!result.suggestions.length) setNotice(result.status === 'GENERATED'
        ? '没有提取到可采纳的建议。' : 'AI 整理暂不可用，可以随下一轮保留原始经验。')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'AI 整理失败，请重试。')
    } finally { setReviewing(false) }
  }
  return <Modal title="补充本轮依据" open onCancel={onClose} width={660}
    confirmLoading={submitting} okText="确认并生成下一轮" okButtonProps={{ disabled: !hasContext || !canContinue || reviewing }}
    onOk={() => onSubmit({ context, adopted: suggestions.filter((_, index) => checked.includes(index)) })}>
    <Form layout="vertical" component={false}>
      <Form.Item label="本轮判断或观察" htmlFor="round-experience-note">
        <Input.TextArea id="round-experience-note" rows={3} maxLength={1500} showCount disabled={busy} value={note}
          placeholder="例如，本轮最多做 3 组，优先验证静置时间是否影响黏度。"
          onChange={event => { setNote(event.target.value); clearReview() }} />
      </Form.Item>
      <Form.Item label="引用本轮正式实测">
        <Select aria-label="引用本轮正式实测" mode="multiple" maxCount={6} value={references} disabled={busy}
          allowClear options={Array.from(options, ([value, option]) => ({ value, label: option.label }))}
          notFoundContent="暂无可引用的正式实测" onChange={value => { setReferences(value); clearReview() }} />
      </Form.Item>
    </Form>
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Button icon={<BulbOutlined />} loading={reviewing} disabled={!hasContext || submitting} onClick={() => void review()}>AI 整理建议</Button>
      {submissionError && <Alert type="warning" message={submissionError} showIcon />}
      {notice && <Alert type="info" message={notice} showIcon />}
      {suggestions.length > 0 && <Checkbox.Group disabled={busy} value={checked} onChange={setChecked}>
        <Space direction="vertical">
          {suggestions.map((item, index) => <Checkbox key={index} value={index}>
            <Typography.Text strong>{suggestionDetail(item, names)}</Typography.Text>
            <div>{item.text}</div>
          </Checkbox>)}
        </Space>
      </Checkbox.Group>}
    </Space>
  </Modal>
}

export function SavedRoundExperience({ snapshot, names }: { snapshot: ExperienceSnapshot; names: ReadonlyMap<string, string> }) {
  return <section aria-label="本轮调整依据">
    <Typography.Title level={5}>本轮调整依据</Typography.Title>
    {snapshot.note && <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{snapshot.note}</Typography.Paragraph>}
    {snapshot.adopted.length > 0 && <ul>
      {snapshot.adopted.map((item, index) => <li key={index}>{suggestionDetail(item, names)} · {item.text}</li>)}
    </ul>}
    {snapshot.references.length > 0 && <ul aria-label="引用的正式实测">
      {snapshot.references.map(reference => <li key={referenceKey(reference)}>
        <Link to={`/experiments/${reference.experimentId}`}>{reference.sampleKey} · 实测 {reference.value}</Link>
        <Typography.Text type="secondary"> · 版本 {reference.experimentVersionId.slice(0, 8)}</Typography.Text>
      </li>)}
    </ul>}
  </section>
}
