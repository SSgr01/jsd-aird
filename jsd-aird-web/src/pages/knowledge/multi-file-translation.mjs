const endpoint = '/api/v1/translations';
const languages = ('en zh-CN ja ko zh-HK zh-TW pl ru es pt pt-BR fr ms id tk tl vi kk de nl ga it el sv da no is fi uk cs ro hu sk hr et lv lt be mk sq sr sl ca bg mt sw am om ti ht la lo ml gu th my ta te or hy mn ka km bs lb rm tr si uz ky tg ab aa af ak an av ee ay oj oc os pi ba eu br ch ce cv tn nr ng fo fj fy lg kg kl cu gn ia hz ki rn rw gl kr kw kv xh co cr qu ku kj li ln gv mg mh mi nv na ny nn sc se sm sg sn eo gd so st tt ty to tw wa cy ve vo ie ho ig io iu ik ii yo za ts zu').split(' ');
const displayNames = new Intl.DisplayNames(['zh-CN'], {type: 'language'});
const languageLabels = {'zh-CN': '简体中文', 'zh-TW': '繁体中文（台湾）', 'zh-HK': '繁体中文（香港）'};
const languageOptions = languages.map((value) => ({value, label: languageLabels[value] || displayNames.of(value)}));
const rangeOptions = [{value: 'all', label: '整篇'}, {value: 'range', label: '指定页码'}];
const supported = /\.(pdf|docx?|xlsx?|pptx?|csv|txt|md|markdown|png|jpe?g|gif|webp|bmp|tiff?|wav|mp3|m4a|aac|flac|ogg|opus)$/i;
const audio = /\.(wav|mp3|m4a|aac|flac|ogg|opus)$/i;
const pending = new Set(['SUBMITTING', 'READY', 'RUNNING', 'QUEUED', 'RETRY_WAIT']);

function asRequest(row, targetLanguage) {
  const {documentId, versionId, uploadId, pdf, name, sourceLanguage, firstPage, lastPage, batchId} = row;
  return {documentId, versionId, uploadId, pdf, name, sourceLanguage, targetLanguage, firstPage, lastPage, batchId};
}

export function translationQuery(values) {
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value != null && value !== '').map(
    ([key, value]) => [key, String(value)],
  )).toString();
}

export function createTranslationSession() {
  let state;
  const listeners = new Set();
  return {
    initialize(initial) { state ??= initial; },
    read: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(changes) {
      state = {...state, ...(typeof changes === 'function' ? changes(state) : changes)};
      listeners.forEach((listener) => listener());
    },
  };
}

function api(base) {
  async function call(path, {method = 'GET', body, signal} = {}) {
    const init = {method, credentials: 'include', cache: 'no-store', signal, headers: {}};
    if (method === 'POST') {
      const csrf = await fetch(base + '/api/v1/auth/csrf', initForRead(signal));
      const token = csrf.ok ? (await csrf.json()).data?.token : null;
      if (!token) throw new Error('登录状态已失效，请刷新后重试');
      init.headers['X-XSRF-TOKEN'] = token;
      if (body instanceof FormData) init.body = body;
      else {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
    }
    const response = await fetch(base + endpoint + path, init);
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || payload.data == null) throw new Error(payload?.message || '暂时无法处理，请重试');
    return payload.data;
  }
  return {
    check: (row, signal) => call('/check?' + translationQuery({...row, sourceLanguage: 'en', targetLanguage: 'zh-CN'}), {signal}),
    upload(file, signal) {
      const body = new FormData();
      body.append('file', file);
      return call('/uploads', {method: 'POST', body, signal});
    },
    submit: (row) => call('/jobs', {method: 'POST', body: row}),
    status: (row, signal) => call('/jobs?' + translationQuery(row), {signal}),
  };
}

function initForRead(signal) {
  return {credentials: 'include', cache: 'no-store', signal};
}

function localProblem(file, pdf) {
  if (!supported.test(file.name)) return '暂不支持此文件格式';
  if (audio.test(file.name)) return '音频需要先在知识库生成转写';
  if (!file.size) return '文件没有内容';
  if (file.size > (pdf ? 128 : 512) * 1024 * 1024) return '文件超过翻译大小限制';
  return '';
}

function rowLabel(row) {
  if (row.error) return row.error;
  if (row.checking) return '正在检查…';
  if (row.status === 'SUCCEEDED') return '已完成';
  if (row.status === 'FAILED') return row.failedPages ? `有 ${row.failedPages} 页翻译失败` : '翻译失败';
  if (row.status === 'SUBMITTING') return '提交中…';
  if (row.status === 'READY' || row.status === 'QUEUED') return '排队中';
  if (row.status === 'RETRY_WAIT') return '等待重试';
  if (row.status === 'RUNNING') return `翻译中 ${row.progress || 0}%`;
  return row.pageCount ? `${row.pageCount} 页` : '';
}

function validRange({range, firstPage, lastPage, pageCount}) {
  return !range || Number.isInteger(firstPage) && Number.isInteger(lastPage)
    && firstPage > 0 && lastPage >= firstPage && (!pageCount || lastPage <= pageCount);
}

// Both hosts supply their own React instance.
export function createMultiFileTranslation(React, Select) {
  const {createElement: h, useEffect, useMemo, useState, useSyncExternalStore} = React;
  function selectField(label, value, onChange, options, searchable = false) {
    return h('label', {className: 'translation-multi-field'}, label, Select
      ? h(Select, {'aria-label': label, className: 'translation-multi-select', size: 'small', value, options, onChange,
        showSearch: searchable, optionFilterProp: 'label', listHeight: 240, popupMatchSelectWidth: searchable ? 184 : true})
      : h('select', {'aria-label': label, value, onChange: (event) => onChange(event.target.value)},
        options.map(({value: key, label: name}) => h('option', {key, value: key}, name))));
  }
  function languageField(label, value, onChange) {
    return selectField(label, value, onChange, languageOptions, true);
  }

  return function MultiFileTranslation({sources, base = '', initialTargetLanguage = 'zh-CN', initialSourceLanguage = 'en',
    initialRange, retainedSession, renderConversationResults, onSubmitSettled, autoSubmit = false}) {
    const client = useMemo(() => api(base), [base]);
    const [localSession] = useState(createTranslationSession);
    const session = retainedSession || localSession;
    if (!session.read()) {
      const rows = sources.map((source, index) => {
        const problem = source.issue || (source.file ? localProblem(source.file, source.pdf) : '');
        const range = source.pdf && initialRange;
        return {...source, key: index, checked: !problem && source.selected !== false, blocked: problem,
          checking: !problem && !source.file, sourceLanguage: initialSourceLanguage, customSource: false,
          range: Boolean(range), firstPage: range?.firstPage, lastPage: range?.lastPage};
      });
      session.initialize({rows, target: initialTargetLanguage, defaultSource: initialSourceLanguage, started: false});
    }
    const {rows, target, defaultSource, started} = useSyncExternalStore(session.subscribe, session.read);
    const replace = (key, changes) => session.update(({rows}) => ({
      rows: rows.map((row) => row.key === key ? {...row, ...changes} : row),
    }));

    useEffect(() => {
      const controller = new AbortController();
      async function checkRows() {
        const queue = session.read().rows.filter((row) => row.checking);
        await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
          for (let row = queue.shift(); row && !controller.signal.aborted; row = queue.shift()) {
            try {
              const value = await client.check(asRequest(row, target), controller.signal);
              if (!controller.signal.aborted) replace(row.key, {checking: false, pageCount: value.pageCount});
            } catch (error) {
              if (!controller.signal.aborted) replace(row.key, {blocked: error.message, checking: false, checked: false});
            }
          }
        }));
      }
      void checkRows();
      return () => controller.abort();
    }, [client, session]);

    const submitting = rows.some((row) => row.status === 'SUBMITTING');
    const active = Boolean(renderConversationResults) && rows.some((row) => pending.has(row.status) && row.status !== 'SUBMITTING');
    useEffect(() => {
      if (!active) return;
      const controller = new AbortController();
      let timer;
      async function refresh() {
        const queue = session.read().rows.filter((row) => pending.has(row.status) && row.status !== 'SUBMITTING');
        await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
          for (let row = queue.shift(); row && !controller.signal.aborted; row = queue.shift()) {
            try {
              const value = await client.status(asRequest(row, target), controller.signal);
              if (controller.signal.aborted) return;
              if (pending.has(value.status) || value.status === 'SUCCEEDED' || value.status === 'FAILED') {
                replace(row.key, {...value, error: '', lookupFailures: 0});
              } else {
                replace(row.key, {status: 'FAILED', error: '翻译任务已失效，请重试'});
              }
            } catch (error) {
              if (controller.signal.aborted) return;
              const failures = (row.lookupFailures || 0) + 1;
              replace(row.key, failures >= 3 ? {status: 'FAILED', error: error.message, lookupFailures: 0} :
                {lookupFailures: failures, error: '暂时无法读取进度，正在重试…'});
            }
          }
        }));
        if (!controller.signal.aborted) timer = setTimeout(refresh, 2000);
      }
      timer = setTimeout(refresh, 1500);
      return () => { controller.abort(); clearTimeout(timer); };
    }, [active, client, target, session]);

    async function run(row) {
      let current = row;
      try {
        if (row.file && !row.uploadId) {
          const uploadId = await client.upload(row.file);
          current = {...row, uploadId, file: undefined};
          replace(row.key, {uploadId, file: undefined});
        }
        const value = await client.submit(asRequest(current, target));
        replace(row.key, {...value, error: ''});
      } catch (error) {
        replace(row.key, {status: 'FAILED', error: error.message});
      }
    }

    async function submit(files) {
      if (onSubmitSettled && session.read().rows.some((row) => row.status === 'SUBMITTING')) return;
      const keys = new Set(files.map((file) => file.key));
      session.update(({rows}) => ({started: true, rows: rows.map((row) => keys.has(row.key)
        ? {...row, status: 'SUBMITTING', error: '', lookupFailures: 0} : row)}));
      const queue = [...files];
      await Promise.all(Array.from({length: Math.min(3, queue.length)}, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) await run(row);
      }));
      onSubmitSettled?.(!session.read().rows.some((row) => row.checked && row.status === 'FAILED'));
    }

    function changeDefault(value) {
      session.update(({rows}) => ({defaultSource: value,
        rows: rows.map((row) => row.customSource ? row : {...row, sourceLanguage: value})}));
    }

    const selected = rows.filter((row) => row.checked);
    const completed = selected.filter((row) => row.status === 'SUCCEEDED');
    const failed = selected.filter((row) => row.status === 'FAILED');
    const selectable = rows.filter((row) => !row.blocked);
    const allSelected = Boolean(selectable.length && selectable.length === selected.length);
    const invalid = selected.some((row) => row.checking || row.sourceLanguage === target || !validRange(row));
    useEffect(() => {
      if (autoSubmit && !session.read().started && selected.length && !invalid) void submit(selected);
    });

    const correcting = selected.some((row) => row.sourceLanguage === target || !validRange(row));
    if (renderConversationResults && (started || (autoSubmit && !correcting))) {
      const unfinished = rows.filter((row) => row.status !== 'SUCCEEDED' && (row.checked || (autoSubmit && row.blocked)));
      return h(React.Fragment, null,
        unfinished.length > 0 && h('section', {className:'jsd-chat-translation-results', 'aria-label':'翻译进度'},
          unfinished.map((row) => h('div', {key:row.key,className:'jsd-chat-translation','data-translation-status':row.status},
            h('span',null,row.name),
            h('span',{role:'status'},row.blocked || rowLabel(row) || '提交中…'),
            row.status === 'FAILED' && h('button',{type:'button',onClick:()=>void submit([row])},'重试')))),
        renderConversationResults(completed.map((row) => [translationQuery(asRequest(row, target)), row.name])));
    }

    const visible = started ? selected.filter((row) => row.status === 'SUBMITTING' || row.status === 'FAILED') : rows;
    if (started && !visible.length) return null;
    return h('section', {className: 'translation-multi', 'aria-label': '翻译文件'},
      h('div', {className: 'translation-multi-toolbar'},
        h('strong', {role: 'status'}, started ? submitting ? '提交中…' : `${failed.length} 个文件提交失败` : `已选 ${selected.length} 个文件`),
        !started && selectable.length > 1 && h('button', {type:'button', className:'translation-multi-link',
          onClick: () => session.update(({rows}) => ({rows: rows.map((row) => ({
            ...row, checked: !row.blocked && !allSelected,
          }))}))}, allSelected ? '取消全选' : '全选')),
      !started && h('div', {className: 'translation-multi-languages'},
        languageField('原文语言', defaultSource, changeDefault),
        languageField('目标语言', target, (value) => session.update({target: value}))),
      h('ul', {className: 'translation-multi-list'}, visible.map((row) => {
        const canEdit = !started && row.checked && !row.blocked && !row.checking;
        return h('li', {key: row.key, className: 'translation-multi-row'},
          h('div', {className: 'translation-multi-file'},
            !started && h('input', {type: 'checkbox', checked: row.checked, disabled: Boolean(row.blocked),
              'aria-label': '选择 ' + row.name, onChange: (event) => replace(row.key, {checked: event.target.checked})}),
            h('span', {className: 'translation-multi-name'}, row.name),
            h('span', {className: 'translation-multi-status', 'data-error': Boolean(row.blocked || row.status === 'FAILED')},
              row.blocked || rowLabel(row))),
          canEdit && h('details', {className: 'translation-multi-options'},
            h('summary', null, '文件选项'),
            h('div', {className: 'translation-multi-fields'},
              languageField('此文件的原文语言', row.sourceLanguage, (value) => replace(row.key, {sourceLanguage: value, customSource: true})),
              row.pdf && selectField('范围', row.range ? 'range' : 'all', (value) => replace(row.key, {
                range: value === 'range', firstPage: value === 'range' ? 1 : undefined,
                lastPage: value === 'range' ? row.pageCount || 1 : undefined,
              }), rangeOptions),
              row.range && ['firstPage', 'lastPage'].map((field) => h('label', {key: field, className: 'translation-multi-field'},
                field === 'firstPage' ? '起始页' : '结束页', h('input', {type: 'number', min: 1, max: row.pageCount,
                  value: row[field] ?? '', onChange: (e) => replace(row.key, {[field]: e.target.value === '' ? undefined : Number(e.target.value)})}))))),
          !started && row.checked && (row.sourceLanguage === target || !validRange(row)) && h('span', {className: 'translation-multi-error'},
            row.sourceLanguage === target ? '请选择不同的原文和目标语言' : '请核对起始页和结束页'),
          row.status === 'FAILED' && h('button', {type: 'button', className: 'translation-multi-link',
            disabled: submitting, onClick: () => void submit([row])}, '重试'));
      })),
      (!started || failed.length > 1) && h('div', {className: 'translation-multi-footer'},
        !started && h('button', {type: 'button', className: 'translation-multi-primary',
          disabled: !selected.length || invalid, onClick: () => void submit(selected)}, '提交翻译'),
        failed.length > 1 && h('button', {type: 'button', className: 'translation-multi-link',
          disabled: submitting, onClick: () => void submit(failed)}, '重试失败文件')));
  };
}
