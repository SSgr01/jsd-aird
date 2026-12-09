import { Alert, Descriptions, Drawer, Empty, List, Spin, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { aiActionFeedback } from '@/services/ai-rnd/action-feedback'
import { optimizationTaskApi, type OptimizationResearchSource } from '@/services/ai-rnd/optimization-task-api'

function sourceUrl(value?: string) {
  if (!value) return undefined
  try {
    const url = new URL(value, window.location.origin)
    if (/^https?:\/\//i.test(value) && ['https:', 'http:'].includes(url.protocol)) return url.href
    if (value.startsWith('/') && url.origin === window.location.origin) return url.href
  } catch { /* An invalid reference can still display its title. */ }
  return undefined
}

function SourceTitle({ source }: { source: OptimizationResearchSource }) {
  const title = source.title || '已绑定出处'
  const page = typeof source.anchor?.page === 'number' ? ` · 第 ${source.anchor.page} 页` : ''
  const href = sourceUrl(source.url?.trim())
  return href
    ? <Typography.Link href={href} target="_blank" rel="noopener noreferrer">{title}{page}</Typography.Link>
    : <Typography.Text>{title}{page}</Typography.Text>
}

export function OptimizationResearchBasis({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const [context, setContext] = useState<Awaited<ReturnType<typeof optimizationTaskApi.researchBasis>>>()
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void optimizationTaskApi.researchBasis(taskId, controller.signal)
      .then(result => { if (!controller.signal.aborted) setContext(result) })
      .catch(reason => { if (!controller.signal.aborted) setError(aiActionFeedback(reason, '无法读取文献依据')) })
    return () => controller.abort()
  }, [taskId])

  return <Drawer open width="min(100vw, 620px)" title="文献依据" onClose={onClose}>
    {error ? <Alert type="error" showIcon message={error} /> : !context ? <Spin />
      : !context.researchBasis?.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已绑定的文献依据" />
        : <>
          <List size="small" header="出处" dataSource={context.sourceRefs ?? []}
            renderItem={source => <List.Item><SourceTitle source={source} /></List.Item>} />
          <List size="small" header="研究依据" dataSource={context.researchBasis} renderItem={entry => <List.Item>
            <Descriptions size="small" column={1} title={<SourceTitle source={entry.source_ref} />} items={[
              { key: 'conclusion', label: '结论', children: entry.conclusion },
              { key: 'applicability', label: '适用范围', children: entry.applicability },
              { key: 'differences', label: '本项目差异', children: entry.project_differences },
              ...[
                { key: 'variables', label: '因素', values: entry.variables },
                { key: 'conditions', label: '条件', values: entry.conditions },
                { key: 'metrics', label: '指标', values: entry.metrics },
                { key: 'measurements', label: '待实测事项', values: entry.pending_measurements },
              ].filter(item => item.values.length).map(item => ({ ...item, children: item.values.join('、') })),
            ]} />
          </List.Item>} />
        </>}
  </Drawer>
}
