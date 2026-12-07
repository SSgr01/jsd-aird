const PAGE_SIZE = 20;
const SELECTION_LIMIT = 8;
const EXPERIMENT_STATUS = {
  DRAFT:'草稿', PENDING:'待开始', IN_PROGRESS:'进行中', PENDING_REVIEW:'待审核',
  APPROVED:'审核通过，待发布', RETURNED:'已退回', COMPLETED:'已发布', VOIDED:'已作废',
};
const EXPERIMENT_SOURCE = {
  PROJECT:'项目同步', TEMPLATE:'模板新增', MANUAL:'手工录入', EXCEL_IMPORT:'Excel 导入', OCR_IMPORT:'OCR 导入',
};

function experimentReferences(draft) {
  const selected = new Map();
  for (const item of draft.references || draft.occurrences || []) {
    try {
      const {ref, label, experiment} = JSON.parse(item.ref);
      if (ref?.kind === 'EXPERIMENT') selected.set(ref.resource_id, {id:ref.resource_id, title:label, ...experiment, ref});
    } catch { /* Other reference providers can use non-JSON references. */ }
  }
  return selected;
}

async function readExperimentData(path, signal) {
  const response = await fetch('/api/v1/' + path, {credentials:'same-origin', signal, cache:'no-store'});
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success === false || !result.data) {
    throw new Error(result.message || '无法读取实验，请检查权限后重试。');
  }
  return result.data;
}

export function experimentPickerSource(scope, {React, marker, icons, replaceBusinessReferences, ResourceSelectionDialog}) {
  const h = React.createElement, {useEffect, useState} = React;
  function Picker({sessionId, initialSelection, draftRev, onBusyChange, onClose}) {
    const [selected, setSelected] = useState(initialSelection);
    const [criteria, setCriteria] = useState({});
    const [categories, setCategories] = useState([]), [projects, setProjects] = useState([]);
    const [owners, setOwners] = useState([]);
    const [optionsError, setOptionsError] = useState('');
    const [page, setPage] = useState(1), [attempt, retry] = useState(0);
    const [result, setResult] = useState({items:[], total:0});
    const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
    const [listError, setListError] = useState(''), [saveError, setSaveError] = useState('');
    const [selectionNotice, setSelectionNotice] = useState('');
    const ownerOptionsId = React.useId();
    const ownerName = criteria.ownerName || '';
    const {dateFrom = '', dateTo = ''} = criteria;
    const invalidDateRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);
    useEffect(() => {
      const controller = new AbortController();
      const {signal} = controller;
      setOptionsError('');
      Promise.allSettled([
        readExperimentData('experiment-categories', signal),
        readExperimentData('projects?page=1&size=200', signal),
      ]).then(([categoryResult, projectResult]) => {
        if (signal.aborted) return;
        if (categoryResult.status === 'fulfilled') setCategories(categoryResult.value);
        if (projectResult.status === 'fulfilled') setProjects(projectResult.value.items || []);
        if ([categoryResult, projectResult].some(result => result.status === 'rejected'))
          setOptionsError('部分实验筛选选项加载失败。');
      });
      return () => controller.abort();
    }, [attempt]);
    useEffect(() => {
      const controller = new AbortController();
      const timer = setTimeout(async () => {
        try {
          const names = await readExperimentData('experiments/owner-names?' + new URLSearchParams({keyword:ownerName.trim()}),
            controller.signal);
          if (!controller.signal.aborted) setOwners(names);
        } catch {
          if (!controller.signal.aborted) setOwners([]);
        }
      }, 180);
      return () => {clearTimeout(timer); controller.abort();};
    }, [ownerName, attempt]);
    useEffect(() => {
      if (invalidDateRange) {
        setLoading(false);
        setListError('');
        return;
      }
      const controller = new AbortController();
      setLoading(true); setListError('');
      const timer = setTimeout(async () => {
        const params = new URLSearchParams({page:String(page), size:String(PAGE_SIZE)});
        const {categoryId, ...fields} = criteria;
        if (categoryId === 'UNCATEGORIZED') params.set('uncategorized', 'true');
        else if (categoryId) params.set('categoryId', categoryId);
        for (const [key, value] of Object.entries(fields))
          if (value.trim()) params.set(key, value.trim());
        try {
          const data = await readExperimentData('experiments?' + params, controller.signal);
          if (!controller.signal.aborted) setResult(data);
        } catch (error) {
          if (!controller.signal.aborted) setListError(error.message);
        } finally {
          if (!controller.signal.aborted) setLoading(false);
        }
      }, 180);
      return () => {clearTimeout(timer); controller.abort();};
    }, [criteria, invalidDateRange, page, attempt]);

    const toggle = row => {
      setSaveError(''); setSelectionNotice('');
      setSelected(current => {
        const next = new Map(current);
        if (next.has(row.id)) next.delete(row.id);
        else if (next.size < SELECTION_LIMIT) next.set(row.id, row);
        return next;
      });
    };
    async function confirm() {
      setBusy(true); onBusyChange(true); setSaveError('');
      let retained;
      try {
        retained = scope.sessions.retain(sessionId, {source:'experiment-selection'});
        const binding = await retained.ready;
        if (!binding) throw new Error('会话已关闭，请重新打开后添加实验。');
        const shell = scope.conversation.input.shellFor(binding);
        const refs = await Promise.all([...selected.values()].map(async row => {
          const ref = row.ref ?? await readExperimentData('experiments/' + row.id + '/analysis-reference?revision=' + row.revision);
          const label = row.experimentNo ? row.experimentNo + ' · ' + row.title : row.title;
          const experiment = {title:row.title, experimentNo:row.experimentNo, ownerName:row.ownerName,
            projectName:row.projectName, experimentDate:row.experimentDate, versionNo:row.versionNo};
          return {source:'企业资料', ref:JSON.stringify({ref, label, experiment}), label,
            appearance:'file', clipboardText:marker(label, ref)};
        }));
        const current = shell.state.getSnapshot();
        if (scope.sessions.binding(sessionId) !== binding || current.phase !== 'plain' || current.draftRev !== draftRev)
          throw new Error('问题已变化，请重新打开实验选择后确认。');
        shell.setDraft(replaceBusinessReferences(shell.draftSnapshot, 'EXPERIMENT', refs));
        onClose();
        shell.focus();
      } catch (error) {setSaveError(error.message);}
      finally {retained?.release(); setBusy(false); onBusyChange(false);}
    }
    const change = key => event => {
      const value = event.target.value;
      setCriteria(previous => ({...previous, [key]:value}));
      setPage(1);
    };
    const select = (key, label, placeholder, options) => h('select',
      {'aria-label':label, value:criteria[key] || '', disabled:busy, onChange:change(key)},
      h('option', {value:''}, placeholder),
      options.map(([value, text]) => h('option', {key:value, value}, text)));
    const filterCount = ['categoryId', 'projectId', 'ownerName', 'sourceType', 'format', 'status']
      .filter(key => criteria[key]?.trim()).length + Number(Boolean(dateFrom || dateTo));
    const dateInput = (key, label, value, limit) => h('label', {key}, h('span', null, label),
      h('input', {type:'date', value, ...limit, disabled:busy, 'aria-invalid':invalidDateRange, onChange:change(key)}));
    const hideRows = Boolean(listError || invalidDateRange);
    const pageRows = hideRows ? [] : result.items;
    const unselected = pageRows.filter(row => !selected.has(row.id));
    const additions = unselected.slice(0, Math.max(0, SELECTION_LIMIT - selected.size));
    const pageSelection = {
      canAdd:additions.length > 0,
      add:() => {
        setSaveError('');
        setSelectionNotice(additions.length < unselected.length ? '已达到 8 条实验上限。' : '');
        setSelected(new Map([...selected, ...additions.map(row => [row.id, row])]));
      },
      clear:() => {
        setSaveError(''); setSelectionNotice('');
        const next = new Map(selected);
        for (const row of pageRows) next.delete(row.id);
        setSelected(next);
      },
    };
    return h(ResourceSelectionDialog, {
      React, icons,
      search:{placeholder:'搜索实验名称或编号', 'aria-label':'搜索实验名称或编号',
        value:criteria.keyword || '', onChange:change('keyword')},
      filter:select('status', '实验状态', '全部状态', Object.entries(EXPERIMENT_STATUS)),
      advancedFilters:[
        {label:'实验分类', control:select('categoryId', '实验分类', '全部分类', [
          ...categories.map(item => [item.id, item.name]), ['UNCATEGORIZED', '未分类'],
        ])},
        {label:'所属项目', control:select('projectId', '所属项目', '全部项目',
          projects.map(item => [item.id, [item.projectCode, item.name].filter(Boolean).join(' · ')]))},
        {label:'实验人', control:h(React.Fragment, null,
          h('input', {type:'search', placeholder:'全部实验人', value:ownerName, list:ownerOptionsId,
            disabled:busy, onChange:change('ownerName')}),
          h('datalist', {id:ownerOptionsId}, owners.map(name => h('option', {key:name, value:name}))))},
        {label:'记录来源', control:select('sourceType', '记录来源', '全部来源', Object.entries(EXPERIMENT_SOURCE))},
        {label:'文件格式', control:select('format', '文件格式', '全部格式', [['EXCEL', 'Excel'], ['WORD', 'Word']])},
        {label:'实验日期', group:true, control:[
          dateInput('dateFrom', '开始日期', dateFrom, {max:dateTo || undefined}),
          dateInput('dateTo', '结束日期', dateTo, {min:dateFrom || undefined}),
        ]},
      ],
      filterCount, canReset:Boolean(filterCount || criteria.keyword?.trim()), onReset:() => {setCriteria({}); setPage(1);},
      listLabel:'可选实验', loading, loadingLabel:'正在读取实验…',
      emptyLabel:invalidDateRange ? null : listError ? '暂时无法显示实验。' : '没有符合条件的实验。',
      rows:pageRows.map(row => ({
        id:row.id, title:row.title, checked:selected.has(row.id),
        description:[row.projectName, row.ownerName, row.experimentDate, 'V' + row.versionNo, row.experimentNo].filter(Boolean).join(' · '),
        disabled:!selected.has(row.id) && selected.size >= SELECTION_LIMIT, onToggle:() => toggle(row),
      })),
      totalLabel:loading || hideRows ? '' : result.total + ' 条实验',
      pageSelection, page, setPage, hasNextPage:!hideRows && page * PAGE_SIZE < result.total,
      selectionCount:'已选 ' + selected.size + ' / ' + SELECTION_LIMIT + ' 条实验', selectionNotice, busy,
      error:invalidDateRange ? '开始日期不能晚于结束日期。' : listError || saveError || optionsError,
      onRetry:!invalidDateRange && (listError || (!saveError && optionsError)) ? () => retry(value => value + 1) : undefined,
      confirmLabel:busy ? '正在确认…' : '确认实验',
      confirmDisabled:!initialSelection.size && !selected.size, onConfirm:() => void confirm(), onClose,
    });
  }

  return {id:'experiment', label:'实验', Picker, selectionFromDraft:experimentReferences};
}
