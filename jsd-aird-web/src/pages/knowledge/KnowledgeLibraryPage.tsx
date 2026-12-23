import { KnowledgeVisibilityField } from './KnowledgeVisibilityField';
import { defaultKnowledgeScope, visibilityError, visibilityLabel } from './knowledge-visibility';
import type { KnowledgeAccessScope } from '@/services/knowledge';
import { UploadMetadataFields } from '@/components/upload-workspace/UploadMetadataFields';
import { FileTextOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Form, Input, Select, Upload } from 'antd';
import type { UploadFile } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useBusinessQuery } from '@/services/query/use-business-query';
import { invalidateDomains } from '@/services/query/query-client';
import { usePolling } from '@/hooks/use-polling';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { canRetryKnowledgeUpload, useKnowledgeUploadTaskActions } from './use-knowledge-upload-task-actions';

import { UploadWorkspace, type UploadWorkspaceRecord } from '@/components/upload-workspace';
import { usePermission } from '@/components/auth/usePermission';
import { ProjectRelationPicker } from '@/components/project-relations/ProjectRelationPicker';
import { downloadPreviewFile } from '@/components/file-preview';
import { fetchFileBlob, fileContentUrl, stageFile } from '@/services/files';
import { knowledgeApi, type KnowledgeCategory, type KnowledgeUploadCapabilities, type KnowledgeUploadContext, type KnowledgeUploadTask, type KnowledgeUploadTaskFilter, type UploadPreflight } from '@/services/knowledge';
import type { ProjectRelationTarget } from '@/services/project/project-resource-api';

const formatSize = (size: number) => size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
const taskFilters = [
  { key: 'ALL', label: '全部', countKey: 'all' },
  { key: 'PROCESSING', label: '进行中', countKey: 'processing' },
  { key: 'COMPLETED', label: '已完成', countKey: 'completed' },
  { key: 'FAILED', label: '需处理', countKey: 'failed' },
] as const;

async function runLimited<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const item = items[next++];
      if (item !== undefined) await worker(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => run()));
}

function taskStatus(task: KnowledgeUploadTask) {
  if (task.status === 'FAILED') return { label: '处理失败', color: 'error' };
  if (task.status === 'DUPLICATE') return { label: '文件重复', color: 'warning' };
  if (task.status === 'COMPLETED') return { label: '上传处理完成', color: 'success' };
  if (task.status === 'QUEUED') return { label: '解析排队', color: 'processing' };
  return { label: '正在上传', color: 'processing' };
}

export function KnowledgeLibraryPage() {
  const canUpload = usePermission('knowledge.upload.create');
  const canView = usePermission('knowledge.upload.view');
  const hasDownloadPermission = usePermission('knowledge.upload.download');
  const canDownload = canView || hasDownloadPermission;
  const hasRetryPermission = usePermission('knowledge.upload.retry');
  const canRetry = canUpload || hasRetryPermission;
  const canDelete = usePermission('knowledge.upload.delete');
  const userId = useAuthStore((state) => state.user?.userId);
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [history, setHistory] = useState<{ page: number; size: number; filter: KnowledgeUploadTaskFilter }>({ page: 1, size: 20, filter: 'ALL' });
  const [libraryScope, setLibraryScope] = useState<'INTERNAL' | 'EXTERNAL'>('INTERNAL');
  const [categoryId, setCategoryId] = useState<string>();
  const [uploadTags, setUploadTags] = useState<string[]>([]);
  const [accessScope, setAccessScope] = useState<KnowledgeAccessScope>(defaultKnowledgeScope);
  const visibility = visibilityLabel(accessScope);
  const [sourceDescription, setSourceDescription] = useState('');
  const [categories, setCategories] = useState<KnowledgeCategory[]>([]);
  const [uploading, setUploading] = useState(false);
  const [projectRelations, setProjectRelations] = useState<ProjectRelationTarget[]>([]);
  const [uploadCapabilities, setUploadCapabilities] = useState<KnowledgeUploadCapabilities>();
  const uploadLock = useRef(false);
  const batch = useRef<AbortController>();
  const activeTaskIds = useRef(new Set<string>());
  const [activeTaskCount, setActiveTaskCount] = useState(0);
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState === 'visible');
  const accountKey = useAuthStore(({ user }) => JSON.stringify([user?.organizationId, user?.userId, user?.authVersion]));
  const tasksQuery = useBusinessQuery('knowledge-upload-history', { kind: 'upload-history', ...history },
    (signal) => knowledgeApi.uploadTasks(history, signal), { enabled: canView, keepPage: true, live: false });
  const taskPage = tasksQuery.data?.page;
  const taskCounts = tasksQuery.data?.counts;
  const lastPage = Math.max(1, taskPage?.totalPages ?? 1);
  const pageOutsideHistory = Boolean(taskPage && !tasksQuery.isPlaceholderData && history.page > lastPage);
  const visibleTasks = tasksQuery.isPlaceholderData || pageOutsideHistory ? [] : taskPage?.items ?? [];
  const taskIds = visibleTasks.map((task) => task.id);
  const historyActive = canView && pageVisible && (uploading || activeTaskCount > 0 || Boolean(taskCounts?.processing));
  const statesEnabled = historyActive && taskIds.length > 0;
  const statesQuery = useBusinessQuery('knowledge-upload-history', { kind: 'upload-states', ids: taskIds, snapshot: tasksQuery.dataUpdatedAt },
    (signal) => knowledgeApi.uploadTaskStates(taskIds, signal), { enabled: statesEnabled, live: false });
  const refreshHistory = useRef<(afterWrite?: boolean) => Promise<unknown>>(() => Promise.resolve());
  refreshHistory.current = (afterWrite = false) => {
    if (afterWrite) return invalidateDomains(['knowledge-upload-history']);
    return canView ? tasksQuery.refetch({ cancelRefetch: false }) : Promise.resolve();
  };
  const hasActiveTasks = activeTaskCount > 0;

  useEffect(() => {
    const visibilityChanged = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => document.removeEventListener('visibilitychange', visibilityChanged);
  }, []);

  useEffect(() => { setAccessScope(defaultKnowledgeScope()); }, [accountKey]);

  useEffect(() => () => {
    batch.current?.abort();
    activeTaskIds.current.clear();
  }, [accountKey]);

  useEffect(() => {
    if (!hasActiveTasks) return;
    const heartbeat = new AbortController();
    const timer = window.setInterval(() => {
      const ids = [...activeTaskIds.current];
      if (ids.length) void knowledgeApi.heartbeatUploadTasks(ids, heartbeat.signal).catch(() => undefined);
    }, 120_000);
    return () => { window.clearInterval(timer); heartbeat.abort(); };
  }, [accountKey, hasActiveTasks]);

  useEffect(() => {
    if (pageOutsideHistory) {
      setHistory((current) => current === history ? { ...current, page: lastPage } : current);
    }
  }, [history, lastPage, pageOutsideHistory]);

  useEffect(() => {
    if (tasksQuery.isLoadingError) void message.error(tasksQuery.error.message || '上传记录加载失败');
  }, [message, tasksQuery.error, tasksQuery.isLoadingError]);

  usePolling(() => statesQuery.refetch({ cancelRefetch: false }), statesEnabled, 4000, taskIds.join(','));
  usePolling(() => refreshHistory.current(), historyActive, 60_000);

  const trackTask = (id: string, active: boolean) => {
    if (active) activeTaskIds.current.add(id);
    else activeTaskIds.current.delete(id);
    setActiveTaskCount(activeTaskIds.current.size);
  };

  useEffect(() => {
    void knowledgeApi.uploadCapabilities().then(setUploadCapabilities)
      .catch((error) => void message.error(error instanceof Error ? error.message : '上传能力加载失败'));
  }, [message]);

  useEffect(() => {
    setCategoryId(undefined);
    void knowledgeApi.categories(libraryScope).then(setCategories).catch(() => setCategories([]));
  }, [libraryScope]);

  const { chooseVersionResolution, chooseExactDuplicateResolution, retry, retrying } =
    useKnowledgeUploadTaskActions(() => refreshHistory.current(true), trackTask);

  const removeUploadTask = async (taskId: string) => {
    try {
      await knowledgeApi.deleteUploadTask(taskId);
      await refreshHistory.current(true);
      void message.success('上传记录已移除');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '移除上传记录失败');
    }
  };


  const upload = async () => {
    if (!canUpload) { void message.warning('当前账号没有资料上传权限，请联系管理员开通'); return; }
    if (uploadLock.current) return;
    const files = fileList.reduce<File[]>((result, item) => {
      if (item.originFileObj) result.push(item.originFileObj);
      return result;
    }, []);
    if (!files.length) { void message.warning('请选择文件'); return; }
    if (!categoryId) { void message.warning('请选择保存分类'); return; }
    const scopeError = visibilityError(accessScope);
    if (scopeError) { void message.warning(scopeError); return; }
    uploadLock.current = true;
    const controller = new AbortController();
    batch.current = controller;
    const { signal } = controller;
    setUploading(true);
    try {
      let succeeded = 0; let duplicates = 0; let failed = 0;
      const tags = uploadTags.map((item) => item.trim()).filter(Boolean);
      const uploadContext: KnowledgeUploadContext = {
        libraryScope, categoryId, tags, sourceDescription: sourceDescription.trim(), visibility, accessScope, projectRelations,
      };
      setHistory((current) => ({ ...current, page: 1, filter: 'ALL' }));
      let previous: Promise<void> = Promise.resolve();
      let firstTaskCreated = false;
      await runLimited(files, 4, async (file) => {
        const turn = previous;
        let finish!: () => void;
        previous = new Promise<void>((resolve) => { finish = resolve; });
        let taskId: string | undefined;
        try {
          signal.throwIfAborted();
          const task = await knowledgeApi.createUploadTask({ fileName: file.name, size: file.size, uploadContext });
          signal.throwIfAborted();
          taskId = task.id;
          trackTask(task.id, true);
          if (!firstTaskCreated) {
            firstTaskCreated = true;
            void refreshHistory.current();
          }
          const staged = await stageFile(file, 'KNOWLEDGE');
          signal.throwIfAborted();
          await knowledgeApi.updateUploadTask(task.id, { status: 'CHECKING', progress: 45, sourceFileId: staged.fileId });
          signal.throwIfAborted();
          const preflight = await knowledgeApi.preflight(staged.fileId, categoryId);
          await turn;
          signal.throwIfAborted();

          const submit = async (checked: UploadPreflight) => {
            const resolution = checked.decision === 'EXACT_DUPLICATE'
              ? await chooseExactDuplicateResolution(checked)
              : checked.decision === 'POSSIBLE_VERSION' ? await chooseVersionResolution(checked) : { resolution: 'NEW_DOCUMENT' as const };
            signal.throwIfAborted();
            if (resolution.resolution === 'SKIP') {
              await knowledgeApi.updateUploadTask(task.id, { status: 'DUPLICATE', progress: 100, message: '与已有文件内容相同，已跳过' });
              duplicates += 1;
              return;
            }
            await knowledgeApi.updateUploadTask(task.id, { status: 'SUBMITTING', progress: 78 });
            signal.throwIfAborted();
            await knowledgeApi.submitUploadTask(task.id, {
              fileId: staged.fileId, title: file.name.replace(/\.[^.]+$/, ''), libraryScope, categoryId, tags,
              resolution: resolution.resolution, targetDocumentId: 'targetDocumentId' in resolution ? resolution.targetDocumentId : undefined,
              sourceInfo: { description: sourceDescription.trim(), originalName: file.name, visibility, accessScope }, projectRelations,
            });
            succeeded += 1;
          };
          try {
            await submit(preflight);
          } catch (error) {
            // A preceding file may have committed after this file's preflight.
            if (!(error instanceof Error) || !error.message.includes('相同文件已存在')) throw error;
            signal.throwIfAborted();
            const latest = await knowledgeApi.preflight(staged.fileId, categoryId);
            if (latest.decision !== 'EXACT_DUPLICATE') throw error;
            signal.throwIfAborted();
            await submit(latest);
          }
        } catch (error) {
          if (signal.aborted) return;
          failed += 1;
          const reason = error instanceof Error ? error.message : '文件上传失败';
          if (taskId) {
            await knowledgeApi.updateUploadTask(taskId, { status: 'FAILED', progress: 100, message: reason }).catch(() => undefined);
          } else {
            void message.error(`${file.name}：上传记录创建失败：${reason}`);
          }
        } finally {
          if (taskId && !signal.aborted) trackTask(taskId, false);
          void turn.then(finish);
        }
      });
      if (signal.aborted) return;
      setFileList([]);
      if (duplicates || failed) void message.warning(`${succeeded} 个文件已进入解析队列，${duplicates} 个完全重复，${failed} 个失败`);
      else void message.success(`已提交 ${succeeded} 个文件；解析完成后进入人工校对`);
    } catch (error) { void message.error(error instanceof Error ? error.message : '文件上传失败'); }
    finally {
      if (batch.current === controller) {
        batch.current = undefined;
        uploadLock.current = false;
        setUploading(false);
        if (!signal.aborted) void refreshHistory.current(true);
      }
    }
  };

  const validateSelectedFile = (file: File) => {
    if (!uploadCapabilities) {
      void message.warning('上传能力仍在加载，请稍后重试');
      return Upload.LIST_IGNORE;
    }
    const dot = file.name.lastIndexOf('.');
    const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
    if (!uploadCapabilities.supportedExtensions.includes(extension)) {
      void message.error(`${file.name}：不支持该文件格式`);
      return Upload.LIST_IGNORE;
    }
    if (file.size > uploadCapabilities.maxFileBytes) {
      void message.error(`${file.name}：文件超过 ${formatSize(uploadCapabilities.maxFileBytes)} 限制`);
      return Upload.LIST_IGNORE;
    }
    return false;
  };

  const liveStates = statesEnabled ? statesQuery.data : undefined;
  const statesById = new Map(liveStates?.map((state) => [state.id, state]));
  const uploadTasks = liveStates
    ? visibleTasks.flatMap((task) => {
        const state = statesById.get(task.id);
        return state ? [{ ...task, ...state, message: state.message }] : [];
      })
    : visibleTasks;
  const taskRecords: UploadWorkspaceRecord[] = uploadTasks.map((task) => {
    const state = taskStatus(task);
    const active = ['STAGING', 'CHECKING', 'SUBMITTING', 'QUEUED'].includes(task.status);
    const { documentId } = task;
    return {
      id: `upload-task-${task.id}`, name: task.fileName, icon: <FileTextOutlined />,
      meta: `${formatSize(task.size)}${task.message ? ` · ${task.message}` : ''}`,
      detail: `上传时间 ${new Date(task.createdAt).toLocaleString('zh-CN')}`,
      status: state, progress: task.progress,
      commonActions: {
        ...(documentId ? { view: {
          onClick: () => navigate(`/knowledge/documents/${documentId}`, { state: { fromKnowledgeUpload: true } }),
        } } : {}),
        ...(canDownload ? { download: {
          disabled: !task.sourceFileId,
          title: task.sourceFileId ? undefined : '原文件尚未暂存，无法下载',
          onClick: () => {
            if (!task.sourceFileId) return;
            void downloadPreviewFile({ fileName: task.fileName, load: () => fetchFileBlob(task.sourceFileId!), downloadUrl: fileContentUrl(task.sourceFileId) })
              .catch((error: unknown) => void message.error(error instanceof Error ? error.message : '原文件下载失败'));
          },
        } } : {}),
        ...(canRetry && canRetryKnowledgeUpload(task) ? { retry: {
          loading: retrying.has(task.id),
          onClick: () => void retry(task),
        } } : {}),
        ...(canDelete || (userId != null && task.actorId === userId) ? { delete: {
          disabled: active,
          title: active ? '处理中的任务不能删除' : undefined,
          onClick: () => modal.confirm({
            title: `删除“${task.fileName}”的上传记录？`,
            content: '只隐藏上传历史；原文件、知识文档及解析结果会保留。',
            okText: '删除记录', okButtonProps: { danger: true }, cancelText: '取消',
            onOk: () => removeUploadTask(task.id),
          }),
        } } : {}),
      },
    };
  });

  return <>
    <UploadWorkspace
      uploadReadOnly={!canUpload}
      showSubmit={canUpload}
      breadcrumbs={[{ title: '研发知识库' }, { title: '资料上传' }]}
      title="资料上传"
      description="文件解析完成后进入人工校对，确认后发布。"
      leftTitle="基础分类"
      classification={<UploadMetadataFields primaryLabels={['资料范围', '保存分类', '可见范围']} summary="标签、来源与项目关联"><Form layout="vertical" component={false}>
        <Form.Item label="资料范围" required><Select value={libraryScope} onChange={setLibraryScope} options={[{ value: 'INTERNAL', label: '内部资料' }, { value: 'EXTERNAL', label: '外部资料' }]} /></Form.Item>
        <Form.Item label="保存分类" required help="同分类下名称相近时，会提示作为新版本上传。"><Select allowClear value={categoryId} onChange={setCategoryId} placeholder="选择知识库分类" options={categories.map((item) => ({ value: item.id, label: item.name }))} /></Form.Item>
        <Form.Item label="标签"><Select mode="tags" allowClear tokenSeparators={[',', '，']} value={uploadTags} onChange={setUploadTags} placeholder="选择或输入标签，点击 × 移除" /></Form.Item>
        <Form.Item label="来源信息"><Input.TextArea rows={3} value={sourceDescription} onChange={(event) => setSourceDescription(event.target.value)} placeholder="资料来源、提供方或获取背景" /></Form.Item>
        <Form.Item label="关联项目 / 阶段 / 任务" extra="批量上传时，所选关联会应用到所有文件；新版本沿用原有关联。"><ProjectRelationPicker value={projectRelations} onChange={setProjectRelations} /></Form.Item>
        <Form.Item label="可见范围" required extra="新建文档使用此范围；作为新版本上传时沿用原文档范围。"><KnowledgeVisibilityField value={accessScope} onChange={setAccessScope} disabled={!canUpload} /></Form.Item>
      </Form></UploadMetadataFields>}
      accept={uploadCapabilities?.supportedExtensions.join(',') || ''}
      beforeUpload={validateSelectedFile}
      uploadDisabled={!canUpload || !uploadCapabilities}
      multiple files={fileList} onFilesChange={setFileList}
      onRemoveFile={(file) => setFileList((current) => current.filter((item) => item.uid !== file.uid))}
      onClearFiles={() => setFileList([])}
      uploadMainText="拖拽文件到此处/点击选择文件/点击拍照上传"
      uploadHint={uploadCapabilities ? `支持文档、图片、音频和视频，可批量上传，单个文件最大 ${formatSize(uploadCapabilities.maxFileBytes)}。` : '正在读取服务端支持的文件格式和大小限制…'}
      submitLabel="开始上传" submitIcon={<UploadOutlined />} onSubmit={() => void upload()} submitting={uploading}
      rightTitle="上传记录" rightCount={taskPage?.total}
      rightFilters={taskFilters.map(({ key, label, countKey }) => ({ key, label, count: taskCounts?.[countKey] }))}
      activeFilter={history.filter}
      onFilterChange={(key) => {
        const filter = taskFilters.find((option) => option.key === key)?.key;
        if (filter && filter !== history.filter) setHistory((current) => ({ ...current, page: 1, filter }));
      }}
      recordsLoading={(tasksQuery.isPending && canView) || tasksQuery.isPlaceholderData || pageOutsideHistory}
      records={taskRecords}
      pagination={canView ? { current: history.page, pageSize: history.size, total: taskPage?.total ?? 0 } : undefined}
      onPageChange={(page, size) => setHistory((current) => ({ ...current, page: size === current.size ? page : 1, size }))}
    />
  </>;
}
