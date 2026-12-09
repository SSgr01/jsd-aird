import { StopOutlined } from '@ant-design/icons'
import { Button, Table, Typography } from 'antd'
import { Link } from 'react-router-dom'
import { optimizationRunPath, type BayesianTaskOverview, type BayesianTaskRound } from '@/services/ai-rnd/optimization-task-api'

function roundStatus(round: BayesianTaskRound, current: boolean) {
  if (round.stopMessage) return round.stopMessage
  switch (round.executionStatus) {
    case 'QUEUED': return '排队中'
    case 'RUNNING': return '计算中'
    case 'FAILED': return '计算失败'
    case 'CANCELLED': return '已取消'
    default: return current ? '当前轮' : '已进入下一轮'
  }
}

export function BayesianTaskRounds({ task, selectedRunId, onEnd }: {
  task: BayesianTaskOverview; selectedRunId: string; onEnd?: () => void
}) {
  const current = task.rounds.find(round => round.runId === task.currentRunId)
  const target = task.unit ? `${task.targetName}（${task.unit}）` : task.targetName
  const format = (value?: number) => value == null ? '—' : value.toLocaleString('zh-CN', { maximumSignificantDigits: 8 })
  return <section className="history-rounds" aria-label="贝叶斯任务轮次">
    <header className="history-rounds-header">
      <div><h2>{task.title}</h2>
        <Typography.Text type="secondary">第 {current?.number ?? 1} 轮 · 剩余预算 {task.remainingGroups == null ? '不限' : `${task.remainingGroups} 组`} · 本轮待完成 {current?.pendingGroups ?? 0} 组</Typography.Text>
      </div>
      {onEnd && <Button icon={<StopOutlined />} onClick={onEnd}>结束任务</Button>}
    </header>
    {task.stopMessage && <p className="history-rounds-stop" role="status">
      <strong>{task.endedAt ? '任务已手动结束' : '迭代已停止'}</strong><span>{task.stopMessage}</span>
    </p>}
    <Table<BayesianTaskRound> aria-label="各轮结果" rowKey="runId" size="small" pagination={false}
      scroll={{ x: 650 }} dataSource={task.rounds} rowClassName={round => round.runId === selectedRunId ? 'history-round-selected' : ''}
      columns={[
        { title: '轮次', width: 105, render: (_, round) => <Link aria-current={round.runId === selectedRunId ? 'true' : undefined}
          to={optimizationRunPath(round.runId)}>第 {round.number} 轮</Link> },
        { title: '正式可比', width: 106, align: 'right', render: (_, round) => `${round.comparableGroups} / ${round.groups}` },
        { title: '待完成', width: 82, align: 'right', dataIndex: 'pendingGroups' },
        { title: `${task.direction === 'MATCH' ? '最接近目标' : task.direction === 'MINIMIZE' ? '最低' : '最高'} ${target}`, width: 128, align: 'right', render: (_, round) => format(round.bestValue) },
        { title: '实测均值', width: 107, align: 'right', render: (_, round) => format(round.mean) },
        { title: '轮次状态', render: (_, round) => roundStatus(round, round.runId === task.currentRunId) },
      ]} />
  </section>
}
