import { forwardRef, useEffect, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ExperimentWorkspacePage } from './ExperimentWorkspacePage';
import type { ExperimentDetail } from '@/services/experiments/experiment-api';
import { useAppStore } from '@/stores/app-store';
import type { WorkbookTemplateInstance } from '@/features/template-workspace/workbook-instance';

const api = vi.hoisted(() => ({ getExperiment: vi.fn(), listVersions: vi.fn(), getExperimentTemplateDataReview: vi.fn(),
  confirmExperimentTemplateData: vi.fn(), saveExperiment: vi.fn(), actExperiment: vi.fn(), getExperimentPresentation: vi.fn(),
  getExperimentImportLink: vi.fn(), listExperimentImports: vi.fn(), retryExperimentImport: vi.fn(), getExperimentImport: vi.fn(),
  listExperimentAnnotations: vi.fn(), createExperimentAnnotation: vi.fn(), updateExperimentAnnotation: vi.fn(),
  deleteExperimentAnnotation: vi.fn(), setExperimentAnnotationHandled: vi.fn() }));
const editor = vi.hoisted(() => ({ revision: 0, mounts: 0, focusBinding: vi.fn(), focusCell: vi.fn() }));
const permissions = vi.hoisted(() => new Set<string>());
vi.mock('@/services/experiments/experiment-api', async importOriginal => ({ ...await importOriginal<object>(), ...api }));
vi.mock('@/components/auth/usePermission', () => ({ usePermission: (code: string) => permissions.has(code) }));
vi.mock('@/components/auth/Can', () => ({ Can: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/features/template-workspace/preload-editor', () => ({ preloadWorkspaceEditor: () => {} }));
vi.mock('@/components/workspace-review/ReviewHistoryButton', () => ({ ReviewHistoryButton: () => null }));
vi.mock('@/features/template-workspace/InstanceFieldEditor', () => ({ InstanceFieldEditor: () => null }));
vi.mock('@/features/data-workbench/field-presentation', () => ({ presentWorkbookFields: (value: unknown) => value }));
vi.mock('@/features/experiment-workspace/template-workbench', () => ({ experimentTemplateWorkbook: () => ({ fields: [], records: [], regions: [] }) }));
vi.mock('@/features/data-workbench/DataWorkbench', () => ({ DataWorkbenchShell: (props: {
  title: string; rootRef: Ref<HTMLElement>; meta: ReactNode; actions: ReactNode; navigation: ReactNode; canvas: ReactNode; panel: ReactNode; content: ReactNode;
  children?: ReactNode; notice?: ReactNode;
}) => <main ref={props.rootRef}><h1>{props.title}</h1>{props.meta}{props.actions}{props.navigation}{props.notice}{props.canvas}{props.panel}{props.content}{props.children}</main> }));
vi.mock('./ExperimentTemplateDataPanel', () => ({ ExperimentTemplateDataPanel: ({ onConfirm, busy, editable, fieldTab }: {
  onConfirm: () => void; busy: boolean; editable: boolean; fieldTab?: { active: string };
}) => <aside aria-label="字段管理" data-tab={fieldTab?.active}>
  <button disabled={busy || !editable} onClick={onConfirm}>完成数据核对</button>
</aside> }));
vi.mock('@/features/template-workspace/editor-runtime', () => ({ SheetsEditor: forwardRef(function Editor({ snapshot, onDirty }: { snapshot: Record<string, unknown>; onDirty: () => void }, ref) {
  useEffect(() => { editor.mounts++; }, [snapshot]);
  useImperativeHandle(ref, () => ({ getSnapshot: () => snapshot, getContentRevision: () => editor.revision,
    getSelection: () => ({ sheetId: 's', sheetName: '实验', address: 'B2' }), focusBinding: editor.focusBinding,
    focusCell: editor.focusCell, flushChanges: () => {} }), [snapshot]);
  return <button onClick={() => { editor.revision++; onDirty(); }}>修改数据</button>;
}), DocsEditor: () => null }));

function detail(status = 'DRAFT', revision = 1): ExperimentDetail {
  const instance = { version: 2, model: { modelVersion: 1, fields: [], groups: [], blocks: [], semanticAnnotations: [] }, mapping: [], records: [], items: [], issues: [] };
  return { summary: { id: 'one', title: '实验一', experimentNo: 'EXP-1', sourceType: 'EXCEL_IMPORT', status, revision }, currentVersionId: 'current',
    editModel: { documentFormat: 'excel', sourceImportJobId: 'import', importDataReview: { confirmed: true, confirmedRevision: revision },
      documentSnapshot: { sheets: { s: { id: 's', name: '实验', custom: { labTemplate: { version: 1, fields: {} }, templateInstance: instance }, cellData: {} } } } },
  } as unknown as ExperimentDetail;
}
function mount(search = '') { render(<App><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[`/experiments/one${search}`]}><ExperimentWorkspacePage experimentId="one" /></MemoryRouter></App>); }
beforeEach(() => {
  vi.clearAllMocks(); editor.revision = 0; editor.mounts = 0;
  permissions.clear(); permissions.add('eln.view.update'); permissions.add('eln.view.approve');
  vi.mocked(window.matchMedia).mockImplementation(query => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
  api.getExperiment.mockResolvedValue(detail()); api.listVersions.mockResolvedValue([]);
  api.getExperimentPresentation.mockReturnValue(new Promise(() => {}));
  api.listExperimentAnnotations.mockResolvedValue([]);
  api.confirmExperimentTemplateData.mockResolvedValue(detail('DRAFT', 2));
  api.saveExperiment.mockResolvedValue(detail('DRAFT', 2));
});

it('lets a reviewer without edit permission save changes during review', async () => {
  permissions.delete('eln.view.update');
  api.getExperiment.mockResolvedValue(detail('PENDING_REVIEW'));
  api.saveExperiment.mockResolvedValue(detail('PENDING_REVIEW', 2));
  api.actExperiment.mockResolvedValue(detail('APPROVED', 3));

  mount();
  fireEvent.click(await screen.findByRole('button', { name: '修改数据' }));
  fireEvent.click(screen.getByRole('button', { name: /保存草稿/ }));

  await waitFor(() => expect(api.saveExperiment).toHaveBeenCalledWith('one', expect.objectContaining({ revision: 1 }), true));
  fireEvent.click(screen.getByRole('button', { name: '审核通过' }));
  await waitFor(() => expect(api.actExperiment).toHaveBeenCalledWith('one', 'approve', 2));
});

it('adds a located annotation without saving the experiment draft', async () => {
  api.getExperiment.mockResolvedValue(detail('PENDING_REVIEW'));
  api.createExperimentAnnotation.mockImplementation((_id, anchor, note) => Promise.resolve({
    id: 'annotation-1', versionId: 'current', anchor, note, handled: false, revision: 0, authorName: '审核人',
    createdAt: new Date().toISOString(),
  }));

  mount();
  fireEvent.click(await screen.findByRole('button', { name: /标注/ }));
  fireEvent.change(await screen.findByRole('textbox', { name: '标注内容' }), { target: { value: '请核对该数值' } });
  fireEvent.click(screen.getByRole('button', { name: /添加标注/ }));

  await waitFor(() => expect(api.createExperimentAnnotation).toHaveBeenCalledWith('one',
    { type: 'SHEET', sheetId: 's', sheetName: '实验', address: 'B2' }, '请核对该数值'));
  expect(api.saveExperiment).not.toHaveBeenCalled();
  expect(await screen.findByText('请核对该数值')).toBeInTheDocument();
});

it('opens the authoritative embedded workbook without loading history or the same review structure again', async () => {
  mount(); await screen.findByRole('button', { name: /保存草稿/ });
  expect(api.listVersions).not.toHaveBeenCalled(); expect(api.getExperimentTemplateDataReview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: '版本记录' }));
  await waitFor(() => expect(api.listVersions).toHaveBeenCalledTimes(1));
});

it('puts pending field confirmation above the workbook and opens field properties to edit', async () => {
  const source = detail();
  const snapshot = source.editModel.documentSnapshot as {
    sheets: { s: { custom: { templateInstance: WorkbookTemplateInstance } } };
  };
  const instance = snapshot.sheets.s.custom.templateInstance;
  const locator = { sheetId: 's', sheetName: '实验', labelRange: 'B2', valueRange: 'C2' };
  instance.model.fields.push({
    id: 'field-1', bindingId: 'binding-1', name: '新增指标', valueType: 'number',
    groupId: 'test', kind: 'SCALAR', required: false,
    fieldOrigin: 'INSTANCE_LOCAL', reviewStatus: 'NEEDS_CONFIRMATION', locator,
  });
  instance.mapping.push({
    bindingId: 'binding-1', dataPath: '/fields/metric', locator,
    role: 'FIELD', locatorType: 'CELL_RANGE', syncDirection: 'TWO_WAY', primaryBinding: true, bindingStatus: 'VALID',
  });
  api.getExperiment.mockResolvedValue(source);
  useAppStore.setState({ fieldPanelCollapsed: true });

  mount();
  const review = await screen.findByRole('region', { name: '待确认字段定义' });
  const edit = screen.getByRole('tab', { name: '编辑' });
  const canvas = screen.getByRole('button', { name: '修改数据' });
  const panel = screen.getByRole('complementary', { name: '字段管理' });
  expect(edit.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(review.compareDocumentPosition(canvas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(panel).not.toContainElement(review);

  fireEvent.click(screen.getByRole('button', { name: /^修改$/ }));
  expect(panel).toHaveAttribute('data-tab', 'properties');
  expect(editor.focusBinding).toHaveBeenCalledWith(expect.objectContaining({ bindingId: 'binding-1' }));
  expect(useAppStore.getState().fieldPanelCollapsed).toBe(false);
});

it('locates individual readings in the compact preview', async () => {
  const source = detail('COMPLETED');
  (source.editModel as Record<string, unknown>).testResults = [
    { itemId: 'one', testItem: '膜厚', rawValue: '10-9μm', parseStatus: 'CONFLICT',
      sourceRefs: [{ sheetId: 's', cellRange: 'E36' }] },
    { itemId: 'two', testItem: '膜厚', rawValue: '9mm-10μm', parseStatus: 'CONFLICT',
      sourceRefs: [{ sheetId: 's', cellRange: 'F36' }] },
  ];
  api.getExperiment.mockResolvedValue(source);
  api.getExperimentPresentation.mockResolvedValue({
    revision: 1,
    snapshot: source.editModel.documentSnapshot,
    locationMap: { rows: { 35: 33 }, columns: { 4: 3, 5: 4 } },
  });

  mount();
  const review = within(await screen.findByRole('region', { name: '待核对数据' }));
  fireEvent.click(review.getByRole('button', { name: 'D34' }));
  fireEvent.click(review.getByRole('button', { name: 'E34' }));
  expect(editor.focusCell.mock.calls).toEqual([['s', 'D34'], ['s', 'E34']]);
});

it('restarts recognition using only the current experiment and its linked import', async () => {
  const source = detail();
  source.editModel = {
    documentFormat: 'excel',
    recognizedFields: [],
    documentSnapshot: { sheets: { s: { id: 's', name: '实验', cellData: {} } } },
  };
  api.getExperiment.mockResolvedValue(source);
  api.getExperimentImportLink.mockResolvedValue({ jobId: 'legacy-import' });
  api.retryExperimentImport.mockResolvedValue({ jobId: 'legacy-import', status: 'PARSING' });
  api.getExperimentImport.mockResolvedValue({ status: 'COMPLETED', progress: 100 });

  mount();
  fireEvent.click(await screen.findByRole('button', { name: /重新识别/ }));

  await waitFor(() => expect(api.getExperiment).toHaveBeenCalledTimes(2), { timeout: 3000 });
  expect(api.getExperimentImportLink).toHaveBeenCalledExactlyOnceWith('one');
  expect(api.retryExperimentImport).toHaveBeenCalledExactlyOnceWith('legacy-import');
  expect(api.getExperimentImport).toHaveBeenCalledExactlyOnceWith('legacy-import');
  expect(api.listExperimentImports).not.toHaveBeenCalled();
});

it('skips an unchanged draft save and confirms the already saved revision directly', async () => {
  mount(); fireEvent.click(await screen.findByRole('button', { name: /保存草稿/ }));
  await act(async () => { await Promise.resolve(); });
  expect(api.saveExperiment).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '完成数据核对' }));
  await waitFor(() => expect(api.confirmExperimentTemplateData).toHaveBeenCalledWith('one', 1));
  expect(api.saveExperiment).not.toHaveBeenCalled();
  expect(editor.mounts).toBe(1);
});

it('opens a published workbook read-only and offers a revision draft', async () => {
  const source = detail('COMPLETED');
  api.getExperiment.mockResolvedValue(source);
  api.getExperimentPresentation.mockResolvedValue({ revision: 1, snapshot: source.editModel.documentSnapshot, locationMap: {} });
  mount();
  await screen.findByRole('button', { name: '创建修订' });
  expect(screen.getByRole('tab', { name: '编辑' })).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('button', { name: /保存草稿/ })).toBeDisabled();
  expect(editor.mounts).toBe(1);
  expect(api.saveExperiment).not.toHaveBeenCalled();
});

it('uses workflow responses through submit, approve and publish while projection loads independently', async () => {
  api.actExperiment.mockImplementation((_id: string, action: string, revision: number) =>
    Promise.resolve(detail(action === 'submit-review' ? 'PENDING_REVIEW' : action === 'approve' ? 'APPROVED' : 'COMPLETED', revision + 1)));
  const workflowButton = async (name: string | RegExp) => {
    const button = (await screen.findByText(name, { selector: 'button, button span' })).closest('button');
    if (!button) throw new Error('未找到流程按钮 ' + String(name));
    expect(button).toBeVisible();
    expect(button).toHaveAccessibleName(name);
    return button;
  };
  mount();
  for (const name of ['提交审核', '审核通过', /^发\s*布$/]) {
    const button = await workflowButton(name);
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
  }
  await workflowButton('创建修订');
  expect(api.actExperiment.mock.calls.map(args => args.slice(1))).toEqual([['submit-review', 1], ['approve', 2], ['publish', 3]]);
  expect(api.getExperiment).toHaveBeenCalledTimes(1); expect(api.listVersions).not.toHaveBeenCalled();
  expect(api.getExperimentTemplateDataReview).not.toHaveBeenCalled(); expect(editor.mounts).toBe(1);
  expect(screen.getByText('数据：已核对')).toBeInTheDocument();
});

it('persists a real edit before confirmation and uses its acknowledged revision', async () => {
  mount(); fireEvent.click(await screen.findByRole('button', { name: '修改数据' }));
  fireEvent.click(screen.getByRole('button', { name: '完成数据核对' }));
  await waitFor(() => expect(api.confirmExperimentTemplateData).toHaveBeenCalledWith('one', 2));
  expect(api.saveExperiment).toHaveBeenCalledTimes(1);
});

it('validates an explicitly requested historical version before opening it', async () => {
  mount('?version_id=not-visible');
  await screen.findByText('引用的实验版本已不可用，请重新核对来源。');
  expect(api.listVersions).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: '修改数据' })).not.toBeInTheDocument();
});
