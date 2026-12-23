import { httpClient, LARGE_PAYLOAD_TIMEOUT } from '@/services/http/client';
import { sharedRead } from '@/services/http/inflight-reads';
import type { ApiResponse, PageResponse } from '@/types/api';
import type { ImportBinding, TemplateFieldDefinition } from '@/services/data/data-api';
import type { WorkbookTemplateInstance } from '@/features/template-workspace/workbook-instance';
import { sha256Hex } from '../../../../jsd-aird-agent/enterprise-plugin/src/browser-crypto.mjs';

export type ExperimentStatus =
  'DRAFT' | 'PENDING' | 'IN_PROGRESS' | 'PENDING_REVIEW' | 'APPROVED' | 'RETURNED' | 'COMPLETED' | 'VOIDED';
export type ExperimentSourceType =
  'PROJECT' | 'TEMPLATE' | 'MANUAL' | 'EXCEL_IMPORT' | 'OCR_IMPORT';
export interface ExperimentSummary {
  id: string;
  experimentNo: string;
  title: string;
  categoryId?: string;
  categoryName?: string;
  sourceType: ExperimentSourceType;
  creationEntry?: ExperimentSourceType | 'TEMPLATE_IMPORT' | 'CONTENT_ONLY' | 'EXPERT_CONVERSION' | 'LEGACY_IMPORT';
  status: ExperimentStatus;
  projectId?: string;
  projectName?: string;
  stageId?: string;
  stageName?: string;
  taskId?: string;
  taskName?: string;
  ownerName: string | null;
  experimentDate: string | null;
  versionNo: number;
  revision: number;
  updatedAt: string;
  documentFormat?: 'WORD' | 'EXCEL';
  allowedActions?: string[];
}
export interface ExperimentSourceRef extends Record<string, unknown> {
  sourceType?: string;
  sourceFileId?: string;
  importJobId?: string;
  dataRecordId?: string;
  templateVersionId?: string;
  sheetId?: string;
  cellRange?: string;
  sourceHash?: string;
  recordKey?: string;
  sourceIdentity?: string;
  sourceIdentityType?: string;
  sourceGroupKey?: string;
  sampleKey?: string;
  logicalSampleKey?: string | null;
  sourceContextKey?: string;
}
export interface ExperimentItem extends Record<string, unknown> {
  itemId: string;
  sourceRefs: ExperimentSourceRef[];
  sourceGroupKey?: string;
  sampleKey?: string;
  logicalSampleKey?: string | null;
  sourceIdentity?: string;
  sourceIdentityType?: string;
  sourceRecordKey?: string;
  sourceContextKey?: string;
}
export interface ExperimentSampleGroup extends Record<string, unknown> {
  sourceGroupKey?: string;
  sampleKey: string;
  logicalSampleKey?: string | null;
  sourceIdentity: string;
  sourceIdentityType: string;
  sourceRecordKeys: string[];
  sourceSheets?: string[];
  sourceContextKey?: string;
}
export type ExperimentSourceGroup = ExperimentSampleGroup;
export interface ExperimentSourceContext extends Record<string, unknown> {
  sourceContextKey: string;
  sheetId?: string;
  sheetName?: string;
  sourceRecordKeys: string[];
  sharedContextRecordKeys: string[];
  facts?: Array<Record<string, unknown>>;
}
export interface FormulaItem extends ExperimentItem {
  materialId?: string | null;
  materialCode?: string;
  rawValue?: unknown;
  rawUnit?: string;
}
export type ProcessStep = ExperimentItem;
export interface TestResult extends ExperimentItem {
  testMethod?: string;
  testCondition?: string;
  substrate?: string;
}
export interface ExperimentModel extends Record<string, unknown> {
  embeddedImageOcr?: Array<{ drawingId?: string; sheetName?: string; status: string; text?: string; message?: string }>;
  schemaVersion?: number;
  title?: string;
  sourceFileId?: string;
  sourceFileName?: string;
  sourceMetadataGaps?: Array<{ label: string; sheetName: string; address: string; status: 'NOT_RECORDED'; reason: string }>;
  purpose?: string;
  plan?: string;
  documentFormat?: 'word' | 'excel';
  /** True only for an experiment created from the blank option. */
  blankDocument?: boolean;
  documentSnapshot?: Record<string, unknown>;
  dynamicValues?: Record<string, unknown>;
  templateDataReview?: {
    required: boolean;
    confirmed: boolean;
    dataHash?: string;
    confirmedRevision?: number;
  };
  importDataReview?: { confirmed: boolean; dataHash?: string; confirmedRevision?: number };
  recognizedFields?: Array<{
    id: string;
    bindingId: string;
    parentBindingId: string;
    name: string;
    groupName: string;
    regionId: string;
    fieldCode: string;
    dataPath: string;
    mappingKind: string;
    repeatAxis: string;
    locatorType: string;
    standardMatchStatus: string;
    confirmed: boolean;
    confidence: number;
    valueType?: string;
    unit?: string;
    required?: boolean;
    description?: string;
    locator: Record<string, unknown>;
  }>;
  recognizedRegions?: Array<{
    id: string;
    bindingId: string;
    dataPath: string;
    name: string;
    kind: string;
    locatorType: string;
    confirmed: boolean;
    locator: Record<string, unknown>;
  }>;
  recognitionSummary?: {
    modelStatus?: string;
    recognitionStatus?: string;
    suggestionCount?: number;
    qualityIssueCount?: number;
  };
  sourceGroups?: ExperimentSourceGroup[];
  sourceContexts?: ExperimentSourceContext[];
  sampleGroups?: ExperimentSampleGroup[];
  formulaItems?: FormulaItem[];
  processSteps?: ProcessStep[];
  testResults?: TestResult[];
  events?: Array<Record<string, unknown>>;
  conclusion?: Record<string, unknown>;
}
export interface ExperimentDetail {
  summary: ExperimentSummary;
  currentVersionId: string;
  sourceFileId?: string;
  templateVersionId?: string;
  templateSnapshotHash?: string;
  templateSnapshot: Record<string, unknown>;
  editModel: ExperimentModel;
  reviews: Array<Record<string, unknown>>;
  attachments: Array<Record<string, unknown>>;
}

export type ExperimentAnnotationAnchor =
  | { type: 'SHEET'; sheetId: string; sheetName: string; address: string }
  | { type: 'DOC'; start: number; end: number; quote: string };

export interface ExperimentReviewAnnotation {
  id: string;
  submissionReviewId: string;
  submitterId: string;
  submittedAt: string;
  versionId: string;
  anchor: ExperimentAnnotationAnchor;
  note: string;
  handled: boolean;
  revision: number;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

export async function listExperimentAnnotations(id: string) {
  return data(await httpClient.get<ApiResponse<ExperimentReviewAnnotation[]>>(`/api/v1/experiments/${id}/annotations`));
}

export async function createExperimentAnnotation(id: string, anchor: ExperimentAnnotationAnchor, note: string) {
  return data(await httpClient.post<ApiResponse<ExperimentReviewAnnotation>>(`/api/v1/experiments/${id}/annotations`, { anchor, note }));
}

export async function updateExperimentAnnotation(id: string, annotation: ExperimentReviewAnnotation, note: string) {
  return data(await httpClient.put<ApiResponse<ExperimentReviewAnnotation>>(
    `/api/v1/experiments/${id}/annotations/${annotation.id}`, { revision: annotation.revision, note }));
}

export async function deleteExperimentAnnotation(id: string, annotation: ExperimentReviewAnnotation) {
  return data(await httpClient.delete<ApiResponse<null>>(
    `/api/v1/experiments/${id}/annotations/${annotation.id}`, { params: { revision: annotation.revision } }));
}

export async function setExperimentAnnotationHandled(id: string, annotation: ExperimentReviewAnnotation, handled: boolean) {
  return data(await httpClient.post<ApiResponse<ExperimentReviewAnnotation>>(
    `/api/v1/experiments/${id}/annotations/${annotation.id}/${handled ? 'handled' : 'reopen'}`,
    { revision: annotation.revision }));
}
export interface ExperimentTemplateDataReview {
  templateInstance?: WorkbookTemplateInstance;
  templateVersionId: string;
  contractHash: string;
  fields: TemplateFieldDefinition[];
  bindings: ImportBinding[];
  values: Record<string, unknown>;
  confirmed: boolean;
}
export interface ExperimentVersion {
  id: string;
  versionNo: number;
  status: string;
  templateVersionId?: string;
  snapshotHash?: string;
  templateSnapshot?: Record<string, unknown>;
  editModel: ExperimentModel;
  revisionReason?: string;
  submittedAt?: string;
  publishedAt?: string;
  createdAt: string;
  createdBy?: string;
}
export interface Page<T> {
  items: T[];
  page: number;
  size: number;
  total: number;
  totalPages: number;
}
export interface Category {
  id: string;
  code: string;
  name: string;
  description: string;
  active: boolean;
  revision: number;
  allowedActions?: string[];
}
const data = <T>(r: { data: ApiResponse<T> }) => r.data.data;
export async function listExperiments(params: Record<string, unknown>, signal?: AbortSignal) {
  return data(
    await httpClient.get<ApiResponse<Page<ExperimentSummary>>>('/api/v1/experiments', {
      params,
      signal,
    }),
  );
}
export async function searchExperimentOwnerNames(keyword: string, signal?: AbortSignal) {
  return data(await httpClient.get<ApiResponse<string[]>>('/api/v1/experiments/owner-names', {
    params: { keyword },
    signal,
  }));
}

/** Project-detail experiment list. The project id is part of the resource path. */
export async function listProjectExperiments(
  projectId: string,
  params: Record<string, unknown> = {},
) {
  return data(
    await httpClient.get<ApiResponse<Page<ExperimentSummary>>>(
      `/api/v1/projects/${projectId}/experiments`,
      { params },
    ),
  );
}
export function getExperiment(id: string) {
  return sharedRead(`experiment:${id}`, async () => {
  return data(
    await httpClient.get<ApiResponse<ExperimentDetail>>(`/api/v1/experiments/${id}/edit-model`, { timeout: LARGE_PAYLOAD_TIMEOUT }),
  );
  });
}
export function getExperimentTemplateDataReview(id: string) {
  return sharedRead(`experiment-review:${id}`, async () => {
  return data(
    await httpClient.get<ApiResponse<ExperimentTemplateDataReview>>(
      `/api/v1/experiments/${id}/data-review`,
      { timeout: LARGE_PAYLOAD_TIMEOUT },
    ),
  );
  });
}
export async function confirmExperimentTemplateData(id: string, revision: number) {
  return data(
    await httpClient.post<ApiResponse<ExperimentDetail>>(`/api/v1/experiments/${id}/confirm-data`, {
      revision,
    }, { timeout: LARGE_PAYLOAD_TIMEOUT }),
  );
}
export function getExperimentPresentation(id: string, revision: number) {
  return sharedRead(`experiment-presentation:${id}:${revision}`, async () => {
  return data(
    await httpClient.get<
      ApiResponse<{
        revision: number;
        snapshot: Record<string, unknown>;
        locationMap: Record<string, unknown>;
      }>
    >(`/api/v1/experiments/${id}/presentation`, { params: { revision }, timeout: LARGE_PAYLOAD_TIMEOUT }),
  );
  });
}
export async function exportExperiment(id: string, view: 'RESULT' | 'BLANK' = 'RESULT') {
  const response = await httpClient.get<Blob>(`/api/v1/experiments/${id}/export`, {
    responseType: 'blob',
    params: { view },
    headers: { Accept: '*/*' },
  });
  return response.data;
}
export async function createExperiment(input: Record<string, unknown>) {
  return data(await httpClient.post<ApiResponse<ExperimentSummary>>('/api/v1/experiments', input));
}
/** Create an experiment from a project detail page. */
export async function createProjectExperiment(projectId: string, input: Record<string, unknown>) {
  return data(
    await httpClient.post<ApiResponse<ExperimentSummary>>(
      `/api/v1/projects/${projectId}/experiments`,
      input,
    ),
  );
}
export async function copyExperiment(id: string) {
  return data(
    await httpClient.post<ApiResponse<ExperimentSummary>>(`/api/v1/experiments/${id}/copy`),
  );
}
export async function saveExperiment(id: string, input: Record<string, unknown>, reviewEdit = false) {
  return data(
    await httpClient.post<ApiResponse<ExperimentDetail>>(
      `/api/v1/experiments/${id}/${reviewEdit ? 'review-draft' : 'draft'}`,
      JSON.stringify(input),
      { headers: { 'Content-Type': 'application/json' }, timeout: LARGE_PAYLOAD_TIMEOUT },
    ),
  );
}
export async function deleteExperiment(id: string, revision: number) {
  return data(
    await httpClient.delete<ApiResponse<null>>(`/api/v1/experiments/${id}/eln-delete`, {
      params: { revision },
    }),
  );
}
/** Delete an experiment through its project-scoped endpoint. */
export async function deleteProjectExperiment(projectId: string, id: string, revision: number) {
  return data(
    await httpClient.delete<ApiResponse<null>>(`/api/v1/projects/${projectId}/experiments/${id}`, {
      params: { revision },
    }),
  );
}
export async function publishExperiment(id: string, revision: number) {
  return data(
    await httpClient.post<ApiResponse<ExperimentDetail>>(`/api/v1/experiments/${id}/publish`, {
      revision,
    }, { timeout: LARGE_PAYLOAD_TIMEOUT }),
  );
}
export async function actExperiment(
  id: string,
  action: 'start' | 'submit-review' | 'approve' | 'publish' | 'return' | 'void',
  revision: number,
  comment?: string,
) {
  return data(
    await httpClient.post<ApiResponse<ExperimentDetail>>(`/api/v1/experiments/${id}/${action}`, {
      revision,
      comment,
    }, { timeout: LARGE_PAYLOAD_TIMEOUT }),
  );
}
export function listVersions(id: string) {
  return sharedRead(`experiment-versions:${id}`, async () => {
  return data(
    await httpClient.get<ApiResponse<ExperimentVersion[]>>(`/api/v1/experiments/${id}/versions`),
  );
  });
}
export async function compareVersions(id: string, from: number, to: number) {
  return data(
    await httpClient.get<ApiResponse<Record<string, unknown>>>(
      `/api/v1/experiments/${id}/versions/compare`,
      { params: { from, to } },
    ),
  );
}
export async function createRevision(id: string, revision: number, reason: string) {
  return data(
    await httpClient.post<ApiResponse<ExperimentDetail>>(`/api/v1/experiments/${id}/versions`, {
      revision,
      reason,
    }),
  );
}
export async function rollbackVersion(
  id: string,
  revision: number,
  versionNo: number,
  reason: string,
) {
  return data(
    await httpClient.post<ApiResponse<ExperimentDetail>>(
      `/api/v1/experiments/${id}/versions/${versionNo}/rollback`,
      { revision, reason },
    ),
  );
}
export async function listAudits(id: string) {
  return data(
    await httpClient.get<ApiResponse<Array<Record<string, unknown>>>>(
      `/api/v1/experiments/${id}/audits`,
    ),
  );
}
export async function listCategories(includeInactive = false, signal?: AbortSignal) {
  return data(
    await httpClient.get<ApiResponse<Category[]>>('/api/v1/experiment-categories', {
      params: { includeInactive },
      signal,
    }),
  );
}
export async function createCategory(input: { code: string; name: string; description: string }) {
  return data(await httpClient.post<ApiResponse<Category>>('/api/v1/experiment-categories', input));
}
export async function updateCategory(
  id: string,
  input: { revision: number; name: string; description: string },
) {
  return data(
    await httpClient.put<ApiResponse<Category>>(`/api/v1/experiment-categories/${id}`, input),
  );
}
export async function setCategoryActive(id: string, revision: number, active: boolean) {
  return data(
    await httpClient.put<ApiResponse<Category>>(`/api/v1/experiment-categories/${id}/active`, {
      revision,
      active,
    }),
  );
}
/** Deletes the category; experiments inside it move to replacementCategoryId (empty means uncategorized). */
export async function deleteCategory(id: string, revision: number, replacementCategoryId?: string) {
  await httpClient.delete(`/api/v1/experiment-categories/${id}`, {
    params: { replacementCategoryId, revision },
  });
}
export interface StagedFile {
  fileId: string;
  originalName: string;
  contentType: string;
  size: number;
  sha256: string;
  status: 'STAGED';
}
export interface ExperimentImportAccepted {
  jobId: string;
  status: string;
}
export interface ExperimentImportJob {
  missingImageSheets?: string[];
  id: string;
  sourceFileId: string;
  sourceFileName: string;
  sourceSha256: string;
  sourceFormat: string;
  status: string;
  experimentId?: string;
  errorMessage?: string;
  categoryName?: string;
  projectId?: string;
  projectName?: string;
  stageId?: string;
  stageName?: string;
  taskId?: string;
  taskName?: string;
  visibility?: 'ALL' | 'RND' | 'QUALITY' | 'PROJECT';
  createdAt: string;
  progress: number;
  currentStage?: string;
}

type HistoryBase = Pick<ExperimentImportJob, 'id' | 'sourceFileName' | 'createdAt' | 'status' | 'errorMessage' | 'progress' | 'currentStage'> & { createdBy?: string };

export type ExperimentUploadHistoryItem = HistoryBase & (
  | { kind: 'FREEFORM'; sourceFormat: string; experimentId?: string }
  | { kind: 'TEMPLATE'; revision: string }
  | { kind: 'CONVERSION'; batchId: string; importJobId?: string; linkedStatus?: string; linkedError?: string }
);

export async function listExperimentUploadHistory(
  params: { page: number; size: number; status: string; keyword: string }, signal?: AbortSignal,
) {
  return data(await httpClient.get<ApiResponse<PageResponse<ExperimentUploadHistoryItem>>>(
    '/api/v1/experiment-imports/history', { params, signal },
  ));
}
export const EXPERIMENT_UPLOAD_LIMIT = 200 * 1024 * 1024;
export const EXCEL_UPLOAD_LIMIT = 512 * 1024 * 1024;
const EXCEL_PART_BYTES = 8 * 1024 * 1024;
const experimentUploadSessions = '/api/v1/files/staged/experiment-uploads';

export const isExperimentExcel = (name: string) => /\.xlsx?$/i.test(name);

interface ExperimentUploadSession {
  id: string;
  received: number[];
  completed?: StagedFile;
}

async function stageLargeExperimentExcel(file: File, onProgress?: (percent: number) => void) {
  const count = Math.ceil(file.size / EXCEL_PART_BYTES);
  const part = (index: number) => file.slice((index - 1) * EXCEL_PART_BYTES, index * EXCEL_PART_BYTES);
  const partHashes: string[] = [];
  for (let index = 1; index <= count; index++) {
    partHashes.push(await sha256Hex(await part(index).arrayBuffer()));
  }
  const session = data(await httpClient.post<ApiResponse<ExperimentUploadSession>>(experimentUploadSessions, {
    name: file.name, size: file.size, partHashes,
  }));
  if (session.completed) { onProgress?.(100); return session.completed; }
  const received = new Set(session.received);
  const pending = partHashes.map((_, index) => index + 1).filter((index) => !received.has(index));
  let uploaded = session.received.reduce((sum, index) => sum + part(index).size, 0);
  onProgress?.(Math.min(99, Math.floor(uploaded / file.size * 100)));
  for (let offset = 0; offset < pending.length; offset += 4) {
    const batch = await Promise.allSettled(pending.slice(offset, offset + 4).map(async (index) => {
      const blob = part(index);
      const body = new FormData();
      body.append('file', blob, 'part.bin');
      await httpClient.put(`${experimentUploadSessions}/${session.id}/parts/${index}`, body, {
        timeout: LARGE_PAYLOAD_TIMEOUT,
      });
      uploaded += blob.size;
      onProgress?.(Math.min(99, Math.floor(uploaded / file.size * 100)));
    }));
    const failed = batch.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }
  const staged = data(await httpClient.post<ApiResponse<StagedFile>>(
    `${experimentUploadSessions}/${session.id}/complete`, {}, { timeout: 600_000 },
  ));
  onProgress?.(100);
  return staged;
}

export async function stageExperimentFile(file: File, onProgress?: (percent: number) => void) {
  if (file.size > EXPERIMENT_UPLOAD_LIMIT && isExperimentExcel(file.name)) {
    if (file.size > EXCEL_UPLOAD_LIMIT) throw new Error('实验 Excel 原件最大 512 MiB');
    return stageLargeExperimentExcel(file, onProgress);
  }
  const body = new FormData();
  body.append('file', file);
  return data(
    await httpClient.post<ApiResponse<StagedFile>>(
      '/api/v1/files/staged?kind=EXPERIMENT_SOURCE',
      body,
      { onUploadProgress: ({ loaded, total }) => {
        if (total) onProgress?.(Math.min(99, Math.floor(loaded / total * 100)));
      } },
    ),
  );
}
export async function importExperimentFile(input: {
  processingMode?: 'CONTENT_ONLY';
  title?: string;
  ownerName?: string;
  fileId: string;
  fileName: string;
  sha256: string;
  format: string;
  categoryId?: string;
  categoryName?: string;
  projectId?: string;
  stageId?: string;
  taskId?: string;
  experimentDate: string;
  visibility?: 'ALL' | 'RND' | 'QUALITY' | 'PROJECT';
  recognitionMode?: 'FREEFORM' | 'TEMPLATE_GUIDED';
  templateVersionId?: string;
  duplicateOverride?: boolean;
}) {
  return data(
    await httpClient.post<ApiResponse<ExperimentImportAccepted>>(
      '/api/v1/experiment-imports',
      input,
    ),
  );
}
export async function listExperimentImports() {
  return data(
    await httpClient.get<ApiResponse<ExperimentImportJob[]>>('/api/v1/experiment-imports'),
  );
}
export async function getExperimentImportLink(experimentId: string) {
  return data(
    await httpClient.get<ApiResponse<{ jobId: string }>>('/api/v1/experiment-imports/by-experiment', {
      params: { experimentId },
    }),
  );
}
export async function getExperimentImport(id: string) {
  return data(
    await httpClient.get<ApiResponse<ExperimentImportJob>>(`/api/v1/experiment-imports/${id}`),
  );
}
export async function retryExperimentImport(id: string) {
  return data(
    await httpClient.post<ApiResponse<ExperimentImportAccepted>>(
      `/api/v1/experiment-imports/${id}/retry`,
    ),
  );
}

export interface ExperimentWorkbookImageStatus {
  missingSheets: string[];
  retryable: boolean;
}

export async function experimentWorkbookImageStatus(id: string) {
  return data(await httpClient.get<ApiResponse<ExperimentWorkbookImageStatus>>(
    `/api/v1/experiments/${id}/workbook-images`,
  ));
}

export async function retryExperimentWorkbookImages(id: string) {
  return data(await httpClient.post<ApiResponse<ExperimentWorkbookImageStatus>>(
    `/api/v1/experiments/${id}/workbook-images/retry`, {}, { timeout: 300_000 },
  ));
}
export async function deleteExperimentImport(id: string) {
  await httpClient.delete(`/api/v1/experiment-imports/${id}`);
}
