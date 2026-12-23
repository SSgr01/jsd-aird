import { DesktopListFilters } from '@/components/list-controls/DesktopListFilters';
import { ListEmptyState } from '@/components/list-controls/ListEmptyState';
import { FormModal } from '@/components/form-dialog/FormModal';
import { useListPageBounds } from '@/services/query/use-list-page-bounds';
import { selectionSnapshot } from '@/services/query/selection-snapshot';
import { useBusinessQuery } from '@/services/query/use-business-query';
import { useListKeyword, useListUrl } from '@/services/query/use-list-url';
import { DeleteOutlined, DownloadOutlined, EditOutlined, MoreOutlined, FilePdfOutlined, FileWordOutlined, FileExcelOutlined, LinkOutlined, PlusOutlined, RedoOutlined, SearchOutlined, SafetyCertificateOutlined, StopOutlined, TagsOutlined, UndoOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Dropdown, Input, Modal, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import * as React from 'react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { CatalogListPanel } from '@/components/catalog-workspace';
import { Can } from '@/components/auth/Can';
import { usePermission } from '@/components/auth/usePermission';
import { ProjectRelationPicker } from '@/components/project-relations/ProjectRelationPicker';
import '@/components/project-relations/project-relation-picker.css';
import { downloadBlob } from '@/services/files/file-api';
import { knowledgeApi, type KnowledgeCategory, type KnowledgeDocument, type KnowledgeTranslationState, type RelatedProject } from '@/services/knowledge';
import { getProjects } from '@/services/project/project-api';
import { projectResourceApi, type ProjectRelationTarget } from '@/services/project/project-resource-api';
import { KnowledgeReviewQueuePage } from './KnowledgeReviewQueuePage';
import { KnowledgeDocumentEditor } from './KnowledgeDocumentEditor';
import { KnowledgeBatchTagsModal } from './KnowledgeBatchTagsModal';
import { canTranslateKnowledgeFile, knowledgePdfTranslationPath } from './knowledge-document-routing';
import { createMultiFileTranslation, type TranslationSource } from './multi-file-translation.mjs';
import { KnowledgeTranslationStates } from './KnowledgeTranslationStates';
import { appEnv } from '@/app/config/env';
import './multi-file-translation.css';
import './knowledge-view.css';

const MultiFileTranslation = createMultiFileTranslation(React, Select);
type TranslationRun = Pick<React.ComponentProps<typeof MultiFileTranslation>,
  'sources' | 'initialSourceLanguage' | 'initialTargetLanguage' | 'initialRange'>;

function toTranslationSource(item: KnowledgeDocument): TranslationSource {
  const pdf = item.contentType.toLowerCase() === 'application/pdf';
  const eligible = item.currentVersionId && canTranslateKnowledgeFile(item, item, item.reviewStatus === 'PUBLISHED');
  let issue: string | undefined;
  if (!eligible) {
    if (!item.currentVersionId) issue = '没有可翻译的文件版本';
    else if (item.lifecycleStatus !== 'ACTIVE') issue = '资料已停用';
    else if (item.aiStatus !== 'APPROVED') issue = '资料尚未获得 AI 使用授权';
    else if (!pdf && item.reviewStatus !== 'PUBLISHED') issue = '资料尚未发布';
    else issue = '文件格式或大小不符合翻译条件';
  }
  return {name: item.originalName || item.title, documentId: item.id, versionId: item.currentVersionId, pdf, issue};
}

const scopes = [{ value: 'INTERNAL' as const, label: '内部资料' }, { value: 'EXTERNAL' as const, label: '外部资料' }];
const reviewStatuses = ['PENDING_REVIEW', 'REJECTED', 'PUBLISHED', 'SUPERSEDED'];
const reviewStatusLabels: Record<string, [string, string]> = {
  PENDING_REVIEW: ['待校对', 'gold'],
  REJECTED: ['已驳回', 'error'],
  PUBLISHED: ['已发布', 'blue'],
  SUPERSEDED: ['已被新版本替代', 'default'],
};
const statusLabels: Record<string, [string, string]> = { QUEUED: ['排队中', 'processing'], PROCESSING: ['解析中', 'processing'], READY: ['已入库', 'success'], FAILED: ['失败', 'error'], REJECTED: ['已拒绝', 'error'], PENDING_PROVIDER: ['解析服务暂不可用', 'warning'] };

function fileIcon(contentType: string) {
  if (contentType.includes('pdf')) return <FilePdfOutlined className="pdf-icon" />;
  if (contentType.includes('word')) return <FileWordOutlined className="word-icon" />;
  if (contentType.includes('sheet') || contentType.includes('excel')) return <FileExcelOutlined className="excel-icon" />;
  return <FileWordOutlined />;
}

function relatedProjectLabel(relation: RelatedProject) {
  return `${relation.projectName}${relation.stageName ? ` / ${relation.stageName}` : ''}${relation.taskName ? ` / ${relation.taskName}` : ''}`;
}

function RelatedProjectsCell({ relations, onOpen }: { relations: RelatedProject[]; onOpen: (projectId: string) => void }) {
  if (!relations.length) return <>-</>;
  const first = relations[0]!;
  const remaining = relations.slice(1);
  const open = () => onOpen(first.projectId);
  return <div className="knowledge-related-projects"><Tooltip title={relatedProjectLabel(first)}><Tag className="knowledge-related-project-tag" color="blue" role="link" tabIndex={0} onClick={open} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } }}>{relatedProjectLabel(first)}</Tag></Tooltip>{remaining.length > 0 && <Dropdown trigger={['click']} menu={{ items: remaining.map((relation) => ({ key: `${relation.projectId}-${relation.stageId || ''}-${relation.taskId || ''}`, label: relatedProjectLabel(relation), onClick: () => onOpen(relation.projectId) })) }}><Button aria-label={`查看另外 ${remaining.length} 个关联项目`} className="knowledge-related-project-count" size="small" type="link">+{remaining.length}</Button></Dropdown>}</div>;
}

export function KnowledgeViewPage() {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const url = useListUrl();
  const [scope, setScope] = url.field<'INTERNAL' | 'EXTERNAL'>('scope', 'INTERNAL');
  const [keyword, setKeyword] = useListKeyword(url);
  const [status, setStatus] = url.field<string | undefined>('status', undefined);
  const [lifecycleStatus, setLifecycleStatus] = url.field<string | undefined>('lifecycleStatus', undefined);
  const [reviewStatus, setReviewStatus] = url.field<string | undefined>('reviewStatus', undefined);
  const [translated, setTranslated] = url.field<'true' | 'false' | undefined>('translated', undefined);
  const [categoryId, setCategoryId] = url.field<string>('categoryId', 'ALL');
  const [editor, setEditor] = useState<{ mode: 'NEW' | 'EDIT'; item?: KnowledgeCategory }>();
  const [categoryName, setCategoryName] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryOptionsOpen, setCategoryOptionsOpen] = useState(false);
  const [deleteItem, setDeleteItem] = useState<KnowledgeCategory>();
  const [replacementId, setReplacementId] = useState<string>();
  const [moving, setMoving] = useState<KnowledgeDocument>();
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectedDocuments, setSelectedDocuments] = useState<KnowledgeDocument[]>([]);
  const selected = selectedDocuments.map(item => item.id);
  const setSelected = (ids: string[]) => setSelectedDocuments(previous => selectionSnapshot(previous, ids, items));
  const [editingDocument, setEditingDocument] = useState<KnowledgeDocument>();
  const [batchTagsOpen, setBatchTagsOpen] = useState(false);
  const [translationRun, setTranslationRun] = useState<TranslationRun>();
  const openTranslation = () => setTranslationRun({ sources: selectedDocuments.map(toTranslationSource) });
  const retryTranslation = (item: KnowledgeDocument, state: KnowledgeTranslationState) => setTranslationRun({
    sources: [toTranslationSource(item)],
    initialSourceLanguage: state.sourceLanguage,
    initialTargetLanguage: state.targetLanguage,
    initialRange: state.firstPage && state.lastPage ? { firstPage: state.firstPage, lastPage: state.lastPage } : undefined,
  });
  const [projectId, setProjectId] = url.field<string | undefined>('projectId', undefined);
  const [relationEditor, setRelationEditor] = useState<{ item: KnowledgeDocument; targets: ProjectRelationTarget[] }>();
  const canViewCatalog = usePermission('knowledge.view');
  // 校对以知识库编辑权限为前提：没有编辑权限时不展示校对工作台。
  const canEditDocument = usePermission('knowledge.view.update');
  const canReview = canEditDocument;
  const canOpenReview = usePermission('knowledge.review');
  // Category maintenance is its own permission module without a data scope.
  const canCreateCategory = usePermission('knowledge.category.create');
  const canUpdateCategory = usePermission('knowledge.category.update');
  const canDeleteCategory = usePermission('knowledge.category.delete');

  const filters = {keyword:keyword||undefined,status,scope,lifecycleStatus,reviewStatus,projectId,
    translated:translated === 'true' ? true : translated === 'false' ? false : undefined,
    categoryId:categoryId==='ALL'?undefined:categoryId,page:url.number('page',1),size:url.number('size',20)};
  const listQuery = useBusinessQuery('knowledge',filters,signal=>knowledgeApi.list(filters,signal),{keepPage:true,enabled:canViewCatalog});
  useListPageBounds(url, listQuery, 20);
  const categoryQuery = useBusinessQuery('knowledge',{kind:'categories',scope},signal=>knowledgeApi.categories(scope,signal),{dictionary:true,live:true,enabled:canViewCatalog});
  const projectQuery = useBusinessQuery('projects',{kind:'options',page:1,size:100},signal=>getProjects({page:1,size:100},signal),{dictionary:true,enabled:canViewCatalog});
  const items = listQuery.data?.items ?? []; const categories = categoryQuery.data ?? []; const projects = projectQuery.data?.items ?? [];
  const versionIds = items.map((item) => item.currentVersionId).filter(Boolean).sort();
  const { data: translationStates, refetch: refetchTranslations } = useBusinessQuery('knowledge', { kind: 'translation-states', versionIds },
    signal => knowledgeApi.translationStates(versionIds, signal), { enabled: canViewCatalog && versionIds.length > 0 });
  const finishTranslationSubmission = (allAccepted: boolean) => {
    if (versionIds.length) void refetchTranslations();
    if (allAccepted) setTranslationRun((current) => current === translationRun ? undefined : current);
  };
  const translationsByVersion = useMemo(() => {
    const index = new Map<string, KnowledgeTranslationState[]>();
    for (const state of translationStates ?? []) {
      const rows = index.get(state.versionId);
      if (rows) rows.push(state);
      else index.set(state.versionId, [state]);
    }
    return index;
  }, [translationStates]);
  const fileNameCell = (_: unknown, item: KnowledgeDocument) => <div className="knowledge-file-identity">
    {fileIcon(item.contentType)}
    <div className="knowledge-file-identity-text">
      <div className="knowledge-file-title-line">
        <Typography.Text strong ellipsis={{ tooltip: item.title }}>{item.title}</Typography.Text>
        <KnowledgeTranslationStates documentId={item.id} name={item.originalName || item.title}
          states={translationsByVersion.get(item.currentVersionId)} onRetry={(state) => retryTranslation(item, state)} />
      </div>
      <span className="binding-path">{item.originalName} · {(item.size / 1024).toFixed(0)} KB · V{item.currentVersionNo}{item.currentPublicationNo ? ` · 发布#${item.currentPublicationNo}` : ''}</span>
    </div>
  </div>;
  const tagOptions = useMemo(() => [...new Set(items.flatMap((item) => item.tags || []))], [items]);
  const [page,setPage] = url.pagination(listQuery.data?.total ?? 0);
  const loading = listQuery.isPending && canViewCatalog;
  const loadError = listQuery.error instanceof Error ? listQuery.error.message : undefined;
  const load = async () => { await Promise.all([listQuery.refetch(), categoryQuery.refetch()]); setSelected([]); };

  const changeReviewStatus = (value?: string) => setReviewStatus(value && reviewStatuses.includes(value) ? value : undefined);

  const resetFilters = () => {
    setKeyword('');
    setStatus(undefined);
    setLifecycleStatus(undefined);
    setReviewStatus(undefined);
    setTranslated(undefined);
    setCategoryId('ALL');
    setProjectId(undefined);
    setPage((current) => ({ ...current, current: 1 }));
    setSelected([]);
  };


  const openCategoryEditor = (item?: KnowledgeCategory) => {
    setCategoryOptionsOpen(false);
    setDeleteItem(undefined);
    setCategoryName(item?.name || '');
    setEditor({ mode: item ? 'EDIT' : 'NEW', item });
  };

  const saveCategory = async () => {
    if (editor?.mode === 'NEW' ? !canCreateCategory : !canUpdateCategory) return;
    const name = categoryName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      if (editor?.mode === 'NEW') await knowledgeApi.createCategory({ name, scope });
      else if (editor?.item) await knowledgeApi.renameCategory(editor.item.id, { revision: editor.item.revision, name, description: editor.item.description });
      setEditor(undefined); await load(); void message.success('分类已保存');
    }
    catch (error) { void message.error(error instanceof Error ? error.message : '分类保存失败'); }
    finally { setSaving(false); }
  };

  const removeCategory = async () => {
    if (!deleteItem || !canDeleteCategory) return;
    setSaving(true);
    try { await knowledgeApi.deleteCategory(deleteItem.id,deleteItem.revision, replacementId); setDeleteItem(undefined); setReplacementId(undefined); setCategoryId('ALL'); await load(); void message.success('分类已删除'); }
    catch (error) { void message.error(error instanceof Error ? error.message : '分类删除失败'); }
    finally { setSaving(false); }
  };

  const moveDocument = async (target: string, document?: KnowledgeDocument) => {
    const current = document || moving;
    if (!current) return;
    setSaving(true);
    try { await knowledgeApi.assignCategory(current.id, target,current.revision); setMoving(undefined); await load(); void message.success('文档分类已更新'); }
    catch (error) { void message.error(error instanceof Error ? error.message : '文档移动失败'); }
    finally { setSaving(false); }
  };

  const exportDocuments = async () => {
    if (!selected.length || selected.length > 200) { void message.warning('请选择 1-200 个文件'); return; }
    setExporting(true);
    try {
      const { blob, fileName } = await knowledgeApi.exportDocuments(selected);
      downloadBlob(blob, fileName);
      void message.success(`已导出 ${selected.length} 个知识文件`);
    } catch (error) { void message.error(error instanceof Error ? error.message : '知识文件导出失败'); }
    finally { setExporting(false); }
  };



  const deleteSelected = () => {
    if (!selected.length) return;
    const draftIds = selectedDocuments.filter((item) => item.allowedActions?.includes('DELETE')).map((item) => item.id);
    const excludedDocuments = selectedDocuments.filter((item) => !item.allowedActions?.includes('DELETE'));
    const blockedReasons = [
      excludedDocuments.some((item) => item.currentPublicationId || item.reviewStatus === 'PUBLISHED' || item.reviewStatus === 'SUPERSEDED')
        ? '已发布文档不能物理删除，请使用停用'
        : undefined,
      excludedDocuments.some((item) => (item.relatedProjects || []).length > 0)
        ? '已关联项目的知识资料不可物理删除，请先解除项目关联'
        : undefined,
    ].filter((reason): reason is string => Boolean(reason));
    if (!draftIds.length) {
      void message.warning(blockedReasons.join('；') || '所选资料当前不可删除');
      return;
    }
    modal.confirm({
      title: `删除 ${draftIds.length} 个从未发布的草稿？`,
      content: excludedDocuments.length
        ? `已自动排除 ${excludedDocuments.length} 个不可删除的文档；${blockedReasons.join('；') || '这些文档当前不可删除。'}`
        : '删除后草稿版本和解析结果将从知识库移除。',
      okText: '确认删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          const targets = selectedDocuments.filter(item => draftIds.includes(item.id));
          if (targets.some(item => !item.revision)) throw new Error('原数据版本缺失');
          const results = await Promise.allSettled(targets.map(item => knowledgeApi.remove(item.id, item.revision)));
          await load();
          const failure = results.find(result => result.status === 'rejected');
          if (failure?.status === 'rejected') throw failure.reason;
          void message.success('已删除未发布草稿');
        }
        catch (error) { void message.error(error instanceof Error ? error.message : '文件删除失败'); }
      },
    });
  };

  const summarizeBatch = (results: Array<{ success: boolean; message?: string }>, action: string) => {
    const failed = results.filter((item) => !item.success);
    if (failed.length) void message.warning(`${action}完成：成功 ${results.length - failed.length} 项，失败 ${failed.length} 项`);
    else void message.success(`${action}完成：${results.length} 项成功`);
  };

  const batchMove = async (target: string) => {
    if (!selected.length) return;
    try { const results = await knowledgeApi.batchMove(selectedDocuments, target); summarizeBatch(results, '批量移动'); await load(); }
    catch (error) { void message.error(error instanceof Error ? error.message : '批量移动失败'); }
  };

  const batchAi = (action: 'APPROVE' | 'REVOKE') => {
    if (!selected.length) return;
    modal.confirm({ title: action === 'APPROVE' ? `授权 ${selected.length} 个当前发布版本用于 AI？` : `撤销 ${selected.length} 个当前发布版本的 AI 授权？`, content: '批量操作逐项提交，单项失败不会回滚其他成功项。', onOk: async () => { const results = await knowledgeApi.batchAiUsage(selectedDocuments, action); summarizeBatch(results, '批量 AI 授权'); await load(); } });
  };
  const lifecycle = (item: KnowledgeDocument) => {
    if (item.allowedActions?.includes('RESTORE')) {
      modal.confirm({ title: `恢复“${item.title}”？`, content: '恢复后将重新纳入当前发布版文件检索；AI 使用仍取决于当前发布版授权。', onOk: async () => { await knowledgeApi.restore(item.id,item.revision); await load(); } });
      return;
    }
    if (!item.allowedActions?.includes('DISABLE')) return;
    let reason = '';
    modal.confirm({ title: `停用“${item.title}”？`, content: <Space direction="vertical" style={{ width: '100%' }}><Typography.Text>停用后，该文件将不再参与文件检索和 AI 问答。确定停用吗？</Typography.Text><Input.TextArea placeholder="停用原因（必填）" onChange={(event) => { reason = event.target.value; }} /></Space>, okText: '确认停用', okButtonProps: { danger: true }, onOk: async () => { if (!reason.trim()) throw new Error('停用原因不能为空'); await knowledgeApi.disable(item.id, reason.trim(),item.revision); await load(); } });
  };
  const saveRelations = async () => {
    if (!relationEditor) return;
    setSaving(true);
    try {
      await projectResourceApi.replaceLinks('KNOWLEDGE_DOCUMENT', relationEditor.item.id,
        relationEditor.targets.filter((target) => target.projectId), relationEditor.item.relatedProjects || []);
      setRelationEditor(undefined); await load(); void message.success('关联项目已更新');
    } catch (error) { void message.error(error instanceof Error ? error.message : '关联项目更新失败'); }
    finally { setSaving(false); }
  };

  return <div className="business-page knowledge-view-page pm-unified-list-page" data-has-selection={selected.length > 0}>
    <div className="page-heading">
      <div><Typography.Title level={2}>知识库查看</Typography.Title><Typography.Text type="secondary">管理知识文件、校对内容和发布状态。</Typography.Text></div>
      <div className="pm-page-actions">
        {selected.length > 0 && <div className="knowledge-bulk-actions">
          <span className="pm-selected">已选 {selected.length} 项</span>
          <Button autoInsertSpace={false} onClick={openTranslation}>翻译</Button>
          <Can permission="knowledge.view.update"><Dropdown menu={{ items: categories.map((category) => ({ key: category.id, label: category.name, onClick: () => void batchMove(category.id) })) }}><Button>批量移动</Button></Dropdown><Button icon={<TagsOutlined />} onClick={() => setBatchTagsOpen(true)}>批量标签</Button></Can>
          <Can permission="ai.external"><Dropdown menu={{ items: [{ key: 'approve', label: '授权当前发布版', onClick: () => batchAi('APPROVE') }, { key: 'revoke', label: '撤销当前发布版授权', danger: true, onClick: () => batchAi('REVOKE') }] }}><Button icon={<SafetyCertificateOutlined />}>批量 AI 授权</Button></Dropdown></Can>
          <Can permission="knowledge.export"><Button loading={exporting} icon={<DownloadOutlined />} disabled={selected.length > 200} onClick={() => void exportDocuments()}>批量导出</Button></Can>
          <Can permission="knowledge.view.delete"><Button danger icon={<DeleteOutlined />} onClick={deleteSelected}>删除未发布草稿</Button></Can>
        </div>}
        <Can permission="knowledge.upload.create"><Button type="primary" icon={<UploadOutlined />} onClick={() => navigate('/knowledge/library')}>上传文件</Button></Can>
      </div>
    </div>
    {canViewCatalog ? <>
    <CatalogListPanel title="资料文件" count={page.total} showSummary={false} filters={<DesktopListFilters responsive labels={['资料范围', '数据分类', '所属项目', '解析状态', '生命周期', '审核状态', '翻译状态']} advancedAfter={2} open={filtersOpen} onOpenChange={setFiltersOpen}
      fieldActions={canCreateCategory ? { 1: <Button aria-label="新增分类" title="新增分类" icon={<PlusOutlined />} onClick={() => openCategoryEditor()} /> } : undefined}
      fieldDetails={editor ? { 1: <div className="knowledge-category-inline-editor"><Input autoFocus aria-label="分类名称" placeholder="输入分类名称" maxLength={20} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} onPressEnter={() => void saveCategory()} disabled={saving} /><Button type="primary" size="small" loading={saving} disabled={!categoryName.trim()} onClick={() => void saveCategory()}>保存</Button><Button size="small" onClick={() => setEditor(undefined)}>取消</Button></div> } : deleteItem ? { 1: <div className="knowledge-category-inline-delete"><Typography.Text>删除“{deleteItem.name}”后，文件移至：</Typography.Text><Select allowClear aria-label="迁移目标" placeholder="未分类" value={replacementId} onChange={setReplacementId} options={categories.filter((item) => item.id !== deleteItem.id).map((item) => ({ value: item.id, label: item.name }))} /><Space size={6}><Button danger size="small" loading={saving} onClick={() => void removeCategory()}>删除并迁移</Button><Button size="small" onClick={() => { setDeleteItem(undefined); setReplacementId(undefined); }}>取消</Button></Space></div> } : undefined}><Space wrap><Input allowClear prefix={<SearchOutlined />} placeholder="搜索文档、图片或音频" value={keyword} onChange={(event) => { setKeyword(event.target.value); setPage((value) => ({ ...value, current: 1 })); }} /><Select aria-label="资料范围" value={scope} onChange={(value) => { setScope(value); setCategoryId('ALL'); setCategoryOptionsOpen(false); setEditor(undefined); setDeleteItem(undefined); setPage((current) => ({ ...current, current: 1 })); }} options={scopes} /><Select aria-label="数据分类" showSearch optionFilterProp="label" value={categoryId} open={categoryOptionsOpen} onOpenChange={setCategoryOptionsOpen} onChange={(value) => { setCategoryId(value); setPage((current) => ({ ...current, current: 1 })); }} options={[{ value: 'ALL', label: '全部分类' }, ...categories.map((item) => ({ value: item.id, label: item.name }))]} optionRender={(option) => <Space style={{ width: '100%', justifyContent: 'space-between' }}><span>{option.label}</span>{option.value !== 'ALL' && <Space size={0} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>{canUpdateCategory && categories.some((item) => item.id === option.value && item.name !== '未分类') && <Button type="text" size="small" aria-label={`编辑${typeof option.label === 'string' ? option.label : ''}`} icon={<EditOutlined />} onClick={() => openCategoryEditor(categories.find((item) => item.id === option.value))} />}{canDeleteCategory && categories.some((item) => item.id === option.value && item.allowedActions?.includes('DELETE')) && <Button type="text" size="small" aria-label={`删除${typeof option.label === 'string' ? option.label : ''}`} icon={<DeleteOutlined />} onClick={() => { setCategoryOptionsOpen(false); setEditor(undefined); setReplacementId(undefined); setDeleteItem(categories.find((item) => item.id === option.value)); }} />}</Space>}</Space>} /><Select allowClear showSearch optionFilterProp="label" popupMatchSelectWidth={false} classNames={{ popup: { root: 'project-relation-picker-dropdown' } }} placeholder="全部项目" value={projectId} onChange={(value) => { setProjectId(value); setPage((current) => ({ ...current, current: 1 })); }} options={projects.map((project) => ({ value: project.id, label: `${project.projectCode} · ${project.name}` }))} /><Select allowClear placeholder="全部解析状态" value={status} onChange={(value) => { setStatus(value); setPage((current) => ({ ...current, current: 1 })); }} options={Object.entries(statusLabels).map(([value, item]) => ({ value, label: item[0] }))} /><Select allowClear placeholder="全部生命周期" value={lifecycleStatus} onChange={(value) => { setLifecycleStatus(value); setPage((current) => ({ ...current, current: 1 })); }} options={[{ value: 'ACTIVE', label: '有效' }, { value: 'DISABLED', label: '已停用' }]} /><Select allowClear placeholder="审核状态" value={reviewStatus} onChange={changeReviewStatus} options={[{ value: 'PENDING_REVIEW', label: '待校对' }, { value: 'REJECTED', label: '已驳回' }, { value: 'PUBLISHED', label: '已发布' }, { value: 'SUPERSEDED', label: '已替代' }]} /><Select allowClear placeholder="全部翻译状态" value={translated} onChange={setTranslated} options={[{ value: 'true', label: '已翻译' }, { value: 'false', label: '未翻译' }]} /><Button icon={<RedoOutlined />} onClick={resetFilters}>重置</Button></Space></DesktopListFilters>} loading={loading} error={loadError} onRetry={() => void load()}>
      <Table className="catalog-knowledge-table" tableLayout="fixed" rowKey="id" rowSelection={{ columnWidth: '4%', selectedRowKeys: selected, onChange: (keys) => setSelected(keys.map(String)) }} dataSource={items} pagination={{ current: page.current, pageSize: page.pageSize, total: page.total, showSizeChanger: true, onChange: (current, pageSize) => setPage({ current, pageSize, total: page.total }) }} locale={{ emptyText: <ListEmptyState filtered={Boolean(keyword || projectId || status || lifecycleStatus || reviewStatus || translated || (categoryId && categoryId !== 'ALL'))} onReset={resetFilters}  description="当前分类暂无符合条件的文件"><Can permission="knowledge.upload.create"><Button type="primary" ghost icon={<UploadOutlined />} onClick={() => navigate('/knowledge/library')}>上传文件</Button></Can></ListEmptyState> }} columns={[{ title: '文件名称', dataIndex: 'title', width: '22%', ellipsis: true, render: fileNameCell }, { title: '标签', width: '8%', ellipsis: true, render: (_: unknown, item: KnowledgeDocument) => <Space wrap>{(item.tags || []).map((tag) => <Tag key={tag}>{tag}</Tag>)}</Space> }, { title: '当前分类', dataIndex: 'categoryName', width: '10%', ellipsis: true, render: (value?: string) => value || '未分类' }, { title: '关联项目', width: '15%', className: 'knowledge-related-projects-column', render: (_: unknown, item: KnowledgeDocument) => <RelatedProjectsCell relations={item.relatedProjects || []} onOpen={(projectId) => navigate(`/projects/${projectId}`)} /> }, { title: '生命周期', dataIndex: 'lifecycleStatus', width: '7%', render: (value: string) => <Tag color={value === 'ACTIVE' ? 'success' : 'default'}>{value === 'ACTIVE' ? '有效' : '已停用'}</Tag> }, { title: '审核', dataIndex: 'reviewStatus', width: '7%', render: (value: string) => { const [label, color] = reviewStatusLabels[value] || [value, 'default']; return <Tag color={color}>{label}</Tag>; } }, { title: 'AI 使用', dataIndex: 'aiStatus', width: '7%', render: (value: string) => <Tag color={value === 'APPROVED' ? 'success' : 'default'}>{value === 'APPROVED' ? '已授权' : '待授权'}</Tag> }, { title: '处理状态', dataIndex: 'status', width: '7%', render: (value: string) => <Tag color={statusLabels[value]?.[1]}>{statusLabels[value]?.[0] || value}</Tag> }, { title: '操作', className: 'knowledge-actions-column', width: '13%', render: (_, item) => <Space size={0}>
        <Button type="link" onClick={() => navigate(`/knowledge/documents/${item.id}`)}>查看</Button>
        {((item.currentVersionId && canTranslateKnowledgeFile(item, item, item.reviewStatus === 'PUBLISHED')) || canEditDocument || (canOpenReview && (item.reviewStatus === 'PENDING_REVIEW' || item.reviewStatus === 'REJECTED'))) && <Dropdown trigger={['click']} menu={{ items: [
          ...(item.currentVersionId && canTranslateKnowledgeFile(item, item, item.reviewStatus === 'PUBLISHED') ? [{
            key: 'translation', label: '翻译', onClick: () => navigate(
              knowledgePdfTranslationPath(item.id, item.currentVersionId),
              { state: { knowledgeList: window.location.pathname + window.location.search } },
            ),
          }] : []),
          ...(canEditDocument ? [
            { key: 'edit', icon: <EditOutlined />, label: '编辑资料', onClick: () => setEditingDocument(item) },
            { key: 'move', label: '移动分类', children: categories.map((category) => ({ key: `move-${category.id}`, label: category.name, onClick: () => void moveDocument(category.id, item) })) },
            { key: 'relation', icon: <LinkOutlined />, label: '关联项目', onClick: () => setRelationEditor({ item, targets: (item.relatedProjects || []).map((relation) => ({ projectId: relation.projectId, stageId: relation.stageId, taskId: relation.taskId })) }) },
            ...(item.allowedActions?.includes('DISABLE') || item.allowedActions?.includes('RESTORE') ? [{ key: 'lifecycle', danger: item.allowedActions.includes('DISABLE'), icon: item.allowedActions.includes('DISABLE') ? <StopOutlined /> : <UndoOutlined />, label: item.allowedActions.includes('DISABLE') ? '停用资料' : '恢复资料', onClick: () => lifecycle(item) }] : []),
          ] : []),
          ...(canOpenReview && (item.reviewStatus === 'PENDING_REVIEW' || item.reviewStatus === 'REJECTED') ? [{ key: 'review', label: '校对内容', onClick: () => navigate(`/knowledge/review/${item.id}/${item.currentVersionId}`) }] : []),
        ] }}><Button type="text" aria-label="更多资料操作" icon={<MoreOutlined />} /></Dropdown>}
      </Space> }]} />
    </CatalogListPanel>
    {editingDocument && <KnowledgeDocumentEditor key={editingDocument.id} item={editingDocument} tagOptions={tagOptions} onCancel={() => setEditingDocument(undefined)} onSaved={() => { setEditingDocument(undefined); void load(); }} />}
    {batchTagsOpen && <KnowledgeBatchTagsModal documents={selectedDocuments} tagOptions={tagOptions} onCancel={() => setBatchTagsOpen(false)} onSaved={() => { setBatchTagsOpen(false); void load(); }} />}
    {translationRun && <Modal open title="翻译文件" width={700} footer={null} onCancel={() => setTranslationRun(undefined)}>
      <MultiFileTranslation {...translationRun} base={appEnv.apiBaseUrl} onSubmitSettled={finishTranslationSubmission} />
    </Modal>}
    <FormModal draft={relationEditor?.targets} open={Boolean(relationEditor)} title="维护知识文档关联项目" width={760} okText="保存" confirmLoading={saving} onCancel={() => setRelationEditor(undefined)} onOk={() => saveRelations()}>{relationEditor && <ProjectRelationPicker value={relationEditor.targets} onChange={(targets) => setRelationEditor((current) => current ? { ...current, targets } : current)} />}</FormModal>
    </> : canReview ? <KnowledgeReviewQueuePage embedded initialStatus={reviewStatus} /> : <ListEmptyState filtered={Boolean(keyword || projectId || status || lifecycleStatus || reviewStatus || translated || (categoryId && categoryId !== 'ALL'))} onReset={resetFilters} description="没有查看或审核知识库的权限" />}
  </div>;
}
