import { ArrowLeftOutlined, DownloadOutlined, FileTextOutlined, ReloadOutlined } from '@ant-design/icons';
import { App, Button, Descriptions, Empty, Progress, Space, Spin, Tag, Typography } from 'antd';
import { useNavigate, useParams } from 'react-router-dom';

import { usePermission } from '@/components/auth/usePermission';
import { downloadPreviewFile } from '@/components/file-preview';
import { InlineNotice } from '@/components/inline-notice/InlineNotice';
import { usePolling } from '@/hooks/use-polling';
import { fetchFileBlob, fileContentUrl } from '@/services/files';
import { HttpError } from '@/services/http/errors';
import { knowledgeApi } from '@/services/knowledge';
import { useBusinessQuery } from '@/services/query/use-business-query';
import { invalidateDomains } from '@/services/query/query-client';
import { canRetryKnowledgeUpload, useKnowledgeUploadTaskActions } from './use-knowledge-upload-task-actions';

export function KnowledgeUploadTaskDetailPage() {
  const { message } = App.useApp();
  const { id } = useParams();
  const navigate = useNavigate();
  const canUpload = usePermission('knowledge.upload.create');
  const hasRetryPermission = usePermission('knowledge.upload.retry');
  const canView = usePermission('knowledge.upload.view');
  const hasDownloadPermission = usePermission('knowledge.upload.download');
  const query = useBusinessQuery('knowledge-upload-history', { kind: 'upload-detail', id },
    (signal) => knowledgeApi.uploadTask(id!, signal), { enabled: Boolean(id), live: false });
  const task = query.data;
  const active = !!task && ['STAGING', 'CHECKING', 'SUBMITTING', 'QUEUED'].includes(task.status);
  const { retry, retrying } = useKnowledgeUploadTaskActions(() => invalidateDomains(['knowledge-upload-history']));
  const retryBusy = Boolean(id && retrying.has(id));
  usePolling(() => query.refetch({ cancelRefetch: false }), active, 4000, id);
  usePolling(() => knowledgeApi.heartbeatUploadTasks([id!]), Boolean(id && retryBusy), 120_000, id);
  const back = <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/knowledge/library')}>返回资料上传</Button>;
  if (id && query.isPending) return <div className="knowledge-document-page"><Spin /></div>;
  if (!task) return <div className="knowledge-document-page">{back}
    {query.error && !(query.error instanceof HttpError && query.error.status === 404)
      ? <InlineNotice tone="error" details={query.error.message}
          action={<Button onClick={() => void query.refetch()}>重新加载</Button>}>上传记录暂时无法加载</InlineNotice>
      : <Empty description="上传记录不存在或已删除" />}
  </div>;

  const status = task.status === 'FAILED' ? <Tag color="error">处理失败</Tag>
    : task.status === 'DUPLICATE' ? <Tag color="warning">文件重复</Tag>
      : task.status === 'COMPLETED' ? <Tag color="success">上传处理完成</Tag>
        : <Tag color="processing">{task.status === 'QUEUED' ? '等待解析' : '处理中'}</Tag>;
  const fileId = task.sourceFileId;
  const download = async () => {
    if (!fileId) return;
    try {
      await downloadPreviewFile({ fileName: task.fileName, load: () => fetchFileBlob(fileId), downloadUrl: fileContentUrl(fileId) });
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '原文件下载失败');
    }
  };

  return <div className="knowledge-document-page">
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {back}
      <section aria-label="上传文件详情">
        <Space align="start" size={14}>
          <FileTextOutlined style={{ fontSize: 28 }} />
          <div>
            <Typography.Title level={2} style={{ marginTop: 0, marginBottom: 4, overflowWrap: 'anywhere' }}>{task.fileName}</Typography.Title>
            {status}
          </div>
        </Space>
        <Space style={{ display: 'flex', margin: '12px 0' }} wrap>
          {(canUpload || hasRetryPermission) && canRetryKnowledgeUpload(task) &&
            <Button type="primary" icon={<ReloadOutlined />} loading={retryBusy} onClick={() => void retry(task)}>
              {task.documentVersionId ? '重新解析' : '重试提交'}
            </Button>}
          {task.documentId && <Button onClick={() => navigate(`/knowledge/documents/${task.documentId}`, { state: { fromKnowledgeUpload: true } })}>查看文档</Button>}
          {fileId && (canView || hasDownloadPermission) && <Button icon={<DownloadOutlined />} onClick={() => void download()}>下载原文件</Button>}
        </Space>
        {task.status === 'FAILED' && <InlineNotice tone="error">
          {task.message || (fileId ? '文件处理失败' : '上传未完成，请重新选择文件')}
        </InlineNotice>}
        {active && <Progress percent={task.progress} status="active" aria-label="处理进度" />}
        <Descriptions style={{ marginTop: 16 }} column={{ xs: 1, sm: 2 }} bordered size="small">
          <Descriptions.Item label="文件大小">{task.size < 1024 * 1024 ? `${Math.ceil(task.size / 1024)} KB` : `${(task.size / 1024 / 1024).toFixed(1)} MB`}</Descriptions.Item>
          <Descriptions.Item label="上传时间">{new Date(task.createdAt).toLocaleString('zh-CN')}</Descriptions.Item>
          <Descriptions.Item label="最近更新">{new Date(task.updatedAt).toLocaleString('zh-CN')}</Descriptions.Item>
          <Descriptions.Item label="资料范围">{task.uploadContext?.libraryScope === 'INTERNAL' ? '内部资料' : task.uploadContext?.libraryScope === 'EXTERNAL' ? '外部资料' : '未记录'}</Descriptions.Item>
        </Descriptions>
        {task.message && task.status !== 'FAILED' && <details className="inline-notice-details"><summary>处理详情</summary><div>{task.message}</div></details>}
      </section>
    </Space>
  </div>;
}
