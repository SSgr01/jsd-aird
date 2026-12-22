import { useLatestRequest, useRequestGuard } from '@/services/query/use-request-guard';
import { usePolling } from '@/hooks/use-polling';
import {
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import { App, Button, Col, Form, Popconfirm, Radio, Row, Select, Space, Upload } from 'antd';
import type { UploadFile, UploadProps } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { generateUUID } from '@/utils/uuid';

import { ProjectRelationPicker } from '@/components/project-relations/ProjectRelationPicker';
import type { ProjectRelationTarget } from '@/services/project/project-resource-api';
import { UploadWorkspace, type UploadWorkspaceRecord } from '@/components/upload-workspace';
import { dataApi, type DataTemplateOption, type ExperimentSyncStatus } from '@/services/data/data-api';
import { dataParseProgress, dataParseStageLabel } from '@/services/data/data-progress';
import {
  importExperimentFile,
  deleteExperimentImport,
  listCategories,
  listExperimentUploadHistory,
  retryExperimentImport,
  stageExperimentFile,
  EXCEL_UPLOAD_LIMIT,
  EXPERIMENT_UPLOAD_LIMIT,
  isExperimentExcel,
  type Category,
  type ExperimentUploadHistoryItem,
} from '@/services/experiments/experiment-api';
import { triggerNativeDownload } from '@/services/files/file-api';
import { HttpError } from '@/services/http/errors';
import { useAuthStore } from '@/stores/auth-store';
import { assemblyActivity } from './experiment-import-history-utils';

type FreeJob = Extract<ExperimentUploadHistoryItem, { kind: 'FREEFORM' }>;
type TemplateJob = Extract<ExperimentUploadHistoryItem, { kind: 'TEMPLATE' }>;
type ConversionJob = Extract<ExperimentUploadHistoryItem, { kind: 'CONVERSION' }>;

const ACTIVE_JOB_STATES = ['CREATED', 'QUEUED', 'PARSING', 'VALIDATING', 'COMMITTING'];

export function ExperimentUploadPage() {
  const { message, modal } = App.useApp();
  const user = useAuthStore((state) => state.user);
  const can = (action: string) => user?.permissions.includes(`eln.upload.${action}`) ?? false;
  const canUpload = can('create');
  const canDeleteJob = (job: ExperimentUploadHistoryItem) => can('delete') || Boolean(user?.userId && job.createdBy === user.userId);
  const navigate = useNavigate();
  const [mode, setMode] = useState<'TEMPLATE' | 'CONTENT_ONLY' | 'CONVERSION'>('TEMPLATE');
  const canAI = user?.permissions.includes('ai.use') ?? false;
  const [startingBatches, setStartingBatches] = useState<ReadonlySet<string>>(() => new Set());
  const startingBatchesRef = useRef(new Set<string>());
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [jobs, setJobs] = useState<ExperimentUploadHistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [templates, setTemplates] = useState<DataTemplateOption[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templateVersionId, setTemplateVersionId] = useState<string>();
  const [experimentCategoryId, setExperimentCategoryId] = useState<string>();
  const [projectRelations, setProjectRelations] = useState<ProjectRelationTarget[]>([]);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('ALL');
  const [keyword, setKeyword] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState({ current: 1, pageSize: 8 });
  const [retryingId, setRetryingId] = useState<string>();
  const [assemblyStatuses, setAssemblyStatuses] = useState<Record<string, ExperimentSyncStatus>>({});
  const requestedAssemblyStatuses = useRef(new Set<string>());

  const queryKey = JSON.stringify([user?.organizationId, user?.userId, page.current, page.pageSize, filter, search]);
  const currentQuery = useRef(queryKey);
  currentQuery.current = queryKey;
  const beginLoad = useRequestGuard(queryKey);
  const activeLoad = useRef<{ key: string; signal: AbortSignal }>();
  const load = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (queryKey !== currentQuery.current) return;
    if (silent && activeLoad.current?.key === queryKey && !activeLoad.current.signal.aborted) return;
    const request = beginLoad();
    const active = { key: queryKey, signal: request.signal };
    activeLoad.current = active;
    if (!silent) setLoading(true);
    try {
      const result = await listExperimentUploadHistory({
        page: page.current, size: page.pageSize, status: filter, keyword: search,
      }, request.signal);
      if (!request.current()) return;
      if (!silent) requestedAssemblyStatuses.current.clear();
      setJobs(result.items);
      setTotal(result.total);
      if (result.page !== page.current) setPage({ current: result.page, pageSize: page.pageSize });
    } catch {
      if (request.current() && !silent) void message.error('导入记录加载失败，请刷新重试');
    } finally {
      if (activeLoad.current === active) activeLoad.current = undefined;
      if (request.current()) setLoading(false);
    }
  }, [beginLoad, filter, message, page.current, page.pageSize, queryKey, search]);

  useEffect(() => {
    if (keyword.trim() === search) return;
    const timer = window.setTimeout(() => {
      setSearch(keyword.trim());
      setPage((current) => ({ ...current, current: 1 }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [keyword, search]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    setTemplatesLoading(true);
    // Categories and templates only feed the upload form. A read-only visitor
    // sees the import history only, so skip the calls they are not granted.
    const catalog = canUpload
      ? [
        listCategories().then((items) => {
          setCategories(items);
        }).catch((error) => void message.error(error instanceof Error ? error.message : '实验分类加载失败')),
        dataApi.listTemplates().then((result) => {
          const experimentTemplates = result.filter(
            (item) => item.format === 'XLSX' && item.experimentImportReady === true,
          );
          setTemplates(experimentTemplates);
          setTemplateVersionId((current) =>
            current && experimentTemplates.some((item) => item.versionId === current)
              ? current
              : experimentTemplates[0]?.versionId,
          );
        }).catch((error) => void message.error(error instanceof Error ? error.message : '实验模板加载失败')).finally(() => setTemplatesLoading(false)),
      ]
      : [Promise.resolve().finally(() => setTemplatesLoading(false))];
    void Promise.all(catalog);
  }, [canUpload, message]);

  const running = jobs.some((job) => job.kind === 'CONVERSION'
    ? ['QUEUED', 'ACCEPTED', 'RUNNING'].includes(job.status)
    : ACTIVE_JOB_STATES.includes(job.status));
  usePolling(() => document.visibilityState === 'visible' ? load({ silent: true }) : Promise.resolve(), running, 3000, queryKey);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') void load({ silent: true }); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [load]);

  const chosenTemplate = useMemo(
    () => templates.find((item) => item.versionId === templateVersionId),
    [templateVersionId, templates],
  );

  const validate: UploadProps['beforeUpload'] = (file) => {
    if (mode === 'CONVERSION' && (!/\.(xlsx|docx)$/i.test(file.name) || file.size === 0 || file.size > 8 * 1024 * 1024)) {
      void message.error('专家转换支持 XLSX / DOCX，单个文件最大 8 MiB'); return Upload.LIST_IGNORE;
    }
    const accepted = mode === 'CONTENT_ONLY' ? /\.(xlsx|xls|csv|doc|docx|pdf|jpg|jpeg|png|gif|webp|bmp|tif|tiff)$/i : /\.(xlsx|xls|csv|docx|jpg|jpeg|png|gif|webp|bmp|tif|tiff)$/i;
    if (file.size > (isExperimentExcel(file.name) ? EXCEL_UPLOAD_LIMIT : EXPERIMENT_UPLOAD_LIMIT)) {
      void message.error(isExperimentExcel(file.name) ? '实验 Excel 原件最大 512 MiB' : '其他实验文件最大 200 MiB');
      return Upload.LIST_IGNORE;
    }
    if (file.size === 0 || !accepted.test(file.name)) {
      void message.error('实验模板导入支持 XLSX / XLS / CSV / DOCX 及常见图片格式');
      return Upload.LIST_IGNORE;
    }
    return false;
  };

  const submit = async () => {
    if (uploading || !canUpload) return;
    const sourceFiles = files.flatMap(({ uid, originFileObj }) => originFileObj ? [{ uid, file: originFileObj }] : []);
    if (!sourceFiles.length) { void message.warning('请先选择实验文件'); return; }
    if (mode === 'CONVERSION' && (!canAI || sourceFiles.length > 100)) { void message.warning('专家转换需要 AI 使用权限，每批最多 100 个文件'); return; }
    if (mode !== 'CONTENT_ONLY' && !chosenTemplate) {
      void message.warning(templates.length
        ? '请选择可用于实验导入的已发布模板'
        : '暂无可用模板，可选择无模板导入');
      return;
    }
    const selectedRelations = projectRelations.filter(({ projectId }) => projectId.trim());
    setUploading(true);
    const failedFiles = new Set<string>();
    let skipped = 0;
    let submitted = 0;
    try {
      const batchId = generateUUID();
      const experimentDate = new Date().toLocaleDateString('sv-SE');
      for (const { uid, file } of sourceFiles) {
        try {
          const staged = await stageExperimentFile(file, (percent) => {
            setFiles((current) => current.map((entry) =>
              entry.uid === uid ? { ...entry, status: 'uploading', percent } : entry));
          });
          const createImport = async (duplicateOverride: boolean) => {
            if (mode === 'CONVERSION') {
              await dataApi.createConversion({
                batchId, sourceFileId: staged.fileId, templateVersionId: chosenTemplate!.versionId,
                categoryId: experimentCategoryId, duplicateOverride,
              });
            } else if (mode === 'CONTENT_ONLY') {
              const ext = file.name.split('.').pop()?.toLowerCase();
              const format = ext === 'xls' ? 'XLS' : ext === 'xlsx' ? 'XLSX' : ext === 'csv' ? 'CSV' : ext === 'pdf' ? 'PDF' : ext === 'doc' || ext === 'docx' ? 'DOCX' : 'IMAGE';
              const relation = selectedRelations[0];
              await importExperimentFile({
                fileId: staged.fileId, fileName: staged.originalName, sha256: staged.sha256, format,
                processingMode: 'CONTENT_ONLY', title: file.name.replace(/\.[^.]+$/, ''),
                ownerName: user?.displayName?.trim() || user?.username || '',
                experimentDate,
                categoryId: experimentCategoryId, categoryName: categories.find(c => c.id === experimentCategoryId)?.name,
                projectId: relation?.projectId, stageId: relation?.stageId, taskId: relation?.taskId,
                duplicateOverride,
              });
            } else {
              await dataApi.createExperimentJob({
                sourceFileId: staged.fileId,
                templateVersionId: chosenTemplate!.versionId,
                duplicateOverride,
                importPurpose: 'EXPERIMENT_DRAFT',
                targetExperimentCategoryId: experimentCategoryId,
                projectRelations: selectedRelations,
              });
            }
          };
          try {
            await createImport(false);
          } catch (error) {
            if (!(error instanceof HttpError) || error.code !== 'DUPLICATE_EXPERIMENT_SOURCE') throw error;
            const confirmed = await modal.confirm({
              title: `“${file.name}”的内容与已上传文件相同`,
              content: '继续上传将创建一个新的导入任务。',
              okText: '继续上传',
              cancelText: '跳过此文件',
              autoFocusButton: 'cancel',
            });
            if (!confirmed) {
              skipped += 1;
              continue;
            }
            await createImport(true);
          }
          submitted += 1;
        } catch (error) {
          failedFiles.add(uid);
          void message.error(error instanceof Error ? `${file.name}：${error.message}` : `${file.name} 上传失败`);
        }
      }
      setFiles(current => current.filter(file => failedFiles.has(file.uid)));
      await load();
      const summary = [
        mode === 'CONVERSION' ? `${submitted} 个原件已保存` : `${submitted} 个文件已提交`,
        skipped ? `${skipped} 个重复文件已跳过` : '',
        failedFiles.size ? `${failedFiles.size} 个上传失败` : '',
      ].filter(Boolean).join('，');
      if (failedFiles.size) void message.warning(summary);
      else if (skipped) void message.info(summary);
      else void message.success(summary);
      if (mode === 'CONVERSION' && submitted) await startBatch(batchId);
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '实验上传失败，请重试');
    } finally {
      setUploading(false);
    }
  };

  const retry = async (job: FreeJob) => {
    setRetryingId(job.id);
    try { await retryExperimentImport(job.id); await load(); void message.success(`“${job.sourceFileName}”已提交重新解析`); }
    catch (error) { void message.error(error instanceof Error ? error.message : '重新解析失败'); }
    finally { setRetryingId(undefined); }
  };

  useEffect(() => {
    const targets = jobs.flatMap((job) =>
      job.kind === 'TEMPLATE' && job.status === 'COMPLETED' && !requestedAssemblyStatuses.current.has(job.id) ? [job.id] : [],
    );
    if (!targets.length) return;
    targets.forEach((id) => requestedAssemblyStatuses.current.add(id));
    void Promise.all(targets.map(async (id) => [id, await dataApi.experimentSyncStatus(id, 'summary')] as const))
      .then((items) => setAssemblyStatuses((current) => ({ ...current, ...Object.fromEntries(items) })))
      .catch(() => targets.forEach((id) => requestedAssemblyStatuses.current.delete(id)));
  }, [jobs]);
  const assemblyPollingKey = jobs.flatMap((job) =>
    job.kind === 'TEMPLATE' && assemblyActivity(assemblyStatuses[job.id]) === 'running' ? [job.id] : [],
  ).join('|');
  const assemblyReads = useLatestRequest(assemblyPollingKey);
  usePolling(async () => {
    if (document.visibilityState !== 'visible') return;
    const isCurrent = assemblyReads.begin();
    const ids = assemblyPollingKey.split('|');
    const items = await Promise.all(ids.map(async (id) => [id, await dataApi.experimentSyncStatus(id, 'summary')] as const));
    if (isCurrent()) setAssemblyStatuses((current) => ({ ...current, ...Object.fromEntries(items) }));
  }, Boolean(assemblyPollingKey), 3000, assemblyPollingKey);

  const records: UploadWorkspaceRecord[] = jobs
    .map((job) => job.kind === 'TEMPLATE' ? templateRecord(job) : job.kind === 'CONVERSION' ? conversionRecord(job) : freeRecord(job));

  return (
    <UploadWorkspace
      uploadDisabled={!canUpload || uploading}
      uploadReadOnly={!canUpload}
      showSubmit={canUpload}
      breadcrumbs={[{ title: '电子实验记录本' }, { title: '实验数据导入' }]}
      title="文件导入"
      headerActions={<Space>
        <Button type="primary" onClick={() => navigate('/experiments/list')}>实验查看</Button>
      </Space>}
      classification={<Form layout="vertical" component={false}>
        <Form.Item label="导入方式"><Radio.Group value={mode} disabled={uploading} onChange={(e) => { setMode(e.target.value); setFiles([]); }} options={[{value:'TEMPLATE',label:'按模板导入'},{value:'CONTENT_ONLY',label:'无模板导入'},...(canAI ? [{value:'CONVERSION',label:'专家转换'}] : [])]} optionType="button" /></Form.Item>

        <Row gutter={12}>
          <Col span={12}>
            <Form.Item label="实验分类">
              <Select allowClear value={experimentCategoryId} onChange={setExperimentCategoryId} options={categories.map((item) => ({ value: item.id, label: item.name }))} placeholder="未分类" />
            </Form.Item>
          </Col>
        </Row>
        {mode !== 'CONTENT_ONLY' && <>
          <Form.Item label="实验数据模板" required>
            <Select showSearch optionFilterProp="label" loading={templatesLoading} value={templateVersionId} onChange={setTemplateVersionId} options={templates.map((item) => ({ value: item.versionId, label: `${item.name} · ${item.templateCode} · V${item.versionNo}` }))} placeholder="请选择实验数据模板" notFoundContent={templatesLoading ? '加载中' : '没有匹配的实验数据模板'} />
          </Form.Item>
        </>}
        {mode !== 'CONVERSION' && <Form.Item label="关联项目 / 阶段 / 任务"><ProjectRelationPicker value={projectRelations} onChange={setProjectRelations} multiple={false} /></Form.Item>}
      </Form>}
      accept={mode === 'CONVERSION' ? '.xlsx,.docx' : mode === 'CONTENT_ONLY' ? '.doc,.docx,.pdf,.xls,.xlsx,.csv,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tif,.tiff' : '.docx,.xls,.xlsx,.csv,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tif,.tiff'}
      beforeUpload={validate}
      multiple
      files={files}
      onFilesChange={setFiles}
      onRemoveFile={(file) => setFiles((current) => current.filter((item) => item.uid !== file.uid))}
      onClearFiles={() => setFiles([])}
      uploadHint={mode === 'CONVERSION'
        ? '支持 XLSX / DOCX 原件，每批最多 100 份，单个文件最大 8 MiB。'
        : mode === 'CONTENT_ONLY'
          ? '支持 Excel / Word / PDF / 图片，可批量上传。单个 Excel 文件最大 512 MiB，其他文件最大 200 MiB。'
          : '支持 Excel / DOCX / 图片，可批量上传。单个 Excel 文件最大 512 MiB，其他文件最大 200 MiB。'}
      uploadMainText="拖拽文件到此处或点击选择文件"
      submitLabel={mode === 'CONVERSION' ? '上传并交给专家转换' : '开始上传'}
      submitIcon={<CloudUploadOutlined />}
      onSubmit={() => void submit()}
      submitting={uploading}
      submitDisabled={mode !== 'CONTENT_ONLY' && !chosenTemplate}
      rightTitle="导入历史"
      rightCount={total}
      rightFilters={[{ key: 'ALL', label: '全部' }, { key: 'PARSING', label: '处理中' }, { key: 'WAITING_MAPPING', label: '待核对' }, { key: 'COMPLETED', label: '导入完成' }, { key: 'FAILED', label: '失败' }]}
      activeFilter={filter}
      onFilterChange={(value) => { setFilter(value); setPage((current) => ({ ...current, current: 1 })); }}
      searchValue={keyword}
      onSearchChange={setKeyword}
      records={records}
      recordsLoading={loading}
      pagination={{ current: page.current, pageSize: page.pageSize, total }}
      onPageChange={(current, pageSize) => setPage({ current, pageSize })}
    />
  );

  function freeRecord(job: FreeJob): UploadWorkspaceRecord {
    const progress = job.status === 'COMPLETED' ? 100 : job.status === 'FAILED' ? 0 : Math.min(99, Math.max(0, job.progress ?? 0));
    const stage = job.currentStage === 'CONVERTING_WORKBOOK' ? '正在转换 Excel'
      : job.currentStage === 'WAITING_WORKBOOK_PARSE' ? '转换完成，等待解析'
      : job.currentStage === 'READING_STRUCTURE' ? '正在解析工作表'
      : job.currentStage === 'PROCESSING_WORKBOOK_IMAGES' ? '正在处理图片' : job.currentStage;
    return {
      id: `free-${job.id}`,
      name: job.sourceFileName,
      meta: `${formatLabel(job.sourceFormat)} · 无模板导入 · ${new Date(job.createdAt).toLocaleString('zh-CN')}`,
      detail: job.status === 'COMPLETED' ? undefined : job.errorMessage || stage,
      status: job.status === 'COMPLETED'
        ? { label: '导入完成', color: 'success' }
        : job.status === 'FAILED' ? { label: '解析失败', color: 'error' } : { label: `处理中 ${progress}%`, color: 'processing' },
      progress: ACTIVE_JOB_STATES.includes(job.status) ? progress : undefined,
      actions: <Space size={2} wrap>
        {job.experimentId && <Button type="link" icon={<EyeOutlined />} onClick={() => navigate(`/experiments/${job.experimentId}`)}>打开实验</Button>}
        {can('view') && <Button type="link" icon={<DownloadOutlined />} onClick={() => triggerNativeDownload(`/api/v1/experiment-imports/${job.id}/source`, job.sourceFileName)}>下载原文件</Button>}
        {(canUpload || can('retry')) && <Button type="link" icon={<ReloadOutlined />} disabled={!['FAILED', 'CANCELLED'].includes(job.status)} loading={retryingId === job.id} onClick={() => void retry(job)}>重试</Button>}
        {canDeleteJob(job) && <Popconfirm title="确认删除该导入记录？" description="删除后记录将从列表中移除。" okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => deleteFree(job)}>
          <Button type="link" danger icon={<DeleteOutlined />} disabled={ACTIVE_JOB_STATES.includes(job.status)}>删除</Button>
        </Popconfirm>}
      </Space>,
    };
  }

  async function startBatch(batchId: string, retryFailed = false) {
    const active = startingBatchesRef.current;
    if (active.has(batchId)) return;
    active.add(batchId);
    setStartingBatches(new Set(active));
    try {
      const result = await dataApi.startConversions(batchId, retryFailed);
      const failures = result.tasks.filter(item => !item.accepted);
      const warning = result.tasks.find(item => item.warning)?.warning;
      if (failures.length) void message.warning(`${failures.length} 个任务启动失败。 ${failures[0]?.error ?? '请查看转换记录。'}`);
      else if (warning) void message.warning(warning);
      else if (result.tasks.length) void message.success(`专家已受理 ${result.tasks.length} 个任务`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : '未收到服务响应';
      void message.warning(`未能确认启动结果。 ${reason}。可在「查看专家处理」中核对。`);
    } finally {
      active.delete(batchId);
      setStartingBatches(new Set(active));
      void load({ silent: true });
    }
  }

  function conversionRecord(job: ConversionJob): UploadWorkspaceRecord {
    const reviewed = job.linkedStatus === 'COMPLETED';
    const failed = job.status === 'FAILED' || job.linkedStatus === 'FAILED';
    const status = reviewed ? { label: '导入已核对', color: 'success' }
      : failed ? { label: '转换失败', color: 'error' }
      : job.importJobId ? { label: '待人工核对', color: 'warning' }
      : job.status === 'START_FAILED' ? { label: '启动失败', color: 'error' }
      : job.status === 'RUNNING' ? { label: '运行中', color: 'processing' }
      : job.status === 'ACCEPTED' ? { label: '专家已受理', color: 'processing' }
      : { label: '未提交', color: 'default' };
    return {
      id: `conversion-${job.id}`, name: job.sourceFileName,
      meta: `专家转换 · ${new Date(job.createdAt).toLocaleString('zh-CN')}`,
      detail: job.errorMessage || job.linkedError,
      status,
      actions: <Space size={2} wrap>
        {job.importJobId && (canUpload || can('update')) && <Button type="link" onClick={() => navigate(`/experiments/template-imports/${job.importJobId}`)}>核对结果</Button>}
        {canAI && ['QUEUED', 'START_FAILED'].includes(job.status) && <Button type="link" loading={startingBatches.has(job.batchId)} onClick={() => void startBatch(job.batchId)}>{job.status === 'START_FAILED' ? '重试启动' : '启动转换'}</Button>}
        {canAI && job.status === 'FAILED' && <Button type="link" loading={startingBatches.has(job.batchId)} onClick={() => void startBatch(job.batchId, true)}>重试转换</Button>}
        {canAI && <Button type="link" href={`/agent/?conversion=${job.id}`}>查看专家处理</Button>}
        {canUpload && <Button type="link" onClick={() => triggerNativeDownload(`/api/v1/data/experiment-conversions/${job.id}/source`, job.sourceFileName)}>下载原件</Button>}
      </Space>,
    };
  }

  function templateRecord(job: TemplateJob): UploadWorkspaceRecord {
    const progress = dataParseProgress(job);
    const assembly = assemblyStatuses[job.id];
    const assemblyIssue = assembly?.links.find(item => item.errorMessage)?.errorMessage;
    const needsDataReview = job.status === 'WAITING_MAPPING' || job.status === 'WAITING_CONFIRM';
    const showProgress = ACTIVE_JOB_STATES.includes(job.status) && !needsDataReview;
    return {
      id: `template-${job.id}`,
      name: job.sourceFileName,
      meta: `按模板导入 · ${new Date(job.createdAt).toLocaleString('zh-CN')}`,
      detail: job.status === 'COMPLETED'
        ? assemblyIssue
        : job.errorMessage || (showProgress && progress < 100 ? dataParseStageLabel(job) : undefined),
      status: job.status === 'COMPLETED'
        ? { label: '导入完成', color: 'success' }
        : job.status === 'FAILED' ? { label: '处理失败', color: 'error' }
          : { label: needsDataReview ? '待核对数据' : `处理中 ${progress}%`, color: needsDataReview ? 'warning' : 'processing' },
      progress: showProgress ? progress : undefined,
      actions: <Space size={2} wrap>
        {(canUpload || can('update')) && <Button type="link" icon={<EyeOutlined />} onClick={() => navigate(`/experiments/template-imports/${job.id}`)}>确认数据</Button>}
        {(canUpload || can('retry')) && <Button type="link" icon={<ReloadOutlined />} disabled={!['FAILED', 'CANCELLED'].includes(job.status)} loading={retryingId === job.id} onClick={() => void retryTemplate(job)}>重试</Button>}
        {canDeleteJob(job) && <Popconfirm title="确认删除该导入记录？" description="删除后记录将从列表中移除。" okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => deleteTemplate(job)}><Button type="link" danger icon={<DeleteOutlined />} disabled={ACTIVE_JOB_STATES.includes(job.status)}>删除</Button></Popconfirm>}
        {can('view') && <Button type="link" icon={<DownloadOutlined />} onClick={() => triggerNativeDownload(`/api/v1/data/experiment-import-jobs/${job.id}/source`, job.sourceFileName)}>下载原文件</Button>}
      </Space>,
    };
  }

  async function retryTemplate(job: TemplateJob) {
    setRetryingId(job.id);
    try { await dataApi.retryExperimentJob(job.id,job.revision); await load(); void message.success(`“${job.sourceFileName}”已加入重新处理队列`); }
    catch (error) { void message.error(error instanceof Error ? error.message : '重试失败'); }
    finally { setRetryingId(undefined); }
  }

  async function deleteTemplate(job: TemplateJob) {
    try {
      await dataApi.deleteExperimentJob(job.id,job.revision);
      setAssemblyStatuses((current) => { const next = { ...current }; delete next[job.id]; return next; });
      requestedAssemblyStatuses.current.delete(job.id);
      await load();
      void message.success('导入记录已删除');
    } catch (error) { void message.error(error instanceof Error ? error.message : '删除失败'); }
  }

  async function deleteFree(job: FreeJob) {
    try { await deleteExperimentImport(job.id); await load(); void message.success('无模板导入记录已删除'); }
    catch (error) { void message.error(error instanceof Error ? error.message : '删除失败'); }
  }
}

function formatLabel(format: string) {
  return ({ XLSX: 'Excel', XLS: '旧版 Excel', CSV: 'CSV', DOCX: 'Word', PDF: 'PDF', IMAGE: '图片' } as Record<string, string>)[format] ?? format;
}
