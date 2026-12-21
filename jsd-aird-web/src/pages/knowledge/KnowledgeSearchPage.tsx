import { FormModal } from '@/components/form-dialog/FormModal';
import { DownloadOutlined, EyeOutlined, FileAddOutlined, FilterOutlined, LinkOutlined, MoreOutlined, SearchOutlined } from '@ant-design/icons';
import { Alert, App, Button, Dropdown, Input, Select, Spin, Typography } from 'antd';
import type { MenuProps } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { fileSearchApi, fileSearchModules, type FileSearchModule, type FileSearchResult } from '@/services/search/file-search-api';
import { HttpError } from '@/services/http/errors';
import { useRequestGuard } from '@/services/query/use-request-guard';
import { FilePreviewModal, downloadPreviewFile, type FilePreviewDescriptor } from '@/components/file-preview';
import { fetchFilePreviewBlob, fileContentUrl } from '@/services/files';
import { usePermission } from '@/components/auth/usePermission';
import { ProjectRelationPicker } from '@/components/project-relations/ProjectRelationPicker';
import { getProjects, type Project } from '@/services/project/project-api';
import { projectResourceApi, type ProjectRelationTarget } from '@/services/project/project-resource-api';
import './KnowledgeSearchPage.css';

type SearchFile = FileSearchResult['files'][number];
type SearchHit = SearchFile['hits'][number];
type Excerpt = { id: string; location?: string } & (
  { text: string } | { rows: Array<{ id: string; cells: string[] }> }
);
const MAX_QUERY_LENGTH = 1000;
const resultDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });

export function KnowledgeSearchPage() {
  const { message } = App.useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q')?.trim() || '';
  const [query, setQuery] = useState(initialQuery);
  const autoQueryRef = useRef('');
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<FileSearchResult>();
  const [modules, setModules] = useState<FileSearchModule[]>([]);
  const [fileType, setFileType] = useState<string>();
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [previewFile, setPreviewFile] = useState<FilePreviewDescriptor>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | undefined>(searchParams.get('projectId') || undefined);
  const [relationEditor, setRelationEditor] = useState<{ file: SearchFile; mode: 'LINK' | 'REFERENCE'; targets: ProjectRelationTarget[] }>();
  const [relationSaving, setRelationSaving] = useState(false);
  const beginSearch = useRequestGuard('file-search');
  const canDownloadKnowledge = usePermission('knowledge.download');
  const canDownloadData = usePermission('data.download');
  const canEditKnowledge = usePermission('knowledge.update');
  const canEditData = usePermission('data.view.update');
  const activeFilterCount = modules.length + Number(Boolean(projectId)) + Number(Boolean(fileType));
  useEffect(() => { void getProjects({ page: 1, size: 100 }).then((page) => setProjects(page.items)).catch(() => setProjects([])); }, []);

  const doSearch = useCallback(async (requestedQuery?: string) => {
    const rawQuery = requestedQuery ?? query;
    const normalizedQuery = rawQuery.trim();
    const request = beginSearch();
    if (rawQuery.length > MAX_QUERY_LENGTH) {
      setSearched(true);
      setError(`关键词长度为 ${rawQuery.length} 个字符，超过 ${MAX_QUERY_LENGTH} 字符限制，请缩短后重试`);
      setResult(undefined);
      setLoading(false);
      return;
    }
    if (!normalizedQuery) { setSearched(true); setError('请输入检索关键词'); setResult(undefined); setLoading(false); return; }
    setLoading(true); setError(undefined); setSearched(true);
    try {
      const next = await fileSearchApi.fileSearch({ query: normalizedQuery, limit: 30, projectId, modules, fileType }, request.signal);
      if (request.current()) setResult(next);
    } catch (reason) {
      if (request.current()) {
        if (reason instanceof HttpError && reason.status === 504) setError('文件检索耗时过长，请重试');
        else setError(reason instanceof Error ? reason.message : '检索失败，请稍后重试');
      }
    } finally { if (request.current()) setLoading(false); }
  }, [beginSearch, fileType, modules, projectId, query]);

  useEffect(() => {
    if (!initialQuery) {
      autoQueryRef.current = '';
      return;
    }
    if (autoQueryRef.current === initialQuery) return;
    autoQueryRef.current = initialQuery;
    setQuery(initialQuery);
    void doSearch(initialQuery);
  }, [doSearch, initialQuery]);

  const descriptor = (file: SearchFile): FilePreviewDescriptor => ({
    fileName: file.originalName,
    contentType: file.contentType,
    size: file.size,
    load: () => fetchFilePreviewBlob(file.fileObjectId),
    downloadUrl: fileContentUrl(file.fileObjectId),
  });
  const download = async (file: SearchFile) => {
    try { await downloadPreviewFile(descriptor(file)); void message.success('原文件下载已开始'); }
    catch (reason) { void message.error(reason instanceof Error ? reason.message : '原文件下载失败'); }
  };
  const openRelations = (file: SearchFile, mode: 'LINK' | 'REFERENCE') => {
    const targets: ProjectRelationTarget[] = file.relatedProjects.map((item) => ({ projectId: item.projectId, stageId: item.stageId, taskId: item.taskId }));
    if (mode === 'REFERENCE' && projectId && !targets.some((item) => item.projectId === projectId)) targets.push({ projectId });
    setRelationEditor({ file, mode, targets });
  };
  const saveRelations = async () => {
    if (!relationEditor) return;
    const resourceType = relationEditor.file.resourceType;
    if (resourceType !== 'KNOWLEDGE_DOCUMENT' && resourceType !== 'DATA_IMPORT_JOB') return;
    const targets = relationEditor.targets.filter((item) => item.projectId);
    if (!targets.length) { void message.warning('请至少选择一个项目'); return; }
    setRelationSaving(true);
    try {
      if (relationEditor.mode === 'LINK') {
        await projectResourceApi.replaceLinks(resourceType, relationEditor.file.resourceId, targets, relationEditor.file.relatedProjects || []);
        void message.success('项目关联已保存');
      } else {
        await projectResourceApi.addReferences(resourceType, relationEditor.file.resourceId, targets);
        void message.success('已加入项目资料参考');
      }
      setRelationEditor(undefined);
      await doSearch();
    } catch (reason) { void message.error(reason instanceof Error ? reason.message : '保存项目关系失败'); }
    finally { setRelationSaving(false); }
  };

  const resetSearch = () => {
    beginSearch.invalidate();
    setQuery('');
    setModules([]);
    setFileType(undefined);
    setFiltersExpanded(false);
    setProjectId(undefined);
    setResult(undefined);
    setError(undefined);
    setSearched(false);
    setLoading(false);
    setSearchParams((current) => {
      const updated = new URLSearchParams(current);
      updated.delete('q');
      updated.delete('projectId');
      return updated;
    }, { replace: true });
  };

  return <div className="file-search-page">
    <header className="file-search-header">
      <div className="file-search-title">
        <h1>文件检索</h1>
        <Button type="text" disabled={!query && !activeFilterCount && !searched} onClick={resetSearch}>重置</Button>
      </div>
      <form className="file-search-query" role="search" aria-label="文件检索" onSubmit={(event) => {
        event.preventDefault();
        setFiltersExpanded(false);
        void doSearch();
      }}>
        <Input
          size="large"
          allowClear
          prefix={<SearchOutlined />}
          aria-label="文件检索关键词"
          value={query}
          status={query.length > MAX_QUERY_LENGTH ? 'error' : undefined}
          showCount={query.length >= MAX_QUERY_LENGTH * 0.9 ? { formatter: ({ count }) => `${count}/${MAX_QUERY_LENGTH}` } : false}
          onChange={(event) => {
            setQuery(event.target.value);
            if (error?.includes(`超过 ${MAX_QUERY_LENGTH} 字符限制`)) { setError(undefined); setSearched(false); }
          }}
          placeholder="文件名、实验编号或文件内容"
        />
        <Button type="primary" size="large" htmlType="submit">检索</Button>
      </form>
    </header>
    <div className="file-search-layout">
      <Button
        className="file-search-filter-toggle"
        icon={<FilterOutlined />}
        aria-label={activeFilterCount ? `筛选，已设置 ${activeFilterCount} 项` : '筛选'}
        aria-expanded={filtersExpanded}
        aria-controls="file-search-filters"
        onClick={() => setFiltersExpanded((expanded) => !expanded)}
      >筛选{activeFilterCount ? `（${activeFilterCount}）` : ''}</Button>
      <aside className="file-search-filters" id="file-search-filters" data-expanded={filtersExpanded} aria-labelledby="file-search-filter-heading">
        <h2 id="file-search-filter-heading">检索范围</h2>
        <div className="file-search-filter-field">
          <label htmlFor="file-search-modules">来源模块</label>
          <Select id="file-search-modules" aria-label="来源模块" mode="multiple" optionFilterProp="label" maxTagCount="responsive" allowClear
            value={modules} onChange={setModules} placeholder="全部模块"
            options={Object.entries(fileSearchModules).map(([value, label]) => ({ value, label }))} />
        </div>
        <div className="file-search-filter-field">
          <label htmlFor="file-search-type">文件类型</label>
          <Select id="file-search-type" aria-label="文件类型" value={fileType} onChange={setFileType} allowClear
            placeholder="全部类型" options={[
              { value: 'PDF', label: 'PDF' }, { value: 'SPREADSHEET', label: '电子表格' },
              { value: 'DOCUMENT', label: '文档' }, { value: 'IMAGE', label: '图片' },
            ]} />
        </div>
        <div className="file-search-filter-field">
          <label htmlFor="file-search-project">项目</label>
          <Select id="file-search-project" allowClear showSearch optionFilterProp="label" aria-label="按项目筛选" placeholder="全部项目"
            value={projectId} onChange={setProjectId} options={projects.map((project) => ({ value: project.id, label: `${project.projectCode} · ${project.name}` }))} />
        </div>
        <Button className="file-search-filter-apply" onClick={() => { setFiltersExpanded(false); void doSearch(); }}>应用筛选</Button>
      </aside>
      <section className="file-search-results" aria-labelledby="file-search-results-heading" aria-busy={loading}>
        <div className="file-search-results-heading">
          <h2 id="file-search-results-heading">检索结果</h2>
          {!loading && !error && searched && <span role="status">{result?.files.length ?? 0} 个文件</span>}
        </div>
        {loading && <div className="file-search-state" role="status"><Spin size="small" /> 正在检索文件…</div>}
        {error && <Alert type="error" showIcon message={error} action={query.length > MAX_QUERY_LENGTH ? undefined : <Button type="text" onClick={() => void doSearch()}>重试</Button>} />}
        {!loading && !error && (!searched || !result?.files.length) && <div className="file-search-state">
          <strong>{searched ? '没有找到匹配文件' : '输入关键词开始检索'}</strong>
          <span>{searched ? '试试文件名的一部分，或扩大检索范围。' : '可查找各模块中你有权查看的文件。'}</span>
        </div>}
        {!loading && !error && Boolean(result?.files.length) && <ul className="file-search-result-list">
          {result?.files.map((file) => {
            const knowledge = file.sourceModule === 'KNOWLEDGE';
            const data = file.sourceModule === 'DATA_CENTER';
            const source = file.sources?.[0]?.path ?? (knowledge ? `/knowledge/documents/${file.logicalDocumentId ?? file.resourceId}` : `/data/import-jobs/${file.resourceId}`);
            const actions: MenuProps['items'] = [];
            if (knowledge && canDownloadKnowledge || data && canDownloadData) actions.push({ key: 'download', icon: <DownloadOutlined />, label: '下载原文件', onClick: () => void download(file) });
            if (knowledge && canEditKnowledge || data && canEditData) actions.push(
              { key: 'link', icon: <LinkOutlined />, label: '关联项目', onClick: () => openRelations(file, 'LINK') },
              { key: 'reference', icon: <FileAddOutlined />, label: '加入资料参考', onClick: () => openRelations(file, 'REFERENCE') },
            );
            const terms = file.matchedTerms.filter((term) => term !== file.originalName && term !== file.title);
            const fields = file.matchedFields.filter((field) => file.matchType !== 'EXACT_FILENAME' || field !== '文件名');
            const matchDetail = [...fields.map((field) => `命中${field}`), ...terms.map((term) => `“${term}”`)].join(' · ');
            const updatedAt = new Date(file.updatedAt);
            return <li key={file.fileObjectId} className="file-search-result">
              <div className="file-search-result-header">
                <div className="file-search-result-name">
                  <h3><Link to={source} title="查看来源">{file.title || file.originalName}</Link></h3>
                  {file.title && file.title !== file.originalName && <div className="file-search-filename">{file.originalName}</div>}
                </div>
                <div className="file-search-result-actions">
                  {(knowledge || data) && <Button type="text" icon={<EyeOutlined />} aria-label="预览原文件" title="预览原文件" onClick={() => setPreviewFile(descriptor(file))}>
                    <span className="file-search-preview-label">预览</span>
                  </Button>}
                  {actions.length > 0 && <Dropdown menu={{ items: actions }} trigger={['click']}>
                    <Button type="text" icon={<MoreOutlined />} aria-label="更多文件操作" title="更多文件操作" />
                  </Dropdown>}
                </div>
              </div>
              <div className="file-search-result-meta">
                <span>{fileSearchModules[file.sourceModule]}</span>
                {file.sources?.[0]?.businessNo && <span>{file.sources[0].businessNo}</span>}
                {!Number.isNaN(updatedAt.getTime()) && <time dateTime={file.updatedAt} title={updatedAt.toLocaleString('zh-CN')}>{resultDate.format(updatedAt)}</time>}
                {file.tags.length > 0 && <span className="file-search-result-tags">{file.tags.join('、')}</span>}
              </div>
              <div className="file-search-match">
                <strong>{matchTypeLabel(file.matchType)}</strong>
                {matchDetail && <span>{matchDetail}</span>}
              </div>
              {file.hits.length > 0 && <SearchExcerpts hits={file.hits.slice(0, 4)} />}
              {(file.sources?.length ?? 0) > 1 && <div className="file-search-project-links">
                {file.sources?.slice(1).map((item) => <Link key={item.path} to={item.path}>
                  {fileSearchModules[item.module]} · {item.title}
                </Link>)}
              </div>}
              {file.relatedProjects.length > 0 && <div className="file-search-project-links">
                {file.relatedProjects.map((project) => <Link key={`${project.projectId}-${project.stageId || ''}-${project.taskId || ''}`} to={`/projects/${project.projectId}`}>
                  {[project.projectName, project.stageName, project.taskName].filter(Boolean).join(' / ')}
                </Link>)}
              </div>}
            </li>;
          })}
        </ul>}
      </section>
    </div>
    <FilePreviewModal open={Boolean(previewFile)} file={previewFile} onClose={() => setPreviewFile(undefined)} />
    <FormModal draft={relationEditor?.targets} open={Boolean(relationEditor)} title={relationEditor?.mode === 'REFERENCE' ? '加入项目资料参考' : '维护关联项目'} width={760} okText="保存" confirmLoading={relationSaving} onCancel={() => setRelationEditor(undefined)} onOk={() => saveRelations()}>
      <Typography.Paragraph type="secondary">可一次选择多个项目，并细化到阶段或任务。加入资料参考会自动补齐普通项目关联。</Typography.Paragraph>
      {relationEditor && <ProjectRelationPicker value={relationEditor.targets} onChange={(targets) => setRelationEditor((current) => current ? { ...current, targets } : current)} />}
    </FormModal>
  </div>;
}

function SearchExcerpts({ hits }: { hits: SearchHit[] }) {
  const excerpts: Excerpt[] = [];
  for (const { id, anchor, snippet } of hits) {
    const location = anchorLocation(anchor);
    // Legacy indexes flatten a single table row with spaced pipes. Keep multiline chunks as excerpts.
    const isTableRow = anchor.section === 'tableRow' || anchor.section === 'table-row';
    const cells = isTableRow && !/[\r\n]/.test(snippet) ? snippet.split(' | ') : [];
    if (cells.length < 2) {
      excerpts.push({ id, location, text: snippet });
      continue;
    }
    const previous = excerpts.at(-1);
    if (previous && 'rows' in previous && previous.location === location && previous.rows[0]?.cells.length === cells.length) {
      previous.rows.push({ id, cells });
    } else {
      excerpts.push({ id, location, rows: [{ id, cells }] });
    }
  }

  return <ul className="file-search-evidence">{excerpts.map((excerpt) => <li key={excerpt.id}>
    {'rows' in excerpt ? <div className="file-search-evidence-table" role="region" tabIndex={0} aria-label="表格片段">
      <table aria-label="表格单元格">
        <tbody>{excerpt.rows.map((row) => <tr key={row.id}>
          {row.cells.map((cell, index) => <td key={index}>{cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div> : <p>{excerpt.text.split(/(`[^`\r\n]+`)/g).map((part, index) => index % 2 === 1
      ? <code key={index}>{part.slice(1, -1)}</code>
      : part)}</p>}
    {excerpt.location && <span className="file-search-evidence-location">{excerpt.location}</span>}
  </li>)}</ul>;
}

function anchorLocation(anchor: SearchHit['anchor']) {
  if (anchor.pageNo) return `第 ${anchor.pageNo} 页`;
  if (anchor.sheetName) return [anchor.sheetName, anchor.cellRange || (anchor.rowNumber && `第 ${anchor.rowNumber} 行`)].filter(Boolean).join(' · ');
  if (typeof anchor.startTimeMs === 'number') {
    const start = formatTime(anchor.startTimeMs);
    return typeof anchor.endTimeMs === 'number' ? `${start}–${formatTime(anchor.endTimeMs)}` : start;
  }
}

function matchTypeLabel(value: SearchFile['matchType']) {
  return ({ EXACT_FILENAME: '精确文件名', EXACT_IDENTIFIER: '精确编号', CONTENT: '内容命中', FULL_TEXT: '全文命中' } as const)[value] || '内容命中';
}

function formatTime(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}
