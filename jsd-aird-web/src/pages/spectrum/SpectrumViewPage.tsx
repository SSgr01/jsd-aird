import { RowActions } from '@/components/list-controls/RowActions';
import { DesktopListFilters } from '@/components/list-controls/DesktopListFilters';
import { ListEmptyState } from '@/components/list-controls/ListEmptyState';
import { FormModal } from '@/components/form-dialog/FormModal';
import { useRequestGuard } from '@/services/query/use-request-guard';
import { DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined, FolderOpenOutlined, LineChartOutlined, MessageOutlined, PlusOutlined, RedoOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { CatalogListPanel } from '@/components/catalog-workspace/CatalogListPanel';
import { FilePreviewModal, downloadPreviewFile, type FilePreviewDescriptor } from '@/components/file-preview';
import { ProjectRelationPicker } from '@/components/project-relations/ProjectRelationPicker';
import { useAuthStore } from '@/stores/auth-store';
import type { ProjectRelationTarget } from '@/services/project/project-resource-api';
import { projectResourceApi } from '@/services/project/project-resource-api';
import { spectrumApi, type SpectrumCategory, type SpectrumChart } from '@/services/spectrum';
import { SpectrumChartEditor } from './SpectrumChartEditor';
import './spectrum-view.css';


export function SpectrumViewPage() {
  const permissions = useAuthStore((state) => state.user?.permissions) ?? [];
  const can = (action: string) => permissions.includes(`spectrum.view.${action}`);
  // 删除图谱既可能来自“图谱查看-删除”，也可能是旧的删除图谱原子权限。
  const canDeleteChart = permissions.includes('spectrum.view.delete') || permissions.includes('spectrum.delete');
  const canCategory = (action: string) => permissions.includes(`spectrum.category.${action}`);
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [categoryId, setCategoryId] = useState('ALL');
  const [categories, setCategories] = useState<SpectrumCategory[]>([]);
  const [items, setItems] = useState<SpectrumChart[]>([]);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<string>();
  const [page, setPage] = useState({ current: 1, pageSize: 20, total: 0 });
  const [loading, setLoading] = useState(false);
  const [previewFile, setPreviewFile] = useState<FilePreviewDescriptor>();
  const [editor, setEditor] = useState<{ mode: 'NEW' | 'EDIT'; item?: SpectrumCategory }>();
  const [categoryName, setCategoryName] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryOptionsOpen, setCategoryOptionsOpen] = useState(false);
  const [deleteItem, setDeleteItem] = useState<SpectrumCategory>();
  const [replacementCategoryId, setReplacementCategoryId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [selectedChartIds, setSelectedChartIds] = useState<string[]>([]);
  const [editingItem, setEditingItem] = useState<SpectrumChart>();
  const [projectEditor, setProjectEditor] = useState<{
    item: SpectrumChart;
    targets: ProjectRelationTarget[];
  }>();

  const beginListRequest = useRequestGuard(JSON.stringify([categoryId,status,keyword,page.current,page.pageSize]));
  const load = useCallback(async () => {
    const request = beginListRequest();
    setLoading(true);
    try {
      const [chartPage, categoryList] = await Promise.all([
        spectrumApi.listCharts({ categoryId: categoryId === 'ALL' ? undefined : categoryId, status, keyword: keyword || undefined, page: page.current, size: page.pageSize }, request.signal),
        spectrumApi.categories(),
      ]);
      if (!request.current()) return;
      setItems(chartPage.items);
      setCategories(categoryList);
      setPage((value) => ({ ...value, current: chartPage.page, pageSize: chartPage.size, total: chartPage.total }));
    } catch (error) { if (request.current()) void message.error(error instanceof Error ? error.message : '图谱列表加载失败'); }
    finally { if (request.current()) setLoading(false); }
  }, [beginListRequest, categoryId, keyword, message, page.current, page.pageSize, status]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const chartId = searchParams.get('chartId');
    if (!chartId) return;
    void spectrumApi.chart(chartId).then((item) => setPreviewFile(descriptor(item)))
      .catch((error) => void message.error(error instanceof Error ? error.message : '图谱不存在或无法访问'));
  // Deep links are opened once; list filtering changes do not repeat the request.
  }, [message, searchParams]);

  const descriptor = (item: SpectrumChart): FilePreviewDescriptor => ({ fileName: item.originalName, contentType: item.contentType, size: item.size, load: () => spectrumApi.previewBlob(item.id), downloadUrl: spectrumApi.contentUrl(item.id) });

  const openCategoryEditor = (item?: SpectrumCategory) => {
    setCategoryOptionsOpen(false);
    setDeleteItem(undefined);
    setCategoryName(item?.name || '');
    setEditor({ mode: item ? 'EDIT' : 'NEW', item });
  };

  const saveCategory = async () => {
    const name = categoryName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      if (editor?.mode === 'NEW') await spectrumApi.createCategory({ name });
      else if (editor?.item) await spectrumApi.updateCategory(editor.item.id, { revision: editor.item.revision, name, description: editor.item.description });
      setEditor(undefined); await load(); void message.success('图谱分类已保存');
    } catch (error) { void message.error(error instanceof Error ? error.message : '分类保存失败'); }
    finally { setSaving(false); }
  };

  const removeCategory = async () => {
    if (!deleteItem) return;
    setSaving(true);
    try {
      await spectrumApi.deleteCategory(deleteItem.id, deleteItem.revision, replacementCategoryId);
      setDeleteItem(undefined); setReplacementCategoryId(undefined); setCategoryId('ALL'); await load(); void message.success('分类已删除');
    }
    catch (error) { void message.error(error instanceof Error ? error.message : '分类删除失败'); }
    finally { setSaving(false); }
  };

  const moveChart = async (item: SpectrumChart, nextCategoryId: string) => {
    if (item.categoryId === nextCategoryId) return;
    setSaving(true);
    try {
      await spectrumApi.assignChartCategory(item.id, nextCategoryId, item.revision);
      await load();
      void message.success('图谱分类已更新');
    } catch (error) { void message.error(error instanceof Error ? error.message : '图谱分类更新失败'); }
    finally { setSaving(false); }
  };

  const removeChart = (item: SpectrumChart) => {
    if (!canDeleteChart || item.status === 'DELETED') return;
    Modal.confirm({
      title: `删除图谱“${item.title}”？`,
      content: '删除后图谱将从列表中隐藏，原始文件保留。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try { await spectrumApi.deleteChart(item.id, item.revision); await load(); void message.success('图谱已删除'); }
        catch (error) { void message.error(error instanceof Error ? error.message : '图谱删除失败'); throw error; }
      },
    });
  };

  const openProjectEditor = (item: SpectrumChart) => {
    setProjectEditor({ item, targets: [] });
  };

  const saveProjectEditor = async () => {
    if (!projectEditor) return;
    const targets = projectEditor.targets.filter((target) => target.projectId);
    if (!targets.length) { void message.warning('请选择至少一个项目'); return; }
    setSaving(true);
    try {
      await projectResourceApi.addReferences('SPECTRUM_CHART', projectEditor.item.id, targets,
        `${projectEditor.item.categoryName}${projectEditor.item.sampleName ? ` · ${projectEditor.item.sampleName}` : ''}`);
      void message.success('图谱已加入项目参考资料');
      setProjectEditor(undefined);
    } catch (error) { void message.error(error instanceof Error ? error.message : '项目资料保存失败'); }
    finally { setSaving(false); }
  };

  const exportCharts = async (ids: string[]) => {
    if (ids.length > 50) { void message.warning('每次最多导出 50 个图谱，请减少选择数量'); return; }
    try { await spectrumApi.exportCharts(ids); void message.success(`已导出 ${ids.length} 个图谱源文件`); }
    catch (error) { void message.error(error instanceof Error ? error.message : '图谱导出失败'); }
  };

  const resetFilters = () => {
    setCategoryId('ALL');
    setKeyword('');
    setStatus(undefined);
    setPage((current) => ({ ...current, current: 1 }));
  };

  return <div className="business-page spectrum-view-page pm-unified-list-page">
    <div className="page-heading">
      <div><Typography.Title level={2}>图谱查看</Typography.Title><Typography.Text type="secondary">按图谱类型查看和筛选数据。</Typography.Text></div>
      <div className="pm-page-actions">
        {selectedChartIds.length > 0 && <div className="spectrum-bulk-actions">
          <span className="pm-selected">已选 {selectedChartIds.length} 项</span>
          {permissions.includes('ai.use') && <Button icon={<MessageOutlined />} disabled={selectedChartIds.length > 12} href={`/agent/?spectrum=${encodeURIComponent(selectedChartIds.join(','))}`} target="_blank" rel="noopener">分析所选</Button>}
          {can('export') && <Button icon={<DownloadOutlined />} onClick={() => void exportCharts(selectedChartIds)}>导出</Button>}
        </div>}
        {permissions.includes('spectrum.upload.create') && <Button type="primary" icon={<UploadOutlined />} onClick={() => navigate('/spectrum/upload')}>上传图谱</Button>}
      </div>
    </div>
    <CatalogListPanel title="图谱列表" count={page.total} showSummary={false}
      filters={<DesktopListFilters responsive labels={['图谱分类', '图谱状态']} advancedAfter={2} open={filtersOpen} onOpenChange={setFiltersOpen}
        fieldActions={canCategory('create') ? { 0: <Button aria-label="新增分类" title="新增分类" icon={<PlusOutlined />} onClick={() => openCategoryEditor()} /> } : undefined}
        fieldDetails={editor ? { 0: <div className="spectrum-category-inline-editor"><Input autoFocus aria-label="分类名称" placeholder="输入分类名称" maxLength={20} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} onPressEnter={() => void saveCategory()} disabled={saving} /><Button type="primary" size="small" loading={saving} disabled={!categoryName.trim()} onClick={() => void saveCategory()}>保存</Button><Button size="small" onClick={() => setEditor(undefined)}>取消</Button></div> } : deleteItem ? { 0: <div className="spectrum-category-inline-delete"><Typography.Text>删除“{deleteItem.name}”后，图谱移至：</Typography.Text><Select allowClear aria-label="迁移目标" placeholder="未分类" value={replacementCategoryId} onChange={setReplacementCategoryId} options={categories.filter((item) => item.id !== deleteItem.id).map((item) => ({ value: item.id, label: item.name }))} /><Space size={6}><Button danger size="small" loading={saving} onClick={() => void removeCategory()}>删除并迁移</Button><Button size="small" onClick={() => { setDeleteItem(undefined); setReplacementCategoryId(undefined); }}>取消</Button></Space></div> } : undefined}>
        <Space wrap><Input allowClear prefix={<SearchOutlined />} placeholder="搜索图谱名称、样品或批号" value={keyword} onChange={(event) => { setKeyword(event.target.value); setPage((value) => ({ ...value, current: 1 })); }} /><Select aria-label="图谱分类" showSearch optionFilterProp="label" value={categoryId} open={categoryOptionsOpen} onOpenChange={setCategoryOptionsOpen} onChange={(value) => { setCategoryId(value); setPage((current) => ({ ...current, current: 1 })); }} options={[{ value: 'ALL', label: '全部分类' }, ...categories.map((item) => ({ value: item.id, label: item.name }))]} optionRender={(option) => {
          const category = categories.find((item) => item.id === option.value);
          const name = typeof option.label === 'string' ? option.label : '';
          const locked = Boolean(category?.systemCategory);
          return <Space style={{ width: '100%', justifyContent: 'space-between' }}><span>{option.label}</span>{category && <Space size={0} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
            {canCategory('update') && <span title={locked ? '内置图谱分类不可编辑' : '编辑分类'}><Button type="text" size="small" aria-label={`编辑${name}`} icon={<EditOutlined />} disabled={locked} onClick={() => openCategoryEditor(category)} /></span>}
            {canCategory('delete') && <span title={locked ? '内置图谱分类不可删除' : '删除分类'}><Button type="text" size="small" aria-label={`删除${name}`} icon={<DeleteOutlined />} disabled={locked || !category.allowedActions?.includes('DELETE')} onClick={() => { setCategoryOptionsOpen(false); setEditor(undefined); setReplacementCategoryId(undefined); setDeleteItem(category); }} /></span>}
          </Space>}</Space>;
        }} /><Select aria-label="图谱状态" allowClear placeholder="全部状态" value={status} onChange={(value) => { setStatus(value); setPage((value) => ({ ...value, current: 1 })); }} options={[{ value: 'READY', label: '可分析' }, { value: 'DELETED', label: '已删除' }]} /><Button icon={<RedoOutlined />} onClick={resetFilters}>重置</Button></Space>
      </DesktopListFilters>}
      loading={loading}>
      <Table<SpectrumChart> className="catalog-spectrum-table" rowKey="id" dataSource={items} tableLayout="fixed" rowSelection={{ columnWidth: '4%', selectedRowKeys: selectedChartIds, onChange: (keys) => setSelectedChartIds(keys.map(String)) }} pagination={{ current: page.current, pageSize: page.pageSize, total: page.total, showSizeChanger: true, onChange: (current, pageSize) => setPage({ current, pageSize, total: page.total }) }} locale={{ emptyText: <ListEmptyState filtered={Boolean(keyword || status || (categoryId && categoryId !== 'ALL'))} onReset={resetFilters} description={keyword || status ? '没有符合筛选条件的图谱' : '当前分类暂无图谱'} /> }} columns={[
        { title: '图谱', dataIndex: 'title', width: '26%', ellipsis: true, render: (value: string, record) => <Space className="spectrum-chart-identity"><LineChartOutlined /><span><Typography.Text strong ellipsis={{ tooltip: value }}>{value}</Typography.Text><Typography.Text type="secondary" ellipsis={{ tooltip: record.originalName }}>{record.originalName}</Typography.Text></span></Space> },
        { title: '分类', dataIndex: 'categoryName', width: '11%', ellipsis: true },
        { title: '样品 / 批号', width: '17%', ellipsis: true, render: (_: unknown, record) => <span>{record.sampleName || '未填写'}{record.batchNo ? ` · ${record.batchNo}` : ''}</span> },
        { title: '状态', dataIndex: 'status', width: '9%', render: (value: string) => <Tag color={value === 'READY' ? 'success' : 'default'}>{value === 'READY' ? '可分析' : value}</Tag> },
        { title: '最近更新', dataIndex: 'updatedAt', width: '16%', ellipsis: true, render: (value: string) => new Date(value).toLocaleString('zh-CN') },
        { title: '操作', className: 'spectrum-actions-column', width: '17%', render: (_: unknown, record) => <RowActions primary={<><Button type="link" icon={<EyeOutlined />} onClick={() => setPreviewFile(descriptor(record))}>预览</Button></>}>
          {permissions.includes('ai.use') && <Button type="link" icon={<MessageOutlined />} disabled={record.status !== 'READY'} href={`/agent/?spectrum=${record.id}`} target="_blank" rel="noopener">图谱分析助理</Button>}
          {can('download') && <Button type="link" onClick={() => void downloadPreviewFile(descriptor(record))}>下载源文件</Button>}
          {can('update') && <Dropdown trigger={['click']} menu={{ items: categories.filter((category) => category.id !== record.categoryId).map((category) => ({ key: category.id, label: category.name, icon: <FolderOpenOutlined />, onClick: () => void moveChart(record, category.id) })) }}><Button type="link">移动分类</Button></Dropdown>}
          {can('update') && <Button type="link" onClick={() => setEditingItem(record)}>编辑</Button>}
          {can('update') && <Button type="link" onClick={() => openProjectEditor(record)}>加入参考资料</Button>}
          {canDeleteChart && record.status !== 'DELETED' ? <Button type="link" danger icon={<DeleteOutlined />} onClick={() => removeChart(record)}>删除</Button> : null}
        </RowActions> },
      ]} />
    </CatalogListPanel>
    <FilePreviewModal open={Boolean(previewFile)} file={previewFile} onClose={() => setPreviewFile(undefined)} />
    {editingItem && <SpectrumChartEditor item={editingItem} categories={categories} onCancel={() => setEditingItem(undefined)} onSaved={() => { setEditingItem(undefined); void load(); }} />}
    <FormModal draft={projectEditor?.targets} open={Boolean(projectEditor)} title="加入项目参考资料" width={780} okText="保存" confirmLoading={saving} onCancel={() => setProjectEditor(undefined)} onOk={() => saveProjectEditor()}>
      {projectEditor && <ProjectRelationPicker value={projectEditor.targets} onChange={(targets) => setProjectEditor((current) => current ? { ...current, targets } : current)} emptyText="尚未选择项目参考资料" addText="添加参考资料" removeText="移除参考资料" />}
    </FormModal>
  </div>;
}
