import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { AppProviders } from '@/app/providers/AppProviders';
import type { TemplateListItem } from '@/features/template-workspace/types';
import { templateApi } from '@/services/templates/template-api';
import { useAuthStore } from '@/stores/auth-store';
import { TemplatesPage } from './TemplatesPage';

vi.mock('@/services/templates/template-api', () => ({
  templateApi: {
    list: vi.fn(),
    listFacets: vi.fn(),
    listCategories: vi.fn(),
    filterOptions: vi.fn(),
    exportFiles: vi.fn(),
    batchActions: vi.fn(),
    createCategory: vi.fn(),
    renameCategory: vi.fn(),
    deleteCategory: vi.fn(),
  },
}));

// The service is mocked as a plain object; these references are mock functions, not context-sensitive methods.
// eslint-disable-next-line @typescript-eslint/unbound-method
const listMock = vi.mocked(templateApi.list);
// eslint-disable-next-line @typescript-eslint/unbound-method
const listFacetsMock = vi.mocked(templateApi.listFacets);
// eslint-disable-next-line @typescript-eslint/unbound-method
const listCategoriesMock = vi.mocked(templateApi.listCategories);
// eslint-disable-next-line @typescript-eslint/unbound-method
const filterOptionsMock = vi.mocked(templateApi.filterOptions);
// eslint-disable-next-line @typescript-eslint/unbound-method
const exportFilesMock = vi.mocked(templateApi.exportFiles);
// eslint-disable-next-line @typescript-eslint/unbound-method
const batchActionsMock = vi.mocked(templateApi.batchActions);
// eslint-disable-next-line @typescript-eslint/unbound-method
const createCategoryMock = vi.mocked(templateApi.createCategory);
// eslint-disable-next-line @typescript-eslint/unbound-method
const renameCategoryMock = vi.mocked(templateApi.renameCategory);
// eslint-disable-next-line @typescript-eslint/unbound-method
const deleteCategoryMock = vi.mocked(templateApi.deleteCategory);
const testRouterFuture = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

const publishedWithDraft: TemplateListItem = {
  revision: 'a'.repeat(64), templateId: 'template-published',
  versionId: 'draft-version',
  templateCode: 'TPL-PUBLISHED',
  name: '已发布模板',
  category: '生命周期',
  categoryId: 'category-lifecycle',
  format: 'DOCX',
  status: 'PUBLISHED',
  versionNo: 2,
  currentPublishedVersionId: 'published-version',
  currentPublishedVersionNo: 1,
  draftVersionId: 'draft-version',
  draftVersionNo: 2,
  hasDraft: true,
  draftReviewStatus: 'SUBMITTED',
  lockVersion: 3,
  updatedAt: '2026-08-13T00:00:00Z',
  createdAt: '2026-08-01T00:00:00Z',
  createdByName: '本地开发用户',
  issueCount: 0,
};

const retiredWithDraft: TemplateListItem = {
  ...publishedWithDraft,
  revision: 'a'.repeat(64), templateId: 'template-retired',
  versionId: 'retired-draft-version',
  templateCode: 'TPL-RETIRED',
  name: '已停用模板',
  status: 'RETIRED',
  currentPublishedVersionId: undefined,
  currentPublishedVersionNo: undefined,
  retiredVersionNo: 3,
  draftVersionId: 'retired-draft-version',
  draftVersionNo: 4,
  draftReviewStatus: 'APPROVED',
  versionNo: 4,
};

function page(items: TemplateListItem[], total = items.length) {
  return { items, total, page: 1, size: 20, totalPages: total ? 1 : 0 };
}

describe('TemplatesPage catalog presentation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: {
      userId: 'user-1', organizationId: 'org-1', organizationName: 'Test',
      username: 'tester', displayName: '测试用户', status: 'ACTIVE', authVersion: 1,
      permissions: ['template.view.view', 'template.view.create', 'template.view.update', 'template.view.delete', 'template.view.export', 'template.category.update'],
    } });
    listMock.mockImplementation((params) => Promise.resolve(page(
      [publishedWithDraft, retiredWithDraft],
      params?.uncategorized ? 89 : params?.categoryId ? 5 : 94,
    )));
    listFacetsMock.mockResolvedValue({
      totalCount: 94,
      uncategorizedCount: 89,
      categoryCounts: [{ categoryId: 'category-lifecycle', count: 5 }],
    });
    listCategoriesMock.mockResolvedValue([
      { id: 'category-lifecycle', revision: 'a'.repeat(64), name: '生命周期', description: '生命周期模板', sortOrder: 1, templateCount: 5 },
      { id: 'category-empty', revision: 'b'.repeat(64), name: '空分类', description: '暂无模板', sortOrder: 2, templateCount: 0 },
    ]);
    filterOptionsMock.mockResolvedValue([{ id: 'creator-1', displayName: '本地开发用户' }]);
    exportFilesMock.mockResolvedValue(undefined);
  });

  it('uses facet counts and displays lifecycle status separately from both versions', async () => {
    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);

    expect(await screen.findByText('已发布模板')).toBeInTheDocument();
    expect(document.querySelector('.catalog-category-card')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '状态' })).toBeInTheDocument();
    expect(screen.queryByText('TPL-PUBLISHED')).not.toBeInTheDocument();
    expect(screen.queryByText('TPL-RETIRED')).not.toBeInTheDocument();
    expect(screen.getByText('待审核')).toBeInTheDocument();
    expect(screen.getByText('审核通过')).toBeInTheDocument();
    expect(screen.getByText('发布 V1')).toBeInTheDocument();
    expect(screen.getByText('草稿 V2')).toBeInTheDocument();
    expect(screen.getByText('停用 V3')).toBeInTheDocument();
    expect(screen.getByText('草稿 V4')).toBeInTheDocument();
    expect(screen.queryByText(/有草稿 V/)).not.toBeInTheDocument();

    expect(screen.queryByRole('button', { name: '新建分类' })).not.toBeInTheDocument();

    const createButton = screen.getByRole('button', { name: /新建模板/ });
    expect(screen.queryByRole('button', { name: /导出当前筛选结果/ })).not.toBeInTheDocument();
    expect(createButton).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('checkbox')[1]!);
    const exportSelectedButton = await screen.findByRole('button', { name: /导出选中/ });
    fireEvent.click(exportSelectedButton);
    await waitFor(() => expect(exportFilesMock).toHaveBeenCalledWith([publishedWithDraft.versionId]));
  }, 60_000);

  it('searches while typing with latest updates first and never sends the active category to facets', async () => {
    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);
    await screen.findByText('已发布模板');
    const search = screen.getByPlaceholderText('搜索模板名称');

    fireEvent.change(search, { target: { value: '生命周期' } });
    await waitFor(() => expect(listMock).toHaveBeenLastCalledWith(expect.objectContaining({
      keyword: '生命周期', page: 1, sortBy: 'UPDATED_AT', sortDirection: 'DESC',
    })));

    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    fireEvent.mouseDown(screen.getByText('全部分类'));
    fireEvent.click(await screen.findByText('未分类', { selector: '.ant-select-item-option-content span' }));
    await waitFor(() => expect(listMock).toHaveBeenLastCalledWith(expect.objectContaining({ uncategorized: true })));
    expect(screen.queryByText('模板列表')).not.toBeInTheDocument();
    expect(screen.queryByText('共 89 个模板')).not.toBeInTheDocument();
    expect(listFacetsMock).not.toHaveBeenCalled();
  });

  it('creates a category by entering its name in the dropdown', async () => {
    useAuthStore.setState((state) => ({ user: state.user && {
      ...state.user, permissions: [...state.user.permissions, 'template.category.create'],
    } }));
    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    fireEvent.click(await screen.findByRole('button', { name: '新建分类' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '分类名称' }), { target: { value: '新分类' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => expect(createCategoryMock).toHaveBeenCalledWith({ name: '新分类', description: null }));
    expect(screen.queryByText('分类简介')).not.toBeInTheDocument();
  });

  it('edits a category name in the dropdown', async () => {
    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    fireEvent.mouseDown(screen.getByText('全部分类'));
    fireEvent.click(await screen.findByRole('button', { name: '重命名生命周期' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '分类名称' }), { target: { value: '新版生命周期' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => expect(renameCategoryMock).toHaveBeenCalledWith('category-lifecycle', {
      name: '新版生命周期', description: '生命周期模板', revision: 'a'.repeat(64),
    }));
  });

  it('confirms category deletion inline and passes the migration target', async () => {
    useAuthStore.setState((state) => ({ user: state.user && {
      ...state.user, permissions: [...state.user.permissions, 'template.category.delete'],
    } }));
    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    fireEvent.mouseDown(screen.getByText('全部分类'));
    fireEvent.click(await screen.findByRole('button', { name: '删除生命周期' }));
    expect(await screen.findByText(/删除“生命周期”后/)).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '模板分类' })).getAllByRole('combobox')[0]).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('删除分类“生命周期”', { selector: '.ant-modal-title' })).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '迁移目标' }));
    fireEvent.click(await screen.findByText('空分类', { selector: '.ant-select-item-option-content' }));
    fireEvent.click(screen.getByRole('button', { name: /删除并迁移/ }));
    await waitFor(() => expect(deleteCategoryMock).toHaveBeenCalledWith('category-lifecycle', 'a'.repeat(64), 'category-empty'));
  });

  it('ignores an older list response after a category switch', async () => {
    let resolveInitial: ((value: ReturnType<typeof page>) => void) | undefined;
    listMock.mockReset();
    listMock
      .mockImplementationOnce(() => new Promise((resolve) => { resolveInitial = resolve; }))
      .mockResolvedValueOnce(page([{ ...publishedWithDraft, templateId: 'new-result', name: '未分类新结果' }], 89));

    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    fireEvent.mouseDown(screen.getByText('全部分类'));
    fireEvent.click(await screen.findByText('未分类', { selector: '.ant-select-item-option-content span' }));
    expect(await screen.findByText('未分类新结果')).toBeInTheDocument();

    resolveInitial?.(page([{ ...publishedWithDraft, templateId: 'old-result', name: '过期旧结果' }], 94));
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(screen.queryByText('过期旧结果')).not.toBeInTheDocument();
  });

  it('reports export failures and restores the export button', async () => {
    exportFilesMock.mockRejectedValueOnce(new Error('导出服务不可用'));
    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);
    await screen.findByText('已发布模板');

    fireEvent.click(screen.getAllByRole('checkbox')[1]!);
    const exportButton = await screen.findByRole('button', { name: /导出选中/ });
    fireEvent.click(exportButton);

    expect(await screen.findByText('导出服务不可用')).toBeInTheDocument();
    await waitFor(() => expect(exportButton).not.toBeDisabled());
  });

  it('opens the row menu and its move dialog without navigating the row', async () => {
    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);
    await screen.findByText('已发布模板');
    fireEvent.click(screen.getAllByRole('button', { name: '更多模板操作' })[0]!);
    const menu = await screen.findByRole('menu', { hidden: false });
    fireEvent.click(within(menu).getByText('移动分类'));
    const title = await screen.findByText('移动“已发布模板”', { selector: '.ant-modal-title' }, { timeout: 10_000 });
    const dialog = title.closest('.ant-modal') as HTMLElement;
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '空分类' })).toBeVisible(), { timeout: 10_000 });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  });

  it('selects a category in the batch move modal and sends the selected category', async () => {
    batchActionsMock.mockResolvedValue([{ templateId: publishedWithDraft.templateId, success: true }]);
    render(<AppProviders><MemoryRouter future={testRouterFuture}><TemplatesPage /></MemoryRouter></AppProviders>);
    await screen.findByText('已发布模板');
    fireEvent.click(screen.getAllByRole('checkbox')[1]!);
    fireEvent.click(await screen.findByRole('button', { name: /移动分类/ }));
    const title = await screen.findByText('批量移动分类', { selector: '.ant-modal-title' }, { timeout: 10_000 });
    const dialog = title.closest('.ant-modal') as HTMLElement;
    fireEvent.mouseDown(within(dialog).getByRole('combobox'));
    const option = await screen.findByText('空分类', { selector: '.ant-select-item-option-content' });
    fireEvent.click(option);
    fireEvent.click(within(dialog).getByRole('button', { name: /确.*定/ }));
    await waitFor(() => expect(batchActionsMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'MOVE', categoryId: 'category-empty' })));
  });
});
