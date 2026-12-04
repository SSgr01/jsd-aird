import type { KnowledgeDocument, KnowledgeReview, KnowledgeVersion } from '@/services/knowledge';

export function canTranslateKnowledgePdf(
  document: KnowledgeDocument,
  source?: Pick<KnowledgeVersion, 'contentType' | 'size'>,
) {
  return source?.contentType.toLowerCase() === 'application/pdf' &&
    source.size <= 128 * 1024 * 1024 &&
    document.lifecycleStatus === 'ACTIVE' && document.aiStatus === 'APPROVED';
}

export function knowledgePdfTranslationPath(documentId: string, versionId: string) {
  return `/knowledge/documents/${encodeURIComponent(documentId)}?view=translation&versionId=${encodeURIComponent(versionId)}`;
}

const translatableFile = /\.(docx?|xlsx?|pptx?|csv|txt|md|markdown|png|jpe?g|gif|webp|bmp|tiff?|wav|mp3|m4a|aac|flac|ogg|opus)$/i;

export function canTranslateKnowledgeFile(document: KnowledgeDocument,
  source?: Pick<KnowledgeVersion, 'originalName' | 'contentType' | 'size'>, published = Boolean(document.currentPublicationId)) {
  return canTranslateKnowledgePdf(document, source) ||
    Boolean(source && published && translatableFile.test(source.originalName) && source.size <= 512 * 1024 * 1024 &&
      document.lifecycleStatus === 'ACTIVE' && document.aiStatus === 'APPROVED');
}

export function pendingKnowledgeReviewPath(
  canReview: boolean,
  document?: KnowledgeDocument,
  review?: KnowledgeReview,
) {
  if (!canReview || !document || !review?.reviewRevision) return undefined;
  if (document.currentPublicationId) return undefined;
  if (!['PENDING_REVIEW', 'REJECTED'].includes(document.reviewStatus)) return undefined;
  if (review.versionId !== document.currentVersionId || review.reviewRevision.status !== 'DRAFT') {
    return undefined;
  }
  return `/knowledge/review/${encodeURIComponent(review.documentId)}/${encodeURIComponent(review.versionId)}`;
}
