import type { ApiResponse } from '@/types/api';
import { httpClient } from '@/services/http/client';

export const fileSearchModules = {
  KNOWLEDGE: '研发知识库', DATA_CENTER: '数据中心', EXPERIMENT: '电子实验记录本', PROJECT: '项目管理',
  TEMPLATE: '模板中心', RESEARCH_TEST: '研发测试中心', QUALITY: '品管部数据', SPECTRUM: 'AI图谱中心',
  PRODUCTION: '生产单管理', QUOTATION: '报价记录',
} as const;
export type FileSearchModule = keyof typeof fileSearchModules;

export interface FileSearchResult {
  files: Array<{
    fileObjectId: string;
    logicalDocumentId?: string;
    fileVersionId: string;
    resourceType: string;
    resourceId: string;
    sourceModule: FileSearchModule;
    sources?: Array<{ module: FileSearchModule; title: string; businessNo?: string; path: string }>;
    title: string;
    originalName: string;
    contentType: string;
    size: number;
    version: number;
    tags: string[];
    updatedAt: string;
    matchType: 'EXACT_FILENAME' | 'EXACT_IDENTIFIER' | 'CONTENT' | 'FULL_TEXT';
    matchedFields: string[];
    matchedTerms: string[];
    relatedProjects: Array<{
      projectId: string;
      projectCode: string;
      projectName: string;
      stageId?: string;
      stageName?: string;
      taskId?: string;
      taskName?: string;
    }>;
    sourceOwner?: 'DATA_CENTER' | 'EXPERIMENT';
    recognitionMode?: 'FREEFORM' | 'TEMPLATE_GUIDED';
    experimentId?: string;
    experimentVersionId?: string;
    hits: Array<{
      id: string;
      snippet: string;
      score: number;
      anchor: {
        pageNo?: number;
        sheetName?: string;
        cellRange?: string;
        paragraphId?: string;
        bbox?: number[];
        startTimeMs?: number;
        endTimeMs?: number;
        section?: string;
        rowNumber?: number;
        columnName?: string;
      };
    }>;
  }>;
}

export const fileSearchApi = {
  async fileSearch(input: {
    query: string;
    aiOnly?: boolean;
    limit?: number;
    knowledgeCategoryIds?: string[];
    dataCategoryIds?: string[];
    projectId?: string;
    modules?: FileSearchModule[];
    fileType?: string;
  }, signal?: AbortSignal) {
    const response = await httpClient.post<ApiResponse<FileSearchResult>>(
      '/api/v1/search/files',
      input,
      { timeout: 0, signal },
    );
    return response.data.data;
  },
};
