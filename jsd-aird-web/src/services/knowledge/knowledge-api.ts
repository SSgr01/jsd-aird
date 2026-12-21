import type { ApiResponse, PageResponse } from '@/types/api';
import { httpClient } from '@/services/http/client';
import { appEnv } from '@/app/config/env';

export type KnowledgeStatus = 'QUEUED' | 'PROCESSING' | 'READY' | 'FAILED' | 'REJECTED' | 'PENDING_PROVIDER';
export type KnowledgeUploadTaskStatus = 'STAGING' | 'CHECKING' | 'SUBMITTING' | 'QUEUED' | 'COMPLETED' | 'DUPLICATE' | 'FAILED';
export type KnowledgeUploadTaskFilter = 'ALL' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
export interface KnowledgeAccessScope { mode: 'ALL' | 'DEPARTMENT' | 'PROJECT'; departmentIds?: string[]; includeSubdepartments?: boolean; projectIds?: string[] }
export interface KnowledgeVisibilityOptions { defaultDepartmentId?: string; departments: Array<{ id: string; name: string; parentId?: string | null }>; projects: Array<{ id: string; name: string; projectCode: string }> }
export interface KnowledgeUploadContext { libraryScope: string; categoryId?: string; tags?: string[]; sourceDescription?: string; visibility?: string; accessScope?: KnowledgeAccessScope; projectRelations?: Array<{ projectId: string; stageId?: string; taskId?: string }> }
export interface KnowledgeUploadTask { id: string; actorId?: string; fileName: string; size: number; status: KnowledgeUploadTaskStatus; progress: number; sourceFileId?: string; uploadContext?: KnowledgeUploadContext; documentId?: string; documentVersionId?: string; message?: string; createdAt: string; updatedAt: string }
type KnowledgeUploadTaskState = Pick<KnowledgeUploadTask, 'id' | 'status' | 'progress' | 'sourceFileId' | 'documentId' | 'documentVersionId' | 'message' | 'updatedAt'>;
interface GovernedUploadInput {
  fileId: string;
  title?: string;
  libraryScope: string;
  categoryId: string;
  tags?: string[];
  resolution?: 'NEW_DOCUMENT' | 'NEW_VERSION';
  targetDocumentId?: string;
  sourceInfo?: Record<string, unknown>;
  projectRelations?: Array<{ projectId: string; stageId?: string; taskId?: string }>;
}
interface KnowledgeUploadTaskHistory {
  page: PageResponse<KnowledgeUploadTask>;
  counts: { all: number; processing: number; completed: number; failed: number };
}
export type AiStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVOKED';
export type ReviewRevisionStatus = 'DRAFT' | 'BUILDING' | 'PUBLISHED' | 'FAILED' | 'SUPERSEDED';
export type StructuredDocument = { type: 'doc'; schemaVersion?: number; content?: StructuredNode[] };
export type StructuredNode = { type: string; text?: string; attrs?: Record<string, unknown>; content?: StructuredNode[]; marks?: Array<{ type: string; attrs?: Record<string, unknown> }> };

export interface RelatedProject { projectId: string; projectCode: string; projectName: string; stageId?: string; stageName?: string; taskId?: string; taskName?: string }
export interface KnowledgeTranslationState {
  versionId: string;
  pdf: boolean;
  sourceLanguage: string;
  targetLanguage: string;
  batchId?: string;
  firstPage?: number;
  lastPage?: number;
  status: 'READY' | 'QUEUED' | 'RUNNING' | 'RETRY_WAIT' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  progress: number;
}
export interface KnowledgeDocument { revision: string; tags?: string[]; sourceInfo?: Record<string, unknown>; id: string; title: string; status: KnowledgeStatus; scanStatus: string; aiStatus: AiStatus; currentVersionNo: number; currentVersionId: string; originalName: string; contentType: string; size: number; sha256: string; parseError?: string; createdAt: string; updatedAt: string; libraryScope: 'INTERNAL' | 'EXTERNAL'; categoryId?: string; categoryName?: string; lifecycleStatus: 'ACTIVE' | 'DISABLED'; reviewStatus: 'PENDING_REVIEW' | 'REJECTED' | 'PUBLISHED' | 'SUPERSEDED'; reviewRevisionStatus?: ReviewRevisionStatus; reviewRevision: number; currentPublicationId?: string; currentPublicationNo?: number; relatedProjects: RelatedProject[]; allowedActions: string[] }
export interface KnowledgeProcessing { documentId: string; versionId: string; documentStatus: KnowledgeStatus; documentError?: string; parseRunId?: string; parseRunStatus?: 'QUEUED' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED'; parseRunError?: string; lastAttemptAt?: string; jobId?: string; jobStatus?: string; progress: number; currentStage?: string; attemptCount: number; maxAttempts: number; nextAttemptAt?: string; terminal: boolean; lastError?: string; providerTaskId?: string; providerState?: string }
export interface KnowledgeCategory {
  revision: string; id: string; scope: 'INTERNAL' | 'EXTERNAL'; name: string; description?: string; sortOrder: number; documentCount: number; allowedActions?: string[] }
export interface KnowledgeVersion { id: string; documentId: string; versionNo: number; fileObjectId: string; originalName: string; contentType: string; size: number; sha256: string; status: KnowledgeStatus; errorMessage?: string; reviewStatus: string; reviewRevision: number; effectiveOcr?: boolean; parserMode?: 'PRECISE' | 'AGENT_FALLBACK' | 'LOCAL'; parserMetadata?: Record<string, unknown> }
export interface DuplicateMatch { documentId: string; versionId: string; versionNo: number; title: string; originalName: string; sha256: string; similarity: number; lifecycleStatus: string; reviewStatus: string }
export interface UploadPreflight { decision: 'EXACT_DUPLICATE' | 'POSSIBLE_VERSION' | 'NEW_DOCUMENT'; fileId: string; originalName: string; sha256: string; exactMatches: DuplicateMatch[]; possibleVersions: DuplicateMatch[] }
export interface KnowledgeUploadCapabilities { maxFileBytes: number; supportedExtensions: string[]; queue: { organizationActiveJobs: number; organizationJobLimit: number; totalActiveJobs: number; totalJobLimit: number; availableSlots: number; retryAfterSeconds: number } }
export interface ParseRun { id: string; documentId: string; versionId: string; runNo: number; status: 'QUEUED' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED'; errorMessage?: string; createdAt: string; sourceDocument: StructuredDocument; schemaVersion: number; diagnosticResult?: Record<string, unknown>; parserVersion?: string; provider?: string; providerTaskId?: string; effectiveOcr?: boolean; parserMode?: 'PRECISE' | 'AGENT_FALLBACK' | 'LOCAL' }
export interface SourceAnchor { version: 1; kind: 'none' | 'page' | 'page_region' | 'docx_path' | 'sheet_range' | 'time_range'; page?: number; polygon?: number[] | number[][]; paragraphId?: string; sheetKey?: string; sheetName?: string; range?: string; startMs?: number; endMs?: number; provider?: string; providerCoordinateSpace?: string; coordinateSpace?: 'JSD_NORMALIZED' | 'NONE'; pageWidth?: number; pageHeight?: number; rotation?: number; locatorAccuracy?: 'EXACT' | 'APPROXIMATE' | 'NONE'; resultFileId?: string; resultEntryPath?: string; assetFileId?: string; caption?: string; footnote?: string; ocrText?: string; visualType?: 'IMAGE' | 'CHART'; searchable?: boolean }
export interface SourceNode { sourceNodeKey: string; nodeNo: number; nodeType: string; rawText: string; sourceAnchor: SourceAnchor; confidence: { textConfidence?: number | null; structureConfidence?: number | null; tableConfidence?: number | null } }
export interface ParseIssue { id: string; sourceNodeKeys: string[]; code: string; severity: 'INFO' | 'WARNING' | 'BLOCKER'; message: string; status: 'OPEN' | 'RESOLVED' | 'IGNORED'; resolution?: string }
export interface ReviewRevision { id: string; parseRunId: string; revisionNo: number; lockVersion: number; basePublicationId?: string; confirmedDocument: StructuredDocument; excludedReviewNodeIds: string[]; status: ReviewRevisionStatus; failureReason?: string; updatedAt: string }
export interface KnowledgeReview { documentId: string; title: string; libraryScope: 'INTERNAL' | 'EXTERNAL'; categoryId?: string; categoryName?: string; lifecycleStatus: string; versionId: string; versionNo: number; fileObjectId: string; originalName: string; contentType: string; size: number; processingStatus: string; reviewStatus: string; sourceInfo: Record<string, unknown>; parseRun?: ParseRun; sourceNodes: SourceNode[]; reviewRevision?: ReviewRevision; issues: ParseIssue[]; tags: string[] }
export interface ReviewQueueItem { documentId: string; title: string; versionId: string; versionNo: number; originalName: string; processingStatus: string; reviewStatus: string; reviewRevisionStatus?: ReviewRevisionStatus; reviewRevision: number; categoryName?: string; updatedAt: string }
export interface Publication { id: string; documentId: string; versionId: string; parseRunId: string; reviewRevisionId: string; publicationNo: number; status: string; aiStatus: AiStatus; publishedAt: string }
export interface PublishedContent { publication: Publication; fileObjectId: string; originalName: string; contentType: string; size: number; sourceNodes: SourceNode[]; confirmedDocument: StructuredDocument; excludedReviewNodeIds: string[] }
export interface IndexBuildView { documentId: string; versionId: string; reviewRevisionId: string; status: 'BUILDING' }
export interface BatchResult { documentId: string; success: boolean; errorCode?: string; message?: string }
export interface IssueAction { issueId: string; status: 'OPEN' | 'RESOLVED' | 'IGNORED'; resolution?: string }
export interface TableCellView { rowNo: number; columnNo: number; value: string; patched: boolean }
export interface TableWindow { sourceTableId: string; sheetKey: string; sheetName: string; rowCount: number; columnCount: number; nonEmptyCount: number; rowOffset: number; columnOffset: number; cells: TableCellView[]; excludedRows: number[]; headerRows: number[] }

const reviewPayload = (review: KnowledgeReview, issueActions: IssueAction[] = []) => {
  if (!review.reviewRevision) throw new Error('当前没有可保存的校对版本');
  return { documentId: review.documentId, versionId: review.versionId, reviewRevisionId: review.reviewRevision.id, lockVersion: review.reviewRevision.lockVersion, basePublicationId: review.reviewRevision.basePublicationId, title: review.title, libraryScope: review.libraryScope, categoryId: review.categoryId, tags: review.tags, confirmedDocument: review.reviewRevision.confirmedDocument, excludedReviewNodeIds: review.reviewRevision.excludedReviewNodeIds, issueActions };
};

const LARGE_DOCUMENT_TIMEOUT_MS = 120_000;
const MAX_CACHED_CONTENT_BYTES = 64 * 1024 * 1024;
let recentContent: { path: string; blob: Blob } | undefined;
const contentRequests = new Map<string, Promise<Blob>>();

function loadContentBlob(path: string): Promise<Blob> {
  if (recentContent?.path === path) return Promise.resolve(recentContent.blob);
  const pending = contentRequests.get(path);
  if (pending) return pending;

  const request = httpClient.get<Blob>(path, {
    responseType: 'blob',
    timeout: LARGE_DOCUMENT_TIMEOUT_MS,
  }).then((response) => {
    if (response.data.size <= MAX_CACHED_CONTENT_BYTES) {
      recentContent = { path, blob: response.data };
    }
    return response.data;
  }).finally(() => contentRequests.delete(path));
  contentRequests.set(path, request);
  return request;
}

export const knowledgeApi = {
  async visibilityOptions() { return (await httpClient.get<ApiResponse<KnowledgeVisibilityOptions>>('/api/v1/knowledge/visibility-options')).data.data; },
  async list(params: { keyword?: string; status?: string; scope?: string; categoryId?: string; lifecycleStatus?: string; reviewStatus?: string; projectId?: string; translated?: boolean; page?: number; size?: number } = {}, signal?: AbortSignal) { const response = await httpClient.get<ApiResponse<PageResponse<KnowledgeDocument>>>('/api/v1/knowledge/documents', { params, signal }); return response.data.data; },
  async translationStates(versionIds: string[], signal?: AbortSignal) {
    const response = await httpClient.get<ApiResponse<KnowledgeTranslationState[]>>('/api/v1/knowledge/documents/translation-states', {
      params: { versionIds: versionIds.join(',') }, signal,
    });
    return response.data.data;
  },
  async uploadTasks(params: { page: number; size: number; filter: KnowledgeUploadTaskFilter }, signal?: AbortSignal) {
    const response = await httpClient.get<ApiResponse<KnowledgeUploadTaskHistory>>('/api/v1/knowledge/upload-tasks', { params, signal });
    return response.data.data;
  },
  async uploadTaskStates(ids: string[], signal?: AbortSignal) {
    const response = await httpClient.get<ApiResponse<KnowledgeUploadTaskState[]>>('/api/v1/knowledge/upload-tasks/states', { params: { ids: ids.join(',') }, signal });
    return response.data.data;
  },
  async heartbeatUploadTasks(ids: string[], signal?: AbortSignal) {
    await httpClient.post('/api/v1/knowledge/upload-tasks/heartbeat', { ids }, { signal });
  },
  async submitUploadTask(id: string, input: GovernedUploadInput) {
    await httpClient.post(`/api/v1/knowledge/upload-tasks/${id}/submit`, input);
  },
  async uploadCapabilities() { const response = await httpClient.get<ApiResponse<KnowledgeUploadCapabilities>>('/api/v1/knowledge/upload-capabilities'); return response.data.data; },
  async createUploadTask(input: { fileName: string; size: number; uploadContext?: KnowledgeUploadContext }) { const response = await httpClient.post<ApiResponse<KnowledgeUploadTask>>('/api/v1/knowledge/upload-tasks', input); return response.data.data; },
  async updateUploadTask(id: string, input: { status: Exclude<KnowledgeUploadTaskStatus, 'COMPLETED'>; progress: number; sourceFileId?: string; uploadContext?: KnowledgeUploadContext; documentId?: string; documentVersionId?: string; message?: string }) { const response = await httpClient.put<ApiResponse<KnowledgeUploadTask>>(`/api/v1/knowledge/upload-tasks/${id}`, input); return response.data.data; },
  async deleteUploadTask(id: string) { await httpClient.delete(`/api/v1/knowledge/upload-tasks/${id}`); },
  async reparseUploadTask(documentId: string, versionId: string) {
    const current = await knowledgeApi.review(documentId, versionId);
    return knowledgeApi.reparse(current);
  },
  async categories(scope?: 'INTERNAL' | 'EXTERNAL', signal?: AbortSignal) { const response = await httpClient.get<ApiResponse<KnowledgeCategory[]>>('/api/v1/knowledge/categories', { params: scope ? { scope } : undefined, signal }); return response.data.data; },
  async createCategory(input: { name: string; scope: 'INTERNAL' | 'EXTERNAL'; description?: string }) { const response = await httpClient.post<ApiResponse<KnowledgeCategory>>('/api/v1/knowledge/categories', input); return response.data.data; },
  async renameCategory(id: string, input: { revision: string; name: string; description?: string }) { const response = await httpClient.put<ApiResponse<KnowledgeCategory>>(`/api/v1/knowledge/categories/${id}`, input); return response.data.data; },
  async deleteCategory(id: string, revision: string, replacementCategoryId?: string) { await httpClient.delete(`/api/v1/knowledge/categories/${id}`, { params: { replacementCategoryId, revision } }); },
  async assignCategory(documentId: string, categoryId: string, revision: string) { await httpClient.put(`/api/v1/knowledge/documents/${documentId}/category`, { categoryId, revision }); },
  async updateMetadata(id: string, input: { revision: string; title: string; libraryScope: 'INTERNAL' | 'EXTERNAL'; categoryId: string; tags: string[]; sourceInfo: Record<string, unknown>; projectRelations?: Array<{ projectId: string; stageId?: string; taskId?: string }> }) {
    const response = await httpClient.put<ApiResponse<KnowledgeDocument>>(`/api/v1/knowledge/documents/${id}/metadata`, input);
    return response.data.data;
  },
  async rename(id: string, title: string, revision: string) { const response = await httpClient.put<ApiResponse<KnowledgeDocument>>(`/api/v1/knowledge/documents/${id}`, { title, revision }); return response.data.data; },
  async remove(id: string, revision: string) { await httpClient.delete(`/api/v1/knowledge/documents/${id}`, { params: { revision } }); },
  async exportDocuments(documentIds: string[]) {
    const response = await httpClient.post<Blob>('/api/v1/knowledge/documents/export', { documentIds }, {
      responseType: 'blob', headers: { Accept: '*/*' }, timeout: LARGE_DOCUMENT_TIMEOUT_MS,
    });
    const encodedName = /filename\*=UTF-8''([^;]+)/i.exec(String(response.headers['content-disposition'] || ''))?.[1];
    return { blob: response.data, fileName: encodedName ? decodeURIComponent(encodedName) : 'knowledge-documents.zip' };
  },
  async get(id: string) { const response = await httpClient.get<ApiResponse<KnowledgeDocument>>(`/api/v1/knowledge/documents/${id}`); return response.data.data; },
  async processing(id: string) { const response = await httpClient.get<ApiResponse<KnowledgeProcessing>>(`/api/v1/knowledge/documents/${id}/processing`); return response.data.data; },
  async versions(id: string) { const response = await httpClient.get<ApiResponse<KnowledgeVersion[]>>(`/api/v1/knowledge/documents/${id}/versions`); return response.data.data; },
  async contentBlob(documentId: string, versionId?: string) { const path = versionId ? `/api/v1/knowledge/documents/${documentId}/versions/${versionId}/content` : `/api/v1/knowledge/documents/${documentId}/content`; return loadContentBlob(path); },
  async grant(id: string, action: 'APPROVE' | 'REJECT' | 'REVOKE', revision: string, reason?: string) { const response = await httpClient.post<ApiResponse<KnowledgeDocument>>(`/api/v1/knowledge/documents/${id}/ai-grant`, { action, reason, revision }); return response.data.data; },
  async preflight(fileId: string, categoryId: string) { const response = await httpClient.post<ApiResponse<UploadPreflight>>('/api/v1/knowledge/uploads/preflight', { fileId, categoryId }); return response.data.data; },
  async createGoverned(input: GovernedUploadInput) { const response = await httpClient.post<ApiResponse<KnowledgeDocument>>('/api/v1/knowledge/documents', input); return response.data.data; },
  async reviewQueue(status?: string) { const response = await httpClient.get<ApiResponse<ReviewQueueItem[]>>('/api/v1/knowledge/review-queue', { params: status ? { status } : undefined }); return response.data.data; },
  async review(documentId: string, versionId: string) { const response = await httpClient.get<ApiResponse<KnowledgeReview>>(`/api/v1/knowledge/documents/${documentId}/versions/${versionId}/review`, { timeout: LARGE_DOCUMENT_TIMEOUT_MS }); return response.data.data; },
  async saveReview(review: KnowledgeReview, issueActions?: IssueAction[]) { const response = await httpClient.put<ApiResponse<KnowledgeReview>>(`/api/v1/knowledge/documents/${review.documentId}/versions/${review.versionId}/review`, reviewPayload(review, issueActions), { timeout: LARGE_DOCUMENT_TIMEOUT_MS }); return response.data.data; },
  async publish(review: KnowledgeReview, authorizeAi = false) { if (!review.reviewRevision) throw new Error('当前没有可发布的校对版本'); const revision = review.reviewRevision; const response = await httpClient.post<ApiResponse<IndexBuildView>>(`/api/v1/knowledge/documents/${review.documentId}/versions/${review.versionId}/publish`, { reviewRevisionId: revision.id, lockVersion: revision.lockVersion, basePublicationId: revision.basePublicationId, authorizeAi }); return response.data.data; },
  async createRevision(documentId: string, basePublicationId: string) { const response = await httpClient.post<ApiResponse<KnowledgeReview>>(`/api/v1/knowledge/documents/${documentId}/revisions`, { basePublicationId }, { timeout: LARGE_DOCUMENT_TIMEOUT_MS }); return response.data.data; },
  async reject(review: KnowledgeReview, reason: string) { if (!review.reviewRevision) throw new Error('当前没有可驳回的校对版本'); await httpClient.post(`/api/v1/knowledge/documents/${review.documentId}/versions/${review.versionId}/reject`, { reviewRevisionId: review.reviewRevision.id, lockVersion: review.reviewRevision.lockVersion, reason }); },
  async reparse(review: KnowledgeReview) { const response = await httpClient.post<ApiResponse<KnowledgeDocument>>(`/api/v1/knowledge/documents/${review.documentId}/versions/${review.versionId}/reparse`, { reviewRevisionId: review.reviewRevision?.id ?? null, lockVersion: review.reviewRevision?.lockVersion ?? null }); return response.data.data; },
  async publishedContent(documentId: string, publicationId?: string) { const response = await httpClient.get<ApiResponse<PublishedContent>>(`/api/v1/knowledge/documents/${documentId}/published-content`, { params: publicationId ? { publicationId } : undefined, timeout: LARGE_DOCUMENT_TIMEOUT_MS }); return response.data.data; },
  async reviewTable(documentId: string, versionId: string, reviewRevisionId: string, sourceTableId: string, params: { rowOffset?: number; rowLimit?: number; columnOffset?: number; columnLimit?: number } = {}) { const response = await httpClient.get<ApiResponse<TableWindow>>(`/api/v1/knowledge/documents/${documentId}/versions/${versionId}/review/${reviewRevisionId}/tables/${sourceTableId}`, { params }); return response.data.data; },
  async publishedTable(documentId: string, publicationId: string, sourceTableId: string, params: { rowOffset?: number; rowLimit?: number; columnOffset?: number; columnLimit?: number } = {}) { const response = await httpClient.get<ApiResponse<TableWindow>>(`/api/v1/knowledge/documents/${documentId}/publications/${publicationId}/tables/${sourceTableId}`, { params }); return response.data.data; },
  async saveReviewTable(documentId: string, versionId: string, reviewRevisionId: string, sourceTableId: string, input: { lockVersion: number; patches: Array<{ rowNo: number; columnNo: number; value: string }>; rows: Array<{ rowNo: number; excluded: boolean; header: boolean }>; rowOffset?: number; rowLimit?: number; columnOffset?: number; columnLimit?: number }) { const response = await httpClient.put<ApiResponse<TableWindow>>(`/api/v1/knowledge/documents/${documentId}/versions/${versionId}/review/${reviewRevisionId}/tables/${sourceTableId}`, input); return response.data.data; },
  async disable(documentId: string, reason: string, revision: string) { await httpClient.post(`/api/v1/knowledge/documents/${documentId}/disable`, { reason, revision }); },
  async restore(documentId: string, revision: string) { await httpClient.post(`/api/v1/knowledge/documents/${documentId}/restore`, { revision }); },
  async batchMove(documents: Array<Pick<KnowledgeDocument,'id'|'revision'>>, categoryId: string) { const response = await httpClient.post<ApiResponse<BatchResult[]>>('/api/v1/knowledge/documents/batch/move', { documents: documents.map(({id,revision}) => ({id,revision})), categoryId }); return response.data.data; },
  async batchTags(documents: Array<Pick<KnowledgeDocument,'id'|'revision'>>, add: string[], remove: string[]) { const response = await httpClient.post<ApiResponse<BatchResult[]>>('/api/v1/knowledge/documents/batch/tags', { documents: documents.map(({id,revision}) => ({id,revision})), add, remove }); return response.data.data; },
  async batchAiUsage(documents: Array<Pick<KnowledgeDocument,'id'|'revision'>>, action: 'APPROVE' | 'REJECT' | 'REVOKE', reason?: string) { const response = await httpClient.post<ApiResponse<BatchResult[]>>('/api/v1/knowledge/documents/batch/ai-usage', { documents: documents.map(({id,revision}) => ({id,revision})), action, reason }); return response.data.data; },
  async publications(documentId: string) { const response = await httpClient.get<ApiResponse<Publication[]>>(`/api/v1/knowledge/documents/${documentId}/publications`); return response.data.data; },
  contentUrl(id: string, versionId?: string) { return `${appEnv.apiBaseUrl}/api/v1/knowledge/documents/${id}${versionId ? `/versions/${versionId}` : ''}/content`; },
};
