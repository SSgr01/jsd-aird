import { Tag } from 'antd'
import { taskStatusLabels, type TaskStatus } from '@/services/ai-rnd/optimization-task-api'

export function OptimizationTaskStatus({ status, archived }: { status: TaskStatus; archived?: boolean }) {
  const color = archived || status === 'DRAFT' ? undefined : {
    GENERATED: 'blue', IN_PROGRESS: 'processing', COMPLETED: 'success', QUEUED: 'processing',
    RUNNING: 'processing', FAILED: 'error', CANCELLED: undefined, BLOCKED: 'warning',
  }[status]
  return <Tag color={color}>{archived ? '已归档' : taskStatusLabels[status]}</Tag>
}
