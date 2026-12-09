import { Alert, Button, Empty, Spin } from 'antd'
import { useEffect, useState } from 'react'
import { aiActionFeedback } from '@/services/ai-rnd/action-feedback'
import { optimizationTaskApi, type Factor, type HistoryEntry, type TaskChange } from '@/services/ai-rnd/optimization-task-api'

const events: Record<HistoryEntry['event'], string> = {
  CREATED: '创建任务', DEFINITION_SAVED: '保存任务设置', MATRIX_GENERATED: '生成原始排组',
  OBSERVATIONS_SAVED: '保存执行条件与实测', DRAFT_LINKED: '关联实验草稿',
  COMPLETED: '结束任务', ARCHIVED: '归档任务', RESTORED: '恢复任务',
}
const fields: Record<TaskChange['field'], string> = {
  title: '任务名称', definition: '因素与目标', runCount: '实验组数', actualSettings: '实际执行条件',
  value: '实测值', deviation: '偏差原因', note: '备注', experiment: '实验草稿',
}

function changeValue(value: TaskChange['before'], factors: Factor[]) {
  if (value == null || value === '') return '—'
  if (Array.isArray(value)) return value.map((setting, index) => `${factors[index]?.name ?? index + 1} ${setting}`).join(' · ')
  if (typeof value !== 'object') return String(value)
  return [value.arrayType, ...(value.repetitions ? [`重复 ${value.repetitions} 次`] : []), ...value.factors.map(factor =>
    `${factor.role === 'CONTROL' ? '控制 ' : factor.role === 'NOISE' ? '噪声 ' : ''}${factor.name || '未命名因素'} ${factor.levels.map(level => level || '—').join(' / ')}`),
    `${value.target.name || '未设置目标'} · ${value.target.direction === 'MATCH'
      ? `接近 ${value.target.targetValue} ± ${value.target.tolerance}` : value.target.direction === 'MAXIMIZE' ? '最大化' : '最小化'}`].join('；')
}

export function OrthogonalTaskHistory({ id, factors }: { id: string; factors: Factor[] }) {
  const [offset, setOffset] = useState(0)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [entries, setEntries] = useState<HistoryEntry[]>([])
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    void optimizationTaskApi.history(id, offset, controller.signal).then(page => {
      if (controller.signal.aborted) return
      setEntries(page.items)
      setNextOffset(page.nextOffset ?? null)
    }).catch(reason => {
      if (!controller.signal.aborted) setError(aiActionFeedback(reason, '变更记录加载失败'))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [id, offset, retry])

  return <section className="optimization-sheet" aria-label="任务变更记录">
    {error && <Alert type="error" message={error} showIcon action={<Button onClick={() => {
      setError('')
      setLoading(true)
      setRetry(value => value + 1)
    }}>重试</Button>} />}
    {loading ? <Spin aria-label="加载变更记录" /> : !error && !entries.length
      ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无变更记录" />
      : <ol className="optimization-history">{entries.map(entry => <li key={entry.revision}>
        <header><strong>{events[entry.event]}</strong>
          <span>{entry.actorName} · {new Date(entry.occurredAt).toLocaleString('zh-CN', { hour12: false })}</span></header>
        {entry.changes.length > 0 && <div className="optimization-factor-scroll">
          <table className="optimization-history-table">
            <thead><tr><th scope="col">变更项</th><th scope="col">变更前</th><th scope="col">变更后</th></tr></thead>
            <tbody>{entry.changes.map(change => <tr key={`${change.group ?? ''}:${change.field}`}>
              <th scope="row">{change.group ? `第 ${change.group} 组 · ` : ''}{fields[change.field]}</th>
              <td>{changeValue(change.before, factors)}</td>
              <td>{changeValue(change.after, factors)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </li>)}</ol>}
    {(offset > 0 || nextOffset !== null) && <div className="optimization-actions optimization-pagination">
      <Button disabled={loading || offset === 0} onClick={() => { setLoading(true); setError(''); setOffset(value => Math.max(0, value - 20)) }}>上一页</Button>
      <Button disabled={loading || nextOffset === null} onClick={() => {
        if (nextOffset !== null) { setLoading(true); setError(''); setOffset(nextOffset) }
      }}>下一页</Button>
    </div>}
  </section>
}
