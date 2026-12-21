import { beforeEach, describe, expect, it, vi } from 'vitest';

const httpMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('@/services/http/client', () => ({ httpClient: httpMock }));

import { knowledgeApi, type KnowledgeReview } from './knowledge-api';

describe('knowledge API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    httpMock.post.mockResolvedValue({ data: { data: {} } });
  });

  it('creates a governed document without customer parsing policy', async () => {
    const input = {
      fileId: 'file-1',
      title: 'UA-1117',
      libraryScope: 'INTERNAL',
      categoryId: 'category-1',
    };

    await knowledgeApi.createGoverned(input);

    expect(httpMock.post).toHaveBeenCalledWith('/api/v1/knowledge/documents', input);
  });

  it.each([true, false])('requests the translation filter %s before pagination', async (translated) => {
    const params = { translated, page: 2, size: 20 };
    const result = { items: [], page: 2, size: 20, total: 0, totalPages: 0 };
    httpMock.get.mockResolvedValueOnce({ data: { data: result } });

    expect(await knowledgeApi.list(params)).toEqual(result);
    expect(httpMock.get).toHaveBeenCalledWith('/api/v1/knowledge/documents', { params, signal: undefined });
  });

  it('reads and updates upload records through the server API', async () => {
    const task = { id: 'task-1', fileName: 'report.pdf', size: 1024, status: 'QUEUED', progress: 100 };
    const params = { page: 2, size: 20, filter: 'PROCESSING' } as const;
    const history = { page: { items: [task], page: 2, size: 20, total: 21, totalPages: 2 }, counts: { all: 101, processing: 21, completed: 80, failed: 0 } };
    httpMock.get.mockResolvedValueOnce({ data: { data: history } });
    httpMock.put.mockResolvedValue({ data: { data: task } });

    expect(await knowledgeApi.uploadTasks(params)).toEqual(history);
    await knowledgeApi.updateUploadTask('task-1', { status: 'QUEUED', progress: 100, documentId: 'doc-1', documentVersionId: 'version-1' });

    expect(httpMock.get).toHaveBeenCalledWith('/api/v1/knowledge/upload-tasks', { params, signal: undefined });
    expect(httpMock.put).toHaveBeenCalledWith('/api/v1/knowledge/upload-tasks/task-1', {
      status: 'QUEUED', progress: 100, documentId: 'doc-1', documentVersionId: 'version-1',
    });
  });

  it('creates and removes upload records through the server API', async () => {
    const task = { id: 'task-1', fileName: 'report.pdf', size: 1024, status: 'STAGING', progress: 8 };
    httpMock.post.mockResolvedValue({ data: { data: task } });

    expect(await knowledgeApi.createUploadTask({ fileName: 'report.pdf', size: 1024 })).toEqual(task);
    await knowledgeApi.deleteUploadTask('task-1');

    expect(httpMock.post).toHaveBeenCalledWith('/api/v1/knowledge/upload-tasks', { fileName: 'report.pdf', size: 1024 });
    expect(httpMock.delete).toHaveBeenCalledWith('/api/v1/knowledge/upload-tasks/task-1');
  });

  it('reparses without customer parsing policy', async () => {
    const review = {
      documentId: 'document-1',
      versionId: 'version-1',
      reviewRevision: { id: 'revision-1', lockVersion: 7 },
    } as KnowledgeReview;

    await knowledgeApi.reparse(review);

    expect(httpMock.post).toHaveBeenCalledWith(
      '/api/v1/knowledge/documents/document-1/versions/version-1/reparse',
      {
        reviewRevisionId: 'revision-1',
        lockVersion: 7,
      },
    );
  });

  it('retries a parsed upload with the current review revision and lock version', async () => {
    httpMock.get.mockResolvedValue({ data: { data: {
      documentId: 'document-1', versionId: 'version-1',
      reviewRevision: { id: 'revision-2', lockVersion: 8 },
    } } });

    await knowledgeApi.reparseUploadTask('document-1', 'version-1');

    expect(httpMock.get).toHaveBeenCalledWith('/api/v1/knowledge/documents/document-1/versions/version-1/review', { timeout: 120_000 });
    expect(httpMock.post).toHaveBeenCalledWith('/api/v1/knowledge/documents/document-1/versions/version-1/reparse', {
      reviewRevisionId: 'revision-2', lockVersion: 8,
    });
  });

  it('retries a failed parse that has no review revision', async () => {
    httpMock.get.mockResolvedValue({ data: { data: { documentId: 'document-1', versionId: 'version-1' } } });

    await knowledgeApi.reparseUploadTask('document-1', 'version-1');

    expect(httpMock.post).toHaveBeenCalledWith('/api/v1/knowledge/documents/document-1/versions/version-1/reparse', {
      reviewRevisionId: null, lockVersion: null,
    });
  });

  it('does not submit a retry when the current review cannot be read', async () => {
    httpMock.get.mockRejectedValueOnce(new Error('没有读取权限'));

    await expect(knowledgeApi.reparseUploadTask('document-1', 'version-1')).rejects.toThrow('没有读取权限');

    expect(httpMock.post).not.toHaveBeenCalled();
  });

  it('uses a large-document timeout for published content', async () => {
    httpMock.get.mockResolvedValue({ data: { data: { publication: { id: 'publication-1' } } } });

    await knowledgeApi.publishedContent('document-1', 'publication-1');

    expect(httpMock.get).toHaveBeenCalledWith(
      '/api/v1/knowledge/documents/document-1/published-content',
      { params: { publicationId: 'publication-1' }, timeout: 120_000 },
    );
  });

  it('deduplicates and reuses a recently loaded original file', async () => {
    const blob = new Blob(['knowledge-content'], { type: 'application/pdf' });
    httpMock.get.mockResolvedValue({ data: blob });

    const [first, second] = await Promise.all([
      knowledgeApi.contentBlob('document-cache-test', 'version-1'),
      knowledgeApi.contentBlob('document-cache-test', 'version-1'),
    ]);
    const third = await knowledgeApi.contentBlob('document-cache-test', 'version-1');

    expect(first).toBe(blob);
    expect(second).toBe(blob);
    expect(third).toBe(blob);
    expect(httpMock.get).toHaveBeenCalledTimes(1);
    expect(httpMock.get).toHaveBeenCalledWith(
      '/api/v1/knowledge/documents/document-cache-test/versions/version-1/content',
      { responseType: 'blob', timeout: 120_000 },
    );
  });
});
