import { StatusTag } from '@/components/status/StatusTag';
import { listProjectExperiments, type ExperimentSummary } from '@/services/experiments/experiment-api';
import { Alert, Button, Empty, Table } from 'antd';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

const statusLabels: Record<string, string> = {
  DRAFT: '草稿', PENDING: '待开始', IN_PROGRESS: '进行中',
  PENDING_REVIEW: '待审核', APPROVED: '审核通过，待发布', RETURNED: '已退回',
  COMPLETED: '已发布', VOIDED: '已作废',
};

export function ProjectExperimentsTab({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [items, setItems] = useState<ExperimentSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(undefined);
    void listProjectExperiments(projectId, { page, size }).then((result) => {
      if (!active) return;
      setItems(result.items);
      setTotal(result.total);
    }).catch((reason: unknown) => {
      if (!active) return;
      setItems([]);
      setTotal(0);
      setError(reason instanceof Error ? reason.message : '实验列表加载失败');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, page, size, reload]);

  return <>
    {error && <Alert type="error" showIcon message="实验列表加载失败" description={error}
      action={<Button size="small" onClick={() => setReload((value) => value + 1)}>重试</Button>} />}
    <Table<ExperimentSummary> rowKey="id" loading={loading} dataSource={items} scroll={{ x: 960 }}
      locale={{ emptyText: error ? null : <Empty description="暂无关联实验" /> }}
      pagination={{ current: page, pageSize: size, total, showSizeChanger: true,
        onChange: (nextPage, nextSize) => {
          setPage(nextSize === size ? nextPage : 1);
          setSize(nextSize);
        } }}
      columns={[
        { title: '实验编号', dataIndex: 'experimentNo' },
        { title: '实验名称', dataIndex: 'title' },
        { title: '阶段', dataIndex: 'stageName', render: (value: string | undefined) => value || '—' },
        { title: '任务', dataIndex: 'taskName', render: (value: string | undefined) => value || '—' },
        { title: '日期', dataIndex: 'experimentDate', render: (value: string | null) => value || '—' },
        { title: '负责人', dataIndex: 'ownerName', render: (value: string | null) => value || '—' },
        { title: '状态', dataIndex: 'status', render: (value: string) => <StatusTag status={value} label={statusLabels[value] ?? value} /> },
        { title: '操作', key: 'action', render: (_: unknown, experiment: ExperimentSummary) =>
          <Button type="link" onClick={() => navigate(`/experiments/${experiment.id}`, {
            state: { returnTo: `${location.pathname}${location.search}` },
          })}>查看</Button> },
      ]} />
  </>;
}
