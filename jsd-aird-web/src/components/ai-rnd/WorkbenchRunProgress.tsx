import { Progress, Typography } from 'antd'
import './workbench-progress.css'

export function WorkbenchRunProgress({ percent, title, description }: {
  percent: number
  title: string
  description: string
}) {
  return <section className="workbench-running-card" aria-label={title}>
    <Progress percent={percent} status="active" />
    <Typography.Title level={4}>{title}</Typography.Title>
    <Typography.Text type="secondary">{description}</Typography.Text>
  </section>
}
