import { ArrowLeftOutlined, FileTextOutlined } from '@ant-design/icons';
import { App, Button, Descriptions, Empty, Space, Spin, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { InlineNotice } from '@/components/inline-notice/InlineNotice';
import { HttpError } from '@/services/http/errors';

import { knowledgeApi, type KnowledgeUploadTask } from '@/services/knowledge';

export function KnowledgeUploadTaskDetailPage() {
  const { message } = App.useApp();
  const { id } = useParams();
  const navigate = useNavigate();
  const [task, setTask] = useState<KnowledgeUploadTask>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) { setLoading(false); return; }
    setTask(undefined); setLoading(true);
    const controller = new AbortController();
    void knowledgeApi.uploadTask(id, controller.signal).then((record) => {
      if (!controller.signal.aborted) setTask(record);
    }).catch((error) => {
      if (!controller.signal.aborted && !(error instanceof HttpError && error.status === 404)) {
        void message.error(error instanceof Error ? error.message : '上传任务加载失败');
      }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, message]);

  if (loading) return <div className="knowledge-document-page"><Spin /></div>;
  if (!task) return <Empty description="上传记录不存在或已删除">
    <Button onClick={() => navigate('/knowledge/library')}>返回资料上传</Button>
  </Empty>;

  const status = task.status === 'FAILED' ? <Tag color="error">处理失败</Tag>
    : task.status === 'DUPLICATE' ? <Tag color="warning">文件重复</Tag>
      : task.status === 'COMPLETED' ? <Tag color="success">上传处理完成</Tag>
        : <Tag color="processing">处理中</Tag>;

  return <div className="knowledge-document-page">
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/knowledge/library')}>返回资料上传</Button>
      <section aria-label="上传文件详情">
        <Space align="start" size={14}>
          <FileTextOutlined style={{ fontSize: 28 }} />
          <div>
            <Typography.Title level={3} style={{ marginTop: 0, marginBottom: 4 }}>{task.fileName}</Typography.Title>
            {status}
          </div>
        </Space>
        <Descriptions style={{ marginTop: 20 }} column={1} bordered size="small">
          <Descriptions.Item label="文件大小">{task.size < 1024 * 1024 ? `${Math.ceil(task.size / 1024)} KB` : `${(task.size / 1024 / 1024).toFixed(1)} MB`}</Descriptions.Item>
          <Descriptions.Item label="上传时间">{new Date(task.createdAt).toLocaleString('zh-CN')}</Descriptions.Item>
          <Descriptions.Item label="最近更新">{new Date(task.updatedAt).toLocaleString('zh-CN')}</Descriptions.Item>
          <Descriptions.Item label="处理进度">{task.progress}%</Descriptions.Item>

          <Descriptions.Item label="资料范围">{task.uploadContext?.libraryScope === 'INTERNAL' ? '内部资料' : task.uploadContext?.libraryScope === 'EXTERNAL' ? '外部资料' : '未记录'}</Descriptions.Item>
        </Descriptions>
        {task.status === 'FAILED' && <InlineNotice tone="error" details={task.message}>文件处理未完成，请返回资料上传后重试。</InlineNotice>}
        {task.message && task.status !== 'FAILED' && <details className="inline-notice-details"><summary>处理详情</summary><div>{task.message}</div></details>}
        {task.documentId && <Button style={{ marginTop: 16 }} type="primary" onClick={() => navigate(`/knowledge/documents/${task.documentId}`)}>进入知识文档工作台</Button>}
      </section>
    </Space>
  </div>;
}
