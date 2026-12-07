import type { ApiResponse, PageResponse } from '@/types/api';
import { downloadBlob, triggerNativeDownload } from '@/services/files/file-api';
import type {
  BusinessBlock,
  TemplateFormat,
  Editability,
  TemplateListItem,
  TemplateStatus,
  TemplateVersionHistoryItem,
  TemplateWorkspace,
  ValueSource,
  WorkbookStructureOperation,
  MappingKind,
  RepeatAxis,
  StaticRegion,
  DocumentStructure,
  TemplateBinding,
  ExperimentFieldSemantic,
  ExperimentSemanticStatus,
  ExperimentListProjection,
} from '@/features/template-workspace/types';
import { httpClient, LARGE_PAYLOAD_TIMEOUT } from '@/services/http/client';
import { HttpError } from '@/services/http/errors';
import { snapshotBlob } from '@/features/template-workspace/editor-save';

export interface CreateTemplateInput {
  name: string;
  category?: string;
  format: TemplateFormat;
  importJobId?: string;
}

export interface TemplateCategory {
  revision: string;
  id: string;
  name: string;
  description?: string;
  sortOrder: number;
  templateCount: number;
  allowedActions?: string[];
}

export interface TemplateVersionReview {
  lockVersion: number;
  versionId: string;
  status: 'NOT_SUBMITTED' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  submittedBy?: string;
  submittedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  comment?: string;
  events: Array<{
    id: string;
    versionId: string;
    fromStatus?: string;
    toStatus: string;
    actorId?: string;
    actorName?: string;
    comment?: string;
    createdAt: string;
  }>;
}

export interface TemplateReviewVersions { workspaceVersion: number; reviewVersion: number }

function requireReviewVersions(versions: TemplateReviewVersions) {
  if (![versions.workspaceVersion, versions.reviewVersion].every(version => Number.isSafeInteger(version) && version >= 0)) {
    throw new HttpError('文档或审核版本缺失，请重新读取后操作', 'VERSION_REQUIRED', 422);
  }
}

export interface TemplateFacetSummary {
  totalCount: number;
  uncategorizedCount: number;
  categoryCounts: Array<{ categoryId: string; count: number }>;
}

export interface SaveTemplateDraftInput {
  lockVersion: number;
  baseWorkspaceHash: string;
  schema: Record<string, unknown>;
  mapping: TemplateWorkspace['mapping'];
  data: Record<string, unknown>;
  snapshotFileId?: string;
  snapshotHash?: string;
  editorAppVersion: string;
  pluginManifest: string;
  snapshotFormatVersion: number;
  clientCommandSummary: string;
  idempotencyKey: string;
  bindingValues: Array<{
    dataPath: string;
    dataValue: unknown;
    editorValue: unknown;
  }>;
  recognitionActions: RecognitionActionInput[];
  qualityActions: QualityActionInput[];
  structureOperations: WorkbookStructureOperation[];
  wordPatchBaseHash?: string;
  wordPatch?: Array<Record<string, unknown>>;
}

export interface SaveTemplateDraftResult {
  lockVersion: number;
  workspaceHash: string;
  reconciliationRequired: boolean;
  schema?: Record<string, unknown>;
  mapping?: TemplateBinding[];
  wordDocument?: TemplateWorkspace['wordDocument'];
  documentStructure?: TemplateWorkspace['documentStructure'];
}

export interface TemplateImportIssue {
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  code: string;
  message: string;
  location: Record<string, unknown>;
  resolution: string;
}

export interface TemplateImportRecognitionSummary {
  parseStatus?: string;
  runStatus?: string;
  modelStatus?: string;
  recognitionStatus?: string;
  reviewResolutionStatus?: string;
  canonicalStatus?: string;
  publicationReadiness?: string;
  coverage?: {
    status?: string;
    physicalRegionCount?: number;
    expectedRegionCount?: number;
    coveredRegionCount?: number;
    unresolvedRegionCount?: number;
    coverageRatio?: number;
    issues?: string[];
  };
  counts?: {
    rawSuggestions?: number;
    pendingSuggestions?: number;
    pendingFields?: number;
    reviewableFields?: number;
    structureCandidates?: number;
    structureConflictGroups?: number;
    qualityIssues?: number;
  };
}

export interface TemplateImportJob {
  id: string;
  sourceFileId: string;
  originalSourceFileId?: string;
  sourceFileName: string;
  format: TemplateFormat;
  status: string;
  progress: number;
  currentStage?: string;
  structureSummary: Record<string, unknown>;
  result: {
    initialEditorSnapshot?: Record<string, unknown>;
    modelStatus?:
      'COMPLETED' | 'FAILED' | 'PARTIAL' | 'TRUNCATED' | 'NOT_CONFIGURED' | 'NOT_APPLICABLE';
    recognitionStatus?: 'COMPLETE' | 'REVIEW_REQUIRED' | 'NO_PHYSICAL_TABLE';
    recognitionCoverage?: {
      status?: string;
      physicalRegionCount?: number;
      expectedRegionCount?: number;
      coveredRegionCount?: number;
      unresolvedRegionCount?: number;
      coverageRatio?: number;
      issues?: string[];
    };
    suggestionCount?: number;
    qualityIssueCount?: number;
    autoFixedCount?: number;
  };
  recognitionSummary?: TemplateImportRecognitionSummary;
  lastError?: string;
  createdAt: string;
  startedAt?: string;
  lastHeartbeatAt?: string;
  suggestionCount: number;
  pendingSuggestionCount: number;
  retryCount: number;
  recognitionRunId?: string;
  recognitionRunStatus?: string;
  generatedTemplateVersionId?: string;
  workspaceHash?: string;
  issues: TemplateImportIssue[];
  categoryId?: string;
  categoryName?: string;
  sourceSha256?: string;
  duplicateOverride: boolean;
  duplicateSourceJobId?: string;
  allowedActions?: string[];
}

export type RecognitionDecision = 'PENDING' | 'ACCEPTED' | 'REJECTED';

export interface RecognitionSuggestionPayload {
  fieldCode: string;
  standardFieldId?: string;
  standardFieldVersion?: number;
  standardFieldName?: string;
  fieldOrigin?: 'STANDARD' | 'TEMPLATE_LOCAL' | 'ORDER_LOCAL' | 'PENDING_STANDARD';
  standardSelectionStatus?: 'MATCHED' | 'CONFIRMED' | 'CUSTOM' | 'REQUESTED';
  uiType?: 'TEXT' | 'SIGNATURE';
  fieldId?: string;
  bindingId?: string;
  relationId?: string;
  fieldName: string;
  dataPath: string;
  valueType:
    | 'string'
    | 'number'
    | 'integer'
    | 'boolean'
    | 'date'
    | 'datetime'
    | 'time'
    | 'duration'
    | 'array';
  required: boolean;
  role: 'FIELD' | 'REPEAT_REGION' | 'CONDITIONAL';
  locatorType?:
    | 'CELL_RANGE'
    | 'TABLE_REGION'
    | 'INLINE_TEXT'
    | 'MERGED_VALUE'
    | 'VERTICAL_LABEL_VALUE'
    | 'HORIZONTAL_LABEL_VALUE'
    | 'TEXT_QUOTE'
    | 'DOCX_TABLE_CELL'
    | 'DOCX_TABLE_REGION'
    | 'DOCX_CONTENT_CONTROL'
    | 'DOCX_MODEL'
    | 'DOCX_TEXT_LABEL';
  locator: Record<string, unknown>;
  kind?: 'SCALAR' | 'FORM_REGION' | 'ROW_TABLE' | 'COLUMN_TABLE';
  groupName?: string;
  unit?: string;
  interpretation?: string;
  editability?: Editability;
  valueSource?: ValueSource;
  condition?: string;
  dictionaryVersion?: number;
  standardMatchStatus?: 'MATCHED' | 'UNMATCHED' | 'CONFIRMED';
  standardRequired?: boolean;
  requiresStandardConfirmation?: boolean;
  candidateOnly?: boolean;
  physicalStructureOnly?: boolean;
  reviewRequired?: boolean;
  structureConflict?: boolean;
  canonicalStatus?: 'PROVISIONAL' | 'CONFIRMED';
  resolutionGroupId?: string;
  resolutionAlternativeId?: string;
  resolutionStatus?: 'PENDING' | 'AUTO_RESOLVED';
  resolutionReason?: string;
  structureResolution?: Record<string, unknown>;
  alternativeRole?: 'PHYSICAL' | 'MODEL' | 'HUMAN';
  structureStatus?: 'PROVISIONAL' | 'MODEL_ASSESSED' | 'CONFLICT' | 'UNRESOLVED' | 'CONFIRMED';
  runtimeInputOnly?: boolean;
  suppressed?: boolean;
  templateStatus?: 'RUNTIME_INPUT' | 'CONFIRMED';
  publishable?: boolean;
  pendingReason?: string;
  reasonCode?: string;
  recognitionOrigin?: string;
  activeGenerationId?: string;
  labelPath?: string;
  autoAccept?: boolean;
  experimentField?: ExperimentFieldSemantic;
  experimentItemLabel?: string;
  experimentSemanticConfidence?: number;
  experimentSemanticStatus?: ExperimentSemanticStatus;
  experimentSemanticSource?: string;
  experimentSemanticAlternatives?: ExperimentFieldSemantic[];
  experimentSemanticIssue?: string;
  listProjections?: ExperimentListProjection[];
  nameSource?: 'MODEL' | 'ROW_ATTRIBUTE_FALLBACK' | 'PHYSICAL_HEADER_FALLBACK'
    | 'GENERATED_PLACEHOLDER' | 'RUNTIME_SLOT';
  semanticFallback?: boolean;
  protocolRecovery?: string;
  blockType?: string;
  blockName?: string;
  mappingKind?: MappingKind;
  parentSuggestionId?: string;
  parentRelationId?: string;
  parentFieldId?: string;
  parentBindingId?: string;
  suggestionLevel?: 'ROOT' | 'CHILD' | 'SCALAR';
  repeatAxis?: RepeatAxis;
  recordHeight?: number;
  recordWidth?: number;
  recordStride?: number;
  terminationRule?: Record<string, unknown>;
  semanticConflict?: boolean;
  conflictCode?: string;
  conflictMessage?: string;
  semanticAlternatives?: Array<{ fieldCode: string; name: string }>;
  blockId?: string;
  regionId?: string;
  parentBlockId?: string;
  columns?: Array<{
    code: string;
    bindingId?: string;
    relationId?: string;
    fieldId?: string;
    fieldCode?: string;
    dataPath?: string;
    name: string;
    labelPath?: string;
    valueType?: string;
    unit?: string;
    labelRange?: string;
    valueRange?: string;
    editability?: Editability;
    valueSource?: ValueSource;
    condition?: string;
    experimentField?: ExperimentFieldSemantic;
    experimentItemLabel?: string;
    experimentSemanticConfidence?: number;
    experimentSemanticStatus?: ExperimentSemanticStatus;
    experimentSemanticSource?: string;
    experimentSemanticAlternatives?: ExperimentFieldSemantic[];
    experimentSemanticIssue?: string;
    required?: boolean;
    dataStartRow?: number;
    semanticConflict?: boolean;
    conflictCode?: string;
    conflictMessage?: string;
    semanticAlternatives?: Array<{ fieldCode: string; name: string }>;
    dictionaryVersion?: number;
    standardMatchStatus?: 'MATCHED' | 'UNMATCHED' | 'CONFIRMED';
    requiresStandardConfirmation?: boolean;
    standardFieldId?: string;
    standardFieldVersion?: number;
    standardFieldName?: string;
    fieldOrigin?: 'STANDARD' | 'TEMPLATE_LOCAL' | 'ORDER_LOCAL' | 'PENDING_STANDARD';
    standardSelectionStatus?: 'MATCHED' | 'CONFIRMED' | 'CUSTOM' | 'REQUESTED';
    uiType?: 'TEXT' | 'SIGNATURE';
    columnOffset?: number;
    columnSpan?: number;
    physicalColumnRanges?: string[];
    mergeRange?: string;
    valueMode?: string;
    nameSource?: 'MODEL' | 'ROW_ATTRIBUTE_FALLBACK' | 'PHYSICAL_HEADER_FALLBACK'
      | 'GENERATED_PLACEHOLDER' | 'RUNTIME_SLOT';
    semanticFallback?: boolean;
    reviewRequired?: boolean;
  }>;
  tableModel?: Record<string, unknown>;
  structureAlternatives?: Array<{
    alternativeId?: string;
    suggestionId?: string;
    source?: 'RULE' | 'MODEL' | 'PHYSICAL' | 'HUMAN';
    regions?: Array<{
      suggestionId: string;
      source?: 'RULE' | 'MODEL' | 'PHYSICAL' | 'HUMAN';
      kind?: string;
      range?: string;
      decision?: RecognitionDecision | 'REJECTED_BY_RESOLUTION';
    }>;
    // Legacy singleton fields remain readable while old runs are retained.
    kind?: string;
    range?: string;
    decision?: RecognitionDecision | 'REJECTED_BY_RESOLUTION';
  }>;
  structureAlternativeSets?: Array<Record<string, unknown>>;
  resolution?: Record<string, unknown>;
  hasIndependentChildren?: boolean;
  reason?: string;
}

export interface RecognitionSuggestion {
  id: string;
  importJobId: string;
  recognitionRunId?: string;
  source: 'RULE' | 'MODEL' | 'PHYSICAL' | 'HUMAN';
  suggestionType: string;
  payload: RecognitionSuggestionPayload;
  confidence: number;
  evidence: Array<Record<string, unknown>>;
  decision: RecognitionDecision;
  provider?: string;
  model?: string;
  promptVersion?: string;
  filterReasonCode?: string;
  filterDetail?: string;
  createdAt: string;
}

export type RecognitionReviewStatus = 'PENDING' | 'CONFIRMED' | 'CONFLICT' | 'IGNORED';
export type RecognitionConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';
export type RecognitionAction = 'CONFIRM' | 'IGNORE' | 'RESTORE';

export interface RecognitionActionInput {
  recognitionItemId: string;
  action: RecognitionAction;
  selectedSuggestionId?: string;
  selectedAlternativeId?: string;
}

export type QualityAction = 'APPLY' | 'IGNORE' | 'ROLLBACK';

export interface QualityActionInput {
  issueId: string;
  action: QualityAction;
}

export interface TemplateQualityIssue {
  id: string;
  issueType: string;
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  confidence: number;
  sheetId: string;
  sheetName: string;
  address: string;
  title: string;
  description: string;
  businessImpact: string;
  autoFixable: boolean;
  status: 'DETECTED' | 'AUTO_APPLIED' | 'CONFIRMED' | 'IGNORED' | 'ROLLED_BACK' | 'FAILED';
  suggestedPatch: Record<string, unknown>;
  inversePatch: Record<string, unknown>;
  evidence: Array<Record<string, unknown>>;
}

export interface RecognitionReviewItem {
  id: string;
  suggestionIds: string[];
  fieldId?: string;
  parentSuggestionId?: string;
  parentFieldId?: string;
  child?: boolean;
  fieldName: string;
  description: string;
  groupName: string;
  kind: 'SCALAR' | 'FORM_REGION' | 'ROW_TABLE' | 'COLUMN_TABLE';
  valueType: string;
  sheetId: string;
  sheetName: string;
  labelAddress: string;
  address: string;
  confidence: number;
  confidenceLevel: RecognitionConfidenceLevel;
  source?: 'RULE' | 'MODEL' | 'PHYSICAL' | 'HUMAN';
  reasonCode?: string;
  reasonDetail?: string;
  status: RecognitionReviewStatus;
  conflictReason?: string;
  payload: RecognitionSuggestionPayload;
}

export interface RecognitionRegionAlternative {
  alternativeId: string;
  source?: 'RULE' | 'MODEL' | 'PHYSICAL' | 'HUMAN';
  regions: Array<{
    suggestionId: string;
    source?: 'RULE' | 'MODEL' | 'PHYSICAL' | 'HUMAN';
    kind?: string;
    range?: string;
    decision?: RecognitionDecision | 'REJECTED_BY_RESOLUTION';
    recordAxis?: string;
    headerRange?: string;
    dataRange?: string;
  }>;
  recordAxis?: string;
  headerRange?: string;
  dataRange?: string;
}

export interface RecognitionRegionNode {
  regionId: string;
  blockId?: string;
  kind: string;
  sheetId?: string;
  sheetName?: string;
  range?: string;
  fieldName: string;
  status: string;
  canonicalStatus?: string;
  structureStatus?: string;
  resolutionGroupId?: string;
  reviewRequired?: boolean;
  alternatives: RecognitionRegionAlternative[];
  fields: Array<RecognitionReviewItem & { attributes?: Record<string, unknown> }>;
  structures?: Record<string, unknown>;
  auditSuggestions: RecognitionReviewItem[];
}

export interface RecognitionReviewStatistics {
  regionCount: number;
  structureAlternativeCount: number;
  structureConflictGroups: number;
  fieldCount: number;
  pendingFieldCount: number;
  auditSuggestionCount: number;
}

export interface RecognitionReview {
  recognitionRunId?: string;
  runStatus: string;
  summary: {
    total: number;
    confirmed: number;
    pending: number;
    lowConfidence: number;
    conflict: number;
    ignored: number;
    scalar: number;
    rowTable: number;
    columnTable: number;
    qualityIssueCount: number;
    autoFixedCount: number;
    blockingIssueCount: number;
  };
  groups: string[];
  items: RecognitionReviewItem[];
  qualityIssues: TemplateQualityIssue[];
  semanticModel?: {
    recognitionProtocolVersion?: number;
    businessBlocks?: BusinessBlock[];
    semanticAnnotations?: Array<Record<string, unknown>>;
    staticRegions?: StaticRegion[];
    diagnostics?: Array<{
      stage: string;
      reasonCode: string;
      message: string;
      detail?: Record<string, unknown>;
    }>;
  };
  staticRegions?: StaticRegion[];
  diagnostics?: Array<{
    stage: string;
    reasonCode: string;
    message: string;
    detail?: Record<string, unknown>;
  }>;
  recognitionStatus?: string;
  regions?: RecognitionRegionNode[];
  statistics?: RecognitionReviewStatistics;
  recognitionCoverage?: {
    status?: string;
    physicalRegionCount?: number;
    expectedRegionCount?: number;
    coveredRegionCount?: number;
    unresolvedRegionCount?: number;
    coverageRatio?: number;
    issues?: string[];
    regions?: Array<Record<string, unknown>>;
  };
}

export interface StandardFieldOption {
  id: string;
  fieldCode: string;
  version: number;
  displayName: string;
  valueType: string;
  uiType?: 'TEXT' | 'SIGNATURE';
  groupCode?: string;
  groupName?: string;
  defaultUnit?: string;
  description?: string;
}

export interface StandardFieldRequest {
  id: string;
  templateVersionId?: string;
  fieldId?: string;
  displayName: string;
  valueType: string;
  uiType?: 'TEXT' | 'SIGNATURE';
  groupCode?: string;
  description?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  proposedFieldCode?: string;
  reviewComment?: string;
  createdAt: string;
  reviewedAt?: string;
}

export const templateApi = {
  async list(params?: {
    keyword?: string; categoryId?: string; uncategorized?: boolean; format?: TemplateFormat; status?: TemplateStatus;
    createdBy?: string; updatedFrom?: string; updatedTo?: string;
    sortBy?: 'UPDATED_AT' | 'CREATED_AT' | 'NAME'; sortDirection?: 'ASC' | 'DESC';
    page?: number; size?: number;
  }) {
    const response = await httpClient.get<ApiResponse<PageResponse<TemplateListItem>>>(
      '/api/v1/templates',
      { params },
    );
    return response.data.data;
  },

  async filterOptions() {
    const response = await httpClient.get<ApiResponse<Array<{ id: string; displayName: string }>>>(
      '/api/v1/templates/filter-options',
    );
    return response.data.data;
  },

  async listFacets(params?: {
    keyword?: string; format?: TemplateFormat; status?: TemplateStatus; createdBy?: string;
    updatedFrom?: string; updatedTo?: string;
  }) {
    const response = await httpClient.get<ApiResponse<TemplateFacetSummary>>(
      '/api/v1/templates/facets',
      { params },
    );
    return response.data.data;
  },

  async renameTemplate(templateId: string, name: string, revision: string) {
    await httpClient.patch(`/api/v1/templates/${templateId}`, { name, revision });
  },

  async copyTemplate(versionId: string, input: { name?: string; categoryId?: string }) {
    const response = await httpClient.post<ApiResponse<TemplateWorkspace>>(
      `/api/v1/template-versions/${versionId}/copies`, input,
    );
    return response.data.data;
  },

  async rollback(versionId: string) {
    const response = await httpClient.post<ApiResponse<TemplateWorkspace>>(
      `/api/v1/template-versions/${versionId}/rollback`,
    );
    return response.data.data;
  },

  async batchActions(input: {
    action: 'COPY' | 'MOVE' | 'DELETE_DRAFT' | 'RETIRE'; categoryId?: string;
    items: Array<{ templateId: string; versionId?: string; name?: string; revision: string }>;
  }) {
    const response = await httpClient.post<ApiResponse<Array<{
      templateId: string; versionId?: string; success: boolean; reason?: string;
    }>>>('/api/v1/templates/batch-actions', input);
    return response.data.data;
  },

  async exportFiles(versionIds: string[]) {
    const response = await httpClient.post<Blob>('/api/v1/templates/export', { versionIds }, {
      responseType: 'blob', headers: { Accept: 'application/zip, application/json' }, timeout: 0,
    });
    downloadBlob(response.data, 'templates.zip');
  },

  async create(input: CreateTemplateInput) {
    const response = await httpClient.post<ApiResponse<TemplateWorkspace>>(
      '/api/v1/templates',
      input,
    );
    return response.data.data;
  },

  async createFromExperiment(experimentId: string, input: { name: string; categoryId: string }) {
    const response = await httpClient.post<ApiResponse<TemplateWorkspace>>(
      `/api/v1/experiments/${experimentId}/template-drafts`, input,
    );
    return response.data.data;
  },

  async getEditModel(versionId: string) {
    const response = await httpClient.get<ApiResponse<TemplateWorkspace>>(
      `/api/v1/template-versions/${versionId}/edit-model`,
    );
    return response.data.data;
  },

  async getRecognitionReview(versionId: string) {
    const response = await httpClient.get<ApiResponse<RecognitionReview>>(
      `/api/v1/template-versions/${versionId}/recognition-review`,
    );
    return response.data.data;
  },

  async searchStandardFields(params: { keyword?: string; valueType?: string } = {}) {
    const response = await httpClient.get<ApiResponse<StandardFieldOption[]>>(
      '/api/v1/standard-fields',
      { params },
    );
    return response.data.data;
  },

  async requestStandardField(input: {
    templateVersionId: string;
    fieldId?: string;
    displayName: string;
    valueType: string;
    uiType?: 'TEXT' | 'SIGNATURE';
    groupCode?: string;
    description?: string;
  }) {
    const response = await httpClient.post<ApiResponse<StandardFieldRequest>>(
      '/api/v1/standard-field-requests',
      input,
    );
    return response.data.data;
  },

  async listStandardFieldRequests(status?: StandardFieldRequest['status']) {
    const response = await httpClient.get<ApiResponse<StandardFieldRequest[]>>(
      '/api/v1/standard-field-requests',
      { params: status ? { status } : undefined },
    );
    return response.data.data;
  },

  async approveStandardFieldRequest(requestId: string, input: { fieldCode?: string; reviewComment?: string } = {}) {
    const response = await httpClient.post<ApiResponse<StandardFieldOption>>(
      `/api/v1/standard-field-requests/${requestId}/approve`, input,
    );
    return response.data.data;
  },

  async rejectStandardFieldRequest(requestId: string, reviewComment?: string) {
    await httpClient.post(`/api/v1/standard-field-requests/${requestId}/reject`, {
      reviewComment,
    });
  },

  async restartRecognition(
    versionId: string,
    request: {
      scope: 'WORKBOOK' | 'REGION';
      sheetId?: string;
      address?: string;
      snapshotFragment?: Record<string, unknown>;
    } = { scope: 'WORKBOOK' },
  ) {
    const response = await httpClient.post<ApiResponse<TemplateImportJob>>(
      `/api/v1/template-versions/${versionId}/recognition-runs`,
      request,
    );
    return response.data.data;
  },

  async listVersions(templateId: string) {
    const response = await httpClient.get<ApiResponse<TemplateVersionHistoryItem[]>>(
      `/api/v1/templates/${templateId}/versions`,
    );
    return response.data.data;
  },

  async saveDraft(versionId: string, input: SaveTemplateDraftInput) {
    const response = await httpClient.put<ApiResponse<SaveTemplateDraftResult>>(
      `/api/v1/template-versions/${versionId}/draft`,
      input,
      // Saving may synchronously run one REGION_FIELDS batch after a user
      // confirms a structure. Keep the normal API timeout short, but allow
      // this operation to wait for the model and its bounded retries.
      { timeout: 180_000 },
    );
    return response.data.data;
  },

  async publish(versionId: string) {
    await httpClient.post(`/api/v1/template-versions/${versionId}/publish`);
  },

  async review(versionId: string) {
    const response = await httpClient.get<ApiResponse<TemplateVersionReview>>(
      `/api/v1/template-versions/${versionId}/review`,
    );
    return response.data.data;
  },

  async submitReview(versionId: string, versions: TemplateReviewVersions, dataCleanupConfirmed?: boolean) {
    requireReviewVersions(versions);
    const response = await httpClient.post<ApiResponse<TemplateVersionReview>>(
      `/api/v1/template-versions/${versionId}/review/submit`,
      { ...versions, dataCleanupConfirmed },
    );
    return response.data.data;
  },

  async approveReview(versionId: string, versions: TemplateReviewVersions, comment?: string) {
    requireReviewVersions(versions);
    const response = await httpClient.post<ApiResponse<TemplateVersionReview>>(
      `/api/v1/template-versions/${versionId}/review/approve`, { ...versions, comment },
    );
    return response.data.data;
  },

  async rejectReview(versionId: string, versions: TemplateReviewVersions, reason: string) {
    requireReviewVersions(versions);
    const response = await httpClient.post<ApiResponse<TemplateVersionReview>>(
      `/api/v1/template-versions/${versionId}/review/reject`, { ...versions, reason },
    );
    return response.data.data;
  },

  async downloadWordDocument(versionId: string) {
    const response = await httpClient.get<Blob>(
      `/api/v1/template-versions/${versionId}/word-document`,
      { responseType: 'blob' },
    );
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'word-template.docx';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  },

  async checkExport(versionId: string, format: TemplateFormat, state: 'DRAFT' | 'PUBLISHED' = 'DRAFT') {
    const response = await httpClient.get<ApiResponse<{ canDownload: boolean; warnings: Array<{ code: string; bindingId?: string; dataPath?: string; message: string }> }>>(
      `/api/v1/template-versions/${versionId}/export/check`, { params: { format, state } },
    );
    return response.data.data;
  },

  exportOffice(versionId: string, format: TemplateFormat, state: 'DRAFT' | 'PUBLISHED' = 'DRAFT') {
    const query = new URLSearchParams({ format, state });
    const name = format === 'XLSX' ? `template-${state.toLowerCase()}.xlsx` : `template-${state.toLowerCase()}.docx`;
    triggerNativeDownload(`/api/v1/template-versions/${encodeURIComponent(versionId)}/export?${query}`, name);
    return Promise.resolve();
  },

  async downloadWordPreview(versionId: string) {
    const response = await httpClient.get<Blob>(
      `/api/v1/template-versions/${versionId}/word-preview`,
      { responseType: 'blob' },
    );
    return response.data;
  },

  async createRevision(versionId: string) {
    const response = await httpClient.post<ApiResponse<TemplateWorkspace>>(
      `/api/v1/template-versions/${versionId}/revisions`,
    );
    return response.data.data;
  },

  async deleteDraft(versionId: string, revision: string) {
    await httpClient.delete(`/api/v1/template-versions/${versionId}`, { params: { revision } });
  },

  async retire(templateId: string, revision: string) {
    await httpClient.post(`/api/v1/templates/${templateId}/retire`, undefined, { params: { revision } });
  },

  async stageSnapshot(snapshot: Record<string, unknown> | Blob, format: TemplateFormat) {
    const body = new FormData();
    body.append(
      'file',
      snapshotBlob(snapshot, format),
      `${format.toLowerCase()}-univer-snapshot.json`,
    );
    const response = await httpClient.post<
      ApiResponse<{ fileId: string; sha256: string; status: 'STAGED' }>
    >('/api/v1/files/staged?kind=TEMPLATE_SNAPSHOT', body);
    return response.data.data;
  },

  async stageOfficeFile(file: File) {
    const body = new FormData();
    body.append('file', file);
    const response = await httpClient.post<
      ApiResponse<{ fileId: string; sha256: string; status: 'STAGED' }>
    >('/api/v1/files/staged?kind=TEMPLATE_SOURCE', body);
    return response.data.data;
  },

  async stageTemplateFile(file: File) {
    const body = new FormData();
    body.append('file', file);
    const response = await httpClient.post<ApiResponse<{
      originalFileId: string; normalizedFileId: string; originalName: string; normalizedName: string;
      originalFormat: 'XLSX' | 'DOCX' | 'XLS' | 'CSV' | 'DOC'; normalizedFormat: TemplateFormat;
      normalizationStatus: 'PASSTHROUGH' | 'NORMALIZED' | 'DEGRADED'; normalizationMessage: string;
      originalSha256: string; normalizedSha256: string;
    }>>('/api/v1/template-files/staged', body, { timeout: LARGE_PAYLOAD_TIMEOUT });
    return response.data.data;
  },

  async createImport(fileId: string, format: TemplateFormat, options?: {
    categoryId?: string; duplicateOverride?: boolean; operationSource?: string;
    originalSourceFileId?: string; normalizedSourceFileId?: string; originalFormat?: string;
    normalizedFormat?: string; normalizationStatus?: string; normalizationMessage?: string;
  }) {
    const response = await httpClient.post<ApiResponse<TemplateImportJob>>(
      '/api/v1/template-imports',
      { fileId, format, ...options },
    );
    return response.data.data;
  },

  async retryImport(
    importJobId: string,
    source: 'ORIGINAL_FILE' | 'CURRENT_DRAFT_SNAPSHOT',
    baseWorkspaceHash?: string,
  ) {
    const response = await httpClient.post<ApiResponse<TemplateImportJob>>(
      `/api/v1/template-imports/${importJobId}/retry`,
      {
        source,
        ...(baseWorkspaceHash ? { baseWorkspaceHash } : {}),
      },
    );
    return response.data.data;
  },

  async listImports() {
    const response = await httpClient.get<ApiResponse<TemplateImportJob[]>>(
      '/api/v1/template-imports',
    );
    return response.data.data;
  },

  async pageImports(params: { page: number; size: number; status: string; keyword: string }, signal?: AbortSignal) {
    const response = await httpClient.get<ApiResponse<PageResponse<TemplateImportJob>>>(
      '/api/v1/template-imports', { params, signal },
    );
    return response.data.data;
  },

  async listImportTargets() {
    const response = await httpClient.get<ApiResponse<Array<{ id: string; name: string }>>>(
      '/api/v1/template-imports/scope-targets',
    );
    return response.data.data;
  },

  async getImport(importJobId: string) {
    const response = await httpClient.get<ApiResponse<TemplateImportJob>>(
      `/api/v1/template-imports/${importJobId}`,
    );
    return response.data.data;
  },

  async getImportRenderContext(importJobId: string) {
    const response = await httpClient.get<
      ApiResponse<{
        importJobId: string;
        sourceFileId: string;
        ready: boolean;
        visualStatus: string;
        visualRender?: {
          status: string;
          sourceUrl?: string;
          objectKey?: string;
          size?: number;
          width?: number;
          height?: number;
          detail?: string;
        };
        snapshot: Record<string, unknown>;
      }>
    >(`/api/v1/template-imports/${importJobId}/render-context`);
    return response.data.data;
  },

  async getImportDocumentStructure(importJobId: string) {
    const response = await httpClient.get<ApiResponse<DocumentStructure>>(
      '/api/v1/template-imports/' + importJobId + '/document-structure',
    );
    return response.data.data;
  },

  async listRecognitionSuggestions(importJobId: string) {
    const response = await httpClient.get<ApiResponse<RecognitionSuggestion[]>>(
      `/api/v1/template-imports/${importJobId}/suggestions`,
    );
    return response.data.data;
  },


  async deleteImport(importJobId: string) {
    await httpClient.delete(`/api/v1/template-imports/${importJobId}`);
  },

  async listCategories() {
    const response = await httpClient.get<ApiResponse<TemplateCategory[]>>('/api/v1/template-categories');
    return response.data.data;
  },

  async createCategory(input: { name: string; description?: string | null }) {
    const response = await httpClient.post<ApiResponse<TemplateCategory>>('/api/v1/template-categories', input);
    return response.data.data;
  },

  async renameCategory(categoryId: string, input: { revision: string; name: string; description?: string | null }) {
    const response = await httpClient.put<ApiResponse<TemplateCategory>>(`/api/v1/template-categories/${categoryId}`, input);
    return response.data.data;
  },

  async deleteCategory(categoryId: string, revision: string, replacementCategoryId?: string) {
    await httpClient.delete(`/api/v1/template-categories/${categoryId}`, {
      params: { replacementCategoryId, revision },
    });
  },

  async assignTemplateCategory(templateId: string, revision: string, categoryId?: string) {
    await httpClient.put(`/api/v1/templates/${templateId}/category`, { categoryId: categoryId || null, revision });
  },

  async decideRecognitionSuggestion(
    importJobId: string,
    suggestionId: string,
    decision: Exclude<RecognitionDecision, 'PENDING'>,
  ) {
    const response = await httpClient.post<ApiResponse<RecognitionSuggestion>>(
      `/api/v1/template-imports/${importJobId}/suggestions/${suggestionId}/decision`,
      { decision },
    );
    return response.data.data;
  },

  async confirmAllRecognitionSuggestions(importJobId: string) {
    const response = await httpClient.post<ApiResponse<RecognitionSuggestion[]>>(
      `/api/v1/template-imports/${importJobId}/suggestions/confirm-all`,
    );
    return response.data.data;
  },

  async downloadSnapshot(versionId: string) {
    const response = await httpClient.get<Record<string, unknown>>(
      `/api/v1/template-versions/${versionId}/snapshot`,
    );
    return response.data;
  },
};
