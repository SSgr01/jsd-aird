export function registerBusinessPicker(scope, {React, Modal, icon, useExpert, createSources}) {
  const h = React.createElement;
  const listeners = new Set();
  let open = null;
  const subscribe = listener => {listeners.add(listener); return () => listeners.delete(listener);};
  const snapshot = () => open;
  function setOpen(value) {
    open = value;
    listeners.forEach(listener => listener());
  }
  const sources = createSources((sessionId, sourceId, initialSelection, initialQuery) => {
    setOpen({sessionId, sourceId, initialSelection, initialQuery});
  });
  function shellFor(sessionId) {
    const binding = scope.sessions.binding(sessionId);
    return binding && scope.conversation.input.shellFor(binding);
  }

  function Picker({request, defaultSource, shell, onClose}) {
    const [draft] = React.useState(() => ({snapshot:shell.draftSnapshot, revision:shell.state.getSnapshot().draftRev}));
    const [active, setActive] = React.useState(request.sourceId ?? defaultSource);
    const [visited, setVisited] = React.useState(() => new Set([active]));
    const [busy, setBusy] = React.useState(false);
    const tabId = React.useId();
    function select(id) {
      if (busy) return;
      setVisited(previous => previous.has(id) ? previous : new Set([...previous, id]));
      setActive(id);
    }
    function navigate(event, index) {
      const last = sources.length - 1;
      const positions = {ArrowLeft:index === 0 ? last : index - 1, ArrowRight:index === last ? 0 : index + 1, Home:0, End:last};
      const next = positions[event.key];
      if (busy || next === undefined) return;
      event.preventDefault();
      select(sources[next].id);
      event.currentTarget.children[next]?.focus();
    }
    const selections = React.useMemo(() => new Map(sources.map(source => [
      source.id,
      source.id === request.sourceId && request.initialSelection !== undefined
        ? request.initialSelection : source.selectionFromDraft(draft.snapshot),
    ])), [draft, request]);

    return h(Modal, {
      open:true, title:'添加业务资料', closeLabel:'关闭业务资料选择', className:'jsd-spectrum-dialog',
      contentClassName:'jsd-spectrum-picker', backdropBlur:false, onClose:() => {if (!busy) onClose();},
    },
    h('div', {className:'jsd-business-picker-tabs', role:'tablist', 'aria-label':'资料类型',
      onKeyDown:event => navigate(event, sources.findIndex(source => source.id === active))},
    sources.map(source => h('button', {type:'button', key:source.id, role:'tab', id:tabId + source.id,
      'aria-selected':active === source.id, 'aria-controls':tabId + source.id + '-panel',
      tabIndex:active === source.id ? 0 : -1, disabled:busy, onClick:() => select(source.id)}, source.label))),
    sources.map(source => h('div', {key:source.id, className:'jsd-business-picker-panel',
      id:tabId + source.id + '-panel', role:'tabpanel', 'aria-labelledby':tabId + source.id, hidden:source.id !== active},
    visited.has(source.id) && h(source.Picker, {
      sessionId:request.sessionId, initialSelection:selections.get(source.id), draftRev:draft.revision,
      initialQuery:source.id === request.sourceId ? request.initialQuery : undefined,
      onBusyChange:setBusy, onClose,
    }))));
  }

  function Selector({sessionId}) {
    const request = React.useSyncExternalStore(subscribe, snapshot, snapshot);
    const {expert} = useExpert(sessionId);
    React.useEffect(() => () => {if (open?.sessionId === sessionId) setOpen(null);}, [sessionId]);
    if (request?.sessionId !== sessionId) return null;
    const shell = shellFor(sessionId);
    if (!shell) return null;
    const defaultSource = sources.find(source => source.expertId === expert?.id && source.expertId)?.id ?? sources[0].id;
    return h(Picker, {request, defaultSource, shell, onClose:() => {if (open === request) setOpen(null);}});
  }

  scope.effect(() => scope.commandUi.register({
    name:'add-business-resource',
    label:() => '添加业务资料',
    icon,
    available:({sessionId}) => shellFor(sessionId)?.state.getSnapshot().phase === 'plain',
    ui:{kind:'action', run:({sessionId}) => setOpen({sessionId})},
  }));
  scope.slots.inject('conversation.input.left', () => scope.slots.register({
    name:'conversation.input.left', id:'enterprise-business-picker', inject:sessionId => ({sessionId}),
  }, Selector));
}

const PROJECT_STATUS = {
  NOT_STARTED:'未开始', IN_PROGRESS:'进行中', PAUSED:'已暂停', COMPLETED:'已完成', CANCELLED:'已取消',
};
const PROJECT_PRIORITY = {HIGH:'高', MEDIUM:'中', LOW:'低'};
const LIBRARY_SCOPE = {INTERNAL:'内部库', EXTERNAL:'外部库'};
const PAGE_SIZE = 20;

const catalogs = [
  {
    id:'project', label:'项目', itemLabel:'项目', unit:'个', kind:'PROJECT', path:'projects',
    placeholder:'搜索项目名称或编号', filter:['status', '项目状态', '全部状态', PROJECT_STATUS],
    projectFilters:true,
    row:item => ({
      id:item.id, title:item.name,
      description:[item.projectCode, PROJECT_STATUS[item.status], item.owner].filter(Boolean).join(' · '),
      ref:{kind:'PROJECT', resource_id:item.id, version_id:String(item.version)},
    }),
  },
  {
    id:'knowledge', label:'知识库', itemLabel:'文档', unit:'篇', kind:'KB_PUBLICATION', path:'knowledge/documents',
    placeholder:'搜索知识库文档', filter:['scope', '知识库范围', '全部范围', LIBRARY_SCOPE],
    fixedFilters:{lifecycleStatus:'ACTIVE', reviewStatus:'PUBLISHED'},
    row:item => {
      const available = Boolean(item.currentPublicationId) && item.aiStatus === 'APPROVED';
      return {
        id:item.id, title:item.title,
        description:[LIBRARY_SCOPE[item.libraryScope], item.categoryName, !available && '未获 AI 授权'].filter(Boolean).join(' · '),
        ref:available ? {kind:'KB_PUBLICATION', resource_id:item.id, publication_id:item.currentPublicationId} : null,
      };
    },
  },
];

export function catalogPickerSources(scope, {React, marker, icons, replaceBusinessReferences, ResourceSelectionDialog}) {
  const h = React.createElement, {useEffect, useState} = React;
  return catalogs.map(({id, label, itemLabel, unit, kind, path, placeholder, filter, projectFilters, fixedFilters, row:toRow}) => {
    function selectionFromDraft(draft) {
      const selected = new Map();
      for (const item of draft.references || draft.occurrences || []) {
        try {
          const {ref, label} = JSON.parse(item.ref);
          if (ref?.kind === kind && !ref.only) selected.set(ref.resource_id, {ref, title:label || item.label});
        } catch { /* Other providers may use non-JSON references. */ }
      }
      return selected;
    }

    function Picker({sessionId, initialSelection, draftRev, onClose}) {
      const [selected, setSelected] = useState(initialSelection);
      const [criteria, setCriteria] = useState({});
      const [page, setPage] = useState(1), [attempt, retry] = useState(0);
      const [result, setResult] = useState({items:[], total:0});
      const [loading, setLoading] = useState(true), [listError, setListError] = useState(''), [saveError, setSaveError] = useState('');
      useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        setLoading(true); setListError('');
        const timer = setTimeout(async () => {
          const params = new URLSearchParams({page:String(page), size:String(PAGE_SIZE), ...fixedFilters});
          for (const [key, value] of Object.entries(criteria))
            if (value.trim()) params.set(key, value.trim());
          try {
            const response = await fetch('/api/v1/' + path + '?' + params, {credentials:'same-origin', signal, cache:'no-store'});
            const value = await response.json().catch(() => ({}));
            if (!response.ok || value.success === false || !value.data)
              throw new Error(value.message || '暂时无法读取' + itemLabel + '。');
            if (!signal.aborted) setResult(value.data);
          } catch (error) {
            if (!signal.aborted) setListError(error.message);
          } finally {
            if (!signal.aborted) setLoading(false);
          }
        }, 180);
        return () => {clearTimeout(timer); controller.abort();};
      }, [criteria, page, attempt]);

      const rows = listError ? [] : result.items.map(toRow);
      const additions = rows.filter(row => row.ref && !selected.has(row.id));
      const change = key => event => {
        const value = event.target.value;
        setCriteria(previous => ({...previous, [key]:value})); setPage(1);
      };
      const select = (key, name, empty, options) => h('select',
        {'aria-label':name, value:criteria[key] || '', onChange:change(key)},
        h('option', {value:''}, empty),
        Object.entries(options).map(([value, text]) => h('option', {key:value, value}, text)));
      const toggle = row => setSelected(current => {
        const next = new Map(current);
        if (next.has(row.id)) next.delete(row.id);
        else if (row.ref) next.set(row.id, row);
        return next;
      });
      function confirm() {
        const binding = scope.sessions.binding(sessionId);
        const shell = binding && scope.conversation.input.shellFor(binding);
        const current = shell?.state.getSnapshot();
        if (current?.phase !== 'plain' || current.draftRev !== draftRev) {
          setSaveError('消息草稿已变化，请重新打开后选择。');
          return;
        }
        const references = [...selected.values()].map(({ref, title}) => ({
          source:'企业资料', ref:JSON.stringify({ref, label:title}), label:title,
          appearance:'file', clipboardText:marker(title, ref),
        }));
        shell.setDraft(replaceBusinessReferences(shell.draftSnapshot, kind, references));
        onClose();
        shell.focus();
      }
      return h(ResourceSelectionDialog, {
        React, icons,
        search:{placeholder, 'aria-label':placeholder, value:criteria.keyword || '', onChange:change('keyword')},
        filter:select(...filter),
        advancedFilters:projectFilters ? [
          {label:'优先级', control:select('priority', '项目优先级', '全部优先级', PROJECT_PRIORITY)},
          {label:'负责人', control:h('input', {type:'search', value:criteria.owner || '', onChange:change('owner')})},
        ] : [],
        filterCount:Object.entries(criteria).filter(([key, value]) => key !== 'keyword' && value.trim()).length,
        canReset:Object.values(criteria).some(value => value.trim()),
        onReset:() => {setCriteria({}); setPage(1);},
        listLabel:'可选' + itemLabel, loading, loadingLabel:'正在读取' + itemLabel + '…',
        emptyLabel:listError ? null : '没有符合条件的' + itemLabel + '。',
        rows:rows.map(row => ({
          id:row.id, title:row.title, description:row.description, checked:selected.has(row.id),
          disabled:!row.ref && !selected.has(row.id), onToggle:() => toggle(row),
        })),
        totalLabel:loading || listError ? '' : result.total + ' ' + unit + itemLabel,
        page, setPage, hasNextPage:!listError && page * PAGE_SIZE < result.total,
        pageSelection:{
          total:rows.filter(row => row.ref || selected.has(row.id)).length,
          canAdd:additions.length > 0,
          add:() => setSelected(current => new Map([...current, ...additions.map(row => [row.id, row])])),
          clear:() => setSelected(current => {
            const next = new Map(current);
            for (const row of rows) next.delete(row.id);
            return next;
          }),
        },
        selectionCount:'已选 ' + selected.size + ' ' + unit + itemLabel,
        error:saveError || listError, onRetry:listError && (() => retry(value => value + 1)),
        confirmLabel:'确认' + itemLabel, confirmDisabled:!initialSelection.size && !selected.size, onConfirm:confirm, onClose,
      });
    }
    return {id, label, Picker, selectionFromDraft};
  });
}
