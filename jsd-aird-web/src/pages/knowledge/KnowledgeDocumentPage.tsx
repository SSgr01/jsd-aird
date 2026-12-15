import { FormModal } from '@/components/form-dialog/FormModal';
import { WorkspaceFrame, WorkspaceMaximizeButton } from '@/components/workspace/WorkspaceFrame';
import { KnowledgeDocumentStatus } from './KnowledgeDocumentStatus';
import { InlineNotice } from '@/components/inline-notice/InlineNotice';
import { BibliographyPanel } from './BibliographyPanel';
import { ArrowLeftOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, InfoCircleOutlined, LinkOutlined, SafetyCertificateOutlined, StopOutlined, UndoOutlined, UploadOutlined } from '@ant-design/icons';
import { App, Button, Descriptions, Drawer, Input, Select, Space, Spin, Tag, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { KnowledgePdfTranslation } from './KnowledgePdfTranslation';
import { KnowledgeFileTranslation } from './KnowledgeFileTranslation';

import { DocumentComparisonViewer, OriginalDocumentViewer, StructuredDocumentRenderer, VirtualDataTable } from '@/components/knowledge-document';
import { usePermission } from '@/components/auth/usePermission';
import { ProjectRelationPicker } from '@/components/project-relations/ProjectRelationPicker';
import { WorkspaceReviewActions } from '@/components/workspace-review/WorkspaceReviewActions';
import { downloadPreviewFile } from '@/components/file-preview';
import { fetchFilePreviewBlob, stageFile } from '@/services/files';
import { knowledgeApi, type KnowledgeDocument, type KnowledgeProcessing, type KnowledgeReview, type KnowledgeVersion, type Publication, type PublishedContent, type StructuredNode } from '@/services/knowledge';
import { projectResourceApi, type ProjectRelationTarget } from '@/services/project/project-resource-api';
import { useLatestRequest } from '@/services/query/use-request-guard';
import { usePolling } from '@/hooks/use-polling';
import { isAccessDenied } from '@/services/http/errors';
import { canTranslateKnowledgeFile, canTranslateKnowledgePdf, knowledgePdfTranslationPath, pendingKnowledgeReviewPath } from './knowledge-document-routing';
import { documentWorkflowStatus } from './knowledge-workflow-status';

const aiStatusLabels = { PENDING: '待授权', APPROVED: '已授权', REJECTED: '未授权', REVOKED: '已撤销' };

export function KnowledgeDocumentPage() {
  const { message, modal } = App.useApp(); const navigate = useNavigate(); const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigationState = location.state as { fromKnowledgeUpload?: boolean; knowledgeDetail?: boolean; knowledgeList?: boolean } | null;
  const [query] = useSearchParams();
  const translationView = query.get('view') === 'translation';
  const translationVersion = query.get('versionId');
  const fromUpload = Boolean(navigationState?.fromKnowledgeUpload);
  const back = () => navigate(fromUpload ? '/knowledge/library' : '/knowledge/view');
  const backLabel = fromUpload ? '返回资料上传' : '返回知识库';
  const [item, setItem] = useState<KnowledgeDocument>(); const [processing, setProcessing] = useState<KnowledgeProcessing>(); const [versions, setVersions] = useState<KnowledgeVersion[]>([]); const [review, setReview] = useState<KnowledgeReview>(); const [publications, setPublications] = useState<Publication[]>([]); const [publicationId, setPublicationId] = useState<string>(); const [published, setPublished] = useState<PublishedContent>(); const [publishedLoading, setPublishedLoading] = useState(false); const [publishedError, setPublishedError] = useState<string>(); const [publicationLoadAttempt, setPublicationLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState<string>();
  const [accessDenied, setAccessDenied] = useState(false);
  const [loading, setLoading] = useState(true); const [uploading, setUploading] = useState(false); const [retrying, setRetrying] = useState(false); const [selectedSourceNodeKey, setSelectedSourceNodeKey] = useState<string>(); const fileInput = useRef<HTMLInputElement>(null);
  const historySelection = useRef<{ documentId: string; publicationId: string }>();
  const [infoOpen, setInfoOpen] = useState(false);
  const [relationOpen, setRelationOpen] = useState(false); const [projectRelations, setProjectRelations] = useState<ProjectRelationTarget[]>([]);
  const canUpdate = usePermission('knowledge.view.update'); const canReview = canUpdate; const canAssign = usePermission('knowledge.view.update'); const canAuthorizeAi = usePermission('ai.external'); const canDownload = usePermission('knowledge.view.view'); const canDelete = usePermission('knowledge.view.delete');
  const loads = useLatestRequest(id || '');
  const denyAccess = useCallback(() => {
    loads.invalidate();
    setAccessDenied(true); setLoading(false); setLoadError(undefined);
    setItem(undefined); setReview(undefined); setProcessing(undefined); setVersions([]); setPublications([]);
    setPublicationId(undefined); setPublished(undefined); setPublishedError(undefined); setPublishedLoading(false);
    setInfoOpen(false); setRelationOpen(false); setProjectRelations([]); setSelectedSourceNodeKey(undefined);
    historySelection.current = undefined;
  }, [loads]);
  const load = useCallback(async (silent = false) => {
    if (!id) return;
    const isCurrent = loads.begin();
    if (!silent) { setLoading(true); setLoadError(undefined); }
    try {
      const document = await knowledgeApi.get(id);
      if (!isCurrent()) return;
      setItem(document);
      setAccessDenied(false);
      setPublicationId((selected) => historySelection.current?.documentId === id
        ? selected : document.currentPublicationId);
      setLoadError(undefined);
      setLoading(false);
      const reviewRequired = (canReview || canUpdate) && (document.reviewStatus === 'PENDING_REVIEW'
        || document.reviewStatus === 'REJECTED' || document.reviewRevisionStatus === 'BUILDING'
        || document.reviewRevisionStatus === 'FAILED' || document.reviewRevisionStatus === 'DRAFT'
        || document.status === 'FAILED' || document.status === 'PENDING_PROVIDER');
      const metadataErrors: string[] = [];
      const loadSection = async <T,>(label: string, read: Promise<T>, apply: (value: T) => void) => {
        try {
          const data = await read;
          if (isCurrent()) apply(data);
        } catch (reason) {
          if (isCurrent() && isAccessDenied(reason)) { denyAccess(); return; }
          metadataErrors.push(label);
        }
      };
      await Promise.all([
        loadSection('原件版本', knowledgeApi.versions(id), setVersions),
        loadSection('处理进度', knowledgeApi.processing(id), setProcessing),
        loadSection('发布历史', knowledgeApi.publications(id), (released) => {
          setPublications(released);
          const current = released.find((value) => value.status === 'CURRENT');
          const historyId = historySelection.current?.documentId === id ? historySelection.current.publicationId : undefined;
          setPublicationId(historyId && released.some((entry) => entry.id === historyId)
            ? historyId : current?.id ?? document.currentPublicationId);
        }),
        loadSection('校对状态', reviewRequired ? knowledgeApi.review(id, document.currentVersionId) : Promise.resolve(undefined), setReview),
      ]);
      if (isCurrent() && metadataErrors.length) setLoadError(`加载失败：${metadataErrors.join('、')}`);
    } catch (reason) {
      if (isCurrent()) {
        if (isAccessDenied(reason)) denyAccess();
        else setLoadError(reason instanceof Error ? reason.message : '文件详情加载失败');
      }
    } finally { if (isCurrent()) setLoading(false); }
  }, [canReview, canUpdate, denyAccess, id, loads]);
  useEffect(() => {
    setItem(undefined); setReview(undefined); setProcessing(undefined); setVersions([]); setPublications([]);
    setPublicationId(undefined); setPublished(undefined); setInfoOpen(false); setSelectedSourceNodeKey(undefined);
    historySelection.current = undefined; setLoading(true); setAccessDenied(false); setLoadError(undefined);
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  usePolling(() => load(true), review?.reviewRevision?.status === 'BUILDING'
    || Boolean(processing && !processing.terminal && ['READY', 'RUNNING'].includes(processing.jobStatus || '')), 3000, id);
  useEffect(() => { if (!id || !publicationId) { setPublished(undefined); setPublishedLoading(false); setPublishedError(undefined); return; } let active = true; setPublished(undefined); setPublishedLoading(true); setPublishedError(undefined); void knowledgeApi.publishedContent(id, publicationId).then((value) => { if (active) setPublished(value); }).catch((reason) => { if (active) setPublishedError(reason instanceof Error ? reason.message : '发布内容加载失败'); }).finally(() => { if (active) setPublishedLoading(false); }); return () => { active = false; }; }, [id, publicationId, publicationLoadAttempt]);
  const directReviewPath = translationView ? undefined : pendingKnowledgeReviewPath(canReview, item, review);
  useEffect(() => {
    if (!loading && directReviewPath) navigate(directReviewPath, { replace: true });
  }, [directReviewPath, loading, navigate]);
  const selectedPublication = publications.find((value) => value.id === publicationId);
  const publishedVersionId = published?.publication.id === publicationId ? published?.publication.versionId : undefined;
  const sourceVersionId = selectedPublication?.versionId ?? publishedVersionId ?? (publicationId ? undefined : item?.currentVersionId);
  const sourceVersion = versions.find((value) => value.id === sourceVersionId);
  const loadOriginal = useCallback(() => {
    if (!id) return Promise.reject(new Error('文档不存在'));
    const originalName = sourceVersion?.originalName || item?.originalName || '';
    if (/\.doc$/i.test(originalName) && sourceVersion?.fileObjectId) return fetchFilePreviewBlob(sourceVersion.fileObjectId);
    return knowledgeApi.contentBlob(id, sourceVersionId);
  }, [id, item?.originalName, sourceVersion?.fileObjectId, sourceVersion?.originalName, sourceVersionId]);
  if (loading || directReviewPath) return <div className="business-page"><Spin /></div>;
  if (accessDenied) return <div className="business-page"><InlineNotice tone="warning" action={<Button onClick={back}>{backLabel}</Button>}>你没有此文档的访问权限，请联系上传者或管理员确认可见范围。</InlineNotice></div>;
  if (!item) return <div className="business-page"><InlineNotice tone="error" details={loadError} action={<Space wrap><Button onClick={() => void load()}>重新加载</Button><Button onClick={back}>{backLabel}</Button></Space>}>文件详情暂时无法加载，请重试。</InlineNotice></div>;

  if (translationView) {
    const version = versions.find(value => value.id === translationVersion && value.documentId === item.id);
    const fromDetail = navigationState?.knowledgeDetail === true;
    const backLabel = fromDetail ? '返回文献详情' : '返回知识库';
    return <WorkspaceFrame maximizable className="business-page knowledge-document-view">
      <header className="knowledge-document-header">
        <Button type="text" className="knowledge-document-back" icon={<ArrowLeftOutlined />} aria-label={backLabel} title={backLabel} onClick={() => {
          if (fromDetail || navigationState?.knowledgeList) navigate(-1);
          else navigate('/knowledge/view');
        }} />
        <h1>{item.title}</h1>
        <div className="knowledge-document-tools knowledge-translation-heading-actions">
          {version && <span className="knowledge-reader-version">V{version.versionNo}</span>}
          {!fromDetail && <Button type="text" onClick={() => navigate(`/knowledge/documents/${item.id}`)}>文献详情</Button>}
          <WorkspaceMaximizeButton targetLabel="文档" iconOnly />
        </div>
      </header>
      {version && canTranslateKnowledgeFile(item, version, publications.some(entry => entry.versionId === version.id && entry.aiStatus === 'APPROVED'))
        ? canTranslateKnowledgePdf(item, version)
          ? <KnowledgePdfTranslation key={version.id} documentId={item.id} versionId={version.id} />
          : <KnowledgeFileTranslation key={version.id} documentId={item.id} version={version} />
        : <InlineNotice tone="warning">此文件版本暂不支持翻译。</InlineNotice>}
    </WorkspaceFrame>;
  }

  const currentPublication = publications.find((value) => value.status === 'CURRENT'); const revisionStatus = review?.reviewRevision?.status; const reviewPending = Boolean(review && revisionStatus && revisionStatus !== 'PUBLISHED' && revisionStatus !== 'SUPERSEDED'); const pendingNewVersion = Boolean(review && (!currentPublication || review.versionId !== currentPublication.versionId || reviewPending)); const workflowStatus = documentWorkflowStatus(item, processing);
  const uploadVersion = async (file?: File) => { if (!file || !item.categoryId) return; setUploading(true); try { const staged = await stageFile(file, 'KNOWLEDGE'); await knowledgeApi.preflight(staged.fileId, item.categoryId); await knowledgeApi.createGoverned({ fileId: staged.fileId, title: item.title, libraryScope: item.libraryScope, categoryId: item.categoryId, tags: review?.tags, resolution: 'NEW_VERSION', targetDocumentId: item.id, sourceInfo: { originalName: file.name, uploadContext: 'document-version' } }); void message.success('新版本已提交解析；当前发布版继续可检索'); await load(); } catch (reason) { void message.error(reason instanceof Error ? reason.message : '新版本上传失败'); } finally { setUploading(false); } };
  const download = async () => {
    if (!sourceVersionId) return;
    try {
      await downloadPreviewFile({ fileName: sourceVersion?.originalName || published?.originalName || item.originalName,
        contentType: sourceVersion?.contentType || published?.contentType || item.contentType,
        size: sourceVersion?.size || (sourceVersionId === item.currentVersionId ? item.size : undefined),
        load: loadOriginal, downloadUrl: knowledgeApi.contentUrl(item.id, sourceVersionId) });
    } catch (reason) { void message.error(reason instanceof Error ? reason.message : '下载失败'); }
  };
  const grant = (action: 'APPROVE' | 'REVOKE') => { modal.confirm({ title: action === 'APPROVE' ? '允许此文档用于 AI 问答？' : '撤销此文档的 AI 授权？', content: action === 'APPROVE' ? '授权覆盖该文档后续修订和新文件版本，直到主动撤销。' : '将取消待执行任务并清除已有向量，关键词检索不受影响。', okText: action === 'APPROVE' ? '确认授权' : '确认撤销', onOk: async () => { try { await knowledgeApi.grant(item.id, action,item.revision); await load(); } catch (reason) { void message.error(reason instanceof Error ? reason.message : 'AI 授权操作失败'); throw reason; } } }); };
  const deleteDocument = () => { if (!item.allowedActions?.includes('DELETE')) return; modal.confirm({ title: `删除“${item.title}”？`, content: '仅删除未发布草稿及其解析结果。', okText: '确认删除', okButtonProps: { danger: true }, cancelText: '取消', onOk: async () => { await knowledgeApi.remove(item.id,item.revision); void message.success('文档已删除'); navigate('/knowledge/view'); } }); };
  const changeLifecycle = () => { if (item.allowedActions?.includes('RESTORE')) { modal.confirm({ title: `恢复“${item.title}”？`, okText: '恢复', cancelText: '取消', onOk: async () => { await knowledgeApi.restore(item.id,item.revision); await load(); } }); return; } if (!item.allowedActions?.includes('DISABLE')) return; let reason = ''; modal.confirm({ title: `停用“${item.title}”？`, content: <Space direction="vertical" style={{ width: '100%' }}><Typography.Text>停用后，该文件将不再参与文件检索和 AI 问答。确定停用吗？</Typography.Text><Input.TextArea placeholder="停用原因（必填）" onChange={(event) => { reason = event.target.value; }} /></Space>, okText: '确认停用', okButtonProps: { danger: true }, cancelText: '取消', onOk: async () => { if (!reason.trim()) throw new Error('停用原因不能为空'); await knowledgeApi.disable(item.id, reason.trim(),item.revision); await load(); } }); };
  const retryParse = () => { if (!review) { void message.error('当前版本没有可重试的解析记录'); return; } modal.confirm({ title: '重新解析原文件？', content: '系统将使用当前统一解析策略重新处理该文件。', okText: '提交重新解析', onOk: async () => { setRetrying(true); try { await knowledgeApi.reparse(review); void message.success('已重新提交解析任务'); await load(); } finally { setRetrying(false); } } }); };
  const saveRelations = async () => { if (!id || !item) return; setUploading(true); try { await projectResourceApi.replaceLinks('KNOWLEDGE_DOCUMENT', id, projectRelations.filter((relation) => relation.projectId), item.relatedProjects || []); setRelationOpen(false); await load(); void message.success('关联项目已保存'); } catch (reason) { void message.error(reason instanceof Error ? reason.message : '关联项目保存失败'); } finally { setUploading(false); } };
  const selectedTableId = published ? findTableForSource(published.confirmedDocument.content, selectedSourceNodeKey) : undefined;
  const hasPublication = Boolean(currentPublication || item.currentPublicationId);
  const publicationNumber = selectedPublication?.publicationNo ?? published?.publication.publicationNo ?? item.currentPublicationNo;
  const publicationLabel = publicationNumber != null
    ? `发布 #${publicationNumber}`
    : hasPublication ? '已发布' : '尚未发布';
  const viewingHistory = Boolean(selectedPublication && selectedPublication.status !== 'CURRENT');
  const documentStatus = item.lifecycleStatus === 'DISABLED' ? { label: '已停用', color: 'default' }
    : viewingHistory ? { label: '历史发布版', color: 'default' } : workflowStatus;
  const originalName = sourceVersion?.originalName || published?.originalName || item.originalName;
  const sourceVersionNumber = sourceVersion?.versionNo ?? (sourceVersionId === item.currentVersionId ? item.currentVersionNo : undefined);
  const openProjectRelations = () => {
    setProjectRelations((item.relatedProjects || []).map(({ projectId, stageId, taskId }) => ({ projectId, stageId, taskId })));
    setRelationOpen(true);
  };
  const aiAuthorized = item.aiStatus === 'APPROVED';
  const canDisable = item.allowedActions?.includes('DISABLE');
  const canManageLifecycle = canUpdate && (canDisable || item.allowedActions?.includes('RESTORE'));
  const canDeleteDocument = canDelete && item.allowedActions?.includes('DELETE');
  const reviewInProgress = Boolean(item.currentVersionId && !['PUBLISHED', 'SUPERSEDED'].includes(item.reviewRevisionStatus ?? ''));
  return <WorkspaceFrame maximizable className="business-page knowledge-document-view">
    <header className="knowledge-document-header knowledge-document-detail-header">
      <Tooltip title={backLabel}>
        <Button type="text" className="knowledge-document-back" aria-label={backLabel} icon={<ArrowLeftOutlined />} onClick={back} />
      </Tooltip>
      <div className="knowledge-document-identity">
        <h1>{item.title}</h1>
        <Tag className="knowledge-document-status" color={documentStatus.color} role="status">{documentStatus.label}</Tag>
      </div>
      <div className="knowledge-document-tools" role="group" aria-label="文档操作">
        {sourceVersion && canTranslateKnowledgeFile(item, sourceVersion, selectedPublication?.aiStatus === 'APPROVED') && <Button autoInsertSpace={false} onClick={() => navigate(
          knowledgePdfTranslationPath(item.id, sourceVersion.id), { state: { knowledgeDetail: true } },
        )}>翻译</Button>}
        {canDownload && <Button icon={<DownloadOutlined />} disabled={!sourceVersionId} onClick={() => void download()}>下载原文件</Button>}
        <WorkspaceMaximizeButton targetLabel="文档" />
        <Button aria-haspopup="dialog" icon={<InfoCircleOutlined />} onClick={() => setInfoOpen(true)}>文档信息</Button>
        {canUpdate && <>
          <input ref={fileInput} hidden type="file" onChange={(event) => { void uploadVersion(event.target.files?.[0]); event.currentTarget.value = ''; }} />
          <Button icon={<UploadOutlined />} disabled={!item.categoryId} loading={uploading} onClick={() => fileInput.current?.click()}>上传新版本</Button>
        </>}
        {canUpdate && currentPublication && <Button icon={<EditOutlined />}
          onClick={() => navigate(`/knowledge/review/${item.id}/${currentPublication.versionId}?mode=revision`)}>修订内容</Button>}
        {canAssign && <Button icon={<LinkOutlined />} onClick={openProjectRelations}>关联项目</Button>}
        {canAuthorizeAi && <Button icon={<SafetyCertificateOutlined />} disabled={!aiAuthorized && !currentPublication}
          onClick={() => grant(aiAuthorized ? 'REVOKE' : 'APPROVE')}>{aiAuthorized ? '撤销 AI 授权' : '授权 AI'}</Button>}
        {canManageLifecycle && <Button danger={canDisable} icon={canDisable ? <StopOutlined /> : <UndoOutlined />}
          onClick={changeLifecycle}>{canDisable ? '停用' : '恢复'}</Button>}
        {canDeleteDocument && <Button danger icon={<DeleteOutlined />} onClick={deleteDocument}>删除</Button>}
      </div>
    </header>
    {canReview && pendingNewVersion && revisionStatus !== 'BUILDING' && review?.reviewRevision &&
      <div><Button type="primary" onClick={() => navigate(`/knowledge/review/${review.documentId}/${review.versionId}`)}>进入校对</Button></div>}
    {reviewInProgress && <Space wrap size={8}>
      <WorkspaceReviewActions type="KNOWLEDGE_VERSION" id={item.currentVersionId} saved enabled={revisionStatus === 'DRAFT'} />
    </Space>}
    <KnowledgeDocumentStatus item={item} processing={processing} review={review} hasPublication={hasPublication} pendingNewVersion={pendingNewVersion} canRetry={canUpdate && Boolean(review)} retrying={retrying} onRetry={() => void retryParse()} />
    <DocumentComparisonViewer
      key={`${item.id}:${Boolean(publicationId)}`}
      preferOriginal
      reader={{ hasResult: Boolean(publicationId), showPaneTitles: false,
        context: viewingHistory ? `历史版本 #${publicationNumber}` : undefined }}
      resultTabLabel="确认内容"
      resultTitle="确认内容"
      original={sourceVersionId ? <OriginalDocumentViewer
        key={sourceVersionId} fileName={originalName}
        contentType={published?.contentType || sourceVersion?.contentType || item.contentType}
        load={loadOriginal} contentUrl={knowledgeApi.contentUrl(item.id, sourceVersionId)}
        sourceNodes={published?.sourceNodes || []} selectedSourceNodeKey={selectedSourceNodeKey}
        onSourceSelect={setSelectedSourceNodeKey} />
        : <div className="knowledge-viewer-state">{publishedError ? '暂时无法定位该版本原件' : <Spin />}</div>}
      result={published ? <>
        <StructuredDocumentRenderer key={published.publication.id} value={published.confirmedDocument} selectedSourceNodeKey={selectedSourceNodeKey}
          onSourceSelect={(keys) => setSelectedSourceNodeKey(keys[0])} />
        {selectedTableId && <VirtualDataTable documentId={item.id} publicationId={published.publication.id} sourceTableId={selectedTableId} />}
      </> : publicationId && <div className="knowledge-viewer-state">
        {publishedLoading || !publishedError ? <Spin />
          : <InlineNotice tone="error" details={publishedError} action={<Button onClick={() => setPublicationLoadAttempt((value) => value + 1)}>重新加载</Button>}>发布内容暂时无法加载</InlineNotice>}
      </div>}
    />
    <Drawer title="文档信息" open={infoOpen} onClose={() => setInfoOpen(false)} width="min(440px, 100vw)" destroyOnHidden
      className="knowledge-document-info">
      {loadError && <InlineNotice tone="warning" details={loadError} action={<Button size="small" onClick={() => void load(true)}>重新加载</Button>}>部分文档信息暂时无法刷新</InlineNotice>}
      <Descriptions size="small" column={1} colon={false}>
        <Descriptions.Item label="发布版本">{publications.length > 1 ? <Select
          aria-label="发布版本" value={publicationId} size="small"
          onChange={(value) => {
            historySelection.current = value === currentPublication?.id ? undefined : { documentId: item.id, publicationId: value };
            setPublicationId(value);
            setPublished(undefined);
            setSelectedSourceNodeKey(undefined);
            setInfoOpen(false);
          }}
          options={publications.map((value) => ({ value: value.id, label: `发布 #${value.publicationNo}${value.status === 'CURRENT' ? '（当前）' : ''}` }))}
        /> : publicationLabel}</Descriptions.Item>
        {sourceVersionId && <Descriptions.Item label="原文件">{originalName}</Descriptions.Item>}
        {sourceVersionNumber != null && <Descriptions.Item label="文件版本">V{sourceVersionNumber}</Descriptions.Item>}
        <Descriptions.Item label="分类">{item.categoryName || '未分类'}</Descriptions.Item>
        <Descriptions.Item label="状态">{documentStatus.label}</Descriptions.Item>
        <Descriptions.Item label="AI 授权">{aiStatusLabels[item.aiStatus]}</Descriptions.Item>
        {!!item.tags?.length && <Descriptions.Item label="标签">{item.tags.join('、')}</Descriptions.Item>}
        {!!item.relatedProjects?.length && <Descriptions.Item label="关联项目">
          <div className="knowledge-document-info-projects">{item.relatedProjects.map((relation) => <Button size="small" type="link"
            key={`${relation.projectId}-${relation.stageId || ''}-${relation.taskId || ''}`}
            onClick={() => navigate(`/projects/${relation.projectId}`)}>
            {[relation.projectName, relation.stageName, relation.taskName].filter(Boolean).join(' / ')}
          </Button>)}</div>
        </Descriptions.Item>}
        {!reviewInProgress && sourceVersionId && <Descriptions.Item label="审核">
          <WorkspaceReviewActions type="KNOWLEDGE_VERSION" id={sourceVersionId} saved published showStatus={false} />
        </Descriptions.Item>}
      </Descriptions>
      {sourceVersionId && <BibliographyPanel key={sourceVersionId} documentId={item.id} versionId={sourceVersionId} canUpdate={canUpdate} />}
    </Drawer>
    <FormModal draft={projectRelations} open={relationOpen} title="维护知识文档关联项目" width={760} okText="保存" confirmLoading={uploading} onCancel={() => setRelationOpen(false)} onOk={() => saveRelations()}><ProjectRelationPicker value={projectRelations} onChange={setProjectRelations} /></FormModal>
  </WorkspaceFrame>;
}

function findTableForSource(nodes: StructuredNode[] | undefined, sourceNodeKey?: string): string | undefined { if (!sourceNodeKey) return undefined; for (const node of nodes || []) { const sources = Array.isArray(node.attrs?.sourceNodeKeys) ? node.attrs.sourceNodeKeys : []; if (node.type === 'dataTableRef' && sources.includes(sourceNodeKey) && typeof node.attrs?.sourceTableId === 'string') return node.attrs.sourceTableId; const nested = findTableForSource(node.content, sourceNodeKey); if (nested) return nested; } return undefined; }
