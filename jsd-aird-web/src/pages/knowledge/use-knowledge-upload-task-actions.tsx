import { App, Select, Space, Typography } from 'antd';
import { useRef, useState } from 'react';
import { knowledgeApi, type KnowledgeUploadTask, type UploadPreflight } from '@/services/knowledge';

export function canRetryKnowledgeUpload(task: KnowledgeUploadTask) {
  if (task.status === 'COMPLETED') return Boolean(task.documentId && task.documentVersionId);
  return (task.status === 'FAILED' || task.status === 'DUPLICATE')
    && Boolean((task.documentId && task.documentVersionId) || (task.sourceFileId && task.uploadContext?.categoryId));
}

export function useKnowledgeUploadTaskActions(
  refresh: () => Promise<unknown>,
  onActive?: (id: string, active: boolean) => void,
) {
  const { message, modal } = App.useApp();
  const inFlight = useRef(new Set<string>());
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set());
  const chooseVersionResolution = (preflight: UploadPreflight) => new Promise<{ resolution: 'NEW_DOCUMENT' | 'NEW_VERSION'; targetDocumentId?: string }>((resolve) => {
    let targetDocumentId = preflight.possibleVersions[0]?.documentId;
    modal.confirm({
      title: `“${preflight.originalName}”疑似已有文档的新版本`,
      content: <Space direction="vertical" style={{ width: '100%' }}><Typography.Text>请选择作为哪个文档的新版本，或明确创建新文档。</Typography.Text><Select style={{ width: '100%' }} defaultValue={targetDocumentId} onChange={(value) => { targetDocumentId = value; }} options={preflight.possibleVersions.map((item) => ({ value: item.documentId, label: `${item.title} · V${item.versionNo} · 相似度 ${Math.round(item.similarity * 100)}%` }))} /></Space>,
      okText: '作为新版本', cancelText: '创建新文档', closable: false, maskClosable: false,
      onOk: () => resolve({ resolution: 'NEW_VERSION', targetDocumentId }),
      onCancel: () => resolve({ resolution: 'NEW_DOCUMENT' }),
    });
  });

  const chooseExactDuplicateResolution = (preflight: UploadPreflight) => new Promise<{ resolution: 'NEW_VERSION' | 'SKIP'; targetDocumentId?: string }>((resolve) => {
    const duplicate = preflight.exactMatches[0];
    if (!duplicate) { resolve({ resolution: 'SKIP' }); return; }
    modal.confirm({
      title: `“${preflight.originalName}”已存在`,
      content: <Typography.Text>文件内容与“{duplicate.title} V{duplicate.versionNo}”完全相同，不能创建重复文档。是否作为该文档的新版本重新解析？</Typography.Text>,
      okText: '作为新版本', cancelText: '跳过', closable: false, maskClosable: false,
      onOk: () => resolve({ resolution: 'NEW_VERSION', targetDocumentId: duplicate.documentId }),
      onCancel: () => resolve({ resolution: 'SKIP' }),
    });
  });

  const retryUploadTask = async (task: KnowledgeUploadTask) => {
    if (task.documentId && task.documentVersionId) {
      try {
        await knowledgeApi.reparseUploadTask(task.documentId, task.documentVersionId);
        await knowledgeApi.updateUploadTask(task.id, {
          status: 'QUEUED', progress: 8, sourceFileId: task.sourceFileId,
          uploadContext: task.uploadContext, documentId: task.documentId,
          documentVersionId: task.documentVersionId, message: '已重新提交解析',
        });
        await refresh();
        void message.success('已重新提交解析，历史解析记录会保留');
      } catch (error) { void message.error(error instanceof Error ? error.message : '重新解析失败'); }
      return;
    }
    const context = task.uploadContext;
    if (!task.sourceFileId || !context?.categoryId) {
      void message.warning('这条记录没有可重试的原始文件或上传配置，请重新选择文件上传');
      return;
    }
    onActive?.(task.id, true);
    try {
      await knowledgeApi.updateUploadTask(task.id, { status: 'CHECKING', progress: 45 });
      const preflight = await knowledgeApi.preflight(task.sourceFileId, context.categoryId);
      let resolution: { resolution: 'NEW_DOCUMENT' | 'NEW_VERSION'; targetDocumentId?: string } = { resolution: 'NEW_DOCUMENT' };
      if (preflight.decision === 'EXACT_DUPLICATE') {
        const selected = await chooseExactDuplicateResolution(preflight);
        if (selected.resolution === 'SKIP') {
          await knowledgeApi.updateUploadTask(task.id, { status: 'DUPLICATE', progress: 100, message: '与已有文件内容相同，已跳过' });
          return;
        }
        resolution = { resolution: 'NEW_VERSION', targetDocumentId: selected.targetDocumentId };
      } else if (preflight.decision === 'POSSIBLE_VERSION') {
        resolution = await chooseVersionResolution(preflight);
      }
      await knowledgeApi.submitUploadTask(task.id, {
        fileId: task.sourceFileId,
        title: task.fileName.replace(/\.[^.]+$/, ''),
        libraryScope: context.libraryScope,
        categoryId: context.categoryId,
        tags: context.tags,
        resolution: resolution.resolution,
        targetDocumentId: resolution.targetDocumentId,
        sourceInfo: { description: context.sourceDescription || '', originalName: task.fileName, visibility: context.visibility, accessScope: context.accessScope },
        projectRelations: context.projectRelations,
      });
      void message.success('已重新进入解析队列');
    } catch (error) {
      const reason = error instanceof Error ? error.message : '上传记录重试失败';
      await knowledgeApi.updateUploadTask(task.id, { status: 'FAILED', progress: 100, message: reason }).catch(() => undefined);
      void message.error(reason);
    } finally {
      onActive?.(task.id, false);
      void refresh();
    }
  };

  const retry = async (task: KnowledgeUploadTask) => {
    if (inFlight.current.has(task.id) || !canRetryKnowledgeUpload(task)) return;
    inFlight.current.add(task.id);
    setRetrying(new Set(inFlight.current));
    try {
      await retryUploadTask(task);
    } finally {
      inFlight.current.delete(task.id);
      setRetrying(new Set(inFlight.current));
    }
  };
  return { chooseVersionResolution, chooseExactDuplicateResolution, retry, retrying };
}
