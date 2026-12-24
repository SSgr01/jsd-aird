import { StatusTag } from '@/components/status/StatusTag';
import { reviewContentKey } from './review-content';
import { measureProcessing, startOperationMetric } from '@/services/performance/metrics';
import { WorkspaceFrame, WorkspaceMaximizeButton } from '@/components/workspace/WorkspaceFrame';
import { FormModal } from '@/components/form-dialog/FormModal';
import { instanceWorkbookView } from '@/features/data-workbench/instance-workbook-view';
import { presentWorkbookFields } from '@/features/data-workbench/field-presentation';
import { DocsEditor, SheetsEditor } from '@/features/template-workspace/editor-runtime';
import {
  editorUnchanged,
  flushEditorChanges,
  pauseWorkspaceInputs,
  useSaveSession,
} from '@/features/template-workspace/editor-save';
import { ContentLoading } from '@/components/loading/ContentLoading';
import {
  trackSnapshot,
  useWorkspaceLoadGeneration,
} from '@/features/template-workspace/workspace-loading';
import {
  CheckCircleOutlined,
  DownloadOutlined,
  EyeOutlined,
  HistoryOutlined,
  FileExcelOutlined,
  LoadingOutlined,
  CommentOutlined,
  ReloadOutlined,
  RobotOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { formatTime } from '@/utils/date';
import { SaveStateBadge, type SaveState } from '@/components/SaveStateBadge';
import { VersionHistoryPanel } from '@/components/version-history/VersionHistoryPanel';
import { ReviewHistoryButton } from '@/components/workspace-review/ReviewHistoryButton';
import {
  App,
  Alert,
  Button,
  Drawer,
  Form,
  Input,
    Progress,
  Result,
  Space,
  Spin,
  Select,
  Tag,
  Typography,
} from 'antd';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import {
  buildExperimentSnapshot,
  parseExperimentSnapshot,
} from '@/features/experiment-workspace/experiment-workbook';
import type {
  EditorHandle,
  EditorSelection,
  TemplateBinding,
} from '@/features/template-workspace/types';
import { preloadWorkspaceEditor } from '@/features/template-workspace/preload-editor';
import { getAtPath, setAtPath } from '@/features/template-workspace/path-utils';
import {
  actExperiment,
  createRevision,
  getExperiment,
  getExperimentImport,
  getExperimentImportLink,
  listVersions,
  retryExperimentImport,
  saveExperiment,
  type ExperimentDetail,
  type ExperimentModel,
  type ExperimentVersion,
  exportExperiment,
  getExperimentTemplateDataReview,
  confirmExperimentTemplateData,
  experimentWorkbookImageStatus,
  retryExperimentWorkbookImages,
  listExperimentAnnotations,
  createExperimentAnnotation,
  updateExperimentAnnotation,
  deleteExperimentAnnotation,
  setExperimentAnnotationHandled,
  type ExperimentAnnotationAnchor,
  type ExperimentReviewAnnotation,
  type ExperimentWorkbookImageStatus,
  type ExperimentTemplateDataReview,
} from '@/services/experiments/experiment-api';
import { downloadBlob, fetchFilePreviewBlob, fileContentUrl } from '@/services/files/file-api';
import {
  FilePreviewModal,
  downloadPreviewFile,
  type FilePreviewDescriptor,
} from '@/components/file-preview';
import { Can } from '@/components/auth/Can';
import { generateUUID } from '@/utils/uuid';
import { usePermission } from '@/components/auth/usePermission';
import { templateApi, type TemplateCategory } from '@/services/templates/template-api';
import { ExperimentFieldReviewPanel } from './ExperimentFieldReviewPanel';
import './experiments.css';
import { ExperimentTemplateDataPanel } from './ExperimentTemplateDataPanel';
import { ExperimentNumericReview, pendingReadings } from './ExperimentNumericReview';
import { ExperimentImportDataPanel } from './ExperimentImportDataPanel';
import { labDefinition, labBindings } from '@/features/experiment-workspace/lab-template';
import { InstanceFieldEditor } from '@/features/template-workspace/InstanceFieldEditor';
import type { FieldPanelView } from '@/features/template-workspace/field-definition-selection';
import { FieldDefinitionReview, WorkbookIssueRow } from '@/features/data-workbench/FieldDefinitionReview';
import { useAppStore } from '@/stores/app-store';
import { labWorkbookInstance } from '@/features/experiment-workspace/lab-structure-adapter';
import {
  readWorkbookInstance,
  updateWorkbookField,
  writeWorkbookInstance,
  type InstanceIssue,
} from '@/features/template-workspace/workbook-instance';
import { resolveInstanceDefinition } from '@/features/template-workspace/instance-definition';
import { resultAddress, resultBinding } from '@/features/template-workspace/result-location';
import { projectionFieldViews } from '@/features/template-workspace/list-projection';
import { DataWorkbenchShell } from '@/features/data-workbench/DataWorkbench';
import { experimentTemplateWorkbook } from '@/features/experiment-workspace/template-workbench';
import type { DataFieldValueView } from '@/services/data/data-api';
import { getExperimentPresentation } from '@/services/experiments/experiment-api';
import { useAuthStore } from '@/stores/auth-store';
import { ExperimentAnnotationPanel } from './ExperimentAnnotationPanel';
import { resolveAnnotationLocation } from './annotation-location';
import {
  definitionReviewItems,
  issueRepresentedByDefinition,
  type FieldDefinitionReviewItem,
} from '@/features/data-workbench/field-definition-review';

type WorkspaceView = 'preview' | 'edit' | 'versions';
type PublishAction = 'submit-review' | 'approve' | 'publish';
/** 与模板中心一致：停止编辑 2 秒后自动保存草稿。 */
const AUTOSAVE_DELAY_MS = 2000;
const STATUS_TEXT: Record<string, string> = {
  DRAFT: '草稿',
  PENDING: '待开始',
  IN_PROGRESS: '进行中',
  PENDING_REVIEW: '待审核',
  APPROVED: '审核通过，待发布',
  RETURNED: '已退回',
  COMPLETED: '已发布',
  VOIDED: '已作废',
};

function isWorkbookSnapshot(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return Boolean(
    candidate.sheets && typeof candidate.sheets === 'object' && !Array.isArray(candidate.sheets),
  );
}

function documentFormatOf(
  model: ExperimentModel,
  snapshot?: Record<string, unknown>,
): 'word' | 'excel' {
  if (
    model.documentFormat === 'excel' ||
    isWorkbookSnapshot(model.documentSnapshot) ||
    isWorkbookSnapshot(snapshot)
  ) {
    return 'excel';
  }
  const sourceName = typeof model.sourceFileName === 'string' ? model.sourceFileName : '';
  return /\.(xlsx|xls|csv)$/i.test(sourceName) ? 'excel' : 'word';
}

export function ExperimentWorkspacePage({
  experimentId,
  returnTo: returnToOverride,
  onBack,
}: {
  experimentId?: string;
  returnTo?: string;
  onBack?: () => void;
} = {}) {
  const canUpdate = usePermission('eln.view.update');
  const canApprove = usePermission('eln.view.approve');
  const viewerId = useAuthStore(state => state.user?.userId);
  const [annotations, setAnnotations] = useState<ExperimentReviewAnnotation[]>([]);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [annotationBusy, setAnnotationBusy] = useState(false);
  const [annotationError, setAnnotationError] = useState(false);
  const annotationAnchorRef = useRef<ExperimentAnnotationAnchor>();
  const { id: routeId = '' } = useParams();
  const id = experimentId ?? routeId;
  useEffect(() => { annotationAnchorRef.current = undefined; setAnnotations([]); setAnnotationsOpen(false); }, [id]);
  const navigate = useNavigate();
  const location = useLocation();
  const requestedVersion = new URLSearchParams(location.search).get('version_id');
  const returnTo =
    returnToOverride ??
    (typeof location.state?.returnTo === 'string' ? location.state.returnTo : '/experiments/list');
  const goBack = () => (onBack ? onBack() : navigate(returnTo));
  const { message, modal } = App.useApp();
  const editorRef = useRef<EditorHandle>(null);
  const saveSession = useSaveSession(id);
  const workspaceRootRef = useRef<HTMLElement>(null);
  const savedGenerationRef = useRef(0);
  const automaticSaveBlockedRef = useRef(false);
  const savedEditorRef = useRef<{ editor: EditorHandle | null; revision: number | undefined }>();
  const saveOwnerRef = useRef<object>();
  const detailRef = useRef<ExperimentDetail>();
  const [detail, setDetail] = useState<ExperimentDetail>();
  const [snapshot, setSnapshot] = useState<Record<string, unknown>>();
  const [presentationSnapshot, setPresentationSnapshot] = useState<Record<string, unknown>>();
  const [presentationLocations, setPresentationLocations] = useState<Record<string, unknown>>({});
  const [editModel, setEditModel] = useState<ExperimentModel>({});
  const latestModelRef = useRef({ detail, editModel });
  latestModelRef.current = { detail, editModel };
  const [templateReview, setTemplateReview] = useState<ExperimentTemplateDataReview>();
  const pendingTemplateWrites = useRef<Promise<void>[]>([]);
  const savePromiseRef = useRef<Promise<boolean>>();
  const saveRef = useRef<(silent?: boolean) => Promise<boolean>>(() => Promise.resolve(false));
  const autosaveTimerRef = useRef<number>();
  const editGenerationRef = useRef(0);
  const [versions, setVersions] = useState<ExperimentVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<ExperimentVersion>();
  const presentationGeneration = useRef(0);
  const [view, setView] = useState<WorkspaceView>('preview');
  const [versionDrawerOpen, setVersionDrawerOpen] = useState(false);
  const [fieldTab, setFieldTab] = useState<FieldPanelView | 'mapping'>('data');
  const [workbenchSelection, setWorkbenchSelection] = useState<EditorSelection>();
  const [fieldSelectionRequest, setFieldSelectionRequest] = useState<{ fieldId: string }>();
  const workbookSyncFrame = useRef<number>();
  useEffect(
    () => () => {
      if (workbookSyncFrame.current) cancelAnimationFrame(workbookSyncFrame.current);
    },
    [],
  );
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [previewSource, setPreviewSource] = useState<FilePreviewDescriptor>();
  const [saveState, setSaveState] = useState<SaveState>('SAVED');
  const [editRevision, setEditRevision] = useState(0);
  const [loadError, setLoadError] = useState<string>();
  const [reviewAction, setReviewAction] = useState<'return' | 'void'>();
  const [reviewReason, setReviewReason] = useState('');
  const voiding = reviewAction === 'void';
  const [reviewTrigger, setReviewTrigger] = useState(0);
  const [importPanelTab, setImportPanelTab] = useState<'data' | 'recognition'>('data');
  const [coordinatePicking, setCoordinatePicking] = useState<{
    fieldId: string;
    target: 'labelAddress' | 'address';
  }>();
  const [recognitionBusy, setRecognitionBusy] = useState(false);
  const [recognitionProgress, setRecognitionProgress] = useState<number>();
  const [templateDraftOpen, setTemplateDraftOpen] = useState(false);
  const [templateDraftSaving, setTemplateDraftSaving] = useState(false);
  const [templateCategories, setTemplateCategories] = useState<TemplateCategory[]>([]);
  const [templateDraftForm] = Form.useForm<{ name: string; categoryId: string }>();
  const templateDraftNameRef = useRef('');
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [metadataSaving, setMetadataSaving] = useState(false);
  const [metadataForm] = Form.useForm<{ ownerName: string; experimentDate: string }>();
  const metadataFormValuesRef = useRef<{ ownerName: string; experimentDate: string }>();
  const isDesktop = useDesktopEditing();
  // 只读状态与自动保存共用同一判定，避免两处条件漂移。
  const statusLocked =
    !detail || ['VOIDED', 'APPROVED', 'COMPLETED'].includes(detail.summary.status)
      || (detail.summary.status === 'PENDING_REVIEW' && !canApprove);
  const canEdit = detail?.summary.status === 'PENDING_REVIEW' ? canApprove : canUpdate;
  const reloadAnnotations = useCallback(async () => {
    try {
      const items = await listExperimentAnnotations(id);
      setAnnotations(items);
      setAnnotationError(false);
    } catch {
      setAnnotationError(true);
    }
  }, [id]);
  useEffect(() => {
    if (!detail || detail.summary.id !== id) return;
    let active = true;
    void listExperimentAnnotations(id).then(items => {
      if (active) { setAnnotations(items); setAnnotationError(false); }
    }).catch(() => { if (active) setAnnotationError(true); });
    return () => { active = false; };
  }, [id, detail?.summary.id]);
  useEffect(() => {
    if (detail?.summary.status === 'RETURNED'
      && annotations.some(item => !item.handled && item.versionId === detail.currentVersionId
        && item.submitterId === viewerId)) setAnnotationsOpen(true);
  }, [detail?.summary.status, detail?.currentVersionId, annotations, viewerId]);

  const beginLoad = useWorkspaceLoadGeneration();
  // Status changes do not change business content. Keep the live editor mounted
  // and load its read-only projection independently of the workflow button.
  const loadPresentation = useCallback(async (current: ExperimentDetail) => {
    const generation = ++presentationGeneration.current;
    try {
      const result = await getExperimentPresentation(current.summary.id, current.summary.revision);
      if (generation !== presentationGeneration.current || detailRef.current?.summary.id !== current.summary.id
        || detailRef.current.summary.revision !== current.summary.revision) return;
      setPresentationSnapshot(result.snapshot);
      setPresentationLocations(result.locationMap);
    } catch {
      // The current authoritative workbook remains usable when projection fails.
    }
  }, []);
  useEffect(() => () => { presentationGeneration.current++; }, [id]);
  const load = useCallback(async () => {
    const isCurrent = beginLoad();
    setLoadError(undefined);
    setPresentationSnapshot(undefined);
    setPresentationLocations({});
    setSaveState('SAVED');
    try {
      const d = await trackSnapshot(getExperiment(id));
      if (!isCurrent()) return;
      preloadWorkspaceEditor(documentFormatOf(d.editModel ?? {}, d.templateSnapshot));
      const history = requestedVersion && requestedVersion !== d.currentVersionId ? await listVersions(id) : [];
      if (!isCurrent()) return;
      setVersions(history);
      const pinned = requestedVersion ? history.find(version => version.id === requestedVersion) : undefined;
      // The published history omits the current editable draft. Its exact ID
      // is already authorized by the detail response; other IDs must be in history.
      if (requestedVersion && requestedVersion !== d.currentVersionId && !pinned)
        throw new Error('引用的实验版本已不可用，请重新核对来源。');
      const nextModel: ExperimentModel = { ...(d.editModel ?? {}) };
      // Keep legacy XLS/XLSX imports aligned with the production workspace:
      // workbook snapshots always use Sheets, even if an older record was
      // persisted with documentFormat=word.
      nextModel.documentFormat = documentFormatOf(nextModel, d.templateSnapshot);
      if (
        nextModel.documentFormat === 'word' &&
        d.templateSnapshot &&
        !nextModel.documentSnapshot
      ) {
        nextModel.documentSnapshot = d.templateSnapshot;
      }
      // Unified workbooks already carry the server-validated field definition.
      // Legacy templates still need the dedicated review response.
      const embeddedDefinition = labDefinition(nextModel.documentSnapshot) && readWorkbookInstance(nextModel.documentSnapshot ?? {})?.version === 2;
      const review = await (!embeddedDefinition && nextModel.importProcessingMode !== 'CONTENT_ONLY' && (nextModel.templateDataReview?.required ||
      (d.summary.sourceType === 'TEMPLATE' && Boolean(d.templateVersionId)) ||
      (['EXCEL_IMPORT', 'OCR_IMPORT'].includes(d.summary.sourceType) &&
        Boolean(nextModel.sourceImportJobId) &&
        Boolean(d.templateVersionId)))
        ? getExperimentTemplateDataReview(id)
        : undefined);
      if (!isCurrent()) return;
      setTemplateReview(review);
      const initialSnapshot = measureProcessing('experiment-snapshot', () => buildExperimentSnapshot(
        nextModel,
        d.currentVersionId ?? id,
        d.templateSnapshot,
      ));
      const verified = embeddedDefinition ? undefined : resolveInstanceDefinition(initialSnapshot, review?.templateInstance);
      if (verified) {
        writeWorkbookInstance(initialSnapshot, verified);
        nextModel.documentSnapshot = initialSnapshot;
      }
      const editable = !['VOIDED', 'APPROVED', 'COMPLETED'].includes(d.summary.status)
        && (d.summary.status !== 'PENDING_REVIEW' || canApprove);
      const canEditLoaded = d.summary.status === 'PENDING_REVIEW' ? canApprove : canUpdate;
      // Mount once with the final read-only projection. Mounting the source
      // first destroys and recreates Univer when this request finishes.
      let initialPresentation: Awaited<ReturnType<typeof getExperimentPresentation>> | undefined;
      if (!editable && !pinned && nextModel.importProcessingMode !== 'CONTENT_ONLY' && labDefinition(initialSnapshot)) {
        try { initialPresentation = await getExperimentPresentation(id, d.summary.revision); }
        catch { /* The authoritative source remains a usable fallback. */ }
        if (!isCurrent()) return;
      }
      detailRef.current = d;
      setDetail(d);
      setEditModel(nextModel);
      setSnapshot(initialSnapshot);
      if (initialPresentation) {
        setPresentationSnapshot(initialPresentation.snapshot);
        setPresentationLocations(initialPresentation.locationMap);
      }
      setSelectedVersion(pinned);
      setView(pinned ? 'versions' : editable && canEditLoaded ? 'edit' : 'preview');
      setSaveState('SAVED');
      editGenerationRef.current = 0;
      savedGenerationRef.current = 0;
      savedEditorRef.current = undefined;
      automaticSaveBlockedRef.current = false;
      setEditRevision(0);
    } catch (error) {
      if (!isCurrent()) return;
      setLoadError(error instanceof Error ? error.message : '实验本加载失败');
    }
  }, [id, beginLoad, requestedVersion, canUpdate, canApprove, loadPresentation]);

  useEffect(() => {
    setDetail(undefined);
    setSnapshot(undefined);
    setMetadataSaving(false);
    setMetadataOpen(false);
    setBusy(false);
    void load();
  }, [load]);

  const currentDraftModel = () => {
    const { detail, editModel } = latestModelRef.current;
    if (!detail) return editModel;
    if (view !== 'edit' && labDefinition(editModel.documentSnapshot)) return editModel;
    // Keep saving functional while the lazy Univer editor is starting by
    // using the last loaded snapshot as the document baseline; once the
    // editor is ready its live snapshot remains authoritative.
    const currentSnapshot =
      editorRef.current?.getSnapshot() ??
      snapshot ??
      buildExperimentSnapshot(editModel, detail.currentVersionId ?? id, detail.templateSnapshot);
    // The server owns the unified workbook projection. Do not also rebuild all
    // experimental records on the main thread before sending the same snapshot.
    if (labDefinition(currentSnapshot)) return { ...editModel, documentSnapshot: currentSnapshot };
    const model = measureProcessing('experiment-parse', () => parseExperimentSnapshot(currentSnapshot, editModel));
    if (labDefinition(currentSnapshot)) return model;
    if (!editorRef.current || !recognizedBindings.length) return model;
    let values = model.dynamicValues ?? {};
    for (const binding of recognizedBindings) {
      if (binding.role !== 'FIELD' || !binding.dataPath) continue;
      try {
        const value = editorRef.current.readBinding(binding);
        if (value !== undefined) values = setAtPath(values, binding.dataPath, value);
      } catch {
        // Keep the last saved value if this position is still under review.
      }
    }
    return { ...model, dynamicValues: values };
  };
  const draftModelRef = useRef(currentDraftModel);
  draftModelRef.current = currentDraftModel;

  // 与模板中心一致：每次修改推进编辑代号并标记未保存，由自动保存接管落库。
  const markDirty = () => {
    automaticSaveBlockedRef.current = false;
    editGenerationRef.current += 1;
    setEditRevision(editGenerationRef.current);
    setSaveState((current) => (current === 'SAVING' ? current : 'DIRTY'));
  };

  const syncTemplateWorkbook = () => {
    if (workbookSyncFrame.current) return;
    workbookSyncFrame.current = window.requestAnimationFrame(() => {
      const live = editorRef.current?.getSnapshot();
      workbookSyncFrame.current = undefined;
      if (live) setEditModel((current) => ({ ...current, documentSnapshot: live }));
    });
  };

  const updateRecognizedField = (
    fieldId: string,
    changes: Partial<NonNullable<ExperimentModel['recognizedFields']>[number]>,
  ) => {
    setEditModel((current) => ({
      ...current,
      recognizedFields: current.recognizedFields?.map((field) =>
        field.id === fieldId ? { ...field, ...changes } : field,
      ),
    }));
    markDirty();
  };
  const updateRecognizedRegion = (regionId: string, confirmed: boolean) => {
    setEditModel((current) => ({
      ...current,
      recognizedRegions: current.recognizedRegions?.map((region) =>
        region.id === regionId ? { ...region, confirmed } : region,
      ),
    }));
    markDirty();
  };
  const handleCoordinateSelection = (selection: EditorSelection) => {
    setWorkbenchSelection(selection);
    if (!coordinatePicking) return;
    const { fieldId, target } = coordinatePicking;
    setEditModel((current) => ({
      ...current,
      recognizedFields: current.recognizedFields?.map((field) => {
        if (field.id !== fieldId) return field;
        const locator: Record<string, unknown> = {
          ...field.locator,
          sheetId: selection.sheetId,
          sheetName: selection.sheetName,
          ...(target === 'labelAddress'
            ? { labelAddress: selection.address, labelRange: selection.address }
            : { address: selection.address, valueRange: selection.address }),
          source: 'MANUAL',
        };
        return {
          ...field,
          locator,
          confirmed: Boolean(
            field.name.trim() &&
            field.fieldCode.trim() &&
            field.dataPath.trim() &&
            (locator.address ||
              locator.anchorAddress ||
              locator.valueRange ||
              locator.dataRange ||
              locator.range),
          ),
        };
      }),
    }));
    markDirty();
    setCoordinatePicking(undefined);
  };
  const confirmAllRecognizedFields = () => {
    if (!editModel.recognizedFields?.some((field) => !field.confirmed)) return;
    setEditModel((current) => ({
      ...current,
      recognizedFields: current.recognizedFields?.map((field) =>
        field.fieldCode.trim() &&
        field.dataPath.trim() &&
        (field.locator.address ||
          field.locator.anchorAddress ||
          field.locator.range ||
          field.locator.valueRange ||
          field.locator.dataRange)
          ? { ...field, confirmed: true }
          : field,
      ),
    }));
    markDirty();
  };
  const restartRecognition = async () => {
    if (!detail || recognitionBusy) return;
    setRecognitionBusy(true);
    setReviewTrigger((current) => current + 1);
    try {
      const { jobId } = await getExperimentImportLink(detail.summary.id);
      await retryExperimentImport(jobId);
      setRecognitionProgress(0);
      for (let attempt = 0; attempt < 120; attempt++) {
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        const latest = await getExperimentImport(jobId);
        setRecognitionProgress(latest.progress);
        if (latest.status === 'COMPLETED') {
          await load();
          void message.success('重新识别完成，请核对字段和填写位置');
          return;
        }
        if (['FAILED', 'CANCELLED'].includes(latest.status)) {
          throw new Error(latest.errorMessage || '重新识别失败');
        }
      }
      throw new Error('重新识别仍在进行，请稍后刷新工作区');
    } finally {
      setRecognitionBusy(false);
      setRecognitionProgress(undefined);
    }
  };
  const regionBindings: TemplateBinding[] = (editModel.recognizedRegions ?? [])
    .filter((region) => ['ROW_TABLE', 'COLUMN_TABLE'].includes(region.kind) && region.bindingId)
    .map((region) => ({
      bindingId: region.bindingId,
      dataPath: region.dataPath,
      role: 'REPEAT_REGION',
      mappingKind: 'REPEAT_REGION',
      locatorType: region.locatorType,
      locator: region.locator,
      syncDirection: 'DATA_TO_EDITOR',
      primaryBinding: true,
      bindingStatus: 'VALID',
    }));
  const legacyBindings: TemplateBinding[] = [
    ...(templateReview?.bindings ?? []).map((binding): TemplateBinding => ({
      bindingId: binding.bindingId,
      fieldCode: binding.fieldCode,
      dataPath: binding.dataPath,
      role: binding.mappingKind === 'REPEAT_REGION' ? 'REPEAT_REGION' : 'FIELD',
      mappingKind:
        binding.mappingKind === 'REPEAT_FIELD'
          ? 'REPEAT_FIELD'
          : binding.mappingKind === 'REPEAT_REGION'
            ? 'REPEAT_REGION'
            : 'SCALAR',
      locatorType: 'CELL_RANGE',
      locator: binding.locator ?? {},
      syncDirection: 'TWO_WAY',
      primaryBinding: true,
      bindingStatus: 'VALID',
    })),
    ...regionBindings,
    ...(editModel.recognizedFields ?? [])
      .filter(
        (field) =>
          field.locator.address ||
          field.locator.anchorAddress ||
          field.locator.valueRange ||
          field.locator.dataRange,
      )
      .map((field): TemplateBinding => ({
        bindingId: field.bindingId || field.id,
        fieldId: field.id,
        parentBindingId: field.parentBindingId || undefined,
        fieldCode: field.fieldCode,
        dataPath: field.dataPath,
        role: 'FIELD',
        mappingKind: field.mappingKind === 'REPEAT_FIELD' ? 'REPEAT_FIELD' : 'SCALAR',
        repeatAxis:
          field.repeatAxis === 'ROW' || field.repeatAxis === 'COLUMN'
            ? field.repeatAxis
            : 'UNKNOWN',
        locatorType: field.locatorType || 'CELL_RANGE',
        locator: field.locator,
        syncDirection: 'TWO_WAY',
        primaryBinding: true,
        bindingStatus: 'VALID',
      })),
  ];
  const labSource =
    view === 'preview' && presentationSnapshot
      ? presentationSnapshot
      : (editModel.documentSnapshot ?? snapshot);
  const fullSource = editModel.documentSnapshot ?? snapshot;
  const activeLocationMap = view === 'preview' && presentationSnapshot ? presentationLocations : undefined;
  const displayedAddress = (address: string) => activeLocationMap ? resultAddress(address, activeLocationMap) : address;
  const currentInstance = useMemo(() => labWorkbookInstance(fullSource ?? {},
    readWorkbookInstance(fullSource ?? {}) ?? resolveInstanceDefinition(fullSource ?? {}, templateReview?.templateInstance)),
  [fullSource, templateReview?.templateInstance]);
  const displayBindings = useMemo(() => {
    if (!currentInstance || view !== 'preview' || !presentationSnapshot) return undefined;
    return [...currentInstance.mapping, ...projectionFieldViews(currentInstance.execution?.listProjections ?? [], currentInstance.model, currentInstance.mapping).map(v => v.binding)]
      .flatMap(binding => { const projected = resultBinding(binding, presentationSnapshot, presentationLocations); return projected ? [projected] : []; });
  }, [currentInstance, view, presentationSnapshot, presentationLocations]);
  const hiddenFieldIds = displayBindings && currentInstance ? new Set([
    ...currentInstance.model.fields,
    ...projectionFieldViews(currentInstance.execution?.listProjections ?? [], currentInstance.model, currentInstance.mapping).map(v => v.field),
  ].filter(field => !displayBindings.some(b => b.bindingId === field.bindingId)).map(field => field.id)) : undefined;
  const recognizedBindings = currentInstance?.mapping ?? (labDefinition(labSource) ? labBindings(labSource) : legacyBindings);
  const unifiedWorkbench = useMemo(() => {
    if (!fullSource || editModel.importProcessingMode === 'CONTENT_ONLY' || !labDefinition(fullSource)) return undefined;
    const visibleSnapshot = view === 'preview' ? (presentationSnapshot ?? fullSource) : fullSource;
    const structureInstance = currentInstance ?? labWorkbookInstance(visibleSnapshot);
    const savedIssues = (editModel.templateInstance as { issues?: InstanceIssue[] } | undefined)?.issues ?? [];
    const issues = [...new Map(savedIssues.map(issue => [
      [issue.code, issue.fieldId, issue.sheetId, issue.address, issue.message].join('|'), issue,
    ])).values()];
    const definitionReviews = definitionReviewItems(structureInstance, issues);
    const remainingIssues = issues.filter(issue => !issueRepresentedByDefinition(issue, definitionReviews));
    const editable = !statusLocked && canEdit && isDesktop && view === 'edit';
    const locations = [
      ...remainingIssues.map(issue => ({ ...issue, address: issue.address ?? '' })),
      ...pendingReadings(editModel).map(r => ({
        sheetId: r.sourceRefs[0].sheetId, address: r.sourceRefs[0].cellRange,
        code: r.reviewRequired ? 'FORMULA_INCOMPLETE' : 'VALUE_CONFLICT',
        message: '数值待核对',
      })),
    ].flatMap(issue => {
      const address = activeLocationMap ? resultAddress(issue.address, activeLocationMap) : issue.address;
      return address ? [{ ...issue, address }] : [];
    });
    const workbook = measureProcessing('experiment-fields', () => presentWorkbookFields(experimentTemplateWorkbook(
      visibleSnapshot, editable, locations,
    ), structureInstance));
    return { structureInstance, definitionReviews, remainingIssues, workbook };
  }, [fullSource, view, presentationSnapshot, activeLocationMap, currentInstance, editModel.importProcessingMode,
    editModel, statusLocked, canEdit, isDesktop]);
  const handleRecognizedValue = (binding: TemplateBinding, value: unknown) => {
    if (value === undefined || !binding.dataPath) return;
    const dataPath = binding.dataPath;
    const unchanged =
      JSON.stringify(getAtPath(editModel.dynamicValues ?? {}, dataPath)) === JSON.stringify(value);
    setEditModel((current) => {
      const values = current.dynamicValues ?? {};
      if (JSON.stringify(getAtPath(values, dataPath)) === JSON.stringify(value)) return current;
      return {
        ...current,
        dynamicValues: setAtPath(values, dataPath, value),
        templateDataReview: current.templateDataReview?.required
          ? { ...current.templateDataReview, confirmed: false }
          : current.templateDataReview,
      };
    });
    if (!unchanged) markDirty();
  };

  const changeTemplateValue = (path: string, value: string) => {
    const binding = recognizedBindings.find((item) => item.dataPath === path);
    if (binding && editorRef.current) {
      const rawRange = String(
        binding.locator.anchorRange ||
          binding.locator.logicalInputRange ||
          binding.locator.anchorAddress ||
          binding.locator.valueRange ||
          binding.locator.address ||
          '',
      );
      const firstCell = rawRange.replaceAll('$', '').split(':')[0];
      // A repeated field can span several samples. Editing its summary writes
      // the first sample only; setValue on the whole range would overwrite all.
      const writeBinding =
        binding.mappingKind === 'REPEAT_FIELD' && firstCell
          ? {
              ...binding,
              mappingKind: 'SCALAR' as const,
              locator: {
                ...binding.locator,
                anchorAddress: firstCell,
                address: firstCell,
                valueMode: 'SCALAR',
              },
            }
          : binding;
      const write = editorRef.current.writeBinding(writeBinding, value);
      pendingTemplateWrites.current.push(write);
      void write.then(
        () => {
          pendingTemplateWrites.current = pendingTemplateWrites.current.filter(
            (item) => item !== write,
          );
        },
        () => {
          /* Keep the rejected write for the confirmation error handler. */
        },
      );
    }
    setEditModel((current) => ({
      ...current,
      dynamicValues: setAtPath(current.dynamicValues ?? {}, path, value),
      templateDataReview: current.templateDataReview?.required
        ? { ...current.templateDataReview, confirmed: false }
        : current.templateDataReview,
    }));
    markDirty();
  };

  const confirmTemplateData = async () => {
    if (!detail || (!templateReview && !labDefinition(editModel.documentSnapshot) && detail.summary.sourceType !== 'EXCEL_IMPORT')) return;
    const finishMetric = startOperationMetric('experiment-confirm');
    setBusy(true);
    const session = saveSession.current,
      editor = editorRef.current;
    const isCurrent = () => session.active && saveSession.current === session;
    const resume = pauseWorkspaceInputs(workspaceRootRef.current);
    try {
      await Promise.all(pendingTemplateWrites.current);
      // 自动保存可能仍在进行，先等它结束，避免同一 revision 并发写入冲突。
      await savePromiseRef.current;
      if (!isCurrent()) return;
      flushEditorChanges(editor);
      const generation = editGenerationRef.current,
        revision = editor?.getContentRevision?.();
      const changed = hasUnsavedChanges();
      const draft = changed ? draftModelRef.current() : undefined;
      const reviewedContent = draft ? reviewContentKey(draft) : undefined;
      const saved = draft ? await persistDraft(draft) : detailRef.current;
      if (!saved) return;
      if (
        !isCurrent() ||
        ((generation !== editGenerationRef.current ||
          !editorUnchanged(editorRef.current, editor, revision)) &&
          reviewedContent !== reviewContentKey(draftModelRef.current()))
      )
        { void message.warning('保存期间实验数据发生变化，请核对最新内容后再次确认'); return; }
      const confirmed = await confirmExperimentTemplateData(id, saved.summary.revision);
      if (!isCurrent()) return;
      // Keep the reviewed editor mounted. Reloading the workbook here causes
      // initialization writes to be mistaken for edits immediately after confirmation.
      detailRef.current = confirmed;
      setDetail(confirmed);
      setEditModel(current => ({
        ...current,
        templateDataReview: confirmed.editModel.templateDataReview,
        importDataReview: confirmed.editModel.importDataReview,
      }));
      setTemplateReview(current => current ? { ...current, confirmed: true } : current);
      savedGenerationRef.current = editGenerationRef.current;
      savedEditorRef.current = { editor, revision: editor?.getContentRevision?.() };
      setSaveState('SAVED');
      void message.success('本次实验数据已完成核对');
    } catch (error) {
      if (isCurrent()) void message.error(error instanceof Error ? error.message : '数据确认失败');
    } finally {
      resume();
      if (isCurrent()) setBusy(false);
      finishMetric();
    }
  };

  const persistDraft = async (
    nextModel: ExperimentModel,
    successText?: string,
    silent = false,
    metadata?: { ownerName: string; experimentDate: string },
  ) => {
    const session = saveSession.current,
      editor = editorRef.current;
    const generation = editGenerationRef.current,
      revision = editor?.getContentRevision?.();
    const currentDetail = detailRef.current?.summary.id === id ? detailRef.current : detail;
    if (!currentDetail) return undefined;
    const title = nextModel.title ?? currentDetail.summary.title;
    if (!title.trim()) {
      if (!silent) void message.warning('实验标题不能为空');
      return undefined;
    }
    const savedDetail = await saveExperiment(id, {
      revision: currentDetail.summary.revision,
      experimentNo: currentDetail.summary.experimentNo,
      title,
      categoryId: currentDetail.summary.categoryId,
      categoryName: currentDetail.summary.categoryName,
      projectId: currentDetail.summary.projectId,
      stageId: currentDetail.summary.stageId,
      taskId: currentDetail.summary.taskId,
      ownerName: metadata?.ownerName ?? currentDetail.summary.ownerName ?? '',
      experimentDate: metadata?.experimentDate ?? currentDetail.summary.experimentDate ?? '',
      templateVersionId: currentDetail.templateVersionId,
      templateSnapshotHash: currentDetail.templateSnapshotHash,
      templateSnapshot: currentDetail.templateSnapshot,
      editModel: nextModel,
    }, currentDetail.summary.status === 'PENDING_REVIEW');
    if (!session.active || saveSession.current !== session || editorRef.current !== editor)
      return undefined;
    savedGenerationRef.current = generation;
    savedEditorRef.current = { editor, revision };
    // Keep the live editor mounted after a draft save. Updating `snapshot`
    // here would trigger UniverSheetsEditor’s snapshot effect, destroy the
    // current workspace, and recreate it from a possibly stale response.
    detailRef.current = savedDetail;
    setDetail(savedDetail);
    if (
      generation === editGenerationRef.current &&
      editorUnchanged(editorRef.current, editor, revision)
    ) {
      setEditModel({
        ...(labDefinition(nextModel.documentSnapshot) ? savedDetail.editModel : nextModel),
        templateDataReview: savedDetail.editModel.templateDataReview,
        importDataReview: savedDetail.editModel.importDataReview,
      });
    }
    if (successText) void message.success(successText);
    return savedDetail;
  };

  const openMetadataEditor = () => {
    if (!detail) return;
    metadataFormValuesRef.current = {
      ownerName: detail.summary.ownerName ?? '',
      experimentDate: detail.summary.experimentDate ?? '',
    };
    setMetadataOpen(true);
  };

  useEffect(() => {
    if (!metadataOpen || !metadataFormValuesRef.current) return;
    metadataForm.setFieldsValue(metadataFormValuesRef.current);
  }, [metadataForm, metadataOpen]);

  const saveMetadata = async () => {
    if (!detail || metadataSaving) return;
    let values: { ownerName: string; experimentDate: string };
    try {
      values = await metadataForm.validateFields();
    } catch {
      return;
    }
    const session = saveSession.current,
      editor = editorRef.current;
    window.clearTimeout(autosaveTimerRef.current);
    setMetadataSaving(true);
    setSaveState('SAVING');
    try {
      await Promise.all(pendingTemplateWrites.current);
      await savePromiseRef.current;
      if (!session.active || saveSession.current !== session) return;
      flushEditorChanges(editor);
      const generation = editGenerationRef.current,
        revision = editor?.getContentRevision?.();
      const saved = await persistDraft(draftModelRef.current(), '实验基本信息已保存', false, {
        ownerName: values.ownerName.trim(),
        experimentDate: values.experimentDate,
      });
      if (!session.active || saveSession.current !== session) return;
      if (saved) {
        setSaveState(
          editGenerationRef.current === generation &&
            editorUnchanged(editorRef.current, editor, revision)
            ? 'SAVED'
            : 'DIRTY',
        );
        setMetadataOpen(false);
      } else {
        setSaveState('DIRTY');
      }
    } catch (error) {
      if (!session.active || saveSession.current !== session) return;
      automaticSaveBlockedRef.current = true;
      setSaveState('DIRTY');
      void message.error(error instanceof Error ? error.message : '实验基本信息保存失败');
    } finally {
      if (session.active && saveSession.current === session) setMetadataSaving(false);
    }
  };

  const performSave = async (silent: boolean): Promise<boolean> => {
    if (!detail) return false;
    const session = saveSession.current,
      editor = editorRef.current;
    const isCurrent = () =>
      session.active && saveSession.current === session && editorRef.current === editor;
    const finishMetric = startOperationMetric('experiment-save');
    try {
      await Promise.all(pendingTemplateWrites.current);
      if (!isCurrent()) return false;
      flushEditorChanges(editor);
      if (!hasUnsavedChanges()) {
        setSaveState('SAVED');
        return true;
      }
      setSaveState('SAVING');
      const generation = editGenerationRef.current,
        revision = editor?.getContentRevision?.();
      const savedDetail = await persistDraft(
        draftModelRef.current(),
        silent ? undefined : '草稿已保存',
        silent,
      );
      if (!isCurrent()) return false;
      if (!savedDetail) {
        setSaveState('DIRTY');
        return false;
      }
      // 保存期间如果继续编辑，保持“未保存”，由自动保存继续落库，
      // 避免把保存前的旧内容当成最新版本。
      setSaveState(
        editGenerationRef.current === generation &&
          editorUnchanged(editorRef.current, editor, revision)
          ? 'SAVED'
          : 'DIRTY',
      );
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      automaticSaveBlockedRef.current = true;
      setSaveState('DIRTY');
      void message.error(error instanceof Error ? error.message : '保存失败，本地内容仍然保留');
      return false;
    } finally {
      if (session.active && saveSession.current === session && editorRef.current !== editor)
        setSaveState('DIRTY');
      finishMetric();
    }
  };

  const save = (silent = false): Promise<boolean> => {
    const owner = saveSession.current;
    if (savePromiseRef.current && saveOwnerRef.current === owner) return savePromiseRef.current;
    const pending = performSave(silent).finally(() => {
      if (savePromiseRef.current === pending) savePromiseRef.current = undefined;
    });
    savePromiseRef.current = pending;
    saveOwnerRef.current = owner;
    return pending;
  };
  saveRef.current = save;

  // 参照模板中心：编辑态停止输入 2 秒后自动保存草稿。
  // 每次编辑都会推进 editRevision，从而重置防抖计时器。
  useEffect(() => {
    if (
      automaticSaveBlockedRef.current ||
      saveState !== 'DIRTY' ||
      statusLocked ||
      !isDesktop ||
      view !== 'edit' ||
      busy ||
      metadataOpen ||
      metadataSaving
    )
      return;
    autosaveTimerRef.current = window.setTimeout(() => {
      void saveRef.current(true);
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(autosaveTimerRef.current);
  }, [
    saveState,
    statusLocked,
    isDesktop,
    view,
    busy,
    editRevision,
    id,
    metadataOpen,
    metadataSaving,
  ]);

  const publish = (action: PublishAction) => {
    if (
      action === 'submit-review' &&
      editModel.importProcessingMode !== 'CONTENT_ONLY' &&
      Array.isArray(editModel.recognizedFields) &&
      (!editModel.recognizedFields.length ||
        editModel.recognizedFields.some((field) => !field.confirmed) ||
        editModel.recognizedRegions?.some((region) => !region.confirmed))
    ) {
      setReviewTrigger((current) => current + 1);
      void message.warning('请先确认 Excel 识别区域与字段绑定，再提交审核');
      return;
    }
    void act(action);
  };

  const hasUnsavedChanges = () => {
    const editor = editorRef.current;
    const baseline = savedEditorRef.current?.editor === editor ? savedEditorRef.current.revision : 0;
    return editGenerationRef.current !== savedGenerationRef.current
      || (editor?.getContentRevision !== undefined && editor.getContentRevision() !== baseline);
  };

  const act = async (action: PublishAction) => {
    if (!detail) return;
    const finishMetric = startOperationMetric(`experiment-${action}`);
    flushEditorChanges(editorRef.current);
    const editor = editorRef.current;
    const baseline =
      savedEditorRef.current?.editor === editor ? savedEditorRef.current.revision : 0;
    if (
      saveState !== 'SAVED' ||
      savePromiseRef.current ||
      editGenerationRef.current !== savedGenerationRef.current ||
      (editor?.getContentRevision && editor.getContentRevision() !== baseline)
    ) {
      void message.warning('当前内容尚未保存，请先保存后再执行流程操作');
      finishMetric();
      return;
    }
    setBusy(true);
    const session = saveSession.current;
    const isCurrent = () => session.active && saveSession.current === session;
    const resume = pauseWorkspaceInputs(workspaceRootRef.current);
    try {
      const updated = await actExperiment(id, action, detail.summary.revision);
      if (!isCurrent()) return;
      detailRef.current = updated;
      setDetail(updated);
      // Workflow-only acknowledgements cannot replace the editor's workbook.
      setEditModel(current => ({ ...current,
        templateDataReview: updated.editModel.templateDataReview,
        importDataReview: updated.editModel.importDataReview,
      }));
      setTemplateReview(current => current ? { ...current, confirmed: Boolean(updated.editModel.templateDataReview?.confirmed) } : current);
      if (['VOIDED', 'APPROVED', 'COMPLETED'].includes(updated.summary.status)
        || (updated.summary.status === 'PENDING_REVIEW' && !canApprove)) {
        setView('preview');
        if (labDefinition(editModel.documentSnapshot ?? snapshot) && !presentationSnapshot) void loadPresentation(updated);
      }
      void message.success('状态已更新');
    } catch (error) {
      if (isCurrent())
        void message.error(error instanceof Error ? error.message : '实验状态更新失败');
    } finally {
      resume();
      if (isCurrent()) setBusy(false);
      finishMetric();
    }
  };

  const applyReviewAction = async () => {
    if (!detail || !reviewAction) return;
    if (!reviewReason.trim()) {
      void message.warning(voiding ? '请填写作废原因' : '请填写驳回原因');
      return;
    }
    setBusy(true);
    const session = saveSession.current;
    const finishMetric = startOperationMetric(`experiment-${reviewAction}`);
    try {
      const updated = await actExperiment(id, reviewAction, detail.summary.revision, reviewReason.trim());
      if (!session.active || saveSession.current !== session) return;
      presentationGeneration.current++;
      detailRef.current = updated;
      setDetail(updated);
      setEditModel(current => ({ ...current, templateDataReview: updated.editModel.templateDataReview,
        importDataReview: updated.editModel.importDataReview }));
      setPresentationSnapshot(undefined);
      setPresentationLocations({});
      setView(reviewAction === 'return' && canUpdate ? 'edit' : 'preview');
      setReviewAction(undefined);
      setReviewReason('');
      void message.success(voiding ? '实验已作废' : '实验审核已驳回');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : voiding ? '作废失败' : '驳回失败');
    } finally {
      if (session.active && saveSession.current === session) setBusy(false);
      finishMetric();
    }
  };

  const reviseCompletedExperiment = () => {
    if (!detail || detail.summary.status !== 'COMPLETED') return;
    modal.confirm({
      title: '创建修订版本？',
      content: '当前已完成版本会永久保留；系统将复制其内容，创建一个新的草稿版本供修改。',
      okText: '创建修订',
      cancelText: '取消',
      onOk: async () => {
        setBusy(true);
        try {
          await createRevision(id, detail.summary.revision, '修改已完成实验');
          void message.success('已创建修订草稿，原完成版本未改变');
          await load();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const exportRecord = async (exportView: 'RESULT' | 'BLANK' = 'RESULT') => {
    if (!detail) return;
    setExporting(true);
    try {
      if (view === 'edit' && saveState !== 'SAVED' && !(await save())) return;
      const blob = await exportExperiment(id, exportView);
      const extension = documentFormatOf(detail.editModel) === 'word' ? 'docx' : 'xlsx';
      // The export endpoint exports the current experiment revision, while
      // the version list only contains published versions. Use the current
      // summary version so draft revisions are named correctly as well.
      const versionSuffix = `-V${detail.summary.versionNo || 1}`;
      downloadBlob(
        blob,
        `${detail.summary.title || detail.summary.experimentNo}${versionSuffix}.${extension}`,
      );
      void message.success('实验已导出');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '实验导出失败');
    } finally {
      setExporting(false);
    }
  };

  const openTemplateDraft = async () => {
    if (!detail || view === 'versions' || statusIsVoided(detail.summary.status)) return;
    templateDraftNameRef.current = `${detail.summary.title}模板`.slice(0, 160);
    setTemplateDraftOpen(true);
    try {
      setTemplateCategories(await templateApi.listCategories());
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '模板分类加载失败');
    }
  };

  useEffect(() => {
    if (!templateDraftOpen) return;
    templateDraftForm.setFieldsValue({ name: templateDraftNameRef.current });
  }, [templateDraftForm, templateDraftOpen]);

  const createTemplateDraft = async () => {
    if (!detail || templateDraftSaving) return;
    let values: { name: string; categoryId: string };
    try {
      values = await templateDraftForm.validateFields();
    } catch {
      return;
    }
    const proceed = async () => {
      setTemplateDraftSaving(true);
      try {
        const draft = await templateApi.createFromExperiment(id, {
          name: values.name.trim(),
          categoryId: values.categoryId,
        });
        setTemplateDraftOpen(false);
        void message.success('模板草稿已生成');
        navigate(`/templates/${draft.versionId}/workspace`);
      } catch (error) {
        void message.error(error instanceof Error ? error.message : '生成模板草稿失败');
      } finally {
        setTemplateDraftSaving(false);
      }
    };
    if (saveState !== 'SAVED') {
      modal.confirm({
        title: '先保存当前实验？',
        content: '当前实验内容尚未保存。确认后系统会先保存，保存成功后再生成模板草稿。',
        okText: '保存并生成',
        cancelText: '取消',
        onOk: async () => {
          setTemplateDraftSaving(true);
          try {
            if (await save()) await proceed();
          } finally {
            setTemplateDraftSaving(false);
          }
        },
      });
      return;
    }
    await proceed();
  };

  const changeView = async (key: WorkspaceView) => {
    const session = saveSession.current;
    if (key === 'preview' && labDefinition(editModel.documentSnapshot ?? snapshot)) {
      if (view === 'edit' && saveState !== 'SAVED' && !(await save())) return;
      const full = view === 'edit' ? editorRef.current?.getSnapshot() : undefined;
      if (full) setSnapshot(full);
      const current = detailRef.current;
      if (!current) return;
      try {
        const projected = await getExperimentPresentation(id, current.summary.revision);
        if (!session.active || saveSession.current !== session || detailRef.current?.summary.revision !== current.summary.revision) return;
        setPresentationSnapshot(projected.snapshot);
        setPresentationLocations(projected.locationMap);
      } catch (error) {
        void message.error(error instanceof Error ? error.message : '结果预览失败');
        return;
      }
    }
    if (saveState !== 'SAVED' && key === 'versions') {
      void message.warning('当前内容尚未保存，请先保存后再查看版本记录');
      return;
    }
    if (key === 'versions') {
      try {
        const history = await listVersions(id);
        if (!session.active || saveSession.current !== session) return;
        setVersions(history);
      } catch (error) {
        void message.error(error instanceof Error ? error.message : '版本读取失败');
        return;
      }
    }
    setSelectedVersion(undefined);
    if (key === 'versions') { setVersionDrawerOpen(true); return; }
    setWorkbenchSelection(undefined);
    setFieldSelectionRequest(undefined);
    setView(key);
  };

  if (loadError) {
    return (
      <Result
        status="error"
        title="实验本加载失败"
        subTitle={loadError}
        extra={<Button onClick={goBack}>返回</Button>}
      />
    );
  }
  if (!detail || !snapshot) return <ContentLoading label="下载文档…" />;

  const status = detail.summary.status;
  // 与数据中心一致：预览走预览接口，下载走原文件地址（浏览器原生下载）。
  const sourceFile: FilePreviewDescriptor | undefined = detail.sourceFileId
    ? {
        fileName: detail.editModel.sourceFileName || detail.summary.title || '实验原文',
        load: () => fetchFilePreviewBlob(detail.sourceFileId!),
        downloadUrl: fileContentUrl(detail.sourceFileId),
      }
    : undefined;
  const sourceIsImage = /\.(png|jpe?g|gif|webp|bmp|tiff?)$/i.test(sourceFile?.fileName ?? '');
  const readonly = statusLocked || !canEdit;
  const editable = !readonly && isDesktop && view === 'edit';
  // 无模板导入只编辑原文，不要求单元格或识别字段核对。
  const contentOnlyImport = editModel.importProcessingMode === 'CONTENT_ONLY';
  const unifiedDefinition = contentOnlyImport ? undefined : labDefinition(editModel.documentSnapshot ?? snapshot);
  const showExcelRecognition =
    !contentOnlyImport &&
    !templateReview && !currentInstance &&
    documentFormatOf(editModel, snapshot) === 'excel' &&
    Array.isArray(editModel.recognizedFields);
  const pendingNumericRows = unifiedWorkbench ? pendingReadings(editModel) : [];
  const templateDataConfirmed = Boolean(
    !pendingNumericRows.length &&
    (templateReview?.confirmed ?? true) &&
    saveState === 'SAVED' &&
    editModel.templateDataReview?.confirmed &&
    editModel.templateDataReview.confirmedRevision === detail.summary.revision,
  );
  const importedData =
    !contentOnlyImport &&
    (detail.summary.sourceType === 'EXCEL_IMPORT' ||
      (detail.summary.sourceType === 'OCR_IMPORT' && Boolean(editModel.sourceImportJobId)));
  const importedFromTemplate =
    importedData && Boolean(editModel.sourceImportJobId) && Boolean(templateReview);
  const importDataConfirmed = Boolean(
    !pendingNumericRows.length &&
    importedData &&
    saveState === 'SAVED' &&
    editModel.importDataReview?.confirmed &&
    editModel.importDataReview.confirmedRevision === detail.summary.revision,
  );
  const pendingFieldCount =
    editModel.recognizedFields?.filter((field) => !field.confirmed).length ?? 0;
  const pendingRegionCount =
    editModel.recognizedRegions?.filter((region) => !region.confirmed).length ?? 0;
  const recognitionFailed =
    editModel.recognitionSummary?.modelStatus === 'FAILED' && !editModel.recognizedFields?.length;
  const needsRecognitionReview =
    recognitionFailed ||
    !editModel.recognizedFields?.length ||
    pendingFieldCount > 0 ||
    pendingRegionCount > 0;
  const publishAction: PublishAction | undefined =
    status === 'DRAFT' || status === 'PENDING'
      ? 'submit-review'
      : status === 'IN_PROGRESS' || status === 'RETURNED'
        ? 'submit-review'
        : status === 'PENDING_REVIEW'
          ? 'approve'
          : status === 'APPROVED'
            ? 'publish'
            : undefined;
  const runAnnotation = async <T,>(operation: () => Promise<T>, onSuccess: (value: T) => void): Promise<boolean> => {
    setAnnotationBusy(true);
    try {
      const result = await operation();
      onSuccess(result);
      return true;
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '标注操作失败');
      return false;
    } finally {
      setAnnotationBusy(false);
    }
  };
  const captureAnnotationAnchor = (): string | undefined => {
    const editor = editorRef.current;
    const format = documentFormatOf(editModel, snapshot);
    const selected = format === 'word' ? editor?.getDocumentSelection?.() : editor?.getSelection?.();
    if (!selected) return undefined;
    const anchor: ExperimentAnnotationAnchor = format === 'word'
      ? { type: 'DOC', ...selected as { start: number; end: number; quote: string } }
      : { type: 'SHEET', ...selected as EditorSelection };
    annotationAnchorRef.current = anchor;
    return anchor.type === 'SHEET' ? `${anchor.sheetName} ${anchor.address}` : anchor.quote.slice(0, 40);
  };
  const addAnnotation = async (note: string): Promise<boolean> => {
    if (!annotationAnchorRef.current) captureAnnotationAnchor();
    const anchor = annotationAnchorRef.current;
    if (!anchor) { void message.warning('请先在实验内容中选中标注位置'); return false; }
    if (saveState !== 'SAVED' && !(await save())) return false;
    return runAnnotation(() => createExperimentAnnotation(id, anchor, note), item => {
      setAnnotations(current => [item, ...current]);
      annotationAnchorRef.current = undefined;
    });
  };
  const updateAnnotation = (item: ExperimentReviewAnnotation, note: string) =>
    runAnnotation(() => updateExperimentAnnotation(id, item, note), updated =>
      setAnnotations(current => current.map(candidate => candidate.id === updated.id ? updated : candidate)));
  const removeAnnotation = async (item: ExperimentReviewAnnotation) => {
    await runAnnotation(() => deleteExperimentAnnotation(id, item), () =>
      setAnnotations(current => current.filter(candidate => candidate.id !== item.id)));
  };
  const handleAnnotation = async (item: ExperimentReviewAnnotation, handled: boolean) => {
    await runAnnotation(() => setExperimentAnnotationHandled(id, item, handled), updated =>
      setAnnotations(current => current.map(candidate => candidate.id === updated.id ? updated : candidate)));
  };
  const focusAnnotation = (item: ExperimentReviewAnnotation): boolean => {
    if (item.versionId !== detail.currentVersionId) {
      void message.warning('这是历史版本标注，请在版本记录中查看对应实验内容');
      return false;
    }
    const currentSnapshot = editorRef.current?.getSnapshot() ?? snapshot;
    const location = resolveAnnotationLocation(item.anchor, currentSnapshot);
    if (!location) { void message.warning('标注位置已变化，请按位置说明查找'); return false; }
    const focus = () => {
      if (location.type === 'SHEET') editorRef.current?.focusRange?.(location.sheetId, location.address);
      else editorRef.current?.focusDocumentRange?.(location.start, location.end);
    };
    if (view === 'versions') {
      setView('preview');
      window.setTimeout(focus, 250);
    } else focus();
    return true;
  };
  const workspaceMeta = (
    <>
      <span className="workspace-meta-item">V{detail.summary.versionNo || 1}</span>
      {showExcelRecognition ? (
        <span className="workspace-meta-item">
          <FileExcelOutlined /> Excel
        </span>
      ) : null}
      <StatusTag status={status} label={STATUS_TEXT[status]} />
      {showExcelRecognition ? (
        <Tag color="blue">
          审核：{pendingFieldCount || pendingRegionCount ? '待确认' : '已确认'}
        </Tag>
      ) : null}
      {!contentOnlyImport && (templateReview || editModel.templateDataReview?.required) && !importedData ? (
        <Tag color={templateDataConfirmed ? 'success' : 'warning'}>
          数据：{templateDataConfirmed ? '已核对' : '待核对'}
        </Tag>
      ) : null}
      {importedData ? (
        <Tag color={importDataConfirmed ? 'success' : 'warning'}>
          数据：{importDataConfirmed ? '已核对' : '待核对'}
        </Tag>
      ) : null}
    </>
  );
  const workspaceActions = (
    <Space wrap className="experiment-workspace-actions">
      <SaveStateBadge state={saveState} />
      <div className="template-view-actions" role="group" aria-label="实验视图">
        {canEdit && !statusLocked && <Button size="small" type={view === 'edit' ? 'primary' : 'default'} onClick={() => void changeView('edit')}>编辑</Button>}
        <Button size="small" type={view === 'preview' ? 'primary' : 'default'} icon={<EyeOutlined />} onClick={() => void changeView('preview')}>预览</Button>
        <Button size="small" icon={<HistoryOutlined />} onClick={() => void changeView('versions')}>版本记录</Button>
      </div>
      <Space wrap className="experiment-workspace-auxiliary-actions">
      <ReviewHistoryButton items={detail.reviews} />
      <Button icon={<CommentOutlined />} onMouseDown={() => { captureAnnotationAnchor(); }}
        onClick={() => setAnnotationsOpen(true)}>
        标注{annotations.filter(item => !item.handled && item.versionId === detail.currentVersionId).length
          ? ` (${annotations.filter(item => !item.handled && item.versionId === detail.currentVersionId).length})` : ''}
      </Button>
      <Button
        className="workspace-export-button"
        icon={<DownloadOutlined />}
        loading={exporting}
        onClick={() => void exportRecord()}
      >
        导出
      </Button>
      {unifiedDefinition && (
        <Button loading={exporting} onClick={() => void exportRecord('BLANK')}>
          导出手写空白表
        </Button>
      )}
      {sourceFile ? (
        <Button
          type="primary"
          ghost
          icon={<EyeOutlined />}
          onClick={() => setPreviewSource(sourceFile)}
        >
          预览原文件
        </Button>
      ) : null}
      {sourceFile ? (
        <Button
          icon={<DownloadOutlined />}
          onClick={() =>
            void downloadPreviewFile(sourceFile).catch(
              (error) =>
                void message.error(error instanceof Error ? error.message : '原文件下载失败'),
            )
          }
        >
          {sourceIsImage ? '原图下载' : '原文下载'}
        </Button>
      ) : null}
      {status === 'COMPLETED' && (!requestedVersion || requestedVersion === detail.currentVersionId) && (
        <Can permission="eln.view.approve">
          <Button danger loading={busy} onClick={() => { setReviewReason(''); setReviewAction('void'); }}>
            作废实验
          </Button>
        </Can>
      )}
      <Can permission="template.create">
        <Button
          disabled={view === 'versions' || status === 'VOIDED'}
          onClick={() => void openTemplateDraft()}
        >
          另存为模板
        </Button>
      </Can>
      </Space>
      {!readonly && <Button onClick={openMetadataEditor}>编辑基本信息</Button>}
      <Button
        type="default"
        icon={<SaveOutlined />}
        disabled={!editable}
        loading={saveState === 'SAVING'}
        onClick={() => void save()}
      >
        保存草稿
      </Button>
      {publishAction === 'submit-review' ? (
        <Can permission="eln.view.submit">
          <Button
            type="primary"
            className="workspace-publish-button"
            loading={busy}
            disabled={!editable || saveState !== 'SAVED'}
            onClick={() => publish('submit-review')}
          >
            提交审核
          </Button>
        </Can>
      ) : null}
      {publishAction === 'approve' ? (
        <>
          <Can permission="eln.view.approve">
            <Button
              type="primary"
              className="workspace-publish-button"
              loading={busy}
              disabled={saveState !== 'SAVED'}
              onClick={() => publish('approve')}
            >
              审核通过
            </Button>
          </Can>
          <Can permission="eln.view.approve">
            <Button
              danger
              loading={busy}
              onClick={() => {
                setReviewReason('');
                setReviewAction('return');
              }}
            >
              驳回
            </Button>
          </Can>
        </>
      ) : null}
      {publishAction === 'publish' ? (
        <Can permission="eln.view.publish">
          <Button type="primary" className="workspace-publish-button" loading={busy}
            disabled={saveState !== 'SAVED'} onClick={() => publish('publish')}>
            发布
          </Button>
        </Can>
      ) : null}
      {status === 'COMPLETED' && (
        <Can permission="eln.view.update">
          <Button loading={busy} onClick={reviseCompletedExperiment}>创建修订</Button>
        </Can>
      )}
    </Space>
  );
  const workspaceNavigation = undefined;
  const workspaceDialogs = (
    <>
      <Drawer title="版本记录" open={versionDrawerOpen} onClose={() => { setVersionDrawerOpen(false); setSelectedVersion(undefined); }} width="min(600px, 100vw)" className="template-version-history-drawer">
        {selectedVersion ? <ExperimentHistoricalVersion version={selectedVersion} onBack={() => setSelectedVersion(undefined)} /> : <VersionView versions={versions} onChangeVersion={setSelectedVersion} />}
      </Drawer>
      <ExperimentAnnotationPanel open={annotationsOpen} onClose={() => setAnnotationsOpen(false)}
        annotations={annotations} currentVersionId={detail.currentVersionId}
        canAdd={status === 'PENDING_REVIEW' && canApprove}
        loadError={annotationError} onRetry={() => void reloadAnnotations()}
        returned={status === 'RETURNED'} viewerId={viewerId}
        canReopen={status === 'PENDING_REVIEW' && canApprove} busy={annotationBusy}
        onAdd={addAnnotation} onUpdate={updateAnnotation} onDelete={removeAnnotation}
        onHandled={handleAnnotation} onFocus={focusAnnotation} onCaptureAnchor={captureAnnotationAnchor} />
      <FilePreviewModal
        open={Boolean(previewSource)}
        file={previewSource}
        onClose={() => setPreviewSource(undefined)}
      />

      <FormModal form={templateDraftForm}
        title={unifiedDefinition ? '创建公共模板修订草稿' : '另存为模板'}
        open={templateDraftOpen}
        okText="生成模板草稿"
        cancelText="取消"
        confirmLoading={templateDraftSaving}
        onCancel={() => setTemplateDraftOpen(false)}
        onOk={() => createTemplateDraft()}
        destroyOnHidden
      >
        <Form form={templateDraftForm} layout="vertical" preserve={false}>
          <Form.Item
            name="name"
            label="模板名称"
            rules={[{ required: true, whitespace: true, message: '请输入模板名称' }]}
          >
            <Input maxLength={160} showCount placeholder="请输入模板名称" />
          </Form.Item>
          <Form.Item
            name="categoryId"
            label="模板分类"
            rules={[{ required: !unifiedDefinition, message: '请选择模板分类' }]}
          >
            <Select
              placeholder="请选择现有模板分类"
              options={templateCategories.map((category) => ({
                value: category.id,
                label: category.name,
              }))}
              notFoundContent="暂无可用模板分类"
            />
          </Form.Item>
          <Alert
            type="warning"
            showIcon
            message={
              unifiedDefinition
                ? '将本次增加的项目和版式保存为原公共模板的新版本草稿，清空实验填写值。经审核发布后供后续实验使用，现有记录保持原版本。'
                : '将复制当前实验的版式和正文。系统仅不带入实验编号、日期、负责人及项目关联等平台信息；文档中的实验值会原样保留，请在模板编辑页清理后再提交审核。'
            }
          />
        </Form>
      </FormModal>

      <FormModal form={metadataForm}
        title="编辑实验基本信息"
        open={metadataOpen}
        okText="保存"
        cancelText="取消"
        confirmLoading={metadataSaving}
        onCancel={() => setMetadataOpen(false)}
        onOk={() => saveMetadata()}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary">
          无模板导入默认使用当前登录人和上传当天，可在这里确认或调整。
        </Typography.Paragraph>
        <Form form={metadataForm} layout="vertical">
          <Form.Item
            name="ownerName"
            label="负责人"
            rules={[{ required: true, whitespace: true, message: '请输入负责人' }]}
          >
            <Input maxLength={100} placeholder="请输入负责人" />
          </Form.Item>
          <Form.Item
            name="experimentDate"
            label="实验日期"
            rules={[{ required: true, message: '请选择实验日期' }]}
          >
            <Input type="date" />
          </Form.Item>
        </Form>
      </FormModal>

      <FormModal draft={reviewReason}
        title={voiding ? '作废实验' : '驳回'}
        open={Boolean(reviewAction)}
        okText={voiding ? '确认作废' : '确认驳回'}
        cancelText="取消"
        confirmLoading={busy}
        onCancel={() => setReviewAction(undefined)}
        onOk={() => applyReviewAction()}
        destroyOnHidden
      >
        {voiding && <Typography.Paragraph type="secondary">本次读数将退出后续优化，原实验版本与已有轮次保留。</Typography.Paragraph>}
        <Form layout="vertical">
          <Form.Item label={voiding ? '作废原因' : '驳回原因'} required>
            <Input.TextArea
              rows={4}
              maxLength={500}
              showCount
              value={reviewReason}
              onChange={(event) => setReviewReason(event.target.value)}
              placeholder={voiding ? '请说明作废原因' : '请说明需要补充或修改的内容'}
            />
          </Form.Item>
        </Form>
      </FormModal>
    </>
  );
  const focusInstanceBinding = (binding: TemplateBinding) => {
    const displayed = view === 'preview' && presentationSnapshot ? resultBinding(binding, presentationSnapshot, presentationLocations) : binding;
    if (displayed) editorRef.current?.focusBinding(displayed);
  };
  const editInstanceFieldDefinition = (item: FieldDefinitionReviewItem) => {
    useAppStore.getState().setFieldPanelCollapsed(false);
    setFieldSelectionRequest({ fieldId: item.fieldId });
    setFieldTab('properties');
    const binding = currentInstance?.mapping.find(candidate => candidate.bindingId === item.bindingId);
    if (binding) focusInstanceBinding(binding);
  };
  const confirmInstanceFieldDefinition = async (item: FieldDefinitionReviewItem) => {
    if (!currentInstance || !editable) return;
    window.clearTimeout(autosaveTimerRef.current);
    try {
      await savePromiseRef.current;
      const field = currentInstance.model.fields.find(candidate => candidate.id === item.fieldId);
      if (!field) throw new Error('未找到需要确认的字段');
      const next = updateWorkbookField(currentInstance, item.fieldId, {
        ...(field.experimentSemanticStatus === 'NEEDS_REVIEW'
          ? { experimentSemanticStatus: 'CONFIRMED' as const }
          : {}),
      });
      const editor = editorRef.current;
      if (editor?.setTemplateInstance) await editor.setTemplateInstance(next);
      else markDirty();
      const base = currentDraftModel();
      let nextSnapshot = editor?.getSnapshot() ?? base.documentSnapshot;
      if (nextSnapshot) {
        nextSnapshot = structuredClone(nextSnapshot);
        writeWorkbookInstance(nextSnapshot, next);
      }
      const nextModel: ExperimentModel = {
        ...base,
        ...(nextSnapshot ? { documentSnapshot: nextSnapshot } : {}),
        templateInstance: next,
      };
      setEditModel(nextModel);
      const generation = editGenerationRef.current;
      const revision = editor?.getContentRevision?.();
      setSaveState('SAVING');
      const saved = await persistDraft(nextModel, undefined, true);
      if (!saved) throw new Error('字段确认尚未保存，请重试');
      setSaveState(
        generation === editGenerationRef.current
          && editorUnchanged(editorRef.current, editor, revision)
          ? 'SAVED'
          : 'DIRTY',
      );
      void message.success(`字段“${field.name}”已确认并保存`);
    } catch (error) {
      automaticSaveBlockedRef.current = true;
      setSaveState('DIRTY');
      void message.error(error instanceof Error ? error.message : '字段确认失败');
      throw error;
    }
  };
  const instanceStructureEditor = currentInstance ? (panelView: FieldPanelView, onPanelViewChange: (view: 'structure' | 'properties') => void) => <InstanceFieldEditor view={panelView} onViewChange={onPanelViewChange} getSelection={() => editorRef.current?.getSelection?.()} getSnapshot={() => editorRef.current?.getSnapshot()} instance={currentInstance} ownerId={id} editable={editable && !busy} selection={workbenchSelection}
    hiddenFieldIds={hiddenFieldIds} displayBindings={displayBindings} fieldSelectionRequest={fieldSelectionRequest}
    onFocusBinding={focusInstanceBinding}
    onChange={next => { void editorRef.current?.setTemplateInstance?.(next); markDirty(); }}
    onFocus={field => { const b=currentInstance.mapping.find(b=>b.bindingId===field.bindingId);if(b)focusInstanceBinding(b); }}
    /> : undefined;
  const workspaceCanvas = (
    <Suspense fallback={<ContentLoading label="加载编辑器…" />}>
      <ExperimentWorkbookImageNotice experimentId={id} snapshot={snapshot} originalUrl={sourceFile?.downloadUrl} />
      {documentFormatOf(editModel, snapshot) === 'word' ? (
        <div className={view === 'preview' ? 'document-readonly' : undefined}>
          <DocsEditor
            ref={editorRef}
            imageOcr={editModel.embeddedImageOcr}
            snapshot={snapshot}
            editable={editable}
            onDirty={() => {
              markDirty();
              if (unifiedDefinition) syncTemplateWorkbook();
            }}
          />
        </div>
      ) : (
        <div className={view === 'preview' ? 'document-readonly' : undefined}>
          <SheetsEditor
            ref={editorRef}
            imageOcr={editModel.embeddedImageOcr}
            snapshot={
              view === 'preview' && unifiedDefinition
                ? (presentationSnapshot ?? snapshot)
                : snapshot
            }
            bindings={displayBindings ?? recognizedBindings}
            editable={editable}
            onEditorValue={handleRecognizedValue}
            onSelectionChange={handleCoordinateSelection}
            onDirty={() => {
              markDirty();
              if (unifiedDefinition) syncTemplateWorkbook();
            }}
            instance={view === 'preview' ? undefined : currentInstance}
            onInstanceChange={(next) => {
              const live = editorRef.current?.getSnapshot();
              if (live) setEditModel(current => ({ ...current, documentSnapshot: live, templateInstance: next }));
              markDirty();
            }}
          />
        </div>
      )}
    </Suspense>
  );
  const workspaceContent = (
    <>
      {!!editModel.sourceMetadataGaps?.length && <Alert type="info" showIcon
        message={`原资料有 ${editModel.sourceMetadataGaps.length} 处题目、实验人或日期未记录，已按原文留空。`}
        description={<details><summary>查看缺项和来源位置</summary>
          {editModel.sourceMetadataGaps.map((gap, index) => <div key={`${gap.sheetName}-${gap.address}-${index}`}>{gap.sheetName} · {gap.address} · {gap.label}：{gap.reason}</div>)}
        </details>} />}
      {view === 'versions' ? (
        selectedVersion ? (
          <ExperimentHistoricalVersion
            version={selectedVersion}
            onBack={() => setSelectedVersion(undefined)}
          />
        ) : (
          <VersionView versions={versions} onChangeVersion={setSelectedVersion} />
        )
      ) : (
        <div className="workspace-main-stage">
          {showExcelRecognition ? (
            <div
              className="experiment-recognition-status recognition-status-bar"
              data-tone={needsRecognitionReview ? 'pending' : 'complete'}
              role="status"
            >
              <div className="recognition-status-content">
                <span className="recognition-status-icon">
                  {needsRecognitionReview ? <RobotOutlined /> : <CheckCircleOutlined />}
                </span>
                <strong>
                  {recognitionBusy
                    ? '正在重新识别实验工作簿'
                    : recognitionFailed
                      ? '智能识别未完成'
                      : needsRecognitionReview
                        ? 'AI 识别待确认'
                        : 'AI 识别已完成'}
                </strong>
                <span>
                  {recognitionBusy
                    ? `识别进度 ${recognitionProgress ?? 0}%`
                    : needsRecognitionReview
                      ? `区域 ${editModel.recognizedRegions?.length ?? 0} ｜ 字段 ${editModel.recognizedFields?.length ?? 0} ｜ 待确认字段 ${pendingFieldCount} ｜ 结构冲突 0`
                      : `区域 ${editModel.recognizedRegions?.length ?? 0} ｜ 字段 ${editModel.recognizedFields?.length ?? 0}`}
                </span>
              </div>
              {recognitionBusy ? (
                <Progress
                  className="recognition-inline-progress"
                  percent={recognitionProgress ?? 0}
                  showInfo={false}
                />
              ) : null}
              <Space size={6}>
                <Button
                  size="small"
                  onClick={() => {
                    setImportPanelTab('recognition');
                    setReviewTrigger((current) => current + 1);
                  }}
                >
                  开始确认
                </Button>
                <Button
                  size="small"
                  icon={<ThunderboltOutlined />}
                  disabled={!editable || recognitionBusy || pendingFieldCount === 0}
                  onClick={confirmAllRecognizedFields}
                >
                  一键确认全部字段
                </Button>
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  disabled={!editable}
                  loading={recognitionBusy}
                  onClick={() =>
                    void restartRecognition().catch(
                      (error) =>
                        void message.error(error instanceof Error ? error.message : '重新识别失败'),
                    )
                  }
                >
                  重新识别
                </Button>
              </Space>
            </div>
          ) : null}
          <div
            className={`template-workspace-grid prototype-workspace-grid ${!contentOnlyImport && (showExcelRecognition || templateReview || importedData || unifiedDefinition) ? 'has-field-bindings' : ''}`}
          >
            <main className={`workspace-canvas ${view === 'preview' ? 'is-preview' : ''}`}>
              {workspaceCanvas}
            </main>
            {!unifiedDefinition && (importedData || showExcelRecognition) ? (
              <div className="experiment-import-review-column">
                {importedData && showExcelRecognition ? (
                  <div
                    className="experiment-import-review-tabs"
                    role="tablist"
                    aria-label="导入数据面板"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={importPanelTab === 'data'}
                      onClick={() => setImportPanelTab('data')}
                    >
                      数据核对
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={importPanelTab === 'recognition'}
                      onClick={() => setImportPanelTab('recognition')}
                    >
                      识别字段
                    </button>
                  </div>
                ) : null}
                {importedData &&
                !importedFromTemplate &&
                (importPanelTab === 'data' || !showExcelRecognition) ? (
                  <ExperimentImportDataPanel
                    snapshot={editModel.documentSnapshot ?? snapshot}
                    confirmed={importDataConfirmed}
                    editable={editable}
                    busy={busy}
                    onConfirm={() => void confirmTemplateData()}
                  />
                ) : null}
                {importedFromTemplate && templateReview ? (
                  <ExperimentTemplateDataPanel
                    structureEditor={instanceStructureEditor}
                    workbook={currentInstance && !unifiedDefinition ? instanceWorkbookView(editModel.documentSnapshot ?? snapshot, currentInstance, editable) : undefined}
                    review={templateReview}
                    values={editModel.dynamicValues ?? {}}
                    importedSnapshot={editModel.documentSnapshot ?? snapshot}
                    editable={editable}
                    confirmed={importDataConfirmed}
                    busy={busy}
                    onChange={changeTemplateValue}
                    onFocus={(bindingId) => {
                      const binding = recognizedBindings.find(
                        (item) => item.bindingId === bindingId,
                      );
                      if (binding) editorRef.current?.focusBinding(binding);
                    }}
                    onConfirm={() => void confirmTemplateData()}
                  />
                ) : null}
                {showExcelRecognition && (!importedData || importPanelTab === 'recognition') ? (
                  <ExperimentFieldReviewPanel
                    fields={editModel.recognizedFields ?? []}
                    regions={editModel.recognizedRegions ?? []}
                    editable={editable}
                    onUpdateField={updateRecognizedField}
                    onConfirmRegion={updateRecognizedRegion}
                    onFocusField={(fieldId) => {
                      const binding = recognizedBindings.find((item) => item.fieldId === fieldId);
                      if (binding) editorRef.current?.focusBinding(binding);
                    }}
                    onFocusRegion={(regionId) => {
                      const region = editModel.recognizedRegions?.find(
                        (item) => item.id === regionId,
                      );
                      if (!region) return;
                      editorRef.current?.focusBinding({
                        bindingId: region.bindingId || region.id,
                        dataPath: region.dataPath,
                        role: 'REPEAT_REGION',
                        mappingKind: 'REPEAT_REGION',
                        locatorType: region.locatorType || 'TABLE_REGION',
                        locator: region.locator,
                        syncDirection: 'DATA_TO_EDITOR',
                        primaryBinding: true,
                        bindingStatus: 'VALID',
                      });
                    }}
                    onAddField={(regionId) => {
                      const fieldId = generateUUID();
                      setEditModel((current) => ({
                        ...current,
                        recognizedFields: [
                          ...(current.recognizedFields ?? []),
                          {
                            id: fieldId,
                            bindingId: fieldId,
                            parentBindingId: '',
                            name: '新字段',
                            groupName: '基本信息',
                            regionId: regionId ?? '',
                            fieldCode: '',
                            dataPath: '',
                            mappingKind: regionId ? 'REPEAT_FIELD' : 'SCALAR',
                            repeatAxis: 'UNKNOWN',
                            locatorType: 'CELL_RANGE',
                            standardMatchStatus: 'UNMATCHED',
                            confirmed: false,
                            confidence: 1,
                            locator: {},
                          },
                        ],
                      }));
                      markDirty();
                    }}
                    onDeleteField={(fieldId) => {
                      setEditModel((current) => ({
                        ...current,
                        recognizedFields: current.recognizedFields?.filter(
                          (field) => field.id !== fieldId,
                        ),
                      }));
                      markDirty();
                    }}
                    picking={coordinatePicking}
                    onPickCoordinate={(fieldId, target) =>
                      setCoordinatePicking({ fieldId, target })
                    }
                    reviewTrigger={reviewTrigger}
                  />
                ) : null}
              </div>
            ) : null}
            {!contentOnlyImport && templateReview && !importedFromTemplate && !unifiedDefinition ? (
              <ExperimentTemplateDataPanel
                    structureEditor={instanceStructureEditor}
                    workbook={currentInstance && !unifiedDefinition ? instanceWorkbookView(editModel.documentSnapshot ?? snapshot, currentInstance, editable) : undefined}
                review={templateReview}
                values={editModel.dynamicValues ?? {}}
                editable={editable}
                confirmed={templateDataConfirmed}
                busy={busy}
                onChange={changeTemplateValue}
                onFocus={(bindingId) => {
                  const binding = recognizedBindings.find((item) => item.bindingId === bindingId);
                  if (binding) editorRef.current?.focusBinding(binding);
                }}
                onConfirm={() => void confirmTemplateData()}
              />
            ) : null}
          </div>
        </div>
      )}
    </>
  );
  if (unifiedDefinition && unifiedWorkbench) {
    const { definitionReviews, remainingIssues, workbook } = unifiedWorkbench;
    const cellLink = (sheet?: string, address?: string) => {
      if (!address) return undefined;
      const target = displayedAddress(address);
      const sheetId = sheet ?? (workbook.sheets?.length === 1 ? workbook.sheets[0]?.sheetId : undefined);
      if (!target) return <span title="该位置在编辑视图中显示">原表 {address}</span>;
      if (!sheetId) return <span>{target}</span>;
      return <Button type="link" size="small" title={target === address ? undefined : `原表 ${address}`}
        onClick={() => editorRef.current?.focusCell?.(sheetId, target)}>{target}</Button>;
    };
    const selectField = (field: DataFieldValueView) => {
      if (field.sheetId && field.address)
        editorRef.current?.focusCell?.(field.sheetId, field.address);
    };
    const rows = pendingNumericRows;
    const notices = remainingIssues.filter(issue => !(
      (issue.code === 'FORMULA_INCOMPLETE' || issue.code === 'VALUE_CONFLICT') &&
      rows.some(r => r.sourceRefs[0].cellRange === issue.address && (!issue.sheetId || issue.sheetId === r.sourceRefs[0].sheetId))
    ));
    const correctCell = async (sheet:string, address:string, value:string) => {
      if (!editable || !editorRef.current?.writeCell) throw new Error('当前无法修改单元格');
      await editorRef.current.writeCell(sheet, address, value);
      syncTemplateWorkbook();
      markDirty();
      if (!(await saveRef.current(true))) throw new Error('修正值尚未保存，请重试');
    };
    const writeField = async (field: DataFieldValueView, value: string) => {
      if (!editable || !field.editable || !field.sheetId || !field.address) return;
      try {
        await correctCell(field.sheetId,field.address,value);
      } catch (error) {
        void message.error(error instanceof Error ? error.message : '修正失败');
        throw error;
      }
    };
    const fieldReview = view !== 'versions' && (definitionReviews.length > 0 || notices.length > 0 || rows.length > 0) ? <>
      <FieldDefinitionReview
        items={definitionReviews}
        busy={busy}
        onEdit={editInstanceFieldDefinition}
        onConfirm={confirmInstanceFieldDefinition}
      />
      <FieldDefinitionReview
        items={[]}
        reviewTitle="待核对数据"
        readings={[...notices.map(issue => {
          const field = currentInstance?.model.fields.find(field => field.id === issue.fieldId);
          return <WorkbookIssueRow
            key={JSON.stringify([issue.code, issue.fieldId, issue.sheetId, issue.address, issue.message])}
            title={field?.name ?? issue.message}
            description={field ? issue.message : undefined}
            location={cellLink(issue.sheetId, issue.address)}
          />;
        }), ...rows.map(row => (
          <ExperimentNumericReview
            location={cellLink(row.sourceRefs[0].sheetId, row.sourceRefs[0].cellRange)}
            key={JSON.stringify([row.itemId, row.rawValue])}
            row={row}
            onCorrect={correctCell}
            editable={editable}
            disabled={busy || saveState !== 'SAVED'}
            onConfirm={async (numericReviewRequests) => {
              const model = { ...draftModelRef.current(), numericReviewRequests };
              const updated = await persistDraft(model, '已确认数值并重新计算配方');
              if (updated) {
                setEditModel(updated.editModel);
                setSnapshot(updated.editModel.documentSnapshot);
              }
              return !!updated;
            }}
          />
        ))]}
      />
    </> : undefined;
    return (
      <DataWorkbenchShell
        className="experiment-data-workbench"
        maximizable
        editorFullscreen={view !== 'versions'}
        rootRef={workspaceRootRef}
        title={detail.summary.title}
        meta={
          <Space wrap size={8}>
            {workspaceMeta}
          </Space>
        }
        actions={workspaceActions}
        navigation={workspaceNavigation}
        notice={fieldReview}
        content={
          view === 'versions' ? (
            selectedVersion ? (
              <ExperimentHistoricalVersion
                version={selectedVersion}
                onBack={() => setSelectedVersion(undefined)}
              />
            ) : (
              <VersionView versions={versions} onChangeVersion={setSelectedVersion} />
            )
          ) : undefined
        }
        canvas={workspaceCanvas}
        panelClassName="experiment-template-data-panel"
        panelTitle="本次实验数据"
        panelExtra={<Tag color={(importedData ? importDataConfirmed : templateDataConfirmed) ? 'success' : 'warning'}>{(importedData ? importDataConfirmed : templateDataConfirmed) ? '已核对' : '待核对'}</Tag>}
        panel={
          <ExperimentTemplateDataPanel
            structureEditor={instanceStructureEditor}
            fieldTab={{ active: fieldTab, onChange: (next) => { setFieldSelectionRequest(undefined); setFieldTab(next); } }}
            embedded
            workbook={workbook}
            review={templateReview}
            values={editModel.dynamicValues ?? {}}
            editable={editable}
            confirmed={importedData ? importDataConfirmed : templateDataConfirmed}
            busy={busy}
            confirmationBlocked={definitionReviews.length > 0 || remainingIssues.length > 0 || rows.length > 0}
            definitionIssueCount={definitionReviews.length}
            selectedCell={workbenchSelection}
            onChange={changeTemplateValue}
            onFocus={() => undefined}
            onSelectField={selectField}
            onWriteValue={writeField}
            onConfirm={() => void confirmTemplateData()}
          />
        }
      >
        {workspaceDialogs}
      </DataWorkbenchShell>
    );
  }
  return (
    <WorkspaceFrame maximizable
      ref={workspaceRootRef}
      className="workspace-shell template-business-workspace experiment-workspace-shell"
      aria-label={`${detail.summary.title}实验工作台`}
    >
      <header className="workspace-header">
        <div className="workspace-identity">
          <div className="workspace-title-block experiment-document-title">
            <h1 className="workspace-document-title" title={detail.summary.title}>{detail.summary.title}</h1></div>
          {workspaceMeta}
        </div>
        <Space wrap>{workspaceActions}<WorkspaceMaximizeButton /></Space>
      </header>
      {workspaceNavigation}
      {workspaceContent}
      {workspaceDialogs}
    </WorkspaceFrame>
  );
}

function ExperimentWorkbookImageNotice({ experimentId, snapshot, originalUrl }: {
  experimentId: string;
  snapshot: Record<string, unknown>;
  originalUrl?: string;
}) {
  const { message } = App.useApp();
  const [status, setStatus] = useState<ExperimentWorkbookImageStatus>();
  const [retrying, setRetrying] = useState(false);
  const images = (snapshot.custom as { missingWorkbookImages?: Array<{ sheet: string }> } | undefined)?.missingWorkbookImages;
  const hasWarnings = Boolean(images?.length);
  useEffect(() => {
    if (!hasWarnings) return;
    let active = true;
    void experimentWorkbookImageStatus(experimentId)
      .then((result) => { if (active) setStatus(result); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [experimentId, hasWarnings]);
  const missing = status?.missingSheets ?? images?.map((image) => image.sheet) ?? [];
  if (!missing.length) return null;
  async function retry() {
    setRetrying(true);
    try {
      const result = await retryExperimentWorkbookImages(experimentId);
      setStatus(result);
      void message.success(result.missingSheets.length ? '图片重试完成，仍有缺失项' : '图片已恢复');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '图片恢复失败');
    } finally {
      setRetrying(false);
    }
  }
  return <Alert type="warning" showIcon message={`缺失 ${missing.length} 张图片`}
    description={[...new Set(missing)].join('、')}
    action={<Space wrap>
      {originalUrl && <a href={originalUrl} download>下载原件</a>}
      {status?.retryable && <Button size="small" loading={retrying} onClick={() => void retry()}>重试缺失图片</Button>}
    </Space>} />;
}

function statusIsVoided(status: string) {
  return status === 'VOIDED';
}

function VersionView({
  versions,
  onChangeVersion,
}: {
  versions: ExperimentVersion[];
  onChangeVersion: (version: ExperimentVersion) => void;
}) {
  return (
    <main className="workspace-canvas project-versions-panel">
      <div className="project-versions-content">
        <VersionHistoryPanel
          versions={versions}
          onSelect={onChangeVersion}
          getLabel={(item) => STATUS_TEXT[item.status] ?? item.status}
        />
      </div>
    </main>
  );
}

function ExperimentHistoricalVersion({
  version,
  onBack,
}: {
  version: ExperimentVersion;
  onBack: () => void;
}) {
  const historicalSnapshot = buildExperimentSnapshot(
    version.editModel ?? {},
    version.id,
    version.templateSnapshot,
  );
  const word = documentFormatOf(version.editModel ?? {}, historicalSnapshot) === 'word';
  return (
    <div className="workspace-main-stage">
      <div className="project-version-preview">
        <header className="project-versions-header">
          <Button onClick={onBack}>返回版本列表</Button>
          <Typography.Title level={4}>版本 V{version.versionNo}</Typography.Title>
          <Typography.Text type="secondary">
            {formatTime(version.createdAt)} · {version.createdBy ?? '未知'}
          </Typography.Text>
        </header>
        <main className="workspace-canvas document-readonly">
          <Suspense fallback={<Spin indicator={<LoadingOutlined spin />} />}>
            {word ? (
              <DocsEditor
                snapshot={historicalSnapshot}
                editable={false}
                onDirty={() => undefined}
              />
            ) : (
              <SheetsEditor
                snapshot={historicalSnapshot}
                bindings={[]}
                editable={false}
                onEditorValue={() => undefined}
                onDirty={() => undefined}
              />
            )}
          </Suspense>
        </main>
      </div>
    </div>
  );
}

function useDesktopEditing() {
  // The experiment editor remains usable in the compact single-column
  // workspace.  The action guard must follow the actual editor breakpoint;
  // using 1100px disabled save/review actions in the 1008px browser viewport
  // even though Univer was fully loaded and editable.
  const [matches, setMatches] = useState(() => window.matchMedia('(min-width: 768px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)');
    const update = () => setMatches(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return matches;
}
