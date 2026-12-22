import type { ComponentProps } from 'react';
import { App } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HttpError } from '@/services/http/errors';
import { generateUUID } from '@/utils/uuid';
import type * as UuidModule from '@/utils/uuid';
import type { UploadWorkspace } from '@/components/upload-workspace';
import { ExperimentUploadPage } from './ExperimentUploadPage';

const api = vi.hoisted(() => ({
  categories: vi.fn(), history: vi.fn(), stage: vi.fn(), templates: vi.fn(),
  create: vi.fn(), syncStatus: vi.fn(),
  importFile: vi.fn(), createConversion: vi.fn(), startConversions: vi.fn(),
}));
vi.mock('@/services/experiments/experiment-api', () => ({
  listCategories: api.categories, listExperimentUploadHistory: api.history, stageExperimentFile: api.stage,
  importExperimentFile: api.importFile,
  EXCEL_UPLOAD_LIMIT: 512 * 1024 * 1024,
  EXPERIMENT_UPLOAD_LIMIT: 200 * 1024 * 1024,
  isExperimentExcel: (name: string) => /\.xlsx?$/i.test(name),
}));
vi.mock('@/services/data/data-api', () => ({ dataApi: {
  listTemplates: api.templates,
  createExperimentJob: api.create, experimentSyncStatus: api.syncStatus,
  createConversion: api.createConversion, startConversions: api.startConversions,
} }));
vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (select: (state: { user: { userId: string; permissions: string[] } }) => unknown) =>
    select({ user: { userId: 'current-user', permissions: ['eln.upload.create', 'ai.use'] } }),
}));
vi.mock('@/utils/uuid', async importOriginal => {
  const original = await importOriginal<typeof UuidModule>();
  return { generateUUID: vi.fn(original.generateUUID) };
});
vi.mock('@/components/project-relations/ProjectRelationPicker', () => ({
  ProjectRelationPicker: ({ onChange }: { onChange: (rows: { projectId: string; stageId?: string; taskId?: string }[]) => void }) => <>
    <button onClick={() => onChange([{ projectId: '' }])}>添加项目关系</button>
    <button onClick={() => onChange([{ projectId: 'p', stageId: 's', taskId: 't' }])}>关联任务</button>
  </>,
}));
vi.mock('@/components/upload-workspace', () => ({
  UploadWorkspace: (props: ComponentProps<typeof UploadWorkspace>) => <div>
    {props.classification}
    <span>导入记录数：{props.rightCount}</span>
    {props.records?.map(record => <div key={record.id}><span>{record.name}</span><span>{record.status?.label}</span>{record.detail}{record.actions}</div>)}
    <button onClick={() => props.onPageChange?.(2, 8)}>第二页</button>
    <input aria-label="搜索文件名" value={props.searchValue} onChange={event => props.onSearchChange?.(event.target.value)} />
    <button onClick={() => props.onFilesChange([{
      uid: 'file', name: '实验.xlsx', originFileObj: Object.assign(new File(['data'], '实验.xlsx'), {
        uid: 'file', lastModifiedDate: new Date(),
      }),
    }])}>选择文件</button>
    <button disabled={props.submitDisabled || props.submitting} onClick={props.onSubmit}>
      {props.submitting ? '上传中' : props.submitLabel}
    </button>
  </div>,
}));

const cryptoApi = globalThis.crypto;
beforeEach(() => {
  vi.clearAllMocks();
  api.categories.mockResolvedValue([{ id: 'category', name: '实验分类' }]);
  api.templates.mockResolvedValue([{ versionId: 'template', format: 'XLSX', experimentImportReady: true }]);
  api.history.mockResolvedValue({ items: [], page: 1, total: 0 });
  api.stage.mockResolvedValue({ fileId: 'staged', originalName: '实验.xlsx', sha256: 'source-hash' });
  api.create.mockResolvedValue({ id: 'job' });
  api.importFile.mockResolvedValue({ id: 'job' });
  api.createConversion.mockResolvedValue({ id: 'conversion' });
  api.startConversions.mockResolvedValue({ tasks: [] });
  api.syncStatus.mockResolvedValue({ plan: null, links: [], preparationStatus: 'RUNNING' });
});
afterEach(() => vi.unstubAllGlobals());

async function prepare(mode = '按模板导入') {
  render(<App><MemoryRouter><ExperimentUploadPage /></MemoryRouter></App>);
  await waitFor(() => expect(screen.getByRole('button', { name: '开始上传' })).toBeEnabled());
  if (mode !== '按模板导入') fireEvent.click(screen.getByRole('radio', { name: mode }));
  fireEvent.click(screen.getByRole('button', { name: '选择文件' }));
}

it('shows delete only for uploads created by the current user without delete permission', async () => {
  const createdAt = new Date().toISOString();
  api.history.mockResolvedValue({ items: [
    { kind: 'FREEFORM', id: 'mine-free', sourceFileName: '我的无模板.xlsx', status: 'COMPLETED', createdAt, createdBy: 'current-user' },
    { kind: 'TEMPLATE', id: 'mine-template', sourceFileName: '我的模板.xlsx', status: 'FAILED', createdAt, createdBy: 'current-user' },
    { kind: 'FREEFORM', id: 'other', sourceFileName: '他人的文件.xlsx', status: 'COMPLETED', createdAt, createdBy: 'other-user' },
  ], page: 1, total: 3 });
  render(<App><MemoryRouter><ExperimentUploadPage /></MemoryRouter></App>);
  await screen.findByText('导入记录数：3');
  expect(screen.getAllByRole('button', { name: /删除/ })).toHaveLength(2);
  expect(within(screen.getByText('他人的文件.xlsx').parentElement!).queryByRole('button', { name: /删除/ })).not.toBeInTheDocument();
});

it.each([
  { action: '添加项目关系', expected: [] },
  { action: '关联任务', expected: [{ projectId: 'p', stageId: 's', taskId: 't' }] },
])('only submits selected project relations after $action', async ({ action, expected }) => {
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: action }));
  fireEvent.click(screen.getByRole('button', { name: '开始上传' }));
  await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ projectRelations: expected })));
});

it('ignores an empty project row for content-only uploads', async () => {
  await prepare('无模板导入');
  fireEvent.click(screen.getByRole('button', { name: '添加项目关系' }));
  fireEvent.click(screen.getByRole('button', { name: '开始上传' }));
  await waitFor(() => expect(api.importFile).toHaveBeenCalledWith(expect.objectContaining({ projectId: undefined })));
});

it('submits experimental files on LAN HTTP without crypto.randomUUID', async () => {
  vi.stubGlobal('crypto', { getRandomValues: cryptoApi.getRandomValues.bind(cryptoApi) });
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: '开始上传' }));
  await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
    sourceFileId: 'staged', templateVersionId: 'template', targetExperimentCategoryId: undefined,
    duplicateOverride: false,
  })));
  await waitFor(() => expect(screen.getByRole('button', { name: '开始上传' })).toBeEnabled());
});

it.each([
  { mode: '按模板导入', create: api.create, submit: '开始上传' },
  { mode: '无模板导入', create: api.importFile, submit: '开始上传' },
  { mode: '专家转换', create: api.createConversion, submit: '上传并交给专家转换' },
])('requires explicit confirmation to import a duplicate in $mode', async ({ mode, create, submit }) => {
  create.mockRejectedValueOnce(new HttpError('相同内容的实验文件已上传', 'DUPLICATE_EXPERIMENT_SOURCE', 409));
  await prepare(mode);
  fireEvent.click(screen.getByRole('button', { name: submit }));

  const dialog = await screen.findByRole('dialog', { name: '“实验.xlsx”的内容与已上传文件相同' });
  expect(create).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ duplicateOverride: false }));
  expect(api.startConversions).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: '继续上传' }));

  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  const original = create.mock.calls[0]?.[0];
  expect(create).toHaveBeenNthCalledWith(2, { ...original, duplicateOverride: true });
  expect(api.stage).toHaveBeenCalledOnce();
  if (mode === '专家转换') {
    await waitFor(() => expect(api.startConversions).toHaveBeenCalledWith(original.batchId, false));
  }
});

it('skips a duplicate without creating a task or starting a conversion', async () => {
  api.createConversion.mockRejectedValueOnce(new HttpError('相同内容的实验文件已上传', 'DUPLICATE_EXPERIMENT_SOURCE', 409));
  await prepare('专家转换');
  fireEvent.click(screen.getByRole('button', { name: '上传并交给专家转换' }));
  fireEvent.click(await screen.findByRole('button', { name: '跳过此文件' }));

  expect(await screen.findByText('0 个原件已保存，1 个重复文件已跳过')).toBeInTheDocument();
  expect(api.createConversion).toHaveBeenCalledOnce();
  expect(api.startConversions).not.toHaveBeenCalled();
});

it('reports initialization errors and releases the upload button for retry', async () => {
  vi.mocked(generateUUID).mockImplementationOnce(() => { throw new Error('无法创建请求编号'); });
  await prepare();
  fireEvent.click(screen.getByRole('button', { name: '开始上传' }));
  expect(await screen.findByText('无法创建请求编号')).toBeInTheDocument();
  expect(api.stage).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '开始上传' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '开始上传' }));
  await waitFor(() => expect(api.create).toHaveBeenCalledOnce());
});

it('requests a single page even with 824 records and searches across the full history', async () => {
  const createdAt = new Date().toISOString();
  api.history.mockImplementation(async ({ page, keyword }) => {
    const sourceFileName = keyword ? '归档命中.xlsx' : `第${page}页.xlsx`;
    return { items: [{ kind: 'FREEFORM', id: sourceFileName, sourceFileName, status: 'COMPLETED', createdAt }],
      page, total: keyword ? 1 : 824 };
  });
  render(<App><MemoryRouter><ExperimentUploadPage /></MemoryRouter></App>);
  expect(await screen.findByText('导入记录数：824')).toBeInTheDocument();
  expect(api.history).toHaveBeenCalledExactlyOnceWith({ page: 1, size: 8, status: 'ALL', keyword: '' }, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('button', { name: '第二页' }));
  expect(await screen.findByText('第2页.xlsx')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: '搜索文件名' }), { target: { value: '归档命中' } });
  expect(await screen.findByText('归档命中.xlsx')).toBeInTheDocument();
  expect(api.history).toHaveBeenLastCalledWith({ page: 1, size: 8, status: 'ALL', keyword: '归档命中' }, expect.any(AbortSignal));
  expect(api.history).toHaveBeenCalledTimes(3);
});

it('keeps completed imports visible while their assembly plan is still preparing', async () => {
  api.history.mockResolvedValue({ items: [{ kind: 'TEMPLATE', id: 'preparing', sourceFileName: 'UA-3160B.xlsx', status: 'COMPLETED', createdAt: new Date().toISOString() }], page: 1, total: 1 });
  render(<App><MemoryRouter><ExperimentUploadPage /></MemoryRouter></App>);
  await waitFor(() => expect(api.syncStatus).toHaveBeenCalledWith('preparing', 'summary'));
  expect(await screen.findByText('导入记录数：1')).toBeInTheDocument();
  expect(screen.queryByText(/实验草稿生成中|尚未生成实验草稿|正在读取实验状态/)).not.toBeInTheDocument();
});

it('shows completed imports without image or experiment lifecycle notices', async () => {
  const createdAt = new Date().toISOString();
  const experiment = { experimentId: 'experiment', experimentNo: 'EXP-1', status: 'COMPLETED' };
  const completedJob = { status: 'COMPLETED', importPurpose: 'EXPERIMENT_DRAFT', createdAt };
  api.history.mockResolvedValue({ items: [
    { kind: 'FREEFORM', id: 'free', sourceFileName: '无模板.xlsx', status: 'COMPLETED', createdAt, experimentId: experiment.experimentId, experiment, missingImageSheets: ['表面测试'] },
    { ...completedJob, kind: 'TEMPLATE', id: 'template', sourceFileName: '模板.xlsx', missingImageSheets: ['耐候测试'] },
    { kind: 'CONVERSION', id: 'conversion', importJobId: 'converted', sourceFileName: '原始.xlsx', createdAt, linkedStatus: 'COMPLETED' },
  ], page: 1, total: 3 });
  api.syncStatus.mockResolvedValue({
    plan: null, links: [{ experimentId: experiment.experimentId, status: 'SYNCED' }], experiments: [experiment],
  });

  render(<App><MemoryRouter><ExperimentUploadPage /></MemoryRouter></App>);

  expect(await screen.findByText('导入已核对')).toBeInTheDocument();
  expect(screen.getAllByText('导入完成')).toHaveLength(2);
  await waitFor(() => {
    expect(api.syncStatus).toHaveBeenCalledExactlyOnceWith('template', 'summary');
    expect(screen.queryByText('正在读取实验状态')).not.toBeInTheDocument();
  });
  expect(screen.queryByText('实验：已发布')).not.toBeInTheDocument();
  expect(screen.queryByText('实验状态暂不可用')).not.toBeInTheDocument();
  expect(screen.queryByText(/部分图片缺失|缺失 1 张|表面测试|耐候测试/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '浏览工作簿' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /打开实验$/ })).toBeInTheDocument();
});

it('separates pending, accepted, running and failed launches', async () => {
  const createdAt = new Date().toISOString();
  api.history.mockResolvedValue({ items: [
    { kind: 'CONVERSION', id: 'pending', sourceFileName: '待提交.xlsx', status: 'QUEUED', createdAt },
    { kind: 'CONVERSION', id: 'accepted', sourceFileName: '已受理.xlsx', status: 'ACCEPTED', createdAt },
    { kind: 'CONVERSION', id: 'running', sourceFileName: '运行中.xlsx', status: 'RUNNING', createdAt },
    { kind: 'CONVERSION', id: 'failed', sourceFileName: '启动失败.xlsx', status: 'START_FAILED', createdAt, errorMessage: '绑定实验转换专家失败：权限不足' },
  ], page: 1, total: 4 });
  render(<App><MemoryRouter><ExperimentUploadPage /></MemoryRouter></App>);
  for (const label of ['未提交', '专家已受理', '运行中', '启动失败']) {
    expect(await screen.findByText(label)).toBeInTheDocument();
  }
  expect(screen.getByText(/绑定实验转换专家失败：权限不足/)).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: '启动转换' })).toHaveLength(1);
  expect(screen.getByRole('button', { name: '重试启动' })).toBeInTheDocument();
});
