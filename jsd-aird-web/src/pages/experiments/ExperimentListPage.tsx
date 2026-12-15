import { StatusTag } from '@/components/status/StatusTag';
import { ListQueryFeedback } from '@/components/loading/ListQueryFeedback';
import { FormModal } from '@/components/form-dialog/FormModal';
import { ListFilterBar } from '@/components/list-controls/ListFilterBar';
import { useListPageBounds } from '@/services/query/use-list-page-bounds';
import { useBusinessQuery } from '@/services/query/use-business-query';
import { useListKeyword, useListUrl } from '@/services/query/use-list-url';
import { SearchOutlined, AppstoreOutlined, CopyOutlined, MoreOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, ExperimentOutlined, FolderOutlined, PlusOutlined, UnorderedListOutlined, UploadOutlined } from '@ant-design/icons';
import { Button, Checkbox, DatePicker, Dropdown, Form, Grid, Input, Modal, Pagination, Popconfirm, Select, Space, Table, Tooltip, message } from 'antd';
import { ListEmptyState } from '@/components/list-controls/ListEmptyState';
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CategoryCardGrid, type CatalogCategoryCard } from '@/components/catalog-workspace';
import { useAuthStore } from '@/stores/auth-store';
import { copyExperiment, createCategory, deleteExperiment, exportExperiment, getExperiment, listCategories, listExperiments, saveExperiment, deleteCategory as deleteExperimentCategory, updateCategory, type Category, type ExperimentDetail, type ExperimentSummary } from '@/services/experiments/experiment-api';
import { getProjectStages, getProjects, getStageTasks, type ProjectStage, type ProjectTask } from '@/services/project/project-api';
import { downloadBlob } from '@/services/files/file-api';
import { searchExperimentOwnerNames } from '@/services/experiments/experiment-api';
import './experiments.css';
import './category-actions.css';
import './category-modal.css';
import './experiment-create-relations.css';
import '@/components/project-relations/project-relation-picker.css';
import { ProjectRelationPath } from '@/components/project-relations/ProjectRelationPath';
import '@/styles/management-list.css';

const statusLabels:Record<string,string>={DRAFT:'草稿',PENDING:'待开始',IN_PROGRESS:'进行中',PENDING_REVIEW:'待审核',APPROVED:'审核通过，待发布',RETURNED:'已退回',COMPLETED:'已发布',VOIDED:'已作废'};
const sourceLabels:Record<string,string>={
 PROJECT:'项目内新建',
 TEMPLATE:'模板新建',
 MANUAL:'手工新建',
 TEMPLATE_IMPORT:'按模板导入',
 CONTENT_ONLY:'无模板导入',
 EXPERT_CONVERSION:'专家转换',
 LEGACY_IMPORT:'导入（入口不详）',
 ONLINE:'在线新建',
 FILE_IMPORT:'文件导入',
 EXCEL_IMPORT:'表格导入',
 OCR_IMPORT:'文档或图片导入',
};
const sourceOptions=['TEMPLATE_IMPORT','CONTENT_ONLY','EXPERT_CONVERSION','TEMPLATE','MANUAL','PROJECT','LEGACY_IMPORT']
 .map(value=>({value,label:sourceLabels[value]}));
const sourceLabel=(source:string,entry?:string)=>sourceLabels[entry||source]||'来源不详';
const datePresetLabels:Record<string,string>={7:'近7天',30:'近30天',YEAR:'本年度'};
const sourceTagTones:Record<string,string>={PROJECT:'project',TEMPLATE:'manual',MANUAL:'manual',EXCEL_IMPORT:'excel_import',OCR_IMPORT:'excel_import'};

const experimentSourceTagClass=(value:string)=>`pm-tag source-${sourceTagTones[value]||'manual'}`;
type ViewMode='card'|'list';

export function ExperimentListPage(){
 const screens=Grid.useBreakpoint();
 const permissions=useAuthStore(state=>state.user?.permissions??[]);
 const can=(action:string)=>permissions.includes(`eln.view.${action}`);
 const canCategory=(action:string)=>permissions.includes(`eln.category.${action}`);
 const [searchParams]=useSearchParams(); const url=useListUrl();
 const [categoryOpen,setCategoryOpen]=useState(false);const [categorySaving,setCategorySaving]=useState(false);const [categoryForm]=Form.useForm();const [categoryEditOpen,setCategoryEditOpen]=useState(false);const [categoryEditing,setCategoryEditing]=useState<Category>();const [deletingCategory,setDeletingCategory]=useState<Category>();const [replacementCategoryId,setReplacementCategoryId]=useState<string>();
 const nav=useNavigate();const [page,setPage]=url.field<number>('page',1,false);const [pageSize,setPageSize]=url.field<number>('size',10,false);const [keyword,setKeyword]=useListKeyword(url);const [status,setStatus]=url.field<string|undefined>('status',undefined);const [categoryId,setCategoryId]=url.field<string|undefined>('categoryId',undefined);const [projectId,setProjectId]=url.field<string|undefined>('projectId',undefined);const [ownerName,setOwnerName]=url.field<string|undefined>('ownerName',undefined);const [datePreset,setDatePreset]=url.field<string|undefined>('datePreset',undefined);const [selected,setSelected]=useState<React.Key[]>([]);const activeCategory=categoryId||'ALL';const setActiveCategory=(value:string)=>setCategoryId(value==='ALL'?undefined:value);const [deleting,setDeleting]=useState(false);const [exporting,setExporting]=useState(false);const [downloadingId,setDownloadingId]=useState<string>();const [copying,setCopying]=useState(false);const [editOpen,setEditOpen]=useState(false);const [editSaving,setEditSaving]=useState(false);const [editLoading,setEditLoading]=useState(false);const [editingDetail,setEditingDetail]=useState<ExperimentDetail>();const [editStages,setEditStages]=useState<ProjectStage[]>([]);const [editTasks,setEditTasks]=useState<ProjectTask[]>([]);const [editStagesLoading,setEditStagesLoading]=useState(false);const [editTasksLoading,setEditTasksLoading]=useState(false);const [moveOpen,setMoveOpen]=useState(false);const [moveSaving,setMoveSaving]=useState(false);const [editForm]=Form.useForm();const [moveForm]=Form.useForm();const [categoryEditForm]=Form.useForm();
 const [view,setView]=useState<ViewMode>('list');
 const [format,setFormat]=url.field<'WORD'|'EXCEL'|undefined>('format',undefined);
 const [sourceType,setSourceType]=url.field<string|undefined>('sourceType',undefined);
 const selectedCache=useRef<Map<string,ExperimentSummary>>(new Map());
 const cacheRow=(item:ExperimentSummary)=>{selectedCache.current.set(String(item.id),item)};
 const clearSelection=()=>{selectedCache.current.clear();setSelected([])};
 const resolveSelectedRows=()=>selected.map(key=>selectedCache.current.get(String(key))??rows.find(item=>String(item.id)===String(key))??allRows.find(item=>String(item.id)===String(key))).filter((item):item is ExperimentSummary=>Boolean(item));
 const dateRange=useMemo(()=>{if(!datePreset)return {};const end=dayjs();const start=datePreset==='7'?end.subtract(6,'day'):datePreset==='30'?end.subtract(29,'day'):dayjs(`${end.year()}-01-01`);return {dateFrom:start.format('YYYY-MM-DD'),dateTo:end.format('YYYY-MM-DD')}},[datePreset]);
 const uncategorized=categoryId==='UNCATEGORIZED';
 const filters={keyword:keyword||undefined,status,projectId,ownerName,sourceType,format,...dateRange,categoryId:uncategorized?undefined:categoryId,uncategorized:uncategorized||undefined,page,size:pageSize};
 const listQuery=useBusinessQuery('experiments',filters,signal=>listExperiments(filters,signal),{keepPage:true});
  useListPageBounds(url, listQuery, 10);
 const allQuery=useBusinessQuery('experiments',{kind:'category-counts',page:1,size:100},signal=>listExperiments({page:1,size:100},signal));
 const [ownerSearch,setOwnerSearch]=useState('');
 const [ownerKeyword,setOwnerKeyword]=useState('');
 useEffect(()=>{
  const timer=window.setTimeout(()=>setOwnerKeyword(ownerSearch.trim()),250);
  return ()=>window.clearTimeout(timer);
 },[ownerSearch]);
 const ownerQuery=useBusinessQuery('experiments',{kind:'owner-names',keyword:ownerKeyword},signal=>searchExperimentOwnerNames(ownerKeyword,signal));
 const ownerOptions=[...new Set([...(ownerName?[ownerName]:[]),...(ownerQuery.data??[])])].map(value=>({value,label:value}));
 const uncategorizedQuery=useBusinessQuery('experiments',{uncategorized:true,page:1,size:1},signal=>listExperiments({uncategorized:true,page:1,size:1},signal));
 const categoryQuery=useBusinessQuery('experiments',{kind:'categories'},signal=>listCategories(false,signal),{dictionary:true,live:true});
 const projectQuery=useBusinessQuery('projects',{kind:'options',page:1,size:200},signal=>getProjects({page:1,size:200},signal),{dictionary:true});
 const rows=listQuery.data?.items??[];const total=listQuery.data?.total??0;const loading=listQuery.isPending;
 const allRows=allQuery.data?.items??[];const cats=categoryQuery.data??[];const projects=projectQuery.data?.items??[];const projectsLoading=projectQuery.isPending;
 const load=async()=>{await Promise.all([listQuery.refetch(),categoryQuery.refetch()])};
 const loadAll=async()=>{await Promise.all([allQuery.refetch(),uncategorizedQuery.refetch()])};
 const loadProjects=async()=>{await projectQuery.refetch()};
 useEffect(()=>{rows.forEach(item=>{if(selectedCache.current.has(String(item.id)))cacheRow(item)})},[listQuery.data]);
 useEffect(()=>{if(searchParams.get('create')==='1')nav('/experiments/new',{replace:true})},[searchParams,nav]);
 const categoryCounts=useMemo(()=>new Map(cats.map(c=>[c.id,allRows.filter(r=>r.categoryName===c.name).length])),[cats,allRows]);
 const categoryCards=useMemo<CatalogCategoryCard[]>(()=>[
  {id:'ALL',name:'全部实验',count:allQuery.data?.total??0,description:'统一查看全部电子实验记录',icon:<ExperimentOutlined/>,tone:'green'},
  ...cats.map((category,index)=>({id:category.id,name:category.name,count:categoryCounts.get(category.id)||0,description:category.description|| (index===0?'配方实验记录及关联实验数据':'实验过程与结构化数据'),icon:<ExperimentOutlined/>,tone:'green' as const,editable:true,allowedActions:category.allowedActions})),
  {id:'UNCATEGORIZED',name:'未分类',count:uncategorizedQuery.data?.total??0,icon:<ExperimentOutlined/>,tone:'green'},
 ],[cats,categoryCounts,allQuery.data?.total,uncategorizedQuery.data?.total]);

 const openEdit=async(row:ExperimentSummary)=>{setEditOpen(true);setEditLoading(true);setEditingDetail(undefined);setEditStages([]);setEditTasks([]);editForm.setFieldsValue({experimentNo:row.experimentNo,title:row.title,ownerName:row.ownerName,experimentDate:row.experimentDate?dayjs(row.experimentDate):undefined,projectId:row.projectId,stageId:row.stageId,taskId:row.taskId});if(!projects.length)void loadProjects();try{const detail=await getExperiment(row.id);setEditingDetail(detail);editForm.setFieldsValue({experimentNo:detail.summary.experimentNo,title:detail.summary.title,ownerName:detail.summary.ownerName,experimentDate:detail.summary.experimentDate?dayjs(detail.summary.experimentDate):undefined,projectId:detail.summary.projectId,stageId:detail.summary.stageId,taskId:detail.summary.taskId});if(detail.summary.projectId){setEditStagesLoading(true);void getProjectStages(detail.summary.projectId).then(setEditStages).catch(error=>message.error(error instanceof Error?error.message:'阶段列表加载失败')).finally(()=>setEditStagesLoading(false))}if(detail.summary.stageId){setEditTasksLoading(true);void getStageTasks(detail.summary.stageId).then(setEditTasks).catch(error=>message.error(error instanceof Error?error.message:'任务列表加载失败')).finally(()=>setEditTasksLoading(false))}}catch(error){message.error(error instanceof Error?error.message:'实验信息加载失败');setEditOpen(false)}finally{setEditLoading(false)}};
 const changeEditProject=(projectId?:string)=>{editForm.setFieldsValue({projectId,stageId:undefined,taskId:undefined});setEditStages([]);setEditTasks([]);if(!projectId)return;setEditStagesLoading(true);void getProjectStages(projectId).then(setEditStages).catch(error=>message.error(error instanceof Error?error.message:'阶段列表加载失败')).finally(()=>setEditStagesLoading(false))};
 const changeEditStage=(stageId?:string)=>{editForm.setFieldsValue({stageId,taskId:undefined});setEditTasks([]);if(!stageId)return;setEditTasksLoading(true);void getStageTasks(stageId).then(setEditTasks).catch(error=>message.error(error instanceof Error?error.message:'任务列表加载失败')).finally(()=>setEditTasksLoading(false))};
 const renameSelected=()=>{if(selected.length!==1){message.warning('请只选择一条实验记录后重命名');return}const row=resolveSelectedRows()[0];if(row)void openEdit(row)};
 const copySelected=async()=>{const selectedRows=resolveSelectedRows();if(!selectedRows.length)return;setCopying(true);try{await Promise.all(selectedRows.map(item=>copyExperiment(item.id)));message.success(`已复制 ${selectedRows.length} 条实验`);clearSelection();await load();await loadAll()}catch(error){message.error(error instanceof Error?error.message:'实验复制失败')}finally{setCopying(false)}};
 const openCategoryEdit=(category:Category)=>{setCategoryEditing(category);categoryEditForm.setFieldsValue({name:category.name,description:category.description});setCategoryEditOpen(true)};
 const saveCategoryEdit=async()=>{if(!categoryEditing)return;const values=await categoryEditForm.validateFields();setCategorySaving(true);try{await updateCategory(categoryEditing.id,{revision:categoryEditing.revision,name:values.name.trim(),description:values.description.trim()});message.success('实验分类已更新');setCategoryEditOpen(false);setCategoryEditing(undefined);await categoryQuery.refetch();await load();await loadAll()}catch(error){message.error(error instanceof Error?error.message:'实验分类更新失败')}finally{setCategorySaving(false)}};
 const openDeleteCategory=(category:Category)=>{setReplacementCategoryId(undefined);setDeletingCategory(category)};
 const deleteCategory=async()=>{if(!deletingCategory)return;setCategorySaving(true);try{await deleteExperimentCategory(deletingCategory.id,deletingCategory.revision,replacementCategoryId);message.success('实验分类已删除');if(activeCategory===deletingCategory.id){setCategoryId(undefined);setActiveCategory('ALL');setPage(1)}setDeletingCategory(undefined);setReplacementCategoryId(undefined);await categoryQuery.refetch();await load();await loadAll()}catch(error){message.error(error instanceof Error?error.message:'实验分类删除失败')}finally{setCategorySaving(false)}};
 const openMove=()=>{moveForm.setFieldsValue({categoryId:cats[0]?.id});setMoveOpen(true)};
 const saveMove=async()=>{const values=await moveForm.validateFields();const category=cats.find(item=>item.id===values.categoryId);if(!category){message.error('请选择目标实验分类');return}setMoveSaving(true);try{const selectedRows=resolveSelectedRows();await Promise.all(selectedRows.map(async row=>{const detail=await getExperiment(row.id);await saveExperiment(row.id,{revision:detail.summary.revision,experimentNo:detail.summary.experimentNo,title:detail.summary.title,categoryId:category.id,categoryName:category.name,projectId:detail.summary.projectId,stageId:detail.summary.stageId,taskId:detail.summary.taskId,ownerName:detail.summary.ownerName,experimentDate:detail.summary.experimentDate,templateVersionId:detail.templateVersionId,templateSnapshotHash:detail.templateSnapshotHash,templateSnapshot:detail.templateSnapshot,editModel:detail.editModel})}));message.success(`已移动 ${selectedRows.length} 条实验`);setMoveOpen(false);clearSelection();await load();await loadAll()}catch(error){message.error(error instanceof Error?error.message:'实验分类移动失败')}finally{setMoveSaving(false)}};
 const deleteSelected=()=>{const selectedRows=resolveSelectedRows();Modal.confirm({title:'删除实验',content:`确认删除选中的 ${selectedRows.length} 条实验吗？删除后记录将从列表中移除。`,okText:'确认删除',cancelText:'取消',okButtonProps:{danger:true},onOk:async()=>{setDeleting(true);try{await Promise.all(selectedRows.map(item=>deleteExperiment(item.id,item.revision)));message.success(`已删除 ${selectedRows.length} 条实验`);clearSelection();await load()}catch(error){message.error(error instanceof Error?error.message:'实验删除失败')}finally{setDeleting(false)}}})};
 const deleteRow=async(row:ExperimentSummary)=>{try{await deleteExperiment(row.id,row.revision);message.success('实验已删除');selectedCache.current.delete(String(row.id));setSelected(current=>current.filter(key=>String(key)!==String(row.id)));await load();await loadAll()}catch(error){message.error(error instanceof Error?error.message:'实验删除失败')}};
 const exportSelected=async()=>{const selectedRows=resolveSelectedRows();if(!selectedRows.length)return;setExporting(true);try{const experiments=await Promise.all(selectedRows.map(item=>getExperiment(item.id)));const summaryRows=[['实验编号','实验名称','实验分类','所属项目','阶段','任务','实验人','实验日期','状态','来源','版本'],...experiments.map(detail=>{const s=detail.summary;return[s.experimentNo,s.title,s.categoryName||'',s.projectName||'',s.stageName||'',s.taskName||'',s.ownerName,s.experimentDate,statusLabels[s.status]||s.status,sourceLabel(s.sourceType,s.creationEntry),s.status==='COMPLETED'?`V${s.versionNo}`:'']})];const csv=summaryRows.map(row=>row.map(csvCell).join(',')).join('\r\n');const blob=new Blob([`\uFEFF${csv}`],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const anchor=document.createElement('a');anchor.href=url;anchor.download=`实验批量导出_${dayjs().format('YYYYMMDD_HHmmss')}.csv`;anchor.click();URL.revokeObjectURL(url);message.success(`已导出 ${experiments.length} 条实验`)}catch(error){message.error(error instanceof Error?error.message:'实验导出失败')}finally{setExporting(false)}};
 const downloadRow=async(row:ExperimentSummary)=>{setDownloadingId(row.id);try{const detail=await getExperiment(row.id);const blob=await exportExperiment(row.id);const extension=detail.editModel.documentFormat==='word'?'docx':'xlsx';const versionSuffix=detail.summary.status==='COMPLETED'?`-V${detail.summary.versionNo}`:'';downloadBlob(blob,`${detail.summary.title||detail.summary.experimentNo}${versionSuffix}.${extension}`);message.success('实验已下载')}catch(error){message.error(error instanceof Error?error.message:'实验下载失败')}finally{setDownloadingId(undefined)}};
 const saveRelations=async()=>{if(!editingDetail)return;const values=await editForm.validateFields();const title=values.title.trim();const editModel={...editingDetail.editModel,title};setEditSaving(true);try{await saveExperiment(editingDetail.summary.id,{revision:editingDetail.summary.revision,experimentNo:values.experimentNo.trim(),title,categoryId:editingDetail.summary.categoryId,categoryName:editingDetail.summary.categoryName,projectId:values.projectId,stageId:values.stageId,taskId:values.taskId,ownerName:values.ownerName.trim(),experimentDate:values.experimentDate.format('YYYY-MM-DD'),templateVersionId:editingDetail.templateVersionId,templateSnapshotHash:editingDetail.templateSnapshotHash,templateSnapshot:editingDetail.templateSnapshot,editModel});message.success('实验信息已更新');setEditOpen(false);await load();await loadAll()}catch(error){message.error(error instanceof Error?error.message:'实验信息保存失败')}finally{setEditSaving(false)}};
 const submitCategory=async()=>{const v=await categoryForm.validateFields();setCategorySaving(true);try{const category=await createCategory({code:`CUSTOM_${Date.now()}`,name:v.name.trim(),description:(v.description||'').trim()});await categoryQuery.refetch();selectCategory(category.id);setCategoryOpen(false);categoryForm.resetFields();message.success('实验分类已新增')}finally{setCategorySaving(false)}};
 const selectCategory=(id:string)=>{const nextId=id==='ALL'?undefined:id;setCategoryId(nextId);setActiveCategory(id);setPage(1)};
 const allSelected=rows.length>0&&rows.every((row)=>selected.some((key)=>String(key)===String(row.id)));
 const indeterminate=rows.some((row)=>selected.some((key)=>String(key)===String(row.id)))&&!allSelected;
 const toggleSelectAll=()=>{setSelected((current)=>{const currentPageIds=new Set(rows.map((row)=>String(row.id)));if(allSelected){currentPageIds.forEach((id)=>selectedCache.current.delete(id));return current.filter((key)=>!currentPageIds.has(String(key)))}rows.forEach(cacheRow);return [...new Set([...current,...rows.map((row)=>row.id)])]})};
 const toggleSelect=(row:ExperimentSummary)=>{const id=String(row.id);setSelected((current)=>{if(current.some((key)=>String(key)===id)){selectedCache.current.delete(id);return current.filter((key)=>String(key)!==id)}cacheRow(row);return [...current,id]})};
 const handleSelectionChange=(keys:React.Key[],nextRows:ExperimentSummary[])=>{nextRows.forEach(cacheRow);const keep=new Set(keys.map((key)=>String(key)));rows.forEach((row)=>{if(keep.has(String(row.id)))cacheRow(row)});selectedCache.current.forEach((_,id)=>{if(!keep.has(id))selectedCache.current.delete(id)});setSelected(keys)};
 const changePage=(nextPage:number,nextPageSize:number)=>{setPage(nextPageSize!==pageSize?1:nextPage);setPageSize(nextPageSize)};
 const reset=()=>{clearSelection();setKeyword('');setStatus(undefined);setCategoryId(undefined);setProjectId(undefined);setOwnerName(undefined);setDatePreset(undefined);setSourceType(undefined);setFormat(undefined);setActiveCategory('ALL');setPage(1)};
 const activeFilterCount=[categoryId,status,projectId,ownerName,sourceType,format,datePreset].filter(Boolean).length;
 const hasFilters=Boolean(keyword||activeFilterCount);
 const filterSummary=[categoryId&&`分类 ${uncategorized?'未分类':cats.find(item=>item.id===categoryId)?.name||categoryId}`,status&&`状态 ${statusLabels[status]||status}`,projectId&&`项目 ${projects.find(item=>item.id===projectId)?.name||projectId}`,ownerName&&`实验人 ${ownerName}`,sourceType&&`来源 ${sourceLabels[sourceType]||sourceType}`,format&&`格式 ${format}`,datePreset&&datePresetLabels[datePreset]].filter(Boolean).join(' · ');
  return <div className="eln-prototype-page pm-unified-list-page">
   <div className="page-heading">
    <div>
     <h1>实验记录本</h1>
     <p>实验原始记录、项目关联与审核状态。</p>
    </div>
    <div className="pm-page-actions">
     <span className="eln-bulk-actions" data-has-selection={selected.length>0}><span className="pm-selected">已选 {selected.length} 项</span>{selected.length>0&&<Button type="link" size="small" onClick={clearSelection}>清除已选</Button>}
     {can('copy')&&<Button disabled={!selected.length} loading={copying} icon={<CopyOutlined/>} onClick={()=>void copySelected()}>复制</Button>}{can('update')&&<Button disabled={!selected.length} icon={<FolderOutlined/>} onClick={openMove}>移动到</Button>}{can('update')&&<Button icon={<EditOutlined/>} onClick={renameSelected}>重命名</Button>}{can('export')&&<Button disabled={!selected.length} loading={exporting} icon={<DownloadOutlined/>} onClick={exportSelected}>导出</Button>}{can('delete')&&<Button danger disabled={!selected.length} loading={deleting} icon={<DeleteOutlined/>} onClick={deleteSelected}>删除</Button>}</span>{permissions.includes('eln.upload.create')&&<Button icon={<UploadOutlined/>} onClick={()=>nav('/experiments/upload')}>文件导入</Button>}{(can('create')||permissions.includes('eln.create.create'))&&<Button type="primary" icon={<PlusOutlined/>} onClick={()=>nav('/experiments/new')}>新增实验</Button>}<Space.Compact><Tooltip title="卡片视图"><Button aria-label="卡片视图" className={view==='card'?'eln-view-btn active':'eln-view-btn'} icon={<AppstoreOutlined/>} onClick={()=>setView('card')}/></Tooltip><Tooltip title="列表视图"><Button aria-label="列表视图" className={view==='list'?'eln-view-btn active':'eln-view-btn'} icon={<UnorderedListOutlined/>} onClick={()=>setView('list')}/></Tooltip></Space.Compact>
    </div>
   </div>
   <CategoryCardGrid variant="compact" categories={categoryCards} activeId={activeCategory}
    onSelect={selectCategory}
   onCreate={canCategory('create')?()=>setCategoryOpen(true):undefined}
   onRename={canCategory('update')?(item)=>{const category=cats.find((value)=>value.id===item.id);if(category)openCategoryEdit(category)}:undefined}
   onDelete={canCategory('delete')?(item)=>{const category=cats.find((value)=>value.id===item.id);if(category)openDeleteCategory(category)}:undefined}
   countLabel="条实验" />
   <section className="pm-list-surface" aria-label="实验筛选与记录">
   <ListFilterBar className="experiment-list-filters responsive-list-filters" activeCount={activeFilterCount} summary={filterSummary} canReset={hasFilters} onReset={reset}
    search={<Input aria-label="搜索实验编号或名称" prefix={<SearchOutlined/>} placeholder="搜索实验编号 / 名称" value={keyword} allowClear onChange={e=>setKeyword(e.target.value)}/>}
    fields={[
     {key:'category',advanced:true,label:'实验分类',control:<Select aria-label="实验分类" allowClear showSearch optionFilterProp="label" placeholder="全部分类" value={categoryId} onChange={value=>selectCategory(value||'ALL')} options={[...cats.map(item=>({value:item.id,label:item.name})),{value:'UNCATEGORIZED',label:'未分类'}]}/>},
     {key:'status',label:'实验状态',control:<Select aria-label="实验状态" allowClear placeholder="全部状态" value={status} onChange={value=>{setStatus(value);setPage(1)}} options={Object.entries(statusLabels).map(([value,label])=>({value,label}))}/>},
     {key:'project',label:'所属项目',control:<Select aria-label="所属项目" allowClear showSearch optionFilterProp="label" placeholder="全部项目" value={projectId} loading={projectsLoading} popupMatchSelectWidth={false} classNames={{popup:{root:'project-relation-picker-dropdown'}}} onChange={value=>{setProjectId(value);setPage(1)}} options={projects.map(item=>({value:item.id,label:`${item.projectCode} · ${item.name}`}))}/>},
     {key:'owner',advanced:true,label:'实验人',control:<Select aria-label="实验人" allowClear showSearch filterOption={false} searchValue={ownerSearch} onSearch={setOwnerSearch} placeholder="全部实验人" value={ownerName} loading={ownerQuery.isFetching} onChange={value=>{setOwnerSearch('');setOwnerName(value);setPage(1)}} options={ownerOptions}/>},
     {key:'source',advanced:true,label:'记录来源',control:<Select aria-label="记录来源" allowClear placeholder="全部来源" value={sourceType} onChange={value=>{setSourceType(value);setPage(1)}} options={sourceType&&!sourceOptions.some(item=>item.value===sourceType)?[...sourceOptions,{value:sourceType,label:sourceLabels[sourceType]||sourceType}]:sourceOptions}/>},
     {key:'format',advanced:true,label:'文件格式',control:<Select aria-label="文件格式" allowClear placeholder="全部格式" value={format} onChange={value=>{setFormat(value);setPage(1)}} options={[{value:'EXCEL',label:'Excel'},{value:'WORD',label:'Word'}]}/>},
     {key:'date',advanced:true,label:'实验时间',control:<Select aria-label="实验时间" allowClear placeholder="全部时间" value={datePreset} onChange={value=>{setDatePreset(value);setPage(1)}} options={[{value:'7',label:'近7天'},{value:'30',label:'近30天'},{value:'YEAR',label:'本年度'}]}/>},
    ]}/>
  <ListQueryFeedback query={listQuery} />
  <div className="eln-table-wrap">
   {view==='card' ? <>
    {rows.length>0 && <div className="eln-card-grid-head"><Checkbox aria-label="全选当前页" checked={allSelected} indeterminate={indeterminate} onChange={toggleSelectAll}/><span>全选当前页</span></div>}
    <div className="eln-card-grid">{rows.map((row)=><div key={row.id} className={selected.some((key)=>String(key)===String(row.id))?'eln-card eln-card-checked':'eln-card'}>
     <div className="eln-card-head"><div className="eln-card-heading"><h4 className="eln-card-title" title={row.title}><Link to={`/experiments/${row.id}`} state={{returnTo:`/experiments/list?${searchParams.toString()}`}}>{row.title}</Link></h4><div className="eln-card-code">{row.experimentNo}{row.categoryName?` · ${row.categoryName}`:''}</div></div><Checkbox checked={selected.some((key)=>String(key)===String(row.id))} onChange={()=>toggleSelect(row)}/></div>
     <div className="eln-card-info-grid"><div className="eln-card-info-item"><span className="eln-card-info-label">负责人</span><strong className="eln-card-info-value">{row.ownerName||'未设置'}</strong></div><div className="eln-card-info-item"><span className="eln-card-info-label">实验日期</span><strong className="eln-card-info-value">{row.experimentDate||'未设置'}</strong></div><div className="eln-card-info-item"><span className="eln-card-info-label">项目 / 阶段 / 任务</span><div className="eln-card-info-value"><ProjectRelationPath projectName={row.projectName} stageName={row.stageName} taskName={row.taskName}/></div></div></div>
     <div className="eln-card-tags"><StatusTag status={row.status} label={statusLabels[row.status]} /><span className={experimentSourceTagClass(row.sourceType)}>{sourceLabel(row.sourceType,row.creationEntry)}</span></div>
     <div className="eln-card-actions"><Link to={`/experiments/${row.id}`} state={{returnTo:`/experiments/list?${searchParams.toString()}`}}>查看</Link>{can('update')&&<Button type="link" onClick={()=>void openEdit(row)}>重命名</Button>}{can('download')&&<Button type="link" loading={downloadingId===row.id} disabled={downloadingId!==undefined&&downloadingId!==row.id} onClick={()=>void downloadRow(row)}>下载</Button>}{can('delete')&&<Popconfirm title="确认删除该实验？" description="删除后记录将从列表中移除。" okText="删除" cancelText="取消" okButtonProps={{danger:true}} onConfirm={()=>deleteRow(row)}><Button type="link" danger disabled={row.status==='COMPLETED'}>删除</Button></Popconfirm>}</div>
    </div>)}</div>
    {!loading&&!listQuery.isError&&!rows.length&&<ListEmptyState filtered={hasFilters} onReset={reset} className="eln-empty" description={hasFilters ? '没有符合筛选条件的实验' : '暂无实验，新增一条实验记录'}/>}
    <div className="eln-pagination"><span>共 {total} 条实验</span><Pagination current={page} pageSize={pageSize} total={total} showSizeChanger pageSizeOptions={[10,20,30,50]} onChange={changePage}/></div>
  </> : <Table locale={{ emptyText: listQuery.isError ? null : <ListEmptyState filtered={hasFilters} onReset={reset} description={hasFilters ? '没有符合筛选条件的实验' : '暂无实验，新增一条实验记录'} /> }} className="eln-prototype-table" rowKey="id" loading={{spinning:loading,delay:200}} dataSource={rows} pagination={{current:page,pageSize,total,showSizeChanger:true,onChange:changePage,showTotal:(t,range)=>t?`${range[0]}–${range[1]} / ${t} 条实验`:'共 0 条实验'}} rowSelection={{fixed:!!screens.md,columnWidth:44,columnTitle:<Checkbox aria-label="全选当前页" checked={allSelected} indeterminate={indeterminate} onChange={toggleSelectAll}/>,selectedRowKeys:selected,preserveSelectedRowKeys:true,onChange:handleSelectionChange,getCheckboxProps:record=>({name:String(record.id),'aria-label':`选择实验 ${record.title}`})}} scroll={{x:'max-content'}} columns={[{title:'实验编号',dataIndex:'experimentNo',responsive:['md'],fixed:'left',width:124,render:v=><span className="eln-record-code">{v}</span>},{title:'实验名称',dataIndex:'title',width:220,className:'eln-experiment-name-column',render:(v,r)=><span className="eln-name-cell"><Link className="pm-name-link" to={`/experiments/${r.id}`} state={{returnTo:`/experiments/list?${searchParams.toString()}`}} title={v}>{v}</Link>{!screens.md&&<small className="eln-record-code">{r.experimentNo}</small>}</span>},{title:'实验分类',dataIndex:'categoryName',width:110,render:v=>v||'未分类'},{title:'所属项目',dataIndex:'projectName',width:160,className:'eln-project-column',render:v=><span className="eln-project-cell" title={v||undefined}>{v||<span className="eln-missing-relation">未关联项目</span>}</span>},{title:'阶段 / 任务',key:'relation',width:140,render:(_,r)=><span className="eln-name-cell"><span>{r.stageName||'—'}</span>{r.taskName&&<small>{r.taskName}</small>}</span>},{title:'实验人',dataIndex:'ownerName',width:90},{title:'实验日期',dataIndex:'experimentDate',width:118},{title:'状态',dataIndex:'status',width:95,render:s=><StatusTag status={s} label={statusLabels[s]} />},{title:'来源',dataIndex:'sourceType',width:100,render:(s,r)=><span className={experimentSourceTagClass(s)}>{sourceLabel(s,r.creationEntry)}</span>},{title:'操作',key:'action',fixed:'right',width:120,render:(_,r)=><Space size={0}>
  <Button type="link" onClick={()=>nav(`/experiments/${r.id}`,{state:{returnTo:`/experiments/list?${searchParams.toString()}`}})}>查看</Button>
  {(can('update')||can('download')||can('delete'))&&<Dropdown trigger={['click']} menu={{items:[
    ...(can('update')?[{key:'edit',label:'编辑实验',icon:<EditOutlined/>,onClick:()=>void openEdit(r)}]:[]),
    ...(can('download')?[{key:'download',label:downloadingId===r.id?'正在下载':'下载实验',icon:<DownloadOutlined/>,disabled:downloadingId!==undefined,onClick:()=>void downloadRow(r)}]:[]),
    ...(can('delete')?[{key:'delete',label:'删除实验',icon:<DeleteOutlined/>,danger:true,disabled:r.status==='COMPLETED',onClick:()=>Modal.confirm({title:'确认删除该实验？',content:'删除后记录将从列表中移除。',okText:'删除',cancelText:'取消',okButtonProps:{danger:true},onOk:()=>deleteRow(r)})}]:[]),
  ]}}><Button type="text" aria-label="更多实验操作" icon={<MoreOutlined/>}/></Dropdown>}
  </Space>}]} />}
  </div>
  </section>
  <FormModal form={categoryForm} rootClassName="eln-category-modal" width={592} title="新增实验分类" open={categoryOpen} onCancel={()=>setCategoryOpen(false)} confirmLoading={categorySaving} onOk={()=> submitCategory()} okText="保存" cancelText="取消"><Form form={categoryForm} layout="vertical"><Form.Item name="name" label="分类名称" rules={[{required:true,message:'请输入分类名称'},{max:100}]}><Input placeholder="例如：可靠性测试记录"/></Form.Item><Form.Item name="description" label="分类简介" rules={[{required:true,message:'请输入分类简介'},{max:500}]}><Input.TextArea rows={4} placeholder="简要说明该分类保存的数据范围"/></Form.Item></Form></FormModal>
  <FormModal form={categoryEditForm} rootClassName="eln-category-modal" width={592} title="编辑实验分类" open={categoryEditOpen} onCancel={()=>setCategoryEditOpen(false)} confirmLoading={categorySaving} onOk={()=> saveCategoryEdit()} okText="保存" cancelText="取消"><Form form={categoryEditForm} layout="vertical"><Form.Item name="name" label="分类名称" rules={[{required:true,message:'请输入分类名称'},{max:100}]}><Input /></Form.Item><Form.Item name="description" label="分类简介" rules={[{required:true,message:'请输入分类简介'},{max:500}]}><Input.TextArea rows={4} /></Form.Item></Form></FormModal>
  <Modal rootClassName="eln-category-modal" width={592} title={deletingCategory?`删除实验分类“${deletingCategory.name}”`:'删除实验分类'} open={Boolean(deletingCategory)} onCancel={()=>{setDeletingCategory(undefined);setReplacementCategoryId(undefined)}} confirmLoading={categorySaving} onOk={()=>void deleteCategory()} okText="删除并迁移" cancelText="取消" okButtonProps={{danger:true}}>
   <p className="eln-category-delete-tip">实验记录不会被删除。请选择迁移目标，留空则移到未分类。</p>
   <Select allowClear style={{width:'100%'}} placeholder="不迁移（移到未分类）" value={replacementCategoryId} onChange={setReplacementCategoryId} options={cats.filter(item=>item.id!==deletingCategory?.id).map(item=>({value:item.id,label:item.name}))}/>
  </Modal>
  <FormModal form={moveForm} rootClassName="eln-category-modal" width={592} title="移动实验分类" open={moveOpen} onCancel={()=>setMoveOpen(false)} confirmLoading={moveSaving} onOk={()=> saveMove()} okText="确认移动" cancelText="取消"><Form form={moveForm} layout="vertical"><Form.Item name="categoryId" label="目标实验分类" rules={[{required:true,message:'请选择目标实验分类'}]}><Select options={cats.map(item=>({value:item.id,label:item.name}))} placeholder="请选择目标实验分类" /></Form.Item></Form></FormModal>
  <FormModal form={editForm} rootClassName="eln-create-modal eln-rename-modal" width={598} title="编辑实验信息" open={editOpen} confirmLoading={editSaving||editLoading} okText="保存" cancelText="取消" onCancel={()=>setEditOpen(false)} onOk={()=> saveRelations()}>
   <Form form={editForm} layout="vertical">
    <div className="eln-rename-grid">
     <Form.Item name="experimentNo" label="实验编号" rules={[{required:true,message:'请输入实验编号'}]}><Input /></Form.Item>
     <Form.Item name="title" label="实验名称" rules={[{required:true,whitespace:true,message:'请输入实验名称'}]}><Input placeholder="请输入实验名称" /></Form.Item>
    </div>
    <div className="eln-create-grid">
     <Form.Item name="ownerName" label="实验人" rules={[{required:true,whitespace:true,message:'请输入实验人'}]}><Input placeholder="请输入实验人" /></Form.Item>
     <Form.Item name="experimentDate" label="日期" rules={[{required:true,message:'请选择日期'}]}><DatePicker format="YYYY/MM/DD" /></Form.Item>
    </div>
    <div className="eln-relation-grid"><Form.Item name="projectId" label="关联项目"><Select allowClear loading={projectsLoading} placeholder="不关联项目" popupMatchSelectWidth={false} classNames={{popup:{root:'eln-project-relation-dropdown'}}} options={projects.map(item=>({value:item.id,label:`${item.projectCode} · ${item.name}`}))} onChange={changeEditProject} /></Form.Item><Form.Item name="stageId" label="阶段"><Select allowClear disabled={!editForm.getFieldValue('projectId')} loading={editStagesLoading} placeholder="不关联阶段" options={editStages.map(item=>({value:item.id,label:item.name}))} onChange={changeEditStage} /></Form.Item><Form.Item name="taskId" label="任务"><Select allowClear disabled={!editForm.getFieldValue('stageId')} loading={editTasksLoading} placeholder="不关联任务" options={editTasks.map(item=>({value:item.id,label:item.name}))} /></Form.Item></div>
   </Form>
  </FormModal>
 </div>;
}


function csvCell(value: unknown) {
 const text = String(value ?? '');
 return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
