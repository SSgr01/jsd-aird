import { AppstoreOutlined, ArrowLeftOutlined, BarsOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons'
import { Alert, Button, Empty, Input, Radio, Segmented, Select, Spin, Table } from 'antd'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { aiActionFeedback } from '@/services/ai-rnd/action-feedback'
import { optimizationMethodLabels as methods, optimizationRunPath, optimizationTaskApi, taskStatusLabels, type TaskMethod, type TaskStatus, type TaskSummary } from '@/services/ai-rnd/optimization-task-api'
import { HistoricalOptimizationWorkbench } from './HistoricalOptimizationWorkbench'
import { OrthogonalOptimizationTask } from './OrthogonalOptimizationTask'
import { OptimizationTaskStatus } from './OptimizationTaskStatus'
import { NewOptimizationTask, type BayesianSetupHandoff } from './NewOptimizationTask'
import './optimization-tasks.css'

const base = '/assistant/experiment-optimization'
const taskPath = (row: TaskSummary) => row.method === 'BAYESIAN' || row.method === 'HISTORICAL_SURROGATE'
  ? optimizationRunPath(row.currentRunId ?? row.id) : `${base}?task=${row.id}`
const taskDate = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false })

export default function ExperimentOptimizationPage() {
  const [params] = useSearchParams()
  const location = useLocation()
  const task = params.get('task')
  const run = params.get('runId') ?? params.get('optimizationRun')
  const bayesian = params.get('bayesian')
  const surrogate = params.get('surrogate') === 'new'
  const view = params.get('view')
  const creating = params.get('new') === '1'
  if (task || run || bayesian || surrogate || creating) {
    return <div className="optimization-workspace">
      <div className="optimization-return"><Link to={base}><ArrowLeftOutlined /> 返回任务列表</Link></div>
      {task ? <OrthogonalOptimizationTask key={task} id={task}
        initialView={view === 'analysis' || view === 'factors' || view === 'preview' || view === 'evidence' ? view : undefined} />
        : creating ? <NewOptimizationTask base={base} />
          : <HistoricalOptimizationWorkbench key={run ?? (surrogate ? 'surrogate' : bayesian)} startNew={surrogate || bayesian === 'new'} startSurrogate={surrogate}
            initialSetup={surrogate || bayesian === 'new' ? (location.state as { setup?: BayesianSetupHandoff } | null)?.setup : undefined} />}
    </div>
  }
  return <OptimizationTaskList />
}


function OptimizationTaskList() {
  const navigate = useNavigate()
  const [keyword, setKeyword] = useState('')
  const [method, setMethod] = useState<TaskMethod>()
  const [status, setStatus] = useState<TaskStatus>()
  const [archived, setArchived] = useState(false)
  const [offset, setOffset] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [rows, setRows] = useState<TaskSummary[]>([])
  const [layout, setLayout] = useState<'cards' | 'table'>(() =>
    window.localStorage.getItem('optimization-task-layout') === 'table' ? 'table' : 'cards')
  const [next, setNext] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setLoading(true)
      setError('')
      void optimizationTaskApi.list({ keyword, method, status, archived, offset }, controller.signal)
        .then(result => {
          if (controller.signal.aborted) return
          setRows(result.items)
          setNext(result.nextOffset ?? null)
        })
        .catch(reason => {
          if (!controller.signal.aborted) setError(aiActionFeedback(reason, '任务列表加载失败'))
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }, keyword ? 220 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [keyword, method, status, archived, offset, refresh])

  return <main className="optimization-tasks">
    <header className="optimization-heading">
      <h1>实验优化</h1>
      <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate(`${base}?new=1`)}>新建优化任务</Button>
    </header>
    <div className={layout === 'cards' ? 'optimization-list-panel optimization-list-cards' : 'optimization-list-panel'}>
      <div className="optimization-toolbar">
        <Radio.Group value={archived} onChange={event => { setArchived(event.target.value === true); setOffset(0) }}>
          <Radio.Button value={false}>任务列表</Radio.Button>
          <Radio.Button value={true}>已归档</Radio.Button>
        </Radio.Group>
        <div className="optimization-filters">
          <Input aria-label="搜索任务名称" prefix={<SearchOutlined />} placeholder="搜索任务名称" maxLength={120} allowClear
            value={keyword} onChange={event => { setKeyword(event.target.value); setOffset(0) }} />
          <Select aria-label="优化方法" placeholder="全部方法" allowClear value={method}
            options={Object.entries(methods).map(([value, label]) => ({ value, label }))}
            onChange={value => { setMethod(value); setOffset(0) }} />
          <Select aria-label="任务状态" placeholder="全部状态" allowClear value={status}
            options={Object.entries(taskStatusLabels).map(([value, label]) => ({ value, label }))}
            onChange={value => { setStatus(value); setOffset(0) }} />
          <Button icon={<ReloadOutlined />} aria-label="刷新列表" onClick={() => setRefresh(value => value + 1)} />
        </div>
        <Segmented<'cards' | 'table'> aria-label="任务视图" value={layout} options={[
          { value: 'cards', label: '任务卡片', icon: <AppstoreOutlined /> },
          { value: 'table', label: '明细列表', icon: <BarsOutlined /> },
        ]} onChange={value => { setLayout(value); window.localStorage.setItem('optimization-task-layout', value) }} />
      </div>
      {error && <Alert type="error" showIcon message={error} />}
      {layout === 'cards' ? <Spin spinning={loading}>
        {rows.length ? <section className="optimization-task-grid" aria-label="优化任务卡片">
          {rows.map(row => <article className="optimization-task-card" key={`${row.method}:${row.id}`}>
            <header><span>{methods[row.method]}</span><OptimizationTaskStatus status={row.status} archived={row.archived} /></header>
            <h2><Link to={taskPath(row)}>{row.title}</Link></h2>
            <dl>
              <div><dt>实验组数</dt><dd>{row.runs} 组</dd></div>
              {row.method === 'BAYESIAN' && <>
                <div><dt>当前轮</dt><dd>第 {row.currentRound ?? 1} 轮</dd></div>
                <div><dt>剩余预算</dt><dd>{row.remainingGroups == null ? '不限' : `${row.remainingGroups} 组`}</dd></div>
                <div><dt>本轮待完成</dt><dd>{row.pendingGroups == null ? '—' : `${row.pendingGroups} 组`}</dd></div>
              </>}
            </dl>
            <footer><time dateTime={row.updatedAt}>{taskDate(row.updatedAt)}</time>
              <Link to={taskPath(row)} aria-label={`${row.status === 'DRAFT' ? '继续配置' : '查看任务'} ${row.title}`}>
                {row.status === 'DRAFT' ? '继续配置' : '查看任务'}
              </Link></footer>
          </article>)}
        </section> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={keyword || method || status ? '没有符合条件的任务' : archived ? '暂无已归档任务' : '暂无优化任务'} />}
      </Spin> : <Table<TaskSummary> rowKey={row => `${row.method}:${row.id}`} loading={loading} dataSource={rows}
        scroll={{ x: 930 }} pagination={false} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={keyword || method || status ? '没有符合条件的任务' : archived ? '暂无已归档任务' : '暂无优化任务'} /> }}
        columns={[
          { title: '任务名称', dataIndex: 'title', render: (title, row) =>
            <Link className="optimization-task-link" to={taskPath(row)}>{title}</Link> },
          { title: '方法', width: 115, render: (_, row) => methods[row.method] },
          { title: '状态', width: 120, render: (_, row) => <OptimizationTaskStatus status={row.status} archived={row.archived} /> },
          { title: '实验组数', dataIndex: 'runs', align: 'right', width: 94 },
          { title: '当前轮', width: 90, align: 'right', render: (_, row) => row.currentRound == null ? '—' : `第 ${row.currentRound} 轮` },
          { title: '剩余预算', width: 92, align: 'right', render: (_, row) => row.method === 'BAYESIAN' ? row.remainingGroups ?? '不限' : '—' },
          { title: '本轮待完成', width: 106, align: 'right', render: (_, row) => row.pendingGroups ?? '—' },
          { title: '更新时间', dataIndex: 'updatedAt', width: 164, render: taskDate },
        ]} />}
      {(offset > 0 || next !== null) && <div className="optimization-actions optimization-pagination">
        <Button disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - 20))}>上一页</Button>
        <Button disabled={next === null || loading} onClick={() => { if (next !== null) setOffset(next) }}>下一页</Button>
      </div>}
    </div>
  </main>
}
