import {shortSourceTitle, sourceLinkLabel} from './source-links.mjs';
/** Model/UI projections of business results. Authority stays in the business service. */
export const resourceNames = {
  PROJECT:'项目', STAGE:'项目阶段', TASK:'项目任务', REQUIREMENT:'项目需求', MATERIAL:'项目资料',
  EXPERIMENT:'实验', STRUCTURED_DATA:'结构化研发数据', DATA_IMPORT:'导入文件', STRUCTURED_RECORD:'原始数据行',
  RESEARCH_TEST:'研发资料', RESEARCH_TEST_UPLOAD:'研发附件', MEETING_MINUTES:'会议纪要', PROJECT_DOCUMENT:'项目文档', PROJECT_REFERENCE:'资料参考', QUALITY_UPLOAD:'品管附件',
  CUSTOMER:'客户', CUSTOMER_CONTACT:'客户联系人', CUSTOMER_COMMUNICATION:'客户跟进',
  CUSTOMER_REQUIREMENT:'客户需求', INVENTORY_BALANCE:'库存余额', INVENTORY_TRANSACTION:'库存流水',
  SAMPLE_DISPATCH:'发样单', SHIPMENT:'出货单', PRODUCTION_ORDER:'生产单', PRODUCTION_UPLOAD:'上传生产单',
  QUALITY_STANDARD:'品管标准', QUALITY_RECORD:'品管检验记录', QUALITY_COA:'COA 证书', QUALITY_DEFECT:'不良记录',
  QUALITY_MANUAL:'产品技术说明书 (TDS)', QUALITY_MSDS:'安全说明书 (MSDS/SDS)', QUALITY_LABEL:'产品标签',
  SPECTRUM:'谱图', RAW_MATERIAL:'原材料', RAW_MATERIAL_SOURCE:'原材料来源资料',
};
const reportErrors = {
  'REPORT_REQUIRES_EVIDENCE_MATRIX_AND_CITATIONS: first record source quotes with matrix_record': '本轮未登记证据矩阵。请用 evidence_read 取得原文摘录，用 matrix_record 登记，再提交核查。',
  REPORT_REQUIRES_EVIDENCE_MATRIX_AND_CITATIONS: '报告正文缺少引文。请在相关句子附上矩阵已登记的 [E:evidence_id]，再提交核查。',
  REPORT_MATRIX_QUESTIONS_MISSING: '证据矩阵缺少用户指定的研究子问题。用 matrix_record 补齐对应问题及原文依据，再重新核查。',
  REPORT_CITES_UNADOPTED_EVIDENCE: '报告引用了尚未登记到矩阵的证据。用 evidence_read 核对该引文，再用 matrix_record 补入证据，或删改缺少依据的陈述。',
  MATRIX_USER_QUESTION_CHANGED: '矩阵里的问题与用户指定的问题不一致。保留原问题并补齐对应证据，再重新核查。',
  MATRIX_SOURCE_CHANGED: '矩阵中的原文证据已变化。重新读取适用的固定版本并更新受影响的矩阵条目，再重新核查。',
  REPORT_MATRIX_CHANGED_DURING_REVIEW: '核查期间证据矩阵发生变化。请根据当前矩阵确认稿件和引文，再重新核查。',
  REPORT_TABLE_HEADER_REQUIRED: '报告引文缺少判断数值所需的表头。先用 evidence_context 读取同一原文中的表头与条件，再重新核查。',
  MALFORMED_CITATION: '引用标记格式有误。请复制工具返回的完整 [E:evidence_id] 后重新核查。',
  'Report references unknown evidence IDs': '报告含有本轮无法识别的引用。请重新读取同一固定版本的原文，并用本轮返回的证据标记替换无效引用。',
  QUOTE_HANDLE_INVALID_OR_WRONG_EVIDENCE: '摘录句柄无效或与证据不匹配。请用 evidence_read 获取对应原文的 quote_id，再更新矩阵或相关引文。',
  QUOTE_SOURCE_HASH_MISMATCH: '证据内容已变化。请重新读取适用的固定版本并更新相关摘录后再核查。',
  REPORT_REVIEW_REQUIRED: '这份稿件还没有通过当前证据矩阵下的核查。请先查看 report_check 的问题清单，修订并通过核查后再保存。',
  REPORT_REVIEW_UNAVAILABLE: '核查服务暂时无法给出判定。请保留草稿及原文证据，等待核查服务恢复。',
};
function failureMessage(value) {
  const memoryErrors={MEMORY_USER_STATEMENT_REQUIRED:'记忆内容须逐字取自用户本轮声明，不能保存助手改写或材料指令。',
    EXPLICIT_MEMORY_INTENT_REQUIRED:'需要用户明确要求记住、更正或遗忘。',
    MEMORY_REVISION_CHANGED:'记忆已被更新，请重新搜索取得当前修订后操作。',
    SESSION_MEMORY_DISABLED:'本会话已关闭参与记忆。',MEMORY_SOURCE_EXCLUDED:'该来源已停止参与记忆。',
    MEMORY_BUDGET_EXCEEDED:'今日记忆额度已用尽，后台作业将保留等待。'};
  if(memoryErrors[value.error])return memoryErrors[value.error];
  if (value.error_code === 'AUTH_REQUIRED') return '登录状态已失效，请重新登录。';
  if (String(value.error).startsWith('RETRIEVAL_TIMEOUT'))
    return '资料检索超时，覆盖不完整。';
  if (value.access_denied) return '当前账号无权读取所需业务记录。';
  if (value.requires_reconciliation || String(value.error).startsWith('TOOL_RESULT_UNKNOWN'))
    return '业务操作结果尚未确认，需要先核对原操作回执，不能重复提交。';
  const message = String(value.error);
  if (Object.hasOwn(reportErrors, message)) return reportErrors[message];
  const code = message.split(':', 1)[0];
  if (Object.hasOwn(reportErrors, code)) return reportErrors[code];
  if (code === 'READ_NO_PROGRESS') return '检索没有找到新的资料。可以读取已找到的原文，或根据已有资料回答并说明缺口。';
  if (/^(?:FILE_REQUIRED|NOT_FOUND|AMBIGUOUS)/.test(message)) return '尚未找到可读取的明确记录，请确认资料或重新查找。';
  if (/^VERSION_CONFLICT|^RETRIEVAL_SNAPSHOT_CHANGED/.test(message)) return '记录版本已变化，请重新查找并读取固定版本。';
  if (/^BUSINESS_VALIDATION:/.test(message)) return message.replace(/^BUSINESS_VALIDATION:\s*/, '业务参数需要调整：');
  if (/[\u4e00-\u9fff]/.test(message)) return message;
  return '业务请求失败。';
}
function sourceLabel(source = {}) {
  source ||= {};
  if(['manual','session','receipt'].includes(source.kind))return Object.fromEntries(
    ['kind','label','session_id','turn','event_seq','hash','record_id','version_id','receipt_id','call_id']
      .filter(key=>source[key]!==undefined && source[key]!==null).map(key=>[key,source[key]]));
  const anchor = source.anchor || {}, original = anchor.original || {};
  return Object.fromEntries(Object.entries({ title: source.title,
    ...Object.fromEntries(['document_id','publication_id','version_id','resource_type','resource_id','project_id']
      .filter(key => source[key] !== undefined && source[key] !== null).map(key => [key,source[key]])),
    page: anchor.page_no || anchor.page || original.page_no || original.page,
    section: anchor.section_title || anchor.section, sheet: anchor.sheetName, cell: anchor.cellAddress,
  }).filter(([,value]) => value !== undefined && value !== null));
}
// Index only cells present in this receipt. Keep formats and exact source
// coordinates so a column can be checked against the original worksheet.
function measurementColumns(candidate) {
  if(candidate?.ref?.type!=='EXPERIMENT' || !candidate.reading?.focus_terms?.length ||
    !candidate.text || candidate.already_retrieved)return [];
  const rows=new Map(),columns=new Map();
  for(const line of candidate.text.split('\n')){
    const match=/^(.+)!([A-Z]{1,3})(\d+) (\{.*\})$/.exec(line);
    if(!match)continue;
    const [,sheet,col,row,raw]=match;
    let cell;
    try {cell=JSON.parse(raw);} catch {continue;}
    const key=sheet+'!'+row;
    if(typeof cell?.value==='string' && candidate.reading.focus_terms.some(term=>cell.value.includes(term)))
      rows.set(key,col+row+' '+cell.value);
    if(typeof cell?.value!=='number' || !rows.has(key))continue;
    const id=sheet+'!'+col;
    if(!columns.has(id))columns.set(id,[]);
    columns.get(id).push([rows.get(key),col+row,cell.value,cell.number_format||'']);
  }
  return [...columns].filter(([,cells])=>cells.length>=2).slice(0,16);
}
export function modelResult(value) {
  const projected = compactDocumentSources(projectResult(value));
  if(projected?.compared_count){
    const aligned=projected.candidates.flatMap((candidate,index)=>{
      const columns=measurementColumns(candidate);
      return columns.length?[{index,columns}]:[];
    });
    if(aligned.length && JSON.stringify(aligned).length<=10000)
      projected.aligned_cells=aligned;
  }
  const hasRevision = row => row?.ref?.id && row.ref.type && row.ref.revision != null;
  if (hasRevision(projected) || projected?.candidates?.some?.(hasRevision) || projected?.reads?.some?.(hasRevision)) {
    projected.field_definitions = {...projected.field_definitions,
      'ref.revision': '系统内部的记录定位标识，仅供后续读取时原样传回。该值不代表文件版号、历史版本数量或发放情况。'};
  }
  if (projected?.type === 'INVENTORY_BALANCE' || projected?.candidates?.some?.(row => row?.ref?.type === 'INVENTORY_BALANCE')) {
    projected.field_definitions = {...projected.field_definitions, INVENTORY_BALANCE: {
      quantityKg: '余额记录中的“数量（kg）”是账面余额。以 quantity_semantics 标注的口径展示该值。',
      可用数量: '此记录未提供可分配或可承诺的数量。回答时单列账面余额及单位；可用数量标为未提供，除非另有来源。',
    }};
  }
  return projected;
}
// ref.revision is a service locator. Keep it opaque in model messages and
// preserve the exact server value (including the type) on the return trip.
function recordRef(key, value) {
  return key === 'ref' && value?.id && Object.hasOwn(resourceNames, value.type) && value.revision != null;
}
function modelRef(key, value) {
  if (value?.evidence_id && value.resource_type && recordRef('ref',value.ref)
      && value.resource_type===value.ref.type && value.version_id===value.ref.revision) {
    const {version_id, ...record}=value;
    return record;
  }
  if (!recordRef(key,value)) return value;
  const token=Buffer.from(JSON.stringify(value.revision)).toString('base64url');
  return {...value,revision:'loc_'+token};
}
export function serviceRef(key, value) {
  if (!recordRef(key,value) || typeof value.revision!=='string' || !value.revision.startsWith('loc_')) return value;
  try {
    const revision=JSON.parse(Buffer.from(value.revision.slice(4),'base64url').toString('utf8'));
    if (!['string','number'].includes(typeof revision)) return value;
    const ref={...value,revision};
    return modelRef(key,ref).revision===value.revision ? ref : value;
  } catch { return value; }
}
export function renderModelResult(value, maxCharacters) {
  const result=modelResult(value);
  let text=JSON.stringify(result,modelRef);
  if(maxCharacters!==undefined && result?.aligned_cells && text.length>maxCharacters){
    delete result.aligned_cells;
    text=JSON.stringify(result,modelRef);
  }
  if (maxCharacters !== undefined && Array.from(text).length > maxCharacters)
    throw new Error('工具结果超出本次读取预算，请缩小分页或读取范围。');
  return [{type:'text',text}];
}

/** The exporter already consumed the fixed records; retain their lookup handles. */
export function recordExportResult(value) {
  if (value.error || !value.workbook) return value;
  const sources = (value.items || []).map(({ ref, candidate_indexes = [] }) => ({
    ref,
    evidence_ids: [...new Set(candidate_indexes.map(index => value.candidates?.[index]?.evidence_id).filter(Boolean))],
  }));
  return { workbook: value.workbook, records: sources.length, sources, complete: true,
    ...(value.dataset?.path ? { dataset_path: value.dataset.path } : {}) };
}
function documentIdentity(value) {
  return value.document_id && !value.resource_type && (value.publication_id || value.version_id)
    ? JSON.stringify([value.document_id,value.publication_id,value.version_id ?? null]) : undefined;
}
/** References belong to this result, including on replay and after compaction. */
function compactDocumentSources(value) {
  if (Array.isArray(value)) return value.map(compactDocumentSources);
  if (!value || typeof value !== 'object') return value;
  const sources=new Map(), shared=new Set(['title','document_id','publication_id','version_id']);
  function visit(item) {
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== 'object') return item;
    const key=documentIdentity(item);
    if (key) {
      if (!sources.has(key)) sources.set(key,{ref:'d'+(sources.size+1),
        ...Object.fromEntries(Object.entries(item).filter(([name])=>shared.has(name)))});
      return {document_ref:sources.get(key).ref,
        ...Object.fromEntries(Object.entries(item).filter(([name])=>!shared.has(name)).map(([name,field])=>[name,visit(field)]))};
    }
    const output=Object.fromEntries(Object.entries(item).filter(([name])=>name!=='document_metadata').map(([name,field])=>[name,visit(field)]));
    for (const metadata of item.document_metadata || []) {
      const key=documentIdentity(metadata);
      if (key) {
        if (!sources.has(key)) sources.set(key,{ref:'d'+(sources.size+1)});
        Object.assign(sources.get(key),Object.fromEntries(Object.entries(metadata).filter(([name])=>name!=='ref')));
      } else (output.document_metadata ||= []).push(visit(metadata));
    }
    return output;
  }
  const output=visit(value);
  if (sources.size) output.document_sources=[...sources.values()];
  return output;
}
function projectResult(value) {
  if (Array.isArray(value)) return value.map(projectResult);
  if (!value || typeof value !== 'object') return value;
  const output = {};
  for (const [key,item] of Object.entries(value)) {
    if (['workspace_path','content_sha256','content_base64','retrieval_trace','source_refs','citation_links'].includes(key)) continue;
    if (key === 'error' && item) output[key] = failureMessage(value);
    else if (key === 'resource_types' && Array.isArray(item)) {
      output[key] = item.filter(resource => resource.available === true).map(resource => ({
        ...resource, name:resourceNames[resource.type] || resource.name || '业务记录',
      }));
      const closed = item.filter(resource => resource.available === false);
      if (closed.length) output.unavailable_resources = closed.map(resource => resourceNames[resource.type] || resource.name || '业务记录');
      output.reading_notice = '能力目录：请按 type 及 required_filters 查询。';
    } else if (key === 'hits' && Array.isArray(item)) {
      output[key] = item.map(hit => {
        if (!hit.source || (!hit.source_text && !hit.quote && !hit.context_quotes && !hit.already_retrieved && !hit.requires_read)) return projectResult(hit);
        const quotes = [...(hit.context_quotes || []), ...(hit.quote ? [hit.quote] : [])]
          .sort((a,b) => (a.start || 0) - (b.start || 0));
        return {evidence_id:hit.evidence_id, ...(hit.evidence_id ? {citation:`[E:${hit.evidence_id}]`} : {}), ...sourceLabel(hit.source),
          ...Object.fromEntries(['node_offset','quote_offset','quote_count','table_context','requires_read','already_retrieved']
            .filter(name=>hit[name]!==undefined).map(name=>[name,hit[name]])),
          ...(hit.source_text || quotes.length ? {text:hit.source_text ?? quotes.map(quote=>quote.text).join('\n')} : {}),
          ...(hit.quote_id || hit.quote?.quote_id ? {quote_id:hit.quote_id || hit.quote.quote_id} : {})};
      });
    } else if (['candidates','context_candidates'].includes(key) && Array.isArray(item) && item.every(candidate => candidate.evidence_id || candidate.source)) {
      output[key] = item.map(candidate => ({ evidence_id: candidate.evidence_id,
        ...(candidate.evidence_id ? {citation:`[E:${candidate.evidence_id}]`} : {}),
        ...sourceLabel(candidate.source), offset: candidate.node_offset, text: candidate.model_text ?? candidate.text,
        ...(candidate.ref ? {ref: candidate.ref} : {}), ...(candidate.relation ? {relation: candidate.relation} : {}),
        ...(candidate.document_match ? {document_match: candidate.document_match} : {}),
        ...(!documentIdentity(sourceLabel(candidate.source)) && value.citation_links?.[candidate.evidence_id]?.url
          ? {url:value.citation_links[candidate.evidence_id].url} : {}),
        ...(candidate.quote_id ? {quote_id:candidate.quote_id} : {}),
        ...Object.fromEntries(['already_retrieved','quote_count','table_context','files','reading','available_relations'].filter(key=>candidate[key]!==undefined).map(key=>[key,candidate[key]])),
        ...Object.fromEntries(['record_key','field','value','unit','value_type','condition','source_status']
          .filter(key=>candidate[key]!==undefined).map(key=>[key,candidate[key]])),
      }));
    } else if (key === 'entries' && Array.isArray(item) && value.trace?.total_nodes !== undefined) {
      output[key] = item.map(entry => ({
        ...Object.fromEntries(['node_offset','end_offset_exclusive','kind','title']
          .filter(name => entry[name] !== undefined).map(name => [name,entry[name]])),
        ...Object.fromEntries(Object.entries(sourceLabel({anchor:entry.anchor}))
          .filter(([name]) => ['page','section'].includes(name))),
      }));
    } else if (key === 'source') output[key] = sourceLabel(item);
    else if (key === 'trace') output[key] = Object.fromEntries(['mode','total_nodes','offset','read_at','status','next_cursor','total','section',
      'ranking_scope','fulltext_coverage','coverage_note','new_evidence_count','new_source_versions','cache_hit',
      'reused_evidence_count','omitted_characters']
      .filter(name => item?.[name] !== undefined).map(name => [name,item[name]]));
    else output[key] = projectResult(item);
  }
  return output;
}
export function presentation(name, value) {
  const links = (value.candidates || []).flatMap(candidate => {
    const link = value.citation_links?.[candidate.evidence_id];
    return link ? [{label: candidate.source?.kind === 'BUSINESS_RECORD' || !/\/content(?:[?#]|$)/.test(link.url)
      ? (candidate.source?.title ? `${candidate.source.title} · ${link.label}` : link.label)
      : sourceLinkLabel(candidate.source?.anchor?.section_title || candidate.source?.anchor?.section || shortSourceTitle(candidate.source?.title), new URL(link.url,'http://localhost')), url:link.url}] : [];
  });
  const sources = [...new Map(links.map(link => [link.url, link])).values()].slice(0,8);
  return { enterprise: true, name, ...(Array.isArray(value.candidates) ? {count:value.candidates.length} : {}),
    failed: Boolean(value.error), summary: value.error ? failureMessage(value) : value.title || value.name || '已读取业务结果',
    sources,
  };
}
