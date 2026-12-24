import { SheetsEditor, DocsEditor } from '@/features/template-workspace/editor-runtime';
import { WorkspaceFrame, WorkspaceMaximizeButton } from '@/components/workspace/WorkspaceFrame';
import {
  DownloadOutlined,
  EyeOutlined,
  FileOutlined,
  HistoryOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Drawer,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import { SaveStateBadge, type SaveState } from '@/components/SaveStateBadge';
import { usePermission } from '@/components/auth/usePermission';
import { WorkspaceReviewActions } from '@/components/workspace-review/WorkspaceReviewActions';
import type { WorkspaceReviewState } from '@/services/reviews/workspace-review-api';
import { VersionHistoryPanel } from '@/components/version-history/VersionHistoryPanel';
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { downloadBlob, fetchFileBlob } from '@/services/files';
import { PdfCanvasPreview } from '@/components/file-preview/PdfCanvasPreview';
import type { EditorHandle } from '@/features/template-workspace/types';
import {
  qualityApi,
  type QualityRecord,
  type QualityRecordVersion,
  type QualityType,
} from '@/services/quality/quality-api';
import './quality-pages.css';

type ViewMode = 'preview' | 'edit' | 'versions';
const wordDocumentTypes = new Set(['coa', 'defect', 'manual', 'msds', 'label']);
const textValue = (value: unknown) =>
  typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);


async function parseExcelSnapshot(blob: Blob, fileName: string): Promise<Record<string, unknown>> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(await blob.arrayBuffer(), { type: 'array', cellDates: false });
  const sheets: Record<string, Record<string, unknown>> = {};
  const sheetOrder: string[] = [];
  workbook.SheetNames.forEach((name, index) => {
    const source = workbook.Sheets[name];
    if (!source) return;
    const range = XLSX.utils.decode_range(source['!ref'] || 'A1');
    const id = `quality-sheet-${index + 1}`;
    const cellData: Record<string, Record<string, { v: string }>> = {};
    for (let row = range.s.r; row <= range.e.r; row += 1) {
      for (let column = range.s.c; column <= range.e.c; column += 1) {
        const cell = source[XLSX.utils.encode_cell({ r: row, c: column })] as
          { v?: unknown; w?: unknown } | undefined;
        if (!cell || cell.v === undefined || cell.v === null) continue;
        const rowData = (cellData[String(row)] ??= {});
        rowData[String(column)] = { v: textValue(cell.w ?? cell.v) };
      }
    }
    sheets[id] = {
      id,
      name,
      rowCount: Math.max(range.e.r + 1, 200),
      columnCount: Math.max(range.e.c + 1, 20),
      cellData,
    };
    sheetOrder.push(id);
  });
  return {
    id: `quality-${Date.now()}`,
    snapshotFormatVersion: 3,
    name: fileName,
    sheetOrder,
    sheets,
    styles: {},
  };
}

function setWorkbookCell(
  cellData: Record<string, Record<string, { v: unknown }>>,
  row: number,
  column: number,
  value: unknown,
) {
  const rowData = (cellData[String(row)] ??= {});
  rowData[String(column)] = { v: value ?? '' };
}

function buildQualityWorkbookSnapshot(
  record: QualityRecord,
  type: QualityType,
): Record<string, unknown> {
  const cellData: Record<string, Record<string, { v: unknown }>> = {};
  setWorkbookCell(cellData, 0, 0, '字段');
  setWorkbookCell(cellData, 0, 1, '内容');
  type.fields.forEach((field, index) => {
    setWorkbookCell(cellData, index + 1, 0, field.label);
    setWorkbookCell(cellData, index + 1, 1, record.data[field.key] ?? '');
  });
  const sheetId = 'quality-record';
  return {
    id: `quality-${record.id}`,
    snapshotFormatVersion: 3,
    name: record.categoryName || type.name,
    sheetOrder: [sheetId],
    sheets: {
      [sheetId]: {
        id: sheetId,
        name: type.name,
        rowCount: Math.max(200, type.fields.length + 2),
        columnCount: 8,
        cellData,
      },
    },
    styles: {},
  };
}

function parseQualityWorkbookData(
  snapshot: Record<string, unknown>,
  type: QualityType,
  current: Record<string, unknown>,
): Record<string, unknown> {
  const sheets = snapshot.sheets as Record<string, Record<string, unknown>> | undefined;
  const next = { ...current };
  const normalize = (value: unknown) => textValue(value).trim().toLowerCase()
    .replace(/[\s:_\-（）()[\]]/g, '').replace(/\//g, '');
  const orderedIds = Array.isArray(snapshot.sheetOrder)
    ? (snapshot.sheetOrder as unknown[]).map(String)
    : Object.keys(sheets ?? {});
  const orderedSheets = orderedIds.map((id) => sheets?.[id]).filter(Boolean) as Record<string, unknown>[];
  // Generated quality templates use a vertical label/value layout.
  const generated = sheets?.['quality-record'];
  if (generated) {
    const cellData = (generated.cellData as Record<string, Record<string, { v?: unknown }>>) ?? {};
    type.fields.forEach((field, index) => {
      const value = cellData[String(index + 1)]?.['1']?.v;
      if (value !== undefined) next[field.key] = textValue(value);
    });
  }
  // Uploaded workbooks keep their original sheet ids and layout. Resolve
  // field labels against both a horizontal header row and label/value pairs so
  // editing an imported workbook also updates the structured record fields.
  for (const field of type.fields) {
    const labels = new Set([normalize(field.label), normalize(field.key)]);
    let resolved: string | undefined;
    for (const sheet of orderedSheets) {
      const rows = (sheet.cellData as Record<string, Record<string, { v?: unknown }>>) ?? {};
      const rowEntries = Object.entries(rows).sort(([left], [right]) => Number(left) - Number(right));
      for (let rowIndex = 0; rowIndex < rowEntries.length; rowIndex += 1) {
        const rowEntry = rowEntries[rowIndex];
        if (!rowEntry) continue;
        const row = rowEntry[1];
        const cells = Object.entries(row).sort(([left], [right]) => Number(left) - Number(right));
        for (let index = 0; index < cells.length; index += 1) {
          const cellEntry = cells[index];
          if (!cellEntry) continue;
          const [column, cell] = cellEntry;
          if (!labels.has(normalize(cell?.v))) continue;
          const right = cells[index + 1]?.[1]?.v;
          if (right !== undefined && textValue(right).trim()) {
            resolved = textValue(right).trim();
            break;
          }
          const below = rowEntries[rowIndex + 1]?.[1]?.[column]?.v;
          if (below !== undefined && textValue(below).trim()) resolved = textValue(below).trim();
          if (resolved) break;
        }
        if (resolved) break;
      }
      if (resolved) break;
    }
    if (resolved) next[field.key] = resolved;
  }
  return next;
}

export function QualityRecordWorkspacePage() {
  const canUpdate = usePermission('quality.view.update');
  const canExport = usePermission('quality.view.export');
  const canDownload = usePermission('quality.view.download');
  const canPublish = usePermission('quality.view.publish');
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [types, setTypes] = useState<QualityType[]>([]);
  const [record, setRecord] = useState<QualityRecord>();
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [versions, setVersions] = useState<QualityRecordVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<QualityRecordVersion>();
  const [view, setView] = useState<ViewMode>(canUpdate ? 'edit' : 'preview');
  const [versionDrawerOpen, setVersionDrawerOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [reviewStatus, setReviewStatus] = useState<WorkspaceReviewState['status']>();
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [revising, setRevising] = useState(false);
  const [downloadingSource, setDownloadingSource] = useState(false);
  const [error, setError] = useState<string>();
  const [workbook, setWorkbook] = useState<Record<string, unknown>>();
  const loadedRecordId = useRef<string>();
  const editorRef = useRef<EditorHandle>(null);
  const [msg, holder] = message.useMessage();
  const [modal, modalHolder] = Modal.useModal();
  const isDesktop = useDesktopEditing();

  const load = useCallback(async () => {
    try {
      const [detail, history, definitions] = await Promise.all([
        qualityApi.record(id),
        qualityApi.versions(id),
        qualityApi.types(),
      ]);
      setRecord(detail);
      if (detail.workflowStatus === 'PUBLISHED' || (loadedRecordId.current !== detail.id
        && /\.pdf$/i.test(detail.sourceFileName || ''))) setView('preview');
      loadedRecordId.current = detail.id;
      setDraft({ ...detail.data });
      const pdfSource = /\.pdf$/i.test(detail.sourceFileName || '');
      let initialWorkbook = !pdfSource && detail.workbookSnapshot && Object.keys(detail.workbookSnapshot).length
        ? detail.workbookSnapshot
        : undefined;
      if (wordDocumentTypes.has(detail.businessType) && detail.sourceFileId
        && /\.docx$/i.test(detail.sourceFileName || '')
        && initialWorkbook?.editorMode !== 'UNIVER_DOCS') {
        initialWorkbook = await qualityApi.documentSnapshot(detail.id);
      }
      let sourceWorkbook: Record<string, unknown> | undefined;
      // XLSX uploads are parsed server-side into a Univer snapshot that keeps
      // sheets, merged cells, dimensions and styles. Only fall back to the
      // lightweight browser parser when an older record has no stored snapshot.
      if (detail.sourceFileId && !initialWorkbook && /\.(xls|xlsx)$/i.test(detail.sourceFileName || '')) {
        try {
          sourceWorkbook = await parseExcelSnapshot(
            await fetchFileBlob(detail.sourceFileId),
            detail.sourceFileName || detail.businessNo,
          );
          initialWorkbook ??= sourceWorkbook;
        } catch {
          /* structured fallback remains available */
        }
      }
      if (!initialWorkbook && !sourceWorkbook && !wordDocumentTypes.has(detail.businessType) && !pdfSource) {
        initialWorkbook = buildQualityWorkbookSnapshot(
          detail,
          definitions.find((item) => item.id === detail.businessType) ?? {
            id: detail.businessType,
            name: detail.categoryName,
            prefix: '',
            fields: [],
          },
        );
      }
      setWorkbook(initialWorkbook);
      setVersions(history);
      setTypes(definitions);
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : '品管数据加载失败');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!canUpdate) setView('preview');
  }, [canUpdate]);

  const exportRecord = async () => {
    if (!record) return;
    try {
      const blob = await qualityApi.exportRecord(record.id);
      const fileName = record.businessNo.toLowerCase().endsWith('.xlsx')
        ? record.businessNo
        : `${record.businessNo}.xlsx`;
      downloadBlob(blob, fileName);
      msg.success('品管数据已导出');
    } catch (reason) {
      msg.error(reason instanceof Error ? reason.message : '品管数据导出失败');
    }
  };

  const downloadSource = async () => {
    if (!record?.sourceFileId) return;
    setDownloadingSource(true);
    try {
      const blob = await fetchFileBlob(record.sourceFileId);
      downloadBlob(blob, record.sourceFileName || record.displayName || record.businessNo || '品管原文');
      msg.success('原文已下载');
    } catch (reason) {
      msg.error(reason instanceof Error ? reason.message : '原文下载失败');
    } finally {
      setDownloadingSource(false);
    }
  };

  const type = useMemo(
    () => types.find((item) => item.id === record?.businessType),
    [types, record?.businessType],
  );
  const fields = type?.fields ?? [];
  const update = (key: string, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setDirty(true);
  };
  const save = async (): Promise<false | {lockVersion: number}> => {
    if (!record || !type) return false;
    setSaving(true);
    try {
      const currentWorkbook = workbook ? editorRef.current?.getSnapshot() || workbook : undefined;
      const nextDraft = currentWorkbook && !wordDocumentTypes.has(record.businessType)
        ? parseQualityWorkbookData(currentWorkbook, type, draft)
        : draft;
      for (const field of fields) {
        const value = textValue(nextDraft[field.key]).trim();
        if (field.kind === 'number' && value && Number(value) < 0) {
          msg.warning(`${field.label}不能为负数`);
          setSaving(false);
          return false;
        }
      }
      if (record.businessType === 'defect' && textValue(nextDraft.status) === '已关闭') {
        if (!textValue(nextDraft.cause).trim()) {
          msg.warning('关闭不良单前必须填写原因分析');
          setSaving(false);
          return false;
        }
        if (!textValue(nextDraft.correctiveAction).trim()) {
          msg.warning('关闭不良单前必须填写纠正措施');
          setSaving(false);
          return false;
        }
      }
      const businessNo = textValue(
        nextDraft[type.fields.find((field) => field.key.endsWith('No'))?.key ?? ''] ??
          record.businessNo,
      );
      await qualityApi.saveBatch({
        type: record.businessType,
        categoryId: record.categoryId,
        records: [
          {
            id: record.id,
            businessNo,
            data: nextDraft,
            workbookSnapshot: currentWorkbook,
            lockVersion: record.lockVersion,
          },
        ],
        deletes: [],
      });
      msg.success('品管数据草稿已保存');
      setDirty(false);
      await load();
      return { lockVersion: record.lockVersion + 1 };
    } catch (e) {
      msg.error(e instanceof Error ? e.message : '保存失败');
      return false;
    } finally {
      setSaving(false);
    }
  };
  const publish = async () => {
    if (!record || selectedVersion) return;
    if (record.workflowStatus === 'PUBLISHED' || reviewStatus !== 'APPROVED') return;
    if (dirty) {
      msg.warning('当前内容尚未保存，请先保存草稿后再发布');
      return;
    }
    setPublishing(true);
    try {
      await qualityApi.publishRecord(record.id, record.lockVersion);
      msg.success('品管数据已发布，并生成新版本');
      await load();
    } catch (e) {
      msg.error(e instanceof Error ? e.message : '发布失败');
    } finally {
      setPublishing(false);
    }
  };
  const revise = () => {
    if (!record || record.workflowStatus !== 'PUBLISHED') return;
    void modal.confirm({
      title: '创建修订版本？',
      content: '已发布版本将保留，新草稿需要重新提交审核后才能发布。',
      onOk: async () => {
        setRevising(true);
        try {
          await qualityApi.createRevision(record.id, record.lockVersion);
          setReviewStatus(undefined);
          await load();
          setView(/\.pdf$/i.test(record.sourceFileName || '') ? 'preview' : canUpdate && isDesktop ? 'edit' : 'preview');
          msg.success('修订草稿已创建');
        } catch (e) {
          msg.error(e instanceof Error ? e.message : '创建修订失败');
        } finally {
          setRevising(false);
        }
      },
    });
  };
  const switchView = (next: ViewMode) => {
    if (next === 'edit' && (!canUpdate || !isDesktop || record?.workflowStatus === 'PUBLISHED'
      || /\.pdf$/i.test(record?.sourceFileName || ''))) return;
    if (next === 'versions' && dirty) {
      msg.warning('当前内容尚未保存，请先保存后再查看版本记录');
      return;
    }
    if (next === 'versions') setVersionDrawerOpen(true);
    else { setSelectedVersion(undefined); setView(next); }
  };

  if (error)
    return (
      <div className="quality-page">
        <Alert type="error" message="品管数据加载失败" description={error} showIcon />
        <Button style={{ marginTop: 16 }} onClick={() => navigate('/quality/view')}>
          返回品管数据
        </Button>
      </div>
    );
  if (!record || !type)
    return (
      <div className="quality-page">
        <Spin tip="正在加载品管数据" />
      </div>
    );
  const displayed = selectedVersion?.data ?? (view === 'preview' ? record.data : draft);
  const displayedWorkbook =
    selectedVersion?.workbookSnapshot ?? (selectedVersion ? undefined : workbook);
  const isWordDocument = wordDocumentTypes.has(record.businessType);
  const isPdfDocument = Boolean(record.sourceFileId && /\.pdf$/i.test(record.sourceFileName || ''));
  const wordSnapshot = isWordDocument && displayedWorkbook?.editorMode === 'UNIVER_DOCS';
  const currentReviewStatus = record.workflowStatus === 'PUBLISHED' ? 'PUBLISHED' : reviewStatus ?? record.workflowStatus;
  const reviewLocked = currentReviewStatus === 'SUBMITTED' || currentReviewStatus === 'APPROVED' || currentReviewStatus === 'PUBLISHED';
  const readonly = view !== 'edit' || Boolean(selectedVersion) || reviewLocked;
  const editable = canUpdate && isDesktop && !readonly && !isPdfDocument;
  const saveState: SaveState = saving ? 'SAVING' : dirty ? 'DIRTY' : 'SAVED';

  return (
    <WorkspaceFrame maximizable editorFullscreen className="workspace-shell template-business-workspace quality-excel-workspace">
      {holder}
      {modalHolder}
      <header className="workspace-header">
        <div className="workspace-identity">
          <span className="workspace-title-block quality-record-title">
            <Typography.Text strong title={record.displayName || record.sourceFileName || record.businessNo}>
              {record.displayName || record.sourceFileName || record.businessNo}
            </Typography.Text>
          </span>
          {versions.length > 0 && <Tag color="blue">V{versions[0]?.versionNo}</Tag>}
          <Tag color={record.workflowStatus === 'PUBLISHED' ? 'green' : reviewStatus === 'APPROVED' ? 'success' : reviewStatus === 'SUBMITTED' ? 'processing' : reviewStatus === 'REJECTED' ? 'error' : 'default'}>
            {record.workflowStatus === 'PUBLISHED' ? '已发布' : reviewStatus === 'APPROVED' ? '审核通过' : reviewStatus === 'SUBMITTED' ? '待审核' : reviewStatus === 'REJECTED' ? '已退回' : '草稿'}
          </Tag>
        </div>
        <Space wrap>
          <SaveStateBadge state={saveState} />
          <div className="template-view-actions" role="group" aria-label="品管数据视图">
            {canUpdate && !isPdfDocument && record.workflowStatus !== 'PUBLISHED' && <Button size="small" type={view === 'edit' ? 'primary' : 'default'} onClick={() => switchView('edit')}>编辑</Button>}
            <Button size="small" type={view === 'preview' ? 'primary' : 'default'} icon={<EyeOutlined />} onClick={() => switchView('preview')}>预览</Button>
            <Button size="small" icon={<HistoryOutlined />} onClick={() => switchView('versions')}>版本记录</Button>
          </div>
          {selectedVersion && (
            <Button onClick={() => setSelectedVersion(undefined)}>
              返回
            </Button>
          )}
          {!selectedVersion && (
            <>
              {canUpdate && !isPdfDocument && <Button
                icon={<SaveOutlined />}
                loading={saving}
                disabled={!editable}
                onClick={() => void save()}
              >
                保存草稿
              </Button>}
              <WorkspaceReviewActions type="QUALITY_RECORD" id={record.id} saved={!dirty && !saving}
                published={record.workflowStatus === 'PUBLISHED'}
                showStatus={false} primaryActions
                refreshKey={record.lockVersion}
                onStatusChange={setReviewStatus}
                afterActions={<>
                  {canPublish && record.workflowStatus !== 'PUBLISHED' && reviewStatus === 'APPROVED' && <Button
                    type="primary"
                    loading={publishing}
                    disabled={(!isPdfDocument && view !== 'edit') || Boolean(selectedVersion) || dirty || saving}
                    onClick={() => void publish()}
                  >发布</Button>}
                  {canUpdate && record.workflowStatus === 'PUBLISHED' && <Button loading={revising} onClick={revise}>创建修订</Button>}
                </>} />
            </>
          )}
          {canExport && !isWordDocument && !isPdfDocument && <Button icon={<DownloadOutlined />} onClick={() => void exportRecord()}>
            导出
          </Button>}
          {canDownload && record.sourceFileId && (
            <Button icon={<FileOutlined />} loading={downloadingSource} onClick={() => void downloadSource()}>
              原文
            </Button>
          )}
          <WorkspaceMaximizeButton mode="editor" targetLabel="内容" />
        </Space>
      </header>
      <Drawer title="版本记录" open={versionDrawerOpen} onClose={() => setVersionDrawerOpen(false)} width="min(600px, 100vw)" className="template-version-history-drawer">
        <VersionHistoryPanel versions={versions} onSelect={(item) => { setSelectedVersion(item); setView('preview'); setVersionDrawerOpen(false); }} getLabel={(item) => item.changeType === 'INITIAL' ? '初始版本' : item.changeType === 'PUBLISH' ? '发布版本' : item.changeType === 'UPLOAD' ? '上传生成' : '编辑保存'} />
      </Drawer>
      <div className="workspace-main-stage">
        <div className="template-workspace-grid quality-single-workspace-grid">
          <main className={`workspace-canvas ${view === 'preview' ? 'is-preview' : ''}`}>
            {view === 'versions' && !selectedVersion ? (
              <VersionHistoryPanel
                versions={versions}
                onSelect={setSelectedVersion}
                getLabel={(item) => item.changeType === 'INITIAL'
                  ? '初始版本'
                  : item.changeType === 'PUBLISH'
                    ? '发布版本'
                    : item.changeType === 'UPLOAD'
                      ? '上传生成'
                      : '编辑保存'}
              />
            ) : (
              <section className="quality-record-editor">
                <div className="quality-record-editor-title">
                  <Space>
                    <Typography.Title level={4} style={{ margin: 0 }}>
                      {selectedVersion
                        ? `版本 V${selectedVersion.versionNo}`
                        : view === 'edit'
                          ? '编辑数据'
                          : isPdfDocument ? 'PDF 预览' : '数据预览'}
                    </Typography.Title>
                  </Space>
                  {selectedVersion && (
                    <Typography.Text type="secondary">
                      {selectedVersion.createdBy} ·{' '}
                      {new Date(selectedVersion.createdAt).toLocaleString()}
                    </Typography.Text>
                  )}
                  {view === 'preview' && !selectedVersion && (
                    <Typography.Text type="secondary">当前为预览状态，不可编辑</Typography.Text>
                  )}
                </div>
                {isPdfDocument ? (
                  <QualityPdfPreview fileId={record.sourceFileId!} />
                ) : null}
                {!isPdfDocument && wordSnapshot ? (
                  <div className="quality-word-canvas">
                    <Suspense fallback={<Spin tip="正在加载 Word 文档" />}>
                      <DocsEditor
                        key={selectedVersion?.id ?? 'current'}
                        ref={editorRef}
                        snapshot={displayedWorkbook}
                        editable={editable}
                        onDirty={() => setDirty(true)}
                      />
                    </Suspense>
                  </div>
                ) : null}
                {!isPdfDocument && !isWordDocument && displayedWorkbook ? (
                  <div
                    className="quality-excel-canvas"
                    key={selectedVersion?.id ?? 'current'}
                  >
                    <Suspense
                      fallback={
                        <div className="quality-excel-loading">
                          <Spin tip="正在加载 Excel" />
                        </div>
                      }
                    >
                      <SheetsEditor
                        ref={editorRef}
                        snapshot={displayedWorkbook}
                        bindings={[]}
                        editable={editable}
                        permissionDialogVisible={editable}
                        onDirty={() => setDirty(true)}
                        onEditorValue={() => undefined}
                      />
                    </Suspense>
                  </div>
                ) : null}
                {!isPdfDocument && (!displayedWorkbook || (isWordDocument && !wordSnapshot)) ? (
                  <div className="quality-record-fields">
                    {fields.map((field) => (
                      <label key={field.key}>
                        <span>
                          {field.label}
                          {field.required && ' *'}
                        </span>
                        {field.kind === 'select' ? (
                          <Select
                            disabled={readonly}
                            value={textValue(displayed[field.key])}
                            options={field.options.map((option) => ({
                              value: option,
                              label: option,
                            }))}
                            onChange={(value) => update(field.key, value)}
                          />
                        ) : field.kind === 'long' ? (
                          <Input.TextArea
                            disabled={readonly}
                            rows={4}
                            value={textValue(displayed[field.key])}
                            onChange={(event) => update(field.key, event.target.value)}
                          />
                        ) : (
                          <Input
                            disabled={
                              readonly ||
                              (!record.id.startsWith('new-') && field.key.endsWith('No'))
                            }
                            type={
                              field.kind === 'number'
                                ? 'number'
                                : field.kind === 'date'
                                  ? 'date'
                                  : 'text'
                            }
                            value={textValue(displayed[field.key])}
                            onChange={(event) => update(field.key, event.target.value)}
                          />
                        )}
                      </label>
                    ))}
                  </div>
                ) : null}
              </section>
            )}
          </main>
        </div>
      </div>
    </WorkspaceFrame>
  );
}

function QualityPdfPreview({ fileId }: { fileId: string }) {
  const [blob, setBlob] = useState<Blob>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    setBlob(undefined);
    setError(undefined);
    void fetchFileBlob(fileId).then((file) => {
      if (active) setBlob(file);
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : 'PDF 加载失败');
    });
    return () => { active = false; };
  }, [fileId]);

  if (error) return <Alert type="error" showIcon message={error} />;
  if (!blob) return <Spin tip="正在加载 PDF" />;
  return <div className="quality-pdf-canvas"><PdfCanvasPreview blob={blob} /></div>;
}

function useDesktopEditing() {
  const [matches, setMatches] = useState(() => window.matchMedia('(min-width: 1100px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1100px)');
    const update = () => setMatches(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return matches;
}
