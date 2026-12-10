import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter, useLocation } from 'react-router-dom';

import type { FileSearchResult } from '@/services/search/file-search-api';
import { KnowledgeSearchPage } from './KnowledgeSearchPage';

const search = vi.hoisted(() => vi.fn<(input: unknown, signal: AbortSignal) => Promise<FileSearchResult>>());
vi.mock(import('@/services/search/file-search-api'), async (importOriginal) => ({
  ...await importOriginal(), fileSearchApi: { fileSearch: search },
}));
vi.mock('@/services/project/project-api', () => ({ getProjects: () => Promise.resolve({ items: [] }) }));

beforeEach(() => { search.mockReset(); });

function SearchLocation() {
  return <output aria-label="当前查询参数">{useLocation().search}</output>;
}

it('clears a linked search without restarting it or accepting its late result', async () => {
  let finishSearch!: (result: FileSearchResult) => void;
  const inFlight = new Promise<FileSearchResult>((resolve) => { finishSearch = resolve; });
  search.mockReturnValue(inFlight);

  render(<MemoryRouter initialEntries={['/knowledge/search?q=summary.xlsx']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <App><KnowledgeSearchPage /><SearchLocation /></App>
  </MemoryRouter>);

  await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('combobox', { name: '来源模块' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: '文件类型' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: '按项目筛选' })).toBeInTheDocument();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  const signal = search.mock.calls[0]?.[1];
  expect(signal?.aborted).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /^重\s*置$/ }));
  expect(signal?.aborted).toBe(true);
  await waitFor(() => expect(screen.getByLabelText('当前查询参数')).toBeEmptyDOMElement());
  await act(async () => {
    finishSearch({ files: [] });
    await inFlight;
  });

  expect(screen.getByRole('textbox', { name: '文件检索关键词' })).toHaveValue('');
  expect(screen.getByText('输入关键词开始检索')).toBeInTheDocument();
  expect(search).toHaveBeenCalledTimes(1);
});

it('formats table cells and prose without showing index section names', async () => {
  search.mockResolvedValue({ files: [{
    fileObjectId: 'file', logicalDocumentId: 'document', fileVersionId: 'version', resourceId: 'document',
    sourceModule: 'KNOWLEDGE', resourceType: 'KNOWLEDGE_DOCUMENT', title: '验收记录', originalName: '验收记录.md',
    contentType: 'text/markdown', size: 128, version: 1, tags: [], updatedAt: '2026-12-09T00:00:00Z',
    matchType: 'CONTENT', matchedFields: [], matchedTerms: ['PDF'], relatedProjects: [],
    hits: [
      { id: 'table', snippet: '纯扫描 PDF | 待填写 | 0 | 待执行', score: 1, anchor: { section: 'tableRow' } },
      { id: 'table-2', snippet: '混合 PDF | 待填写 | 待填写 | 待执行', score: 1, anchor: { section: 'table-row' } },
      { id: 'prose', snippet: '核验项：坐标存入 `bbox`；A | B', score: 0.9, anchor: { section: 'paragraph', pageNo: 2 } },
    ],
  }] });

  render(<MemoryRouter initialEntries={['/knowledge/search?q=PDF']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <App><KnowledgeSearchPage /></App>
  </MemoryRouter>);

  const table = await screen.findByRole('table', { name: '表格单元格' });
  expect(within(table).getAllByRole('row').map((row) => within(row).getAllByRole('cell').map((cell) => cell.textContent))).toEqual([
    ['纯扫描 PDF', '待填写', '0', '待执行'],
    ['混合 PDF', '待填写', '待填写', '待执行'],
  ]);
  expect(screen.getByText('bbox').tagName).toBe('CODE');
  expect(screen.getByText('核验项：坐标存入', { exact: false })).toHaveTextContent('核验项：坐标存入 bbox；A | B');
  expect(screen.getByText('第 2 页')).toBeInTheDocument();
  expect(screen.queryByText(/^(tableRow|paragraph)$/i)).not.toBeInTheDocument();
});
