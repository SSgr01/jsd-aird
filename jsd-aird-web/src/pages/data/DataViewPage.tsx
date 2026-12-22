import { DesktopListFilters } from '@/components/list-controls/DesktopListFilters';
import { RowActions } from '@/components/list-controls/RowActions';
import { ListEmptyState } from '@/components/list-controls/ListEmptyState';
import { StatusTag } from '@/components/status/StatusTag';
import { FormModal } from '@/components/form-dialog/FormModal';
import { ListQueryFeedback } from '@/components/loading/ListQueryFeedback';
import { useListPageBounds } from '@/services/query/use-list-page-bounds';
import { useBusinessQuery } from '@/services/query/use-business-query';
import { useListKeyword, useListUrl } from '@/services/query/use-list-url';
import { DatabaseOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined, LinkOutlined, PlusOutlined, RedoOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Input, Progress, Select, Space, Table, Tag, Typography } from 'antd';
import { DataPublicationPanel } from '@/features/data-workbench/DataPublicationPanel';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { CatalogListPanel } from '@/components/catalog-workspace/CatalogListPanel';
import { FilePreviewModal, downloadPreviewFile, type FilePreviewDescriptor } from '@/components/file-preview';
import { Can } from '@/components/auth/Can';
import { usePermission } from '@/components/auth/usePermission';
import { ProjectRelationPicker } from '@/components/project-relations/ProjectRelationPicker';
import '@/components/project-relations/project-relation-picker.css';
import { dataApi, type DataCategory, type DataSourceFile } from '@/services/data/data-api';
import { dataParseProgress } from '@/services/data/data-progress';
import { getProjects } from '@/services/project/project-api';
import { projectResourceApi, type ProjectRelationTarget } from '@/services/project/project-resource-api';
import './data-view.css';

const statusLabels: Record<string, [string, string]> = {
  CREATED: ['待处理', 'default'], QUEUED: ['上传中', 'processing'], PARSING: ['解析中', 'blue'],
  WAITING_SHEET: ['待确认工作表', 'gold'], WAITING_MAPPING: ['待确认字段', 'gold'],
  VALIDATING: ['校验中', 'processing'], WAITING_CONFIRM: ['待核对数据', 'orange'],
  COMMITTING: ['处理中', 'processing'], COMPLETED: ['处理完成', 'success'],
  FAILED: ['处理失败', 'error'], CANCELLED: ['已取消', 'default'],
};
const formalStatusLabels: Record<string, [string, string]> = {
  DRAFT: ['导入草稿', 'default'], PENDING_REVIEW: ['待审核', 'processing'], RETURNED: ['已驳回', 'error'], APPROVED: ['审核通过，待发布', 'processing'], PUBLISHED: ['已发布', 'success'], DISABLED: ['已停用', 'default'],
  CONFIRMED: ['已核对', 'success'], SUPERSEDED: ['已被新版本替代', 'gold'],
  INVALIDATED: ['已失效', 'error'], NOT_CONFIRMED: ['未确认', 'default'],
};
const UNCATEGORIZED_CATEGORY_ID = 'UNCATEGORIZED';

export function DataViewPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const url = useListUrl();
  const [categoryId, setCategoryId] = url.field<string>('categoryId', 'ALL');
  const [keyword, setKeyword] = useListKeyword(url);
  const [status, setStatus] = url.field<string | undefined>('status', undefined);
  const [previewFile, setPreviewFile] = useState<FilePreviewDescriptor>();
  const [editor, setEditor] = useState<{ mode: 'NEW' | 'EDIT'; item?: DataCategory }>();
  const [categoryName, setCategoryName] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryOptionsOpen, setCategoryOptionsOpen] = useState(false);
  const [deleteItem, setDeleteItem] = useState<DataCategory>();
  const [replacementId, setReplacementId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [projectId, setProjectId] = url.field<string | undefined>('projectId', undefined);
  const [relationEditor, setRelationEditor] = useState<{ item: DataSourceFile; targets: ProjectRelationTarget[] }>();
  const canUploadPage = usePermission('data.upload.create');
  const canCreateFromView = usePermission('data.view.create');
  const canUpload = canUploadPage || canCreateFromView;
  // 维护来源文件的项目关联属于数据中心查看页的编辑操作。
  const canUpdateSource = usePermission('data.view.update');
  // Archive category maintenance is its own permission module without a data scope.
  const canCategoryCreate = usePermission('data.category.create');
  const canCategoryUpdate = usePermission('data.category.update');
  const canCategoryDelete = usePermission('data.category.delete');

  const filters = { categoryId: categoryId !== 'ALL' && categoryId !== UNCATEGORIZED_CATEGORY_ID ? categoryId : undefined, uncategorized: categoryId === UNCATEGORIZED_CATEGORY_ID, keyword: keyword || undefined, status, projectId, page: url.number('page',1), size: url.number('size',20) };
  const listQuery = useBusinessQuery('data', filters, signal => dataApi.listSourceFiles(filters, signal), { keepPage:true });
  useListPageBounds(url, listQuery, 20);
  const categoryQuery = useBusinessQuery('data', {kind:'categories'}, signal => dataApi.listCategories(signal), {dictionary:true,live:true});
  const templateQuery = useBusinessQuery('data', {kind:'templates'}, signal => dataApi.listTemplates(signal), {dictionary:true});
  const projectQuery = useBusinessQuery('projects', {kind:'options',page:1,size:100}, signal => getProjects({page:1,size:100},signal), {dictionary:true});
  const items = listQuery.data?.items ?? [];
  const categories = categoryQuery.data ?? [];
  const templates = templateQuery.data ?? []; const projects = projectQuery.data?.items ?? [];
  const [page,setPage] = url.pagination(listQuery.data?.total ?? 0);
  const loading = listQuery.isPending;
  const load = async () => { await Promise.all([listQuery.refetch(),categoryQuery.refetch()]); };

  const resolveFile = (item: DataSourceFile): FilePreviewDescriptor => {
    if (!item.fileObjectId) throw new Error('该导入记录没有关联来源文件')
    return {
      fileName: item.originalName,
      load: () => dataApi.sourcePreviewBlob(item.fileObjectId!),
      downloadUrl: `/api/v1/files/${encodeURIComponent(item.fileObjectId)}/content`,
    }
  };
  const sourceRoute = (item: DataSourceFile) => item.recognitionMode === 'FREEFORM'
    ? `/data/recognition-jobs/${item.importJobId}`
    : `/data/import-jobs/${item.importJobId}`;
  const moveSource = async (item: DataSourceFile, nextCategoryId?: string) => {
    try { await dataApi.assignSourceCategory(item.importJobId, item.revision, nextCategoryId); await load(); void message.success('归档分类已更新'); }
    catch (error) { void message.error(error instanceof Error ? error.message : '归档分类更新失败'); }
  };
  const resetFilters = () => {
    setCategoryId('ALL');
    setKeyword('');
    setStatus(undefined);
    setProjectId(undefined);
    setPage((current) => ({ ...current, current: 1 }));
  };
  const saveCategory = async () => {
    const name = categoryName.trim();
    if (!name || !editor || saving) return;
    setSaving(true);
    try {
      if (editor.mode === 'NEW') await dataApi.createCategory({ name });
      else if (editor.item) await dataApi.renameCategory(editor.item.id, { revision: editor.item.revision, name, description: editor.item.description });
      setEditor(undefined); setCategoryName(''); await load(); void message.success('分类已保存');
    } catch (error) { void message.error(error instanceof Error ? error.message : '分类保存失败'); }
    finally { setSaving(false); }
  };
  const removeCategory = async () => {
    if (!deleteItem) return;
    setSaving(true);
    try {
      await dataApi.deleteCategory(deleteItem.id,deleteItem.revision, replacementId);
      setDeleteItem(undefined); setReplacementId(undefined); setCategoryId('ALL'); await load(); void message.success('分类已删除');
    } catch (error) { void message.error(error instanceof Error ? error.message : '分类删除失败'); }
    finally { setSaving(false); }
  };
  const saveRelations = async () => {
    if (!relationEditor) return;
    setSaving(true);
    try {
      await projectResourceApi.replaceLinks('DATA_IMPORT_JOB', relationEditor.item.importJobId,
        relationEditor.targets.filter((target) => target.projectId), relationEditor.item.relatedProjects || []);
      setRelationEditor(undefined); await load(); void message.success('关联项目已更新');
    } catch (error) { void message.error(error instanceof Error ? error.message : '关联项目更新失败'); }
    finally { setSaving(false); }
  };

  return <div className="business-page data-view-page pm-unified-list-page">
    <div className="page-heading">
      <div><Typography.Title level={2}>数据中心</Typography.Title><Typography.Text type="secondary">查看数据中心导入文件及确认状态。</Typography.Text></div>
      <div className="pm-page-actions">
        {canUpload && <Button type="primary" icon={<UploadOutlined />} onClick={() => navigate('/data/upload')}>数据上传</Button>}
      </div>
    </div>
    <CatalogListPanel title="来源文件" count={page.total} showSummary={false}
      feedback={listQuery.data !== undefined ? <ListQueryFeedback query={listQuery} /> : undefined}
      filters={<DesktopListFilters responsive labels={['归档分类','所属项目','文件状态']} advancedAfter={2} open={filtersOpen} onOpenChange={setFiltersOpen}
        fieldActions={canCategoryCreate ? { 0: <Button aria-label="新增归档分类" title="新增归档分类" icon={<PlusOutlined />} onClick={() => { setCategoryOptionsOpen(false); setDeleteItem(undefined); setCategoryName(''); setEditor({ mode: 'NEW' }); }} /> } : undefined}
        fieldDetails={editor ? { 0: <div className="data-category-inline-editor"><Input autoFocus aria-label="分类名称" placeholder="输入分类名称" maxLength={120} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} onPressEnter={() => void saveCategory()} disabled={saving} /><Button type="primary" size="small" loading={saving} disabled={!categoryName.trim()} onClick={() => void saveCategory()}>保存</Button><Button size="small" onClick={() => setEditor(undefined)}>取消</Button></div> } : deleteItem ? { 0: <div className="data-category-inline-delete"><Typography.Text>删除“{deleteItem.name}”后，来源文件移至：</Typography.Text><Select aria-label="迁移目标" placeholder="未分类" value={replacementId} onChange={setReplacementId} options={categories.filter((item) => item.id !== deleteItem.id).map((item) => ({ value: item.id, label: item.name }))} /><Space size={6}><Button danger size="small" loading={saving} onClick={() => void removeCategory()}>删除并迁移</Button><Button size="small" onClick={() => { setDeleteItem(undefined); setReplacementId(undefined); }}>取消</Button></Space></div> } : undefined}>
        <Space wrap><Input allowClear prefix={<SearchOutlined />} placeholder="搜索来源文件名" value={keyword} onChange={(event) => { setKeyword(event.target.value); setPage((value) => ({ ...value, current: 1 })); }} />
          <Select allowClear showSearch optionFilterProp="label" placeholder="全部分类" value={categoryId === 'ALL' ? undefined : categoryId} open={categoryOptionsOpen} onOpenChange={setCategoryOptionsOpen} onChange={(value) => { setCategoryId(value || 'ALL'); setPage((current) => ({ ...current, current: 1 })); }} options={[...categories.map((item) => ({ value: item.id, label: item.name })), { value: UNCATEGORIZED_CATEGORY_ID, label: '未分类' }]} optionRender={(option) => <Space style={{ width: '100%', justifyContent: 'space-between' }}><span>{option.label}</span>{option.value !== UNCATEGORIZED_CATEGORY_ID && <Space size={0} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>{canCategoryUpdate && <Button type="text" size="small" aria-label={`编辑${typeof option.label === 'string' ? option.label : ''}`} icon={<EditOutlined />} onClick={() => { const item = categories.find((candidate) => candidate.id === option.value); if (item) { setCategoryOptionsOpen(false); setDeleteItem(undefined); setCategoryName(item.name); setEditor({ mode: 'EDIT', item }); } }} />}{canCategoryDelete && categories.some((item) => item.id === option.value && item.allowedActions?.includes('DELETE')) && <Button type="text" size="small" aria-label={`删除${typeof option.label === 'string' ? option.label : ''}`} icon={<DeleteOutlined />} onClick={() => { const item = categories.find((candidate) => candidate.id === option.value); if (item) { setCategoryOptionsOpen(false); setEditor(undefined); setReplacementId(undefined); setDeleteItem(item); } }} />}</Space>}</Space>} />
          <Select allowClear showSearch optionFilterProp="label" popupMatchSelectWidth={false} classNames={{ popup: { root: 'project-relation-picker-dropdown' } }} placeholder="全部项目" value={projectId} onChange={(value) => { setProjectId(value); setPage((current) => ({ ...current, current: 1 })); }} options={projects.map((project) => ({ value: project.id, label: `${project.projectCode} · ${project.name}` }))} /><Select allowClear placeholder="全部状态" value={status} onChange={(value) => { setStatus(value); setPage((value) => ({ ...value, current: 1 })); }} options={[{ label: '审核发布状态', options: ['DRAFT', 'CONFIRMED', 'PENDING_REVIEW', 'RETURNED', 'APPROVED', 'PUBLISHED', 'DISABLED'].map((value) => ({ value: `PUB_${value}`, label: formalStatusLabels[value]?.[0] || value })) }, { label: '文件处理状态', options: Object.entries(statusLabels).map(([value, item]) => ({ value, label: item[0] })) }]} /><Button icon={<RedoOutlined />} onClick={resetFilters}>重置</Button></Space></DesktopListFilters>}
      loading={loading} error={listQuery.isError && !listQuery.data ? (listQuery.error instanceof Error ? listQuery.error.message : '请稍后重试') : undefined} onRetry={() => void load()}>
      <Table className="catalog-data-table" tableLayout="fixed" rowKey="importJobId" dataSource={items} pagination={{ current: page.current, pageSize: page.pageSize, total: page.total, showSizeChanger: true, onChange: (current, pageSize) => setPage({ current, pageSize, total: page.total }) }} locale={{ emptyText: <ListEmptyState filtered={Boolean(keyword || projectId || status || (categoryId && categoryId !== 'ALL'))} onReset={resetFilters} description={keyword || projectId || status ? '没有符合筛选条件的来源文件' : '当前分类暂无来源文件'} /> }} onRow={(record) => ({ onDoubleClick: () => navigate(sourceRoute(record)) })} columns={[
        { title: '来源文件', dataIndex: 'originalName', width: '20%', ellipsis: true, render: (value: string, record: DataSourceFile) => <Space className="data-source-identity"><DatabaseOutlined /><Typography.Text strong ellipsis={{ tooltip: value }}>{value}</Typography.Text><Typography.Text type="secondary">{record.sourceFormat}</Typography.Text></Space> },
        { title: '数据核对', dataIndex: 'formalStatus', width: '8%', render: (value: string) => <StatusTag status={value} label={formalStatusLabels[value]?.[0]} /> },
        { title: '归档分类', dataIndex: 'categoryName', width: '8%', ellipsis: true, render: (value?: string) => value || '未分类' },
        { title: '关联项目', width: '12%', render: (_: unknown, record: DataSourceFile) => <Space size={[0, 4]} wrap>{record.relatedProjects?.length ? record.relatedProjects.map((relation) => <Tag color="blue" key={`${relation.projectId}-${relation.stageId || ''}-${relation.taskId || ''}`} onClick={() => navigate(`/projects/${relation.projectId}`)} style={{ cursor: 'pointer' }}>{relation.projectName}{relation.stageName ? ` / ${relation.stageName}` : ''}{relation.taskName ? ` / ${relation.taskName}` : ''}</Tag>) : '—'}</Space> },
        { title: '识别方式', dataIndex: 'templateVersionId', width: '10%', ellipsis: true, render: (value: string | undefined, record: DataSourceFile) => { if (record.recognitionMode === 'FREEFORM') return '历史自由识别（只读）'; const item = templates.find((candidate) => candidate.versionId === value); return item ? `${item.name} · ${item.templateCode} · V${item.versionNo}` : value ? `版本 ${value.slice(0, 8)}` : '—'; } },
        { title: '导入任务', dataIndex: 'status', width: '8%', render: (value: string) => <StatusTag status={value} label={statusLabels[value]?.[0]} /> },
        { title: '解析进度', dataIndex: 'progress', width: '10%', render: (_: number, record: DataSourceFile) => { const percent = dataParseProgress(record); return <Progress percent={percent} size="small" status={record.status === 'FAILED' ? 'exception' : percent === 100 ? 'success' : 'active'} format={(value) => `${value ?? 0}%`} />; } },
        { title: '最近更新', dataIndex: 'updatedAt', width: '10%', ellipsis: true, render: (value: string) => new Date(value).toLocaleString('zh-CN') },
        { title: '操作', className: 'data-actions-column', width: '14%', render: (_: unknown, record: DataSourceFile) => {
          const historicalFreeform = record.recognitionMode === 'FREEFORM';
          return <RowActions primary={<Button type="link" title={historicalFreeform ? '查看历史结果' : '查看导入'} onClick={() => navigate(sourceRoute(record))}>查看</Button>}>
            <DataPublicationPanel lazy readOnly={historicalFreeform} permissionPrefix="data.view" jobId={record.importJobId}
              onChanged={() => void load()} onEdit={() => navigate(sourceRoute(record))} />
            {record.fileObjectId && <>
              <Button type="link" icon={<EyeOutlined />} onClick={() => setPreviewFile(resolveFile(record))}>预览</Button>
              <Can permission="data.view.download"><Button type="link" icon={<DownloadOutlined />} onClick={() => void downloadPreviewFile(resolveFile(record))}>下载</Button></Can>
            </>}
            {record.experimentId && <Button type="link" onClick={() => navigate(`/experiments/${record.experimentId}`)}>查看实验</Button>}
            {!historicalFreeform && <Can permission="data.view.update"><Dropdown trigger={['click']} menu={{ items: [
              { key: UNCATEGORIZED_CATEGORY_ID, label: '移到未分类', onClick: () => void moveSource(record) },
              ...categories.map((category) => ({ key: category.id, label: category.name, onClick: () => void moveSource(record, category.id) })),
            ] }}><Button type="link">移动分类</Button></Dropdown></Can>}
            {!historicalFreeform && canUpdateSource && <Button type="link" icon={<LinkOutlined />} onClick={() => setRelationEditor({ item: record, targets: (record.relatedProjects || []).map((relation) => ({ projectId: relation.projectId, stageId: relation.stageId, taskId: relation.taskId })) })}>关联项目</Button>}
          </RowActions>;
        } },
      ]} />
    </CatalogListPanel>
    <FilePreviewModal open={Boolean(previewFile)} file={previewFile} onClose={() => setPreviewFile(undefined)} showSpreadsheetMerges={false} />
    <FormModal draft={relationEditor?.targets} open={Boolean(relationEditor)} title="维护数据任务关联项目" width={760} okText="保存" confirmLoading={saving} onCancel={() => setRelationEditor(undefined)} onOk={() => saveRelations()}>{relationEditor && <ProjectRelationPicker value={relationEditor.targets} onChange={(targets) => setRelationEditor((current) => current ? { ...current, targets } : current)} />}</FormModal>
  </div>;
}
