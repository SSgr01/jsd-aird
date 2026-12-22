import { DesktopListFilters } from '@/components/list-controls/DesktopListFilters';
import { listTablePagination } from '@/components/list-controls/list-pagination-config';
import { ListEmptyState } from '@/components/list-controls/ListEmptyState';
import { StatusTag } from '@/components/status/StatusTag';
import { FormModal } from '@/components/form-dialog/FormModal';
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileExcelOutlined,
  FileWordOutlined,
  FolderAddOutlined,
  HistoryOutlined,
  MoreOutlined,
  PlusOutlined,
  RedoOutlined,
  SearchOutlined,
  StopOutlined,
} from '@ant-design/icons';
import {
  App, Button, DatePicker, Dropdown, Form, Input, Modal, Radio,
  Select, Space, Table, Typography,
} from 'antd';
import type { TableColumnsType, TablePaginationConfig } from 'antd';
import type { RangePickerProps } from 'antd/es/date-picker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { CatalogListPanel } from '@/components/catalog-workspace';
import { useAuthStore } from '@/stores/auth-store';
import type { TemplateFormat, TemplateListItem, TemplateStatus } from '@/features/template-workspace/types';
import {
  templateApi,
  type CreateTemplateInput,
  type TemplateCategory,
} from '@/services/templates/template-api';

const { RangePicker } = DatePicker;
const statusLabels: Record<TemplateStatus, { label: string; color: string }> = {
  DRAFT: { label: '草稿', color: 'gold' },
  PUBLISHED: { label: '已发布', color: 'green' },
  RETIRED: { label: '已停用', color: 'default' },
};

type CreateMode = 'BLANK' | 'IMPORT';
type TemplateDateRange = Parameters<NonNullable<RangePickerProps['onChange']>>[0];
type EditOperation = { type: 'RENAME' | 'COPY'; item: TemplateListItem };

function templateStatus(record: TemplateListItem) {
  const hasUnpublishedChanges = record.hasDraft && record.status !== 'DRAFT';
  const reviewStatus = record.hasDraft ? record.draftReviewStatus : undefined;
  const reviewLabel = reviewStatus === 'SUBMITTED' ? '待审核' : reviewStatus === 'APPROVED' ? '审核通过' : reviewStatus === 'REJECTED' ? '已退回' : '草稿';
  return <Space size={4} wrap>
    {record.status !== 'DRAFT' && <StatusTag status={record.status} label={statusLabels[record.status].label} />}
    {(record.status === 'DRAFT' || hasUnpublishedChanges) && <StatusTag status={reviewStatus || 'DRAFT'} label={reviewLabel} />}
  </Space>;
}

function templateVersion(record: TemplateListItem) {
  if (record.status === 'PUBLISHED' && record.hasDraft) {
    return <Space direction="vertical" size={0}>
      <Typography.Text>发布 V{record.currentPublishedVersionNo ?? record.versionNo}</Typography.Text>
      <Typography.Text type="secondary">草稿 V{record.draftVersionNo ?? record.versionNo}</Typography.Text>
    </Space>;
  }
  if (record.status === 'RETIRED' && record.hasDraft) {
    return <Space direction="vertical" size={0}>
      <Typography.Text>停用 V{record.retiredVersionNo ?? record.versionNo}</Typography.Text>
      <Typography.Text type="secondary">草稿 V{record.draftVersionNo ?? record.versionNo}</Typography.Text>
    </Space>;
  }
  return <>V{record.versionNo}</>;
}

function workspaceVersionId(record: TemplateListItem) {
  return record.hasDraft ? record.draftVersionId ?? record.versionId : record.versionId;
}

export function TemplatesPage() {
  const permissions = useAuthStore((state) => state.user?.permissions ?? []);
  const can = (action: string) => permissions.includes(`template.view.${action}`);
  const canCategory = (action: string) => permissions.includes(`template.category.${action}`);
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const [items, setItems] = useState<TemplateListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const [format, setFormat] = useState<TemplateFormat>();
  const [status, setStatus] = useState<TemplateStatus>();
  const [categoryId, setCategoryId] = useState<string>();
  const [uncategorized, setUncategorized] = useState(false);
  const [createdBy, setCreatedBy] = useState<string>();
  const [updatedRange, setUpdatedRange] = useState<TemplateDateRange>(null);
  const [categoryItems, setCategoryItems] = useState<TemplateCategory[]>([]);
  const [creatorOptions, setCreatorOptions] = useState<Array<{ id: string; displayName: string }>>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>('BLANK');
  const [creating, setCreating] = useState(false);
  const [categoryEditor, setCategoryEditor] = useState<TemplateCategory | 'NEW'>();
  const [categoryName, setCategoryName] = useState('');
  const [categoryOptionsOpen, setCategoryOptionsOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [deletingCategory, setDeletingCategory] = useState<TemplateCategory>();
  const [replacementCategoryId, setReplacementCategoryId] = useState<string>();
  const [movingTemplate, setMovingTemplate] = useState<TemplateListItem>();
  const [savingCategory, setSavingCategory] = useState(false);
  const [operation, setOperation] = useState<EditOperation>();
  const [operationName, setOperationName] = useState('');
  const [operationCategoryId, setOperationCategoryId] = useState<string>();
  const [operating, setOperating] = useState(false);
  const [batchOperating, setBatchOperating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectedRecords, setSelectedRecords] = useState<Record<string, TemplateListItem>>({});
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);
  const [batchCategoryId, setBatchCategoryId] = useState<string>();
  const [form] = Form.useForm<CreateTemplateInput>();
  const listRequestSequence = useRef(0);

  const listParams = useMemo(() => ({
    keyword: keyword.trim() || undefined, categoryId, uncategorized: uncategorized || undefined, format, status, createdBy,
    updatedFrom: updatedRange?.[0]?.startOf('day').toISOString(), updatedTo: updatedRange?.[1]?.endOf('day').toISOString(),
    sortBy: 'UPDATED_AT' as const, sortDirection: 'DESC' as const, page, size: pageSize,
  }), [categoryId, createdBy, format, keyword, page, pageSize, status, uncategorized, updatedRange]);

  const load = useCallback(async () => {
    const requestSequence = ++listRequestSequence.current;
    setLoading(true);
    try {
      const result = await templateApi.list(listParams);
      if (requestSequence !== listRequestSequence.current) return;
      setItems(result.items);
      setTotal(result.total);
    } catch (error) {
      if (requestSequence === listRequestSequence.current) {
        void message.error(error instanceof Error ? error.message : '模板列表加载失败');
      }
    } finally {
      if (requestSequence === listRequestSequence.current) setLoading(false);
    }
  }, [listParams, message]);

  const loadOptions = useCallback(async () => {
    try {
      const [categories, creators] = await Promise.all([
        templateApi.listCategories(), templateApi.filterOptions(),
      ]);
      setCategoryItems(categories); setCreatorOptions(creators);
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '模板筛选项加载失败');
    }
  }, [message]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadOptions(); }, [loadOptions]);

  const clearSelection = () => setSelectedRecords({});
  const changeFilter = (change: () => void) => { change(); setPage(1); clearSelection(); };
  const selected = Object.values(selectedRecords);

  const applySearch = (value: string) => {
    changeFilter(() => setKeyword(value));
  };

  const resetFilters = () => {
    setKeyword(''); setFormat(undefined); setStatus(undefined); setCategoryId(undefined); setUncategorized(false);
    setCreatedBy(undefined); setUpdatedRange(null);
    setPage(1); clearSelection();
  };

  const refreshCatalog = async () => {
    await Promise.all([load(), loadOptions()]);
  };

  const exportTemplates = async () => {
    setExporting(true);
    try {
      await templateApi.exportFiles(selected.map((item) => item.versionId));
      void message.success('模板文件已导出');
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '模板导出失败');
    } finally {
      setExporting(false);
    }
  };

  const create = async () => {
    if (createMode === 'IMPORT') {
      const suffix = categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : '';
      setCreateOpen(false); navigate(`/templates/upload${suffix}`); return;
    }
    try {
      const input = await form.validateFields();
      setCreating(true);
      const workspace = await templateApi.create(input);
      setCreateOpen(false); form.resetFields();
      navigate(`/templates/${workspace.versionId}/workspace`);
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return;
      void message.error(error instanceof Error ? error.message : '模板创建失败');
    } finally { setCreating(false); }
  };

  const deleteDraft = (record: TemplateListItem) => modal.confirm({
    title: `删除草稿“${record.name}”？`, content: '只删除草稿版本，已发布版本和历史记录仍会保留。',
    okText: '删除草稿', okButtonProps: { danger: true }, cancelText: '取消',
    onOk: async () => {
      try {
        await templateApi.deleteDraft(record.draftVersionId ?? record.versionId,record.revision);
        await refreshCatalog();
      } catch (error) {
        void message.error(error instanceof Error ? error.message : '草稿删除失败');
        throw error;
      }
    },
  });

  const retire = (record: TemplateListItem) => modal.confirm({
    title: `停用模板“${record.name}”？`, content: '当前发布版将停用；已有草稿会保留。',
    okText: '停用', okButtonProps: { danger: true }, cancelText: '取消',
    onOk: async () => {
      try {
        await templateApi.retire(record.templateId,record.revision);
        await refreshCatalog();
      } catch (error) {
        void message.error(error instanceof Error ? error.message : '模板停用失败');
        throw error;
      }
    },
  });

  const saveCategory = async () => {
    const name = categoryName.trim();
    if (!name || savingCategory) return;
    const editor = categoryEditor; setSavingCategory(true);
    try {
      const value = { name, description: editor && editor !== 'NEW' ? editor.description : null };
      if (editor === 'NEW') await templateApi.createCategory(value);
      else if (editor) await templateApi.renameCategory(editor.id, { ...value, revision: editor.revision });
      void message.success(editor === 'NEW' ? '分类已创建' : '分类已保存');
      setCategoryEditor(undefined); setCategoryName(''); await refreshCatalog();
    } catch (error) { void message.error(error instanceof Error ? error.message : '分类保存失败'); }
    finally { setSavingCategory(false); }
  };

  const deleteCategory = async () => {
    if (!deletingCategory) return; setSavingCategory(true);
    try {
      await templateApi.deleteCategory(deletingCategory.id,deletingCategory.revision, replacementCategoryId);
      if (categoryId === deletingCategory.id) setCategoryId(undefined);
      setDeletingCategory(undefined); setReplacementCategoryId(undefined); setPage(1);
      await refreshCatalog();
      void message.success('分类已删除');
    } catch (error) { void message.error(error instanceof Error ? error.message : '分类删除失败'); }
    finally { setSavingCategory(false); }
  };

  const moveTemplate = async (target?: string) => {
    if (!movingTemplate) return; setSavingCategory(true);
    try { await templateApi.assignTemplateCategory(movingTemplate.templateId,movingTemplate.revision, target); setMovingTemplate(undefined); await refreshCatalog(); }
    catch (error) { void message.error(error instanceof Error ? error.message : '模板分类更新失败'); }
    finally { setSavingCategory(false); }
  };

  const submitOperation = async () => {
    if (!operation || !operationName.trim()) return; setOperating(true);
    try {
      if (operation.type === 'RENAME') await templateApi.renameTemplate(operation.item.templateId, operationName.trim(),operation.item.revision);
      else await templateApi.copyTemplate(operation.item.versionId, { name: operationName.trim(), categoryId: operationCategoryId });
      setOperation(undefined); await refreshCatalog(); void message.success(operation.type === 'RENAME' ? '模板已重命名' : '模板副本已创建');
    } catch (error) { void message.error(error instanceof Error ? error.message : '操作失败'); }
    finally { setOperating(false); }
  };

  const runBatch = async (action: 'COPY' | 'MOVE' | 'DELETE_DRAFT' | 'RETIRE', targetCategory?: string) => {
    const eligible = action === 'DELETE_DRAFT'
      ? selected.filter((item) => item.allowedActions?.includes('DELETE'))
      : action === 'RETIRE'
        ? selected.filter((item) => item.allowedActions?.includes('RETIRE'))
        : selected;
    if (!eligible.length) { void message.warning('当前选择没有可执行该操作的模板'); return; }
    setBatchOperating(true);
    try {
      const results = await templateApi.batchActions({ action, categoryId: targetCategory,
        items: eligible.map((item) => ({ templateId: item.templateId, revision: item.revision, versionId: item.draftVersionId ?? item.versionId })) });
      const successful = new Set(results.filter((item) => item.success).map((item) => item.templateId));
      setSelectedRecords((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !successful.has(id))));
      const failed = results.filter((item) => !item.success);
      if (failed.length) void message.warning(`${results.length - failed.length} 项成功，${failed.length} 项失败；失败项已保留选择`);
      else void message.success(`${results.length} 项操作完成`);
      setBatchMoveOpen(false);
      await refreshCatalog();
    } catch (error) {
      void message.error(error instanceof Error ? error.message : '批量操作失败');
    } finally {
      setBatchOperating(false);
    }
  };

  const tablePagination: TablePaginationConfig = {
    ...listTablePagination, current: page, pageSize, total,
    onChange: (nextPage, nextSize) => { setPage(nextSize === pageSize ? nextPage : 1); setPageSize(nextSize); },
  };

  const columns: TableColumnsType<TemplateListItem> = [
    {
      title: '模板', dataIndex: 'name', width: '23%', ellipsis: true,
      render: (_, record) => <Space>{record.format === 'XLSX' ? <FileExcelOutlined /> : <FileWordOutlined />}<Typography.Link strong title={record.name} onClick={(event) => { event.stopPropagation(); navigate(`/templates/${workspaceVersionId(record)}/workspace`); }}>{record.name}</Typography.Link></Space>,
    },
    { title: '分类', dataIndex: 'category', width: '11%', render: (_, record) => record.category || '未分类' },
    { title: '文件格式', dataIndex: 'format', width: '8%', render: (value: TemplateFormat) => value === 'XLSX' ? 'Excel' : value === 'DOCX' ? 'Word' : '—' },
    { title: '状态', key: 'status', width: '8%', render: (_, record) => templateStatus(record) },
    { title: '版本', key: 'version', width: '7%', render: (_, record) => templateVersion(record) },
    { title: '创建人', dataIndex: 'createdByName', width: '11%', responsive: ['md'], render: (_, record) => record.createdByName || '—' },
    { title: '最近更新', dataIndex: 'updatedAt', width: '18%', responsive: ['sm'], render: (_, record) => new Date(record.updatedAt).toLocaleString('zh-CN') },
    {
      title: '操作', key: 'actions', width: '10%', render: (_, record) => <Space size={0} onClick={(event) => event.stopPropagation()}>
        {/* 打开工作台属于查看动作，草稿能否保存由工作台内的编辑权限决定 */}
        {can('view') && <Button type="link" onClick={() => navigate(`/templates/${workspaceVersionId(record)}/workspace`)}>{record.hasDraft || record.status === 'DRAFT' ? '编辑' : '查看'}</Button>}
        <Dropdown trigger={['click']} menu={{ items: [
          ...(can('copy') ? [{ key: 'copy', icon: <CopyOutlined />, label: '复制模板' }] : []),
          ...(can('update') ? [{ key: 'rename', label: '重命名' }, { key: 'move', icon: <FolderAddOutlined />, label: '移动分类' }] : []),
          { key: 'history', icon: <HistoryOutlined />, label: '版本历史' },
          ...(can('delete') && record.allowedActions?.includes('DELETE') ? [{ key: 'delete', danger: true, icon: <DeleteOutlined />, label: '删除草稿' }] : []),
          ...(can('disable') && record.allowedActions?.includes('RETIRE') ? [{ key: 'retire', danger: true, icon: <StopOutlined />, label: '停用模板' }] : []),
        ], onClick: ({ key }) => {
          if (key === 'copy' || key === 'rename') { setOperation({ type: key === 'copy' ? 'COPY' : 'RENAME', item: record }); setOperationName(key === 'copy' ? `${record.name} - 副本` : record.name); setOperationCategoryId(record.categoryId); }
          if (key === 'move') setMovingTemplate(record); if (key === 'history') navigate(`/templates/${record.versionId}/workspace?view=versions`);
          if (key === 'delete') deleteDraft(record); if (key === 'retire') retire(record);
        } }}><Button type="text" aria-label="更多模板操作" icon={<MoreOutlined />} /></Dropdown>
      </Space>,
    },
  ];

  return <div className="business-page templates-catalog-page" data-has-selection={Object.keys(selectedRecords).length > 0}>
    <div className="page-heading"><div><Typography.Title level={2}>模板查看</Typography.Title><Typography.Text type="secondary">查看模板，管理草稿和已发布版本。</Typography.Text></div>
      <div className="cm-customer-page-actions">
        {selected.length > 0 && <div className="catalog-heading-bulk-actions">
          <span className="pm-selected" role="status">已选 {selected.length} 项</span>
          {can('copy') && <Button icon={<CopyOutlined />} loading={batchOperating} onClick={() => void runBatch('COPY')}>批量复制</Button>}
          {can('update') && <Button icon={<FolderAddOutlined />} disabled={batchOperating} onClick={() => setBatchMoveOpen(true)}>移动分类</Button>}
          {can('delete') && <Button danger icon={<DeleteOutlined />} disabled={!selected.some((item) => item.allowedActions?.includes('DELETE'))} loading={batchOperating} onClick={() => void runBatch('DELETE_DRAFT')}>删除纯草稿</Button>}
          {can('disable') && <Button danger icon={<StopOutlined />} disabled={!selected.some((item) => item.allowedActions?.includes('RETIRE'))} loading={batchOperating} onClick={() => void runBatch('RETIRE')}>停用发布版</Button>}
          {can('export') && <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportTemplates()}>导出选中</Button>}
        </div>}
        {can('create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>新建模板</Button>}
      </div>
    </div>
    <CatalogListPanel title="模板列表" showSummary={false}
      filters={<DesktopListFilters responsive labels={["模板分类","文件格式","模板状态","创建人","更新时间"]} advancedAfter={2} open={filtersOpen} onOpenChange={setFiltersOpen} fieldActions={canCategory('create') ? { 0: <Button aria-label="新建分类" title="新建分类" icon={<PlusOutlined />} onClick={() => { setCategoryOptionsOpen(false); setDeletingCategory(undefined); setCategoryName(''); setCategoryEditor('NEW'); }} /> } : undefined} fieldDetails={categoryEditor ? { 0: <div className="template-category-inline-editor">
        <Input autoFocus aria-label="分类名称" placeholder="输入分类名称" maxLength={120} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} onPressEnter={() => void saveCategory()} disabled={savingCategory} />
        <Button type="primary" size="small" loading={savingCategory} disabled={!categoryName.trim()} onClick={() => void saveCategory()}>保存</Button>
        <Button size="small" onClick={() => setCategoryEditor(undefined)}>取消</Button>
      </div> } : deletingCategory ? { 0: <div className="template-category-inline-delete">
        <Typography.Text>删除“{deletingCategory.name}”后，模板移至：</Typography.Text>
        <Select aria-label="迁移目标" placeholder="未分类" value={replacementCategoryId} onChange={setReplacementCategoryId} options={categoryItems.filter((item) => item.id !== deletingCategory.id).map((item) => ({ value: item.id, label: item.name }))} />
        <Space size={6}><Button danger size="small" loading={savingCategory} onClick={() => void deleteCategory()}>删除并迁移</Button><Button size="small" onClick={() => { setDeletingCategory(undefined); setReplacementCategoryId(undefined); }}>取消</Button></Space>
      </div> } : undefined}><Space wrap size={10}>
        <Input allowClear prefix={<SearchOutlined />} placeholder="搜索模板名称" value={keyword}
          onChange={(event) => applySearch(event.target.value)} style={{ width: 230 }} />
        <Select allowClear placeholder="全部分类" value={uncategorized ? 'UNCATEGORIZED' : categoryId} open={categoryOptionsOpen} onOpenChange={setCategoryOptionsOpen} onChange={(value) => changeFilter(() => { setUncategorized(value === 'UNCATEGORIZED'); setCategoryId(value === 'UNCATEGORIZED' ? undefined : value); })} options={[...categoryItems.map((item) => ({ value: item.id, label: item.name })), { value: 'UNCATEGORIZED', label: '未分类' }]} style={{ width: 150 }}
          optionRender={(option) => <Space style={{ width: '100%', justifyContent: 'space-between' }}><span>{option.label}</span>{option.value !== 'UNCATEGORIZED' && <Space size={0} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
            {canCategory('update') && <Button type="text" size="small" aria-label={`重命名${option.label}`} icon={<EditOutlined />} onClick={() => { const target = categoryItems.find((item) => item.id === option.value); if (target) { setCategoryOptionsOpen(false); setDeletingCategory(undefined); setCategoryName(target.name); setCategoryEditor(target); } }} />}
            {canCategory('delete') && <Button type="text" size="small" aria-label={`删除${option.label}`} icon={<DeleteOutlined />} onClick={() => { setCategoryOptionsOpen(false); setCategoryEditor(undefined); setReplacementCategoryId(undefined); setDeletingCategory(categoryItems.find((item) => item.id === option.value)); }} />}
          </Space>}</Space>} />
        <Select allowClear placeholder="全部格式" value={format} onChange={(value) => changeFilter(() => setFormat(value))} options={[{ value: 'XLSX', label: 'Excel' }, { value: 'DOCX', label: 'Word' }]} style={{ width: 130 }} />
        <Select allowClear placeholder="全部状态" value={status} onChange={(value) => changeFilter(() => setStatus(value))} options={Object.entries(statusLabels).map(([value, item]) => ({ value, label: item.label }))} style={{ width: 130 }} />
        <Select allowClear placeholder="创建人" value={createdBy} onChange={(value) => changeFilter(() => setCreatedBy(value))} options={creatorOptions.map((item) => ({ value: item.id, label: item.displayName }))} style={{ width: 140 }} />
        <RangePicker value={updatedRange} onChange={(values) => changeFilter(() => setUpdatedRange(values ? [values[0]!, values[1]!] : null))} />
        <Button icon={<RedoOutlined />} onClick={resetFilters}>重置</Button>
      </Space></DesktopListFilters>}
    >
      <Table className="catalog-template-table" rowKey="templateId" loading={loading} dataSource={items}
        tableLayout="fixed" locale={{ emptyText: <ListEmptyState filtered={Boolean(keyword || categoryId || uncategorized || format || status || createdBy || updatedRange)} onReset={resetFilters} description={keyword || categoryId || uncategorized || format || status || createdBy || updatedRange ? '没有符合筛选条件的模板' : '暂无模板'} /> }} pagination={tablePagination}
        rowSelection={{ columnWidth: '4%', selectedRowKeys: Object.keys(selectedRecords), preserveSelectedRowKeys: true,
          onChange: (keys, rows) => setSelectedRecords((current) => {
            const next = { ...current }; const currentPageIds = new Set(items.map((item) => item.templateId));
            currentPageIds.forEach((id) => { if (!keys.includes(id)) delete next[id]; }); rows.forEach((item) => { next[item.templateId] = item; }); return next;
          }) }}
        onRow={(record) => ({ onDoubleClick: () => navigate(`/templates/${workspaceVersionId(record)}/workspace`) })}
        columns={columns} />
    </CatalogListPanel>

    <FormModal form={createMode === 'BLANK' ? form : undefined} title="新建模板" open={createOpen} confirmLoading={creating} okText={createMode === 'BLANK' ? '创建并进入工作台' : '前往文件导入'} onOk={() => create()} onCancel={() => setCreateOpen(false)} destroyOnHidden>
      <Radio.Group value={createMode} onChange={(event) => setCreateMode(event.target.value as CreateMode)} optionType="button" buttonStyle="solid" options={[{ value: 'BLANK', label: '空白新建' }, { value: 'IMPORT', label: '文件导入' }]} style={{ marginBottom: 20 }} />
      {createMode === 'BLANK' ? <Form form={form} layout="vertical" initialValues={{ format: 'XLSX' }}>
        <Form.Item name="name" label="模板名称" rules={[{ required: true, whitespace: true, message: '请输入模板名称' }]}><Input autoFocus maxLength={160} /></Form.Item>
        <Form.Item name="format" label="编辑格式" rules={[{ required: true }]}><Select options={[{ value: 'XLSX', label: 'Excel 模板' }, { value: 'DOCX', label: 'Word 模板' }]} /></Form.Item>
        <Form.Item name="category" label="分类"><Select allowClear options={categoryItems.map((item) => ({ value: item.name, label: item.name }))} /></Form.Item>
      </Form> : <Typography.Paragraph type="secondary">选择分类并上传 XLSX 或 DOCX 模板文件。</Typography.Paragraph>}
    </FormModal>

    <Modal title={movingTemplate ? `移动“${movingTemplate.name}”` : '移动模板'} open={Boolean(movingTemplate)} footer={null} onCancel={() => setMovingTemplate(undefined)}><Space direction="vertical" style={{ width: '100%' }}><Button block onClick={() => void moveTemplate(undefined)}>移到未分类</Button>{categoryItems.map((item) => <Button block key={item.id} onClick={() => void moveTemplate(item.id)}>{item.name}</Button>)}</Space></Modal>

    <FormModal draft={[operationName, operationCategoryId]} title={operation?.type === 'COPY' ? '复制模板' : '重命名模板'} open={Boolean(operation)} confirmLoading={operating} onOk={() => submitOperation()} onCancel={() => setOperation(undefined)} destroyOnHidden>
      <Space direction="vertical" style={{ width: '100%' }}><Typography.Text>模板名称</Typography.Text><Input value={operationName} maxLength={160} onChange={(event) => setOperationName(event.target.value)} />{operation?.type === 'COPY' ? <><Typography.Text>副本分类</Typography.Text><Select allowClear value={operationCategoryId} onChange={setOperationCategoryId} options={categoryItems.map((item) => ({ value: item.id, label: item.name }))} style={{ width: '100%' }} /></> : null}</Space>
    </FormModal>

    <FormModal draft={batchCategoryId} title="批量移动分类" open={batchMoveOpen} confirmLoading={batchOperating} onOk={() => runBatch('MOVE', batchCategoryId)} onCancel={() => setBatchMoveOpen(false)}><Select allowClear placeholder="未分类" value={batchCategoryId} onChange={setBatchCategoryId} options={categoryItems.map((item) => ({ value: item.id, label: item.name }))} style={{ width: '100%' }} /></FormModal>
  </div>;
}
