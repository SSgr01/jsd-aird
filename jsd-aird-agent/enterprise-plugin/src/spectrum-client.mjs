import {sha256Hex} from './browser-crypto.mjs';

/** Recover selections from the live semantic draft, including after session navigation. */
export function spectrumDraftSelection(draft, attachments = []) {
  const selected = new Map(), owned = new Set();
  for (const occurrence of draft.references || draft.occurrences || []) {
    let value;
    try {value = JSON.parse(occurrence.ref);} catch {continue;}
    const ref = value?.ref;
    if (ref?.kind !== 'SPECTRUM' || typeof ref.resource_id !== 'string' || !Array.isArray(ref.pages)) continue;
    let item = selected.get(ref.resource_id);
    if (!item) {item = {id:ref.resource_id, versionId:ref.version_id, pages:[], files:{}}; selected.set(item.id, item);}
    for (const page of ref.pages) if (!item.pages.includes(page)) item.pages.push(page);
    for (const attachment of attachments) {
      const declared = Array.isArray(value.spectrumFiles) && value.spectrumFiles.find(file => file?.id === attachment.id && ref.pages.includes(file.page));
      // References created before ownership metadata used this exact generated suffix.
      const page = declared?.page ?? ref.pages.find(page => attachment.file?.name?.endsWith('-' + ref.resource_id.slice(0,8) + '-第' + page + '页.png'));
      if (page !== undefined) {item.files[page] = attachment.id; owned.add(attachment.id);}
    }
  }
  return {selection:[...selected.values()], attachmentIds:[...owned]};
}

/** Keep model images attached, but present their source once through the reference. */
export function spectrumAttachmentPresentation(draft, attachments) {
  const owned = new Set(spectrumDraftSelection(draft, attachments).attachmentIds);
  return {owned, visible:attachments.filter(item => !owned.has(item.id))};
}

/** Wrap the native attachment seat without changing uploads, drag/drop or submission. */
export function registerSpectrumAttachments(scope, {React}) {
  if (!scope.slots.entries || !scope.slots.subscribe) return;
  const id = 'enterprise-spectrum-attachments';
  scope.slots.inject('conversation.input.attachments', () => {
    let current, dispose;
    function sync() {
      const entry = scope.slots.entries('conversation.input.attachments').find(item => item.options.id !== id);
      if (entry === current) return;
      current = entry;
      dispose?.(); dispose = undefined;
      if (!entry) return;
      function Attachments(props) {
        const binding = scope.sessions.binding(props.spectrumSessionId);
        const shell = binding && scope.conversation.input.shellFor(binding);
        const snapshot = React.useSyncExternalStore(
          listener => shell ? shell.state.subscribe(listener) : () => {},
          () => shell ? shell.state.getSnapshot() : null);
        const {owned, visible} = spectrumAttachmentPresentation(shell?.draftSnapshot || {}, props.attachments);
        const previous = React.useRef(new Set());
        React.useEffect(() => {
          if (snapshot?.phase !== 'plain') return;
          const live = new Set(props.attachments.map(item => item.id));
          for (const attachmentId of previous.current) {
            if (!owned.has(attachmentId) && live.has(attachmentId)) {
              shell.removeAttachment(attachmentId);
              scope.conversation.releaseDraftAttachment(attachmentId);
            }
          }
          previous.current = owned;
        }, [snapshot, props.attachments, shell]);
        return React.createElement(entry.component, {...props, attachments:visible});
      }
      dispose = scope.slots.register({name:'conversation.input.attachments', id, priority:-1000,
        store:entry.store, locale:entry.locale,
        inject:sessionId => ({...(entry.inject?.(sessionId) || {}), spectrumSessionId:sessionId})}, Attachments);
    }
    const unsubscribe = scope.slots.subscribe('conversation.input.attachments', sync);
    sync();
    return () => {unsubscribe(); dispose?.();};
  });
}

export function replaceSpectrumReferences(draft, references) {
  return replaceBusinessReferences(draft, 'SPECTRUM', references);
}

/** Replace references of one kind and preserve the other semantic draft offsets. */
export function replaceBusinessReferences(draft, kind, references) {
  const removed = draft.references.filter(item => {
    try {
      const ref = JSON.parse(item.ref)?.ref;
      return ref?.kind === kind && !ref.only;
    } catch {return false;}
  });
  const inserted = references.map(item => item.clipboardText).join(' ');
  const shift = offset => offset + removed.reduce((sum, item, index) => sum +
    (item.offset < offset ? (index === 0 ? inserted.length : 0) - item.length : 0), 0);
  let text = draft.text, insertion = removed[0]?.offset;
  if (removed.length) {
    for (let index=removed.length-1; index>=0; index--) {
      const item = removed[index];
      text = text.slice(0,item.offset) + (index === 0 ? inserted : '') + text.slice(item.offset + item.length);
    }
  } else if (inserted) {
    if (text && !/\s$/.test(text)) text += ' ';
    insertion = text.length; text += inserted + ' ';
  }
  const kept = draft.references.filter(item => !removed.includes(item)).map(item => ({...item, offset:shift(item.offset)}));
  const quotes = draft.quotes?.map(item => ({...item, offset:shift(item.offset)}));
  for (const item of references) {
    kept.push({...item, offset:insertion, length:item.clipboardText.length});
    insertion += item.clipboardText.length + 1;
  }
  return {...draft, text, references:kept.sort((a,b) => a.offset-b.offset), ...(quotes ? {quotes} : {})};
}

/** A source is a readable original page, with the fields needed to interpret it. */
export function SpectrumResourceBody({React, value}) {
  const h = React.createElement, facts = value.spectrum || {};
  const fields = [['样品', facts.sampleName], ['批号', facts.batchNo], ['测试条件', facts.testConditions], ['原文件', facts.originalName]]
    .filter(([, value]) => typeof value === 'string' && value.trim());
  function Page({item}) {
    const [failed, setFailed] = React.useState(false), url = item.source.anchor.read_path;
    return h('figure', {className:'jsd-spectrum-source-page'},
      h('figcaption', null, '原图第 ' + item.source.anchor.page_no + ' 页', h('a', {href:url}, '放大查看')),
      failed ? h('p', {role:'alert'}, '页面暂时无法显示，请重新打开或检查访问权限。') :
        h('a', {href:url, 'aria-label':'放大查看第 ' + item.source.anchor.page_no + ' 页'},
          h('img', {src:url, alt:value.title + '，原始第 ' + item.source.anchor.page_no + ' 页', onError:() => setFailed(true)})));
  }
  return h('article', {className:'jsd-resource jsd-spectrum-source'}, h('h2', null, facts.title || value.title),
    h('p', {className:'jsd-spectrum-hint'}, '分析引用的原始图谱，可核对页面内容与测试条件。'),
    fields.length > 0 && h('dl', {className:'jsd-spectrum-facts'}, fields.flatMap(([label, text]) => [h('dt',{key:label},label),h('dd',{key:label+'-value'},text)])),
    facts.testMethodSnapshot && h('p', {className:'jsd-spectrum-hint'}, '当次条件快照' + (facts.testMethodSnapshot.presetName ? ' · ' + facts.testMethodSnapshot.presetName + ' · V' + facts.testMethodSnapshot.presetRevision : ' · 手工登记')),
    Array.isArray(facts.conditionWarnings) && facts.conditionWarnings.filter(text => typeof text === 'string').map((text, index) => h('p', {key:'condition-warning-' + index, className:'jsd-spectrum-hint'}, text)),
    (value.candidates || []).map(item => h(Page, {key:item.source.anchor.page_no, item})),
    h('a', {href:'/spectrum/view?chartId=' + value.ref.resource_id, target:'_blank', rel:'noopener'}, '在图谱中心查看'));
}

export function ResourceSelectionDialog({
  React, icons = {}, search, filter, advancedFilters, filterCount, canReset, onReset,
  listLabel, loading, loadingLabel, emptyLabel,
  rows, totalLabel, pageSelection, page, setPage, hasNextPage, selectionCount, busy,
  confirmLabel, confirmDisabled, onConfirm, onClose, error, onRetry, selectionError, selectionNotice,
}) {
  const h = React.createElement;
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const filtersId = React.useId();
  const button = (label, onClick, {className = '', ...props} = {}) => h('button', {
    type:'button', onClick, className:'jsd-expert-button ' + className, ...props,
  }, label);
  const icon = (Component, fallback) => Component ? h(Component, {size:16, 'aria-hidden':true}) : fallback;
  const paging = page > 1 || hasNextPage;
  const selectedOnPage = rows.filter(row => row.checked).length;
  const allOnPage = selectedOnPage > 0 && selectedOnPage === (pageSelection?.total ?? rows.length);
  const clearPage = allOnPage || (selectedOnPage > 0 && !pageSelection?.canAdd);
  return h(React.Fragment, null,
    h('div', {className:'jsd-spectrum-workspace'},
      h('div', {className:'jsd-spectrum-filters'},
        h('div', {className:'jsd-spectrum-search'},
          icons.search && icon(icons.search),
          h('input', {type:'search', disabled:busy, 'data-modal-autofocus':'', ...search})),
        filter,
        h('div', {className:'jsd-spectrum-filter-actions'},
          advancedFilters.length > 0 && button(h(React.Fragment, null, icons.filters && icon(icons.filters), '筛选',
            filterCount > 0 && h('span', {className:'jsd-spectrum-filter-count'}, filterCount)),
          () => setFiltersOpen(open => !open),
          {className:'jsd-spectrum-filter-toggle', 'aria-expanded':filtersOpen, 'aria-controls':filtersId, disabled:busy}),
          button(icon(icons.reset, '重置'), onReset, {'aria-label':'重置筛选', title:'重置筛选', disabled:busy || !canReset}))),
      h('div', {id:filtersId, className:'jsd-spectrum-filter-fields', hidden:!filtersOpen},
        advancedFilters.map(({label, control, group}) => group
          ? h('fieldset', {key:label, className:'jsd-spectrum-filter-group'}, h('legend', null, label),
            h('div', null, control))
          : h('label', {key:label}, h('span', null, label), control))),
      error && h('div', {role:'alert', className:'jsd-spectrum-notice'}, h('span', null, error),
        onRetry && button('重试', onRetry, {disabled:busy})),
      h('section', {className:'jsd-spectrum-results', 'data-compact':rows.length <= 2 && !paging, 'aria-label':listLabel, 'aria-busy':loading},
        h('header', {className:'jsd-spectrum-pane-header'},
          pageSelection && h('input', {type:'checkbox', className:'jsd-spectrum-page-checkbox',
            'aria-label':'全选本页', checked:allOnPage,
            ref:input => {if (input) input.indeterminate = selectedOnPage > 0 && !allOnPage;},
            disabled:busy || loading || pageSelection.disabled || (!clearPage && !pageSelection.canAdd),
            onChange:clearPage ? pageSelection.clear : pageSelection.add}),
          h('h3', null, listLabel), h('span', {className:'jsd-spectrum-results-total'}, totalLabel)),
        h('div', {className:'jsd-spectrum-chart-list'},
          loading ? h('p', {className:'jsd-spectrum-empty', role:'status'}, loadingLabel) :
            !rows.length ? emptyLabel && h('p', {className:'jsd-spectrum-empty'}, emptyLabel) :
              rows.map(({id, title, description, checked, disabled, onToggle}) =>
                h('label', {key:id, className:'jsd-spectrum-chart', 'data-selected':checked},
                  h('input', {type:'checkbox', checked, disabled:busy || disabled, onChange:onToggle}),
                  h('span', null, h('strong', null, title), description && h('small', null, description))))),
        paging && h('nav', {className:'jsd-spectrum-pagination', 'aria-label':'搜索结果分页'},
          button(icon(icons.previous, '上一页'), () => setPage(page - 1),
            {disabled:busy || loading || page <= 1, 'aria-label':'上一页', title:'上一页'}),
          h('span', {'aria-current':'page'}, page),
          button(icon(icons.next, '下一页'), () => setPage(page + 1),
            {disabled:busy || loading || !hasNextPage, 'aria-label':'下一页', title:'下一页'})))),
    h('footer', {className:'jsd-spectrum-footer'},
      h('div', {className:'jsd-spectrum-footer-summary'}, h('span', {'aria-live':'polite'}, selectionCount),
        selectionError ? h('span', {role:'alert'}, selectionError) :
          selectionNotice && h('span', {role:'status'}, selectionNotice)),
      h('div', {className:'jsd-spectrum-actions'},
        button('取消', onClose, {disabled:busy}),
        button(confirmLabel, onConfirm, {className:'jsd-expert-primary', disabled:busy || confirmDisabled}))));
}

/** Spectrum selection enriches the native composer; submission and history stay native. */
export function spectrumPickerSource(scope, {React, api, marker, icons, show}) {
  const h = React.createElement, {useEffect, useState} = React;
  registerSpectrumAttachments(scope, {React});
  const limit = 20, chartLimit = 12;
  const allPages = chart => Array.from({length:chart.pageCount}, (_,index) => index + 1);
  let entry = null;
  try {
    const value = new URL(location.href).searchParams.get('spectrum');
    if (value !== null) {
      const ids = value ? value.split(',') : [];
      if (ids.length > 12 || ids.some(id => !/^[a-f0-9-]{36}$/i.test(id))) throw new Error('INVALID_SPECTRUM_SELECTION');
      entry = [...new Set(ids)];
    }
  } catch { entry = []; }
  let launch;
  async function business(path, signal) {
    const response = await fetch('/api/v1/spc/' + path, {credentials:'same-origin', signal, cache:'no-store'});
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success === false) throw new Error(result.message || '图谱暂不可读取，请检查访问权限后重试。');
    return result.data;
  }
  const selectionFromDraft = draft => spectrumDraftSelection(draft).selection.map(({id, versionId}) => ({id, versionId}));
  scope.effect(() => scope.inputTriggers.registerSource({
    trigger:'@', name:'图谱', order:1,
    async candidates(_session, {query, quoted, signal}) {
      if (quoted) return [];
      const params = new URLSearchParams({keyword:query.trim(), status:'READY', page:'1', size:'8'});
      const result = await business('charts?' + params, signal);
      return (result.items || []).map(chart => ({
        name:chart.title, icon:'file',
        description:[chart.sampleName, chart.batchNo, chart.pageCount + ' 页'].filter(Boolean).join(' · '),
        value:JSON.stringify({id:chart.id, versionId:chart.sha256}),
      }));
    },
    onPick({candidate, session:{sessionId}}) {
      const binding = scope.sessions.binding(sessionId);
      const shell = binding && scope.conversation.input.shellFor(binding);
      if (shell?.state.getSnapshot().phase !== 'plain') return;
      const selected = JSON.parse(candidate.value);
      const existing = selectionFromDraft(shell.draftSnapshot).filter(item => item.id !== selected.id);
      show(sessionId, 'spectrum', [...existing, selected], candidate.name);
      return {text:''};
    },
  }));
  const button = (label, onClick, props = {}) => h('button', {type:'button', onClick, ...props,
    className:'jsd-expert-button ' + (props.className || '')}, label);

  function Entry() {
    const [error, setError] = useState(''), [attempt, retry] = useState(0);
    useEffect(() => {
      if (entry === null) return;
      let alive = true;
      launch ||= api('experts', {action:'summon', expert_id:'spectrum-assistant'}).catch(error => {launch = null; throw error;});
      launch.then(async value => {
        if (!alive) return;
        const initialSelection = entry.map(id => ({id}));
        entry = null;
        const url = new URL(location.href); url.searchParams.delete('spectrum');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
        show(value.session_id, 'spectrum', initialSelection);
        await scope.uiWorkspace.openSession(value.session_id);
      }).catch(error => {if (alive) setError(error.message);});
      return () => {alive = false;};
    }, [attempt]);
    return error && h('div', {className:'jsd-spectrum-entry-error', role:'alert'}, error,
      button('重试', () => {setError(''); retry(value => value + 1);}));
  }

  function Picker({sessionId, initialSelection, initialQuery = '', onBusyChange, onClose}) {
    const [rows, setRows] = useState([]), [selected, setSelected] = useState({});
    const [query, setQuery] = useState(initialQuery), [category, setCategory] = useState(''), [categories, setCategories] = useState([]);
    const [sampleName, setSampleName] = useState(''), [batchNo, setBatchNo] = useState('');
    const [page, setPage] = useState(1), [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true), [initializing, setInitializing] = useState(true);
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [attempt, retry] = useState(0);
    const [selectionNotice, setSelectionNotice] = useState('');
    const initialized = React.useRef(false);
    useEffect(() => {
      const controller = new AbortController();
      Promise.all([business('categories', controller.signal), Promise.all(initialSelection.map(item => business('charts/' + item.id, controller.signal)))])
        .then(([groups, charts]) => {
          if (controller.signal.aborted) return;
          setCategories(groups || []);
          if (!initialized.current) {
            const changed = charts.some(chart => initialSelection.find(item => item.id === chart.id)?.versionId && initialSelection.find(item => item.id === chart.id).versionId !== chart.sha256);
            setSelected(Object.fromEntries(charts.filter(chart => {
              const previous = initialSelection.find(item => item.id === chart.id);
              return !previous.versionId || previous.versionId === chart.sha256;
            }).map(chart => [chart.id, chart])));
            if (changed) setError('部分图谱原文件已更新，请重新勾选后确认。');
            initialized.current = true;
          }
          setInitializing(false);
        }).catch(error => {if (!controller.signal.aborted) {setError(error.message); setInitializing(false);}});
      return () => controller.abort();
    }, [initialSelection, attempt]);
    useEffect(() => {
      const controller = new AbortController(); setLoading(true);
      const timer = setTimeout(() => {
        const params = new URLSearchParams({keyword:query.trim(), status:'READY', page:String(page), size:'30'});
        if (category) params.set('categoryId', category);
        if (sampleName.trim()) params.set('sampleName', sampleName.trim());
        if (batchNo.trim()) params.set('batchNo', batchNo.trim());
        business('charts?' + params, controller.signal).then(value => {
          if (!controller.signal.aborted) {setRows(value.items || []); setTotal(value.total || 0); setLoading(false);}
        }).catch(error => {if (!controller.signal.aborted) {setError(error.message); setRows([]); setTotal(0); setLoading(false);}});
      }, 180);
      return () => {clearTimeout(timer); controller.abort();};
    }, [query, category, sampleName, batchNo, page, attempt]);
    const selectedCharts = Object.values(selected);
    const count = selectedCharts.reduce((sum, chart) => sum + chart.pageCount, 0);
    const chartCount = selectedCharts.length;
    const binding = scope.sessions.binding(sessionId);
    const shell = binding && scope.conversation.input.shellFor(binding);
    const attachmentIds = shell?.state.getSnapshot().attachmentIds ?? [];
    const spectrumIds = spectrumDraftSelection(shell?.draftSnapshot ?? {},
      scope.conversation.resolveDraftAttachments(attachmentIds)).attachmentIds;
    const remainingPages = limit - (attachmentIds.length - spectrumIds.length) - count;
    const selectionError = chartCount > chartLimit ? '一次最多选择 12 张图谱，请减少选择。'
      : remainingPages < 0 && '图谱图片和其他附件合计最多 20 个，请减少选择。';
    const confirmDisabled = initializing || (!count && !initialSelection.length) || Boolean(selectionError)
      || selectedCharts.some(chart => !chart.pageCount);
    const toggle = chart => {
      setError(''); setSelectionNotice('');
      if (selected[chart.id]) {
        const next = {...selected};
        delete next[chart.id];
        setSelected(next);
      } else if (chartCount >= chartLimit) {
        setSelectionNotice('一次最多选择 12 张图谱。');
      } else if (!chart.pageCount || chart.pageCount > remainingPages) {
        setSelectionNotice(chart.pageCount ? '此图谱超出剩余页数。' : '此图谱没有可用页面。');
      } else {
        setSelected({...selected, [chart.id]:chart});
      }
    };
    let freePages = remainingPages;
    let freeCharts = chartLimit - chartCount;
    const unselected = rows.filter(chart => !selected[chart.id]);
    const additions = unselected.filter(chart => {
      if (freeCharts <= 0 || !chart.pageCount || chart.pageCount > freePages) return false;
      freeCharts--;
      freePages -= chart.pageCount;
      return true;
    });
    const pageSelection = {
      disabled:initializing,
      canAdd:additions.length > 0,
      add:() => {
        setError('');
        setSelectionNotice(additions.length < unselected.length ? '部分图谱超出剩余张数或页数。' : '');
        setSelected({...selected, ...Object.fromEntries(additions.map(chart => [chart.id, chart]))});
      },
      clear:() => {
        setError(''); setSelectionNotice('');
        const next = {...selected};
        for (const chart of rows) delete next[chart.id];
        setSelected(next);
      },
    };
    async function attach() {
      if (busy || confirmDisabled) return;
      setBusy(true); onBusyChange(true); setError('');
      let drafts = [], reference;
      try {
        reference = scope.sessions.retain(sessionId, {source:'spectrum-selection'});
        const binding = await reference.ready;
        if (!binding) throw new Error('工作台会话已关闭，请重新打开后添加。');
        const shell = scope.conversation.input.shellFor(binding);
        if (shell.state.getSnapshot().phase !== 'plain') throw new Error('请等待当前消息发送完成后添加图谱。');
        const before = shell.state.getSnapshot();
        const previous = spectrumDraftSelection(shell.draftSnapshot, scope.conversation.resolveDraftAttachments(before.attachmentIds));
        if (before.attachmentIds.length - previous.attachmentIds.length + count > limit) throw new Error('图片和附件合计最多 20 个，请减少选择。');
        const files = [], resources = [], fileOwners = [], reused = new Set();
        for (const chart of selectedCharts) {
          const value = await api('resource', {ref:{kind:'SPECTRUM', resource_id:chart.id, version_id:chart.sha256, pages:allPages(chart)}});
          const resource = {value, spectrumFiles:[]}; resources.push(resource);
          for (const candidate of value.candidates) {
            const page = candidate.source.anchor.page_no;
            const retained = previous.selection.find(item => item.id === chart.id && item.versionId === chart.sha256)?.files[page];
            if (retained) {resource.spectrumFiles.push({page,id:retained}); reused.add(retained); continue;}
            const url = candidate.source.anchor.read_path;
            const response = await fetch(url, {credentials:'same-origin', cache:'no-store'});
            if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) throw new Error('图谱页面读取失败，请重新选择后重试。');
            const bytes = await response.arrayBuffer();
            const hash = await sha256Hex(bytes);
            if (hash !== response.headers.get('X-Content-SHA256')) throw new Error('图谱图片校验失败，请重试。');
            const title = chart.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 80);
            files.push(new File([bytes], title + '-' + chart.id.slice(0,8) + '-第' + candidate.source.anchor.page_no + '页.png', {type:'image/png'}));
            fileOwners.push({resource,page});
          }
        }
        const current = shell.state.getSnapshot();
        if (scope.sessions.binding(sessionId) !== binding || current.phase !== 'plain' || current.draftRev !== before.draftRev
            || current.attachmentIds.join() !== before.attachmentIds.join()) throw new Error('问题或附件已变化，请重新打开图谱选择后确认。');
        drafts = scope.conversation.createDrafts(sessionId, files, true);
        drafts.forEach((draft,index) => fileOwners[index].resource.spectrumFiles.push({page:fileOwners[index].page,id:draft.id}));
        const refs = resources.map(({value,spectrumFiles}) => ({source:'企业资料',
          ref:JSON.stringify({ref:value.ref, label:value.title, spectrumFiles}), label:value.title,
          appearance:'file', clipboardText:marker(value.title,value.ref)}));
        const original = shell.draftSnapshot;
        shell.setDraft(replaceSpectrumReferences(original, refs));
        if (!shell.addAttachments(drafts.map(item => item.id))) {shell.setDraft(original); throw new Error('输入框暂时不可编辑，请稍后重试。');}
        for (const id of previous.attachmentIds) if (!reused.has(id)) {shell.removeAttachment(id); scope.conversation.releaseDraftAttachment(id);}
        drafts = []; shell.focus(); onClose();
      } catch (error) {setError(error.message);}
      finally {
        for (const draft of drafts) scope.conversation.releaseDraftAttachment(draft.id);
        reference?.release(); setBusy(false); onBusyChange(false);
      }
    }
    const change = setter => event => {setter(event.target.value); setPage(1);};
    const filterCount = [category, sampleName.trim(), batchNo.trim()].filter(Boolean).length;
    return h(ResourceSelectionDialog, {
      React, icons,
      search:{placeholder:'搜索图谱、样品或批号', 'aria-label':'搜索图谱', value:query, onChange:change(setQuery)},
      filter:h('select', {'aria-label':'图谱分类', value:category, disabled:busy, onChange:change(setCategory)},
      h('option', {value:''}, '全部分类'), categories.map(item => h('option', {key:item.id, value:item.id}, item.name))),
      advancedFilters:[
        {label:'样品名称', control:h('input', {type:'search', value:sampleName, disabled:busy, onChange:change(setSampleName)})},
        {label:'批号', control:h('input', {type:'search', value:batchNo, disabled:busy, onChange:change(setBatchNo)})},
      ],
      filterCount, canReset:Boolean(filterCount || query.trim()),
      onReset:() => {setQuery(''); setCategory(''); setSampleName(''); setBatchNo(''); setPage(1);},
      listLabel:'可选图谱', loading, loadingLabel:'正在读取图谱…', emptyLabel:'没有符合条件的图谱。',
      rows:rows.map(chart => ({
        id:chart.id, title:chart.title, checked:Boolean(selected[chart.id]), disabled:initializing, onToggle:() => toggle(chart),
        description:[chart.categoryName, chart.sampleName, chart.batchNo, chart.pageCount + ' 页'].filter(Boolean).join(' · '),
      })),
      totalLabel:total + ' 张图谱', pageSelection, page, setPage, hasNextPage:page*30 < total,
      selectionCount:chartCount + ' 张图谱 · ' + count + ' / 20 页', busy,
      selectionError, selectionNotice,
      error, onRetry:() => {setError(''); retry(value => value + 1);},
      confirmLabel:busy ? '正在准备图谱…' : '确认图谱',
      confirmDisabled,
      onConfirm:() => void attach(), onClose,
    });
  }
  scope.slots.inject('shell.overlay', () => scope.slots.register({name:'shell.overlay', id:'enterprise-spectrum-entry'}, Entry));
  return {id:'spectrum', label:'图谱', expertId:'spectrum-assistant', Picker, selectionFromDraft};
}
