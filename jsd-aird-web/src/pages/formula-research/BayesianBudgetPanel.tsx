import { Checkbox, InputNumber, Typography } from 'antd'
import { Link } from 'react-router-dom'
import type { BayesianRoundBudget, BayesianRoundPolicy, FormalReading, ResearchLoop, ResearchObservation } from '@/services/ai-rnd/optimization-api'

const stopLabels: Record<NonNullable<BayesianRoundBudget['stopReason']>, string> = {
  TARGET_REACHED: '正式实测已进入目标容差',
  BUDGET_EXHAUSTED: '已用完总实验预算',
  ROUND_LIMIT: '已达到最大轮数',
  LOW_IMPROVEMENT: '连续多轮改善低于设定阈值',
  NO_CANDIDATES: '当前数据和范围无法生成可用方案',
}

const readingKey = (row: FormalReading) => `${row.experimentId}:${row.experimentVersionId}:${row.sampleKey}`

const exclusionLabels: Record<string, string> = {
  SAMPLE_NOT_FOUND: '缺少样品记录',
  RESULT_NOT_COMPARABLE: '目标读数缺失或不可比',
  MEASUREMENT_METHOD_MISSING: '缺少测量方法',
  ACTUAL_INPUT_MISSING: '缺少实际执行条件',
  CONDITIONS_CHANGED: '执行条件与原数据不同',
  SOURCE_DELETED: '来源实验已删除',
  SOURCE_VOIDED: '来源实验已作废',
  SOURCE_REVISED: '来源实验已修订',
  SOURCE_NOT_COMPLETE: '来源实验尚未完成',
}

const changedCandidateInputs = (row: ResearchObservation) => Object.keys(row.metrics?.inputChanges ?? {}).length > 0
const predictionError = (row: ResearchObservation) => {
  const value = row.metrics?.residual
  return row.comparisonStatus === 'COMPARABLE' && !changedCandidateInputs(row)
    && typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
const errorUnit = (unit?: string) => unit?.normalize('NFKC').trim() === '%' ? '个百分点' : unit

export function BayesianPredictionError({ loop, unit }: { loop: ResearchLoop; unit?: string }) {
  const errors = new Map<string, number>()
  for (const row of loop.observations) {
    const error = predictionError(row)
    if (error !== undefined) errors.set(row.experimentId && row.sampleKey
      ? `${row.experimentId}:${row.sampleKey}` : row.candidateId, Math.abs(error))
  }
  if (!errors.size) return null
  const mean = Array.from(errors.values()).reduce((sum, error) => sum + error / errors.size, 0)
  const displayUnit = errorUnit(unit)
  return <Typography.Paragraph type="secondary">
    本轮平均绝对误差（MAE） <Typography.Text strong>{mean.toLocaleString('zh-CN', { maximumSignificantDigits: 6 })}{displayUnit && ` ${displayUnit}`}</Typography.Text>
    {' · '}{errors.size} 条同条件正式读数
  </Typography.Paragraph>
}

export function BayesianGroupStatus({ candidateId, loop, unit }: { candidateId: string; loop?: ResearchLoop; unit?: string }) {
  if (!loop) return <Typography.Text type="secondary">读取中</Typography.Text>
  const adopted = loop.nextIncludedReadings?.find(row => row.candidateId === candidateId)
  const results = loop.observations.filter(row => row.candidateId === candidateId)
  const comparable = results.find(row => row.comparisonStatus === 'COMPARABLE')
  const link = loop.experiments.find(row => row.candidateId === candidateId)
  const display = adopted ? `${adopted.value} · 已进入下一轮`
    : comparable ? `${comparable.value} · 正式可比`
      : !link ? '待关联实验'
        : link.status === 'VOIDED' ? '关联实验已作废'
          : link.status !== 'COMPLETED' ? '待实验完成'
            : exclusionLabels[results.find(row => row.experimentVersionId === link.versionId)?.reasonCode ?? ''] ?? '待补齐可比读数'
  const error = comparable && predictionError(comparable)
  const displayUnit = errorUnit(unit)
  return <div>
    {link ? <Link to={link.path}>{display}</Link> : <Typography.Text type="secondary">{display}</Typography.Text>}
    {error !== undefined && <div><Typography.Text type="secondary">
      实测 − 预测 {error.toLocaleString('zh-CN', { signDisplay: 'exceptZero', maximumSignificantDigits: 6 })}{displayUnit && ` ${displayUnit}`}
    </Typography.Text></div>}
    {comparable && changedCandidateInputs(comparable) && <div><Typography.Text type="secondary">执行条件已调整</Typography.Text></div>}
  </div>
}

export function BayesianBudgetFields({ value, disabled, onChange }: {
  value: BayesianRoundPolicy; disabled: boolean; onChange: (value: BayesianRoundPolicy) => void
}) {
  return <section className="history-budget-config" aria-label="实验预算">
    <h3>实验预算</h3>
    <div className="history-budget-fields">
      <label>每轮实验组数
        <InputNumber min={1} max={8} precision={0} value={value.groupsPerRound} disabled={disabled}
          onChange={count => { if (count != null) onChange({ ...value, groupsPerRound: count }) }} />
      </label>
      <label>总实验预算（组）
        <InputNumber min={1} max={800} precision={0} value={value.totalGroups ?? null} placeholder="不限" disabled={disabled}
          onChange={count => onChange({ ...value, totalGroups: count ?? undefined })} />
      </label>
      <label>最大轮数
        <InputNumber min={1} max={100} precision={0} value={value.maxRounds ?? null} placeholder="不限" disabled={disabled}
          onChange={count => onChange({ ...value, maxRounds: count ?? undefined })} />
      </label>
    </div>
    <Checkbox checked={value.patience !== undefined} disabled={disabled} onChange={event => onChange(event.target.checked
      ? { ...value, patience: 2, minimumImprovementPercent: 1 }
      : { ...value, patience: undefined, minimumImprovementPercent: undefined })}>连续改善不足时停止</Checkbox>
    {value.patience !== undefined && <div className="history-budget-fields">
      <label>连续轮数
        <InputNumber min={1} max={100} precision={0} value={value.patience} disabled={disabled}
          onChange={count => { if (count != null) onChange({ ...value, patience: count }) }} />
      </label>
      <label>每轮最低改善（%）
        <InputNumber min={0.01} max={100} step={0.1} value={value.minimumImprovementPercent} disabled={disabled}
          onChange={percent => { if (percent != null) onChange({ ...value, minimumImprovementPercent: percent }) }} />
      </label>
    </div>}
  </section>
}

export function BayesianBudgetOverview({ budget, policy, loop, groupCount, pendingGroups, unit }: {
  budget: BayesianRoundBudget; policy: BayesianRoundPolicy; loop: ResearchLoop; groupCount: number; pendingGroups?: number; unit?: string
}) {
  const linked = new Set(loop.experiments.map(link => link.candidateId)).size
  const completed = new Set(loop.experiments.filter(link => link.status === 'COMPLETED').map(link => link.candidateId)).size
  const comparable = new Set(loop.observations.filter(reading => reading.comparisonStatus === 'COMPARABLE').map(reading => reading.candidateId)).size
  const nextFinished = loop.nextRoundStatus === 'SUCCEEDED'
  const nextKeys = new Set(loop.nextIncludedReadings?.map(readingKey))
  const available = loop.eligibleReadings?.filter(reading => !nextKeys.has(readingKey(reading)))
  const status = loop.taskEnded ? '任务已结束' : loop.nextRoundId ? nextFinished ? '下一轮已完成计算' : '下一轮正在计算'
    : budget.stopReason ? stopLabels[budget.stopReason]
      : loop.continuationBlocker ?? (budget.newReadings > 0
        ? `已新增 ${budget.newReadings} 条可比读数，可生成 ${budget.nextCandidateCount} 组`
        : '下一轮需要至少一条新增正式可比读数')
  const target = budget.targetStatus
  const reading = target?.closestReading
  const format = (value: number) => value.toLocaleString('zh-CN', { maximumSignificantDigits: 12 })
  return <section className="history-budget-overview" aria-label="本轮与预算">
    <h3>本轮与预算</h3>
    <dl className="history-budget-stats">
      <div><dt>当前轮次</dt><dd>{budget.round}{policy.maxRounds != null && ` / ${policy.maxRounds}`}</dd></div>
      <div><dt>累计已分配组数</dt><dd>{budget.allocatedGroups}{policy.totalGroups != null && ` / ${policy.totalGroups}`}</dd></div>
      <div><dt>剩余可分配组数</dt><dd>{budget.remainingGroups ?? '不限'}</dd></div>
      <div><dt>本轮已关联</dt><dd>{linked} / {groupCount}</dd></div>
      <div><dt>本轮待完成</dt><dd>{pendingGroups ?? groupCount - completed} 组</dd></div>
      <div><dt>本轮正式可比</dt><dd>{comparable} / {groupCount}</dd></div>
    </dl>
    <p className="history-budget-status" role="status"><strong>{status}</strong>
      {policy.patience !== undefined && <span>低于 {policy.minimumImprovementPercent}% 连续 {budget.consecutiveLowImprovement} / {policy.patience} 轮
        {budget.improvementPercent != null && ` · 本轮改善 ${budget.improvementPercent.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}%`}</span>}
    </p>
    {target && <p className="history-budget-status">
      <span>达标区间 {format(target.lower)} 至 {format(target.upper)} {unit}</span>
      <strong>{target.reached ? '已达标' : reading ? '尚未达标' : '待正式读数'}</strong>
      {reading && <span>最接近目标的正式读数 {reading.experimentId
        ? <Link to={`/experiments/${reading.experimentId}`}>{format(reading.value)} {unit}</Link>
        : `${format(reading.value)} ${unit ?? ''}`}</span>}
    </p>}
    {nextFinished && <ReadingList title="已进入下一轮的正式读数" readings={loop.nextIncludedReadings} />}
    <ReadingList title={nextFinished ? '尚未进入下一轮的新增可比读数' : '可供下一轮使用的新增正式读数'} readings={available} />
    <ReadingList title="已纳入本轮训练的正式读数" readings={loop.includedReadings} />
  </section>
}

function ReadingList({ title, readings = [] }: { title: string; readings?: FormalReading[] }) {
  return <details className="history-budget-readings">
    <summary>{title} · {readings.length} 条</summary>
    {readings.length > 0 ? <ul>{readings.map(row => <li key={readingKey(row)}>
      <Link to={`/experiments/${row.experimentId}`}>{row.sampleKey || '查看实验样品'}</Link>
      <span>{row.value.toLocaleString('zh-CN', { maximumSignificantDigits: 10 })}</span>
    </li>)}</ul> : <p>暂无读数</p>}
  </details>
}
