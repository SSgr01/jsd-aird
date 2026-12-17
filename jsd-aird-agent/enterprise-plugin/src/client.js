window.__ModuleLoader__.load({ id: '@jsd-aird/enterprise-plugin', factory: require => {
  const React = require('react'), h = React.createElement;
  const { useEffect, useState, useRef } = React;
  const onboardingUI = /* @onboarding-ui */ null;
  const enterpriseTheme = /* @enterprise-theme */ null;
  const sourceLinks = /* @source-links */ null;
  const browserCrypto = /* @browser-crypto */ null;
  const memoryUI = /* @memory-ui */ null;
  const briefingEntry = /* @briefing-entry */ null;
  const expertsUI = /* @experts-ui */ null;
  const addUsage = /* @expert-usage */ null;
  const tasks = /* @workbench-tasks */ null;
  const spectrumUI = /* @spectrum-ui */ null;
  const experimentUI = /* @experiment-ui */ null;
  const businessPicker = /* @business-picker */ null;
  const translationUI = /* @multi-file-translation */ null;
  const base = '/agent/';
  async function api(action, body, signal) {
    const response = await fetch(base + 'business/' + action, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!response.ok) {
      const value=await response.json().catch(()=>({}));
      throw Object.assign(new Error(response.status===409 ? '内容或设置已变化，请刷新后重试。' : '暂时无法读取，请检查登录和资料权限。'),{code:value.error});
    }
    return response.json();
  }
  const button = (label, onClick, more = {}) => h('button', { type: 'button', onClick, ...more }, label);
  function registerBriefingNavigation(scope) {
    const request=briefingEntry.readBriefingEntry(location.href);
    let entry=null;
    const listeners=new Set();
    const subscribe=callback=>{listeners.add(callback);return ()=>listeners.delete(callback);};
    const snapshot=()=>entry;
    function Launch() {
      const [error,setError]=useState(false);
      useEffect(()=>{
        if(!request)return;
        const controller=new AbortController();
        api('briefing-open',request,controller.signal).then(value=>{
          if(controller.signal.aborted)return;
          entry=value;listeners.forEach(callback=>callback());
          scope.uiWorkspace.openSession(value.session_id);
        }).catch(()=>{if(!controller.signal.aborted)setError(true);});
        return ()=>controller.abort();
      },[]);
      return h('div',null,h('h1',{className:'jsd-page-title'},'AI工作台'),
        error && h('span',{role:'alert',className:'jsd-briefing-entry-error'},'该期简报暂不可用，请返回工作台刷新。'));
    }
    function Period({useSession}) {
      const selected=useSession(value=>value.sessionId);
      const value=React.useSyncExternalStore(subscribe,snapshot,snapshot);
      if(!value || selected!==value.session_id)return null;
      const date=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric'}).format(new Date(value.window.end));
      // Native Chat owns the turn rail; no second reader or DOM-driven scrolling.
      return h('span',{className:'jsd-briefing-period',role:'status'},
        '所选'+value.title+' · '+date+' · 请通过会话轮次导航查看第 '+value.turn+' 轮');
    }
    scope.slots.inject('conversation.header.leading',()=>scope.slots.register({name:'conversation.header.leading',id:'enterprise-page-title',order:-10},Launch));
    scope.slots.inject('conversation.input.right',()=>scope.slots.register({name:'conversation.input.right',id:'enterprise-briefing-period'},Period));
  }
  function returnDestination() {
    try {
      const value = sessionStorage.getItem('jsd.ai-workbench.return') || document.referrer;
      if (value) {
        const url = new URL(value, location.origin);
        // Navigation only: resource access is still checked by the business page.
        if (url.origin === location.origin && /^\/(?:dashboard|partners|templates|projects|experiments|research-test|quality|spectrum|production-orders|knowledge|data|inventory|system)(?:\/|$)/.test(url.pathname)) {
          const record = /^\/(projects|experiments)\/[0-9a-f]{8}-[0-9a-f-]{27}(?:\/|$)/i.exec(url.pathname);
          return {href:url.pathname+url.search+url.hash,label:record ? record[1] === 'projects' ? '返回项目' : '返回实验' : '返回系统'};
        }
      }
    } catch { /* A missing or invalid source must not prevent returning to the system. */ }
    return {href:'/dashboard',label:'返回系统'};
  }
  function Navigation({ wide }) {
    const {IconChevronLeftOutlineRegular} = require('@deepseek-ai/dsh-client-ui-primitives');
    const {href,label} = returnDestination();
    return h('nav', { className: 'jsd-nav', 'data-wide':String(wide !== false), 'aria-label': '返回业务系统' },
      h('a',{href,title:label,'aria-label':label},
        h(IconChevronLeftOutlineRegular,{size:16}),wide !== false && h('span',null,label)));
  }
  function BrandMark({size,className = ''}) {
    return h('span',{className:'jsd-brand-mark '+className,'aria-hidden':true},
      h('img',{src:'/brand-icon.png',width:size,height:size,alt:'',draggable:false,
        onError:event=>{if (!event.currentTarget.src.endsWith('/favicon.svg')) event.currentTarget.src=base+'favicon.svg';}}));
  }
  function HeroMark({size,className = ''}) {
    return h(BrandMark,{size,className:'jsd-hero-mark '+className});
  }
  const HeroContext = React.createContext(false);
  function HeroFrame({hero,children}) {
    return h(HeroContext.Provider,{value:hero},children);
  }
  function StarterArt({kind}) {
    const pearl = 'var(--dsw-alias-bg-layer-3)', peach = 'var(--dsw-specific-sidebar-nav-item-active)';
    const stroke = 'var(--dsw-alias-state-business-primary)';
    return h('svg',{viewBox:'0 0 40 40',fill:'none','aria-hidden':true},
      kind==='read' ? h(React.Fragment,null,
        h('path',{d:'M11 5h13l7 7v21a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z',fill:pearl,stroke}),
        h('path',{d:'M24 5v8h7',fill:peach,stroke}),
        h('path',{d:'M13 18h12m-12 5h12m-12 5h7',stroke,strokeWidth:1.5,strokeLinecap:'round'})) :
      kind==='compare' ? h(React.Fragment,null,
        h('rect',{x:4,y:8,width:14,height:24,rx:4,fill:pearl,stroke}),
        h('rect',{x:22,y:8,width:14,height:24,rx:4,fill:peach,stroke}),
        h('path',{d:'M9 15h4m-4 5h4m14-5h4m-4 5h4',stroke,strokeWidth:1.5,strokeLinecap:'round'}),
        h('path',{d:'m17 24 3 3 3-3',stroke,strokeWidth:1.4,strokeLinecap:'round',strokeLinejoin:'round'})) :
      h(React.Fragment,null,
        h('rect',{x:5,y:20,width:8,height:14,rx:3,fill:peach,stroke}),
        h('rect',{x:16,y:6,width:8,height:28,rx:3,fill:pearl,stroke}),
        h('rect',{x:27,y:13,width:8,height:21,rx:3,fill:peach,stroke}),
        h('path',{d:'M19 10v19M30 17v12M8 24v5',stroke,strokeOpacity:.6,strokeLinecap:'round'})));
  }
  function registerWelcomeCards(scope,{useExpert,startTask,fillTask}) {
    function WelcomeCards({sessionId,useInput}) {
      const hero=React.useContext(HeroContext),phase=useInput(value=>value.phase);
      const {expert,loading}=useExpert(sessionId);
      const [busy,setBusy]=useState(''),[error,setError]=useState('');
      const pending=useRef(false);
      if(!hero || loading)return null;
      async function start(task) {
        if(pending.current)return;
        pending.current=true;setBusy(task.id);setError('');
        try {if(expert) {if(!fillTask(sessionId,task.prompt))throw new Error('输入框正忙，请稍后再试。');} else await startTask(task.id);}
        catch(failure){setError(failure.message || '暂时无法开始任务，请稍后重试。');}
        finally{pending.current=false;setBusy('');}
      }
      return h('section',{className:'jsd-starters','data-task-starts':true,'aria-label':'研发任务'},
        h('p',{className:'jsd-welcome-description'},expert?'当前专家：'+expert.name+' · 选择任务填入草稿，确认后发送。':'先选任务，再添加资料，确认草稿后发送。'),
        tasks.tasksForExpert(expert).map((task,index)=>h('button',{key:task.id,type:'button','data-task':task.id,'data-card-tone':index,'aria-label':task.title,
          title:expert?'填入可编辑草稿，确认后发送':'打开对应专家并填入可编辑草稿，确认后发送',disabled:phase!=='plain' || Boolean(busy) || expert?.enabled===false,
          onClick:()=>start(task),'aria-busy':busy===task.id},
          h('strong',null,task.title),h('span',{className:'jsd-starter-description'},task.description),
          h('span',{className:'jsd-starter-owner'},busy===task.id?'正在准备…':'由'+task.expertName+'处理'))),
        error && h('p',{role:'alert',className:'jsd-starter-note'},error),
        h('p',{className:'jsd-starter-note'},'自动复盘在“自动化任务”中查看；也可从侧栏“专家中心”选择专家。'));
    }
    scope.slots.inject('conversation.hero.frame',()=>scope.slots.register({
      name:'conversation.hero.frame',id:'enterprise-welcome',
    },HeroFrame));
    scope.slots.inject('conversation.input.dock',()=>scope.slots.register({
      name:'conversation.input.dock',id:'enterprise-welcome-cards',order:-20,
      inject:sessionId=>({sessionId}),
    },WelcomeCards));
  }
  const encode = value => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const decode = token => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
  const marker = (label, value) => '[' + label.replace(/[\[\]\n]/g, ' ').slice(0, 240) + '](jsd-resource:' + encode(value) + ')';
  const addressFor = value => 'dsh-resource://enterprise/' + encode(value);
  const refOnly = value => {const {only, ...ref} = value; return ref;};
  async function readOriginal(address, signal, allowRange) {
    const options = {signal, cache:'no-cache', credentials:'same-origin'};
    const chunk = 64 * 1024;
    const response = await fetch(address, allowRange
      ? {...options, headers:{Range:'bytes=0-'+(chunk-1)}} : options);
    if (response.status !== 206) return {response};
    const version = response.headers.get('etag');
    const match = /^bytes 0-(\d+)\/(\d+)$/.exec(response.headers.get('content-range'));
    const length = Number(match?.[2]);
    if (match && Number(match[1])+1 === length) return {response};
    if (!version || !Number.isSafeInteger(length) || Number(match[1])+1 !== chunk ||
        length <= chunk || response.headers.get('content-type')?.split(';')[0] !== 'application/pdf') {
      await response.body?.cancel();
      return {response:await fetch(address, options)};
    }
    return {response, ranges:{length, chunk, async read(begin, end, lifetime) {
      const span = begin+'-'+(end-1);
      const part = await fetch(address, {...options, signal:AbortSignal.any([signal,lifetime]),
        headers:{Range:'bytes='+span}});
      if (part.status !== 206 || part.headers.get('etag') !== version ||
          part.headers.get('content-range') !== 'bytes '+span+'/'+length) {
        await part.body?.cancel();
        throw new Error('原文版本或权限已变化，请重新打开。');
      }
      const bytes = new Uint8Array(await part.arrayBuffer());
      if (bytes.length !== end-begin) throw new Error('原文分段不完整。');
      return bytes;
    }}};
  }

  const originalPdfSlot = '@jsd-aird/original.pdf';
  const nativePdfKey = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/pdf';
  const pdfLanguages = {
    en: {code:'EN', name:'英文'}, 'zh-CN': {code:'CN', name:'简体中文'},
    ja: {code:'JA', name:'日文'}, ko: {code:'KO', name:'韩文'},
  };
  const commonPdfLanguages = Object.keys(pdfLanguages);
  // PDFMathTranslate-next 2.10.2 GUI language catalog.
  const additionalPdfLanguages = [
    "zh-HK", "zh-TW", "pl", "ru", "es", "pt", "pt-BR", "fr",
    "ms", "id", "tk", "tl", "vi", "kk", "de", "nl", "ga", "it", "el", "sv",
    "da", "no", "is", "fi", "uk", "cs", "ro", "hu", "sk", "hr", "et", "lv",
    "lt", "be", "mk", "sq", "sr", "sl", "ca", "bg", "mt", "sw", "am", "om",
    "ti", "ht", "la", "lo", "ml", "gu", "th", "my", "ta", "te", "or", "hy",
    "mn", "ka", "km", "bs", "lb", "rm", "tr", "si", "uz", "ky", "tg", "ab",
    "aa", "af", "ak", "an", "av", "ee", "ay", "oj", "oc", "os", "pi", "ba",
    "eu", "br", "ch", "ce", "cv", "tn", "nr", "ng", "fo", "fj", "fy", "lg",
    "kg", "kl", "cu", "gn", "ia", "hz", "ki", "rn", "rw", "gl", "kr", "kw",
    "kv", "xh", "co", "cr", "qu", "ku", "kj", "li", "ln", "gv", "mg", "mh",
    "mi", "nv", "na", "ny", "nn", "sc", "se", "sm", "sg", "sn", "eo", "gd",
    "so", "st", "tt", "ty", "to", "tw", "wa", "cy", "ve", "vo", "ie", "ho",
    "ig", "io", "iu", "ik", "ii", "yo", "za", "ts", "zu",
  ];
  const languageNames = new Intl.DisplayNames(['zh-CN'], {type:'language'});
  for (const code of additionalPdfLanguages) {
    pdfLanguages[code] = {code:code.toUpperCase(), name:languageNames.of(code)};
  }
  pdfLanguages['zh-HK'].name = '繁体中文（香港）';
  pdfLanguages['zh-TW'].name = '繁体中文（台湾）';
  additionalPdfLanguages.sort((a,b)=>pdfLanguages[a].name.localeCompare(pdfLanguages[b].name,'zh-CN'));
  const defaultPdfLanguages = {sourceLanguage:'en', targetLanguage:'zh-CN'};
  function translationEndpoint(path, {sourceLanguage, targetLanguage}, content = false) {
    if (!path) return null;
    const endpoint = content ? path+'/content' : path;
    if (sourceLanguage === 'en' && targetLanguage === 'zh-CN') return endpoint;
    return endpoint+'?'+new URLSearchParams({sourceLanguage, targetLanguage});
  }
  // Only immutable, same-origin source endpoints enter this adapter. Content
  // authorization remains in Java; the PDF renderer and sidebar belong to dsh.
  function originalUrl(value) {
    return sourceLinks.originalAddress(value, location.origin);
  }
  async function requestPdfTranslation(endpoint) {
    const csrfResponse = await fetch('/api/v1/auth/csrf', {credentials:'same-origin', cache:'no-store'});
    if (!csrfResponse.ok) throw new Error('无法获取提交凭据');
    const {data:csrf} = await csrfResponse.json();
    const headers = csrf?.token ? {'X-XSRF-TOKEN':csrf.token} : {};
    const response = await fetch(endpoint, {method:'POST', headers, credentials:'same-origin', cache:'no-store'});
    const result = await response.json().catch(()=>null);
    if (!response.ok || !result?.data) throw new Error(result?.message || '翻译提交失败');
    return result.data;
  }

  function usePageTranslation(endpoint, visible, batchProcessing) {
    const [states, setStates] = useState({});
    const submissions = useRef(new Set());
    const [refresh, setRefresh] = useState(0);
    const state = states[endpoint] ?? null;
    function update(endpoint, status) {
      setStates(previous=>({...previous, [endpoint]:status}));
    }
    useEffect(() => {
      if (!endpoint || !visible) return;
      const controller = new AbortController();
      let timer;
      async function poll() {
        try {
          const response = await fetch(endpoint, {
            credentials:'same-origin', cache:'no-store', signal:controller.signal
          });
          if (!response.ok) throw new Error('译文状态暂时无法读取');
          const {data} = await response.json();
          if (controller.signal.aborted || submissions.current.has(endpoint)) return;
          update(endpoint, data.status);
          if (data.status === 'QUEUED' || data.status === 'TRANSLATING' ||
              (batchProcessing && data.status !== 'TRANSLATED')) timer = setTimeout(poll, 1800);
        } catch {
          if (!controller.signal.aborted && !submissions.current.has(endpoint)) update(endpoint, 'LOOKUP_FAILED');
          if (!controller.signal.aborted && batchProcessing) timer = setTimeout(poll, 3000);
        }
      }
      void poll();
      return () => {controller.abort(); clearTimeout(timer);};
    }, [endpoint, visible, refresh, batchProcessing]);
    async function submit(requestEndpoint) {
      const status = states[requestEndpoint];
      if (status === 'LOOKUP_FAILED') {
        setRefresh(value => value + 1);
        return;
      }
      if (status === 'TRANSLATED' || status === 'QUEUED' || status === 'TRANSLATING') return;
      if (submissions.current.has(requestEndpoint)) return;
      submissions.current.add(requestEndpoint);
      update(requestEndpoint, 'SUBMITTING');
      try {
        const data = await requestPdfTranslation(requestEndpoint);
        update(requestEndpoint, data.status);
        setRefresh(value => value + 1);
      } catch {
        update(requestEndpoint, 'SUBMIT_FAILED');
      } finally {
        submissions.current.delete(requestEndpoint);
      }
    }
    return {state, submit};
  }

  function usePdfTranslationBatch(endpoint, visible) {
    const [batches, setBatches] = useState({});
    const [refresh, setRefresh] = useState(0);
    const submissions = useRef(new Set());
    const current = batches[endpoint];
    useEffect(()=>{
      if (!endpoint || !visible) return;
      const controller = new AbortController();
      let timer;
      async function poll() {
        if (submissions.current.has(endpoint)) return;
        try {
          const response = await fetch(endpoint, {credentials:'same-origin', cache:'no-store', signal:controller.signal});
          if (!response.ok) throw new Error('无法读取翻译进度');
          const {data} = await response.json();
          if (controller.signal.aborted || submissions.current.has(endpoint)) return;
          setBatches(previous=>({...previous,[endpoint]:{...previous[endpoint],data}}));
          if (data?.processing) timer = setTimeout(poll, 3500);
        } catch {
          if (!controller.signal.aborted && current?.data?.processing) timer = setTimeout(poll, 5000);
        }
      }
      void poll();
      return ()=>{controller.abort(); clearTimeout(timer);};
    }, [endpoint, visible, refresh, current?.data?.processing]);
    async function submit(batchEndpoint, range, confirmed = false) {
      if (submissions.current.has(batchEndpoint)) return;
      submissions.current.add(batchEndpoint);
      setBatches(previous=>({...previous,[batchEndpoint]:{...previous[batchEndpoint],submitting:true,error:null,confirmation:null}}));
      try {
        const url = new URL(batchEndpoint, location.origin);
        if (range) {
          url.searchParams.set('firstPage', range.firstPage);
          url.searchParams.set('lastPage', range.lastPage);
        }
        if (confirmed) url.searchParams.set('confirmed', 'true');
        const result = await requestPdfTranslation(url);
        setBatches(previous=>({...previous,[batchEndpoint]:{
          data:result.confirmation ? previous[batchEndpoint]?.data : result.batch,
          confirmation:result.confirmation,
        }}));
      } catch (error) {
        setBatches(previous=>({...previous,[batchEndpoint]:{...previous[batchEndpoint],submitting:false,error:error.message}}));
      } finally {
        submissions.current.delete(batchEndpoint);
        setRefresh(value=>value+1);
      }
    }
    function dismissConfirmation() {
      setBatches(previous=>({...previous,[endpoint]:{...previous[endpoint],confirmation:null}}));
    }
    return {batch:current?.data, batchError:current?.error, batchSubmitting:current?.submitting,
      confirmation:current?.confirmation, submitBatch:submit, dismissConfirmation};
  }

  function TranslationPageProgress({batch}) {
    const total = batch.lastPage-batch.firstPage+1;
    return h('span',{className:'jsd-translation-meter'},
      h('span',{'aria-hidden':true},batch.translatedPages+' / '+total),
      h('progress',{'aria-label':'翻译进度',value:batch.translatedPages,max:total}));
  }
  function PdfLanguagePicker({languages, currentPage, batchSubmitting, apply, openRange, onRangeOpened}) {
    const details = useRef(null);
    const [draft, setDraft] = useState(languages);
    const [moreLanguages, setMoreLanguages] = useState({});
    const [openLanguage, setOpenLanguage] = useState(null);
    const [scope, setScope] = useState('all');
    const [first, setFirst] = useState(currentPage);
    const [last, setLast] = useState(currentPage);
    const firstInput = useRef(null);
    useEffect(()=>{
      if (!openRange) return;
      setDraft(languages); setScope('range'); setFirst(currentPage); setLast(currentPage);
      details.current.open = true;
      onRangeOpened();
    }, [openRange]);
    useEffect(()=>{
      if (scope === 'range' && details.current.open) firstInput.current?.focus();
    }, [scope]);
    useEffect(() => {
      function closeOutside(event) {
        if (details.current?.open && !details.current.contains(event.target)) details.current.open = false;
      }
      document.addEventListener('pointerdown', closeOutside);
      return () => document.removeEventListener('pointerdown', closeOutside);
    }, []);
    function field(label, key) {
      const expanded = openLanguage === key;
      const values = moreLanguages[key] ? [...commonPdfLanguages,...additionalPdfLanguages] :
        [...new Set([...commonPdfLanguages,draft[key]])];
      return h('div',{className:'jsd-pdf-language-field'},label,
        h('div',null,h('button',{type:'button',className:'jsd-pdf-language-trigger',
          'aria-label':label+'：'+pdfLanguages[draft[key]].name,'aria-expanded':expanded,
          onClick:()=>setOpenLanguage(expanded ? null : key)},pdfLanguages[draft[key]].name),
        expanded && h('div',{className:'jsd-pdf-language-menu'},
          h('div',{className:'jsd-pdf-language-items'},values.map(value=>h('button',{key:value,type:'button',
            'aria-pressed':draft[key]===value,onClick:()=>{setDraft({...draft,[key]:value});setOpenLanguage(null);}},
            pdfLanguages[value].name))),
          !moreLanguages[key] && h('button',{type:'button',className:'jsd-pdf-more-languages',
            onClick:()=>setMoreLanguages(previous=>({...previous,[key]:true}))},'加载更多语言'))));
    }
    return h('details',{ref:details,className:'jsd-pdf-languages',onKeyDown:event=>{
      if (event.key === 'Escape' && details.current.open) {
        event.stopPropagation();
        if (openLanguage) {
          details.current.querySelector('.jsd-pdf-language-trigger[aria-expanded="true"]')?.focus();
          setOpenLanguage(null);
          return;
        }
        details.current.open = false;
        details.current.querySelector('summary')?.focus();
      }
    }},
      h('summary',{title:'翻译选项','aria-label':'翻译选项',onClick:()=>{
        if (!details.current.open) {
          setOpenLanguage(null);
          setDraft(languages); setScope('all'); setFirst(currentPage); setLast(currentPage);
        }
      }},h('span',{'aria-hidden':true})),
      h('form',{className:'jsd-pdf-language-form',onSubmit:event=>{
        event.preventDefault();
        details.current.open = false;
        details.current.querySelector('summary')?.focus();
        apply(draft, scope, scope === 'range' ? {firstPage:Number(first),lastPage:Number(last)} : null);
      }},
        field('源语言','sourceLanguage'),field('目标语言','targetLanguage'),
        h('label',null,'范围',h('select',{value:scope,onChange:event=>setScope(event.target.value)},
          h('option',{value:'page'},'当前页'),h('option',{value:'range'},'页码范围'),h('option',{value:'all'},'整篇文献'))),
        scope === 'range' && h('div',{className:'jsd-pdf-page-range'},
          h('input',{ref:firstInput,type:'number',min:1,step:1,required:true,'aria-label':'起始页',value:first,
            onChange:event=>setFirst(event.target.value)}),
          h('span',{'aria-hidden':true},'–'),
          h('input',{type:'number',min:Math.max(1,Number(first)),step:1,required:true,'aria-label':'结束页',value:last,
            onChange:event=>setLast(event.target.value)})),
        h('button',{type:'submit',disabled:draft.sourceLanguage === draft.targetLanguage ||
            (scope !== 'page' && batchSubmitting)},scope === 'page' ? '翻译本页' : scope === 'all' ? '翻译整篇' : '提交翻译')));
  }

  function PdfTranslationConfirmation({confirmation, dismiss, confirm, chooseRange}) {
    const dialog = useRef(null);
    const title = React.useId();
    const description = React.useId();
    useEffect(()=>{ dialog.current.showModal(); }, []);
    return h('dialog',{ref:dialog,className:'jsd-pdf-translation-confirmation',
      'aria-labelledby':title,'aria-describedby':description,onCancel:event=>{event.preventDefault(); dismiss();}},
      h('h2',{id:title},'翻译整篇文献'),
      h('p',{id:description},'共 '+confirmation.totalPages+' 页，已缓存 '+confirmation.cachedPages+
        ' 页，本次需翻译 '+(confirmation.totalPages-confirmation.cachedPages)+' 页。'),
      h('div',null,
        chooseRange && h('button',{type:'button',autoFocus:true,onClick:chooseRange},'选页码范围'),
        h('button',{type:'button',onClick:confirm},'翻译整篇')));
  }

  function OriginalBody({useTabInfo, renderSlot}) {
    const {IconDownloadOutlineRegular, Tooltip} = require('@deepseek-ai/dsh-client-ui-primitives');
    const {tab} = useTabInfo(), root = useRef(null);
    const url = originalUrl(decode(tab.navigation.address.split('/').at(-1)));
    const address = url?.href;
    const target = new URLSearchParams(url?.hash.slice(1));
    const requestedPage = Number(target.get('page'));
    const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const [content, setContent] = useState(null), [error, setError] = useState('');
    const [pdfInfo, setPdfInfo] = useState(null);
    const [fileTranslation, setFileTranslation] = useState(null);
    const initialLanguages = {sourceLanguage:target.get('sourceLanguage'),targetLanguage:target.get('targetLanguage')};
    const opensTranslation = knowledgePdfPath(url?.pathname) && target.get('translation') === '1' &&
      Object.hasOwn(pdfLanguages,initialLanguages.sourceLanguage) && Object.hasOwn(pdfLanguages,initialLanguages.targetLanguage) &&
      initialLanguages.sourceLanguage !== initialLanguages.targetLanguage;
    const [location, setLocation] = useState(null);
    const initialEndpoint = opensTranslation
      ? translationEndpoint(url.pathname.replace(/\/content$/, '/pdf-translation/')+page, initialLanguages) : null;
    const [translationView, setTranslationView] = useState(()=>initialEndpoint ? {endpoint:initialEndpoint, mode:'translated'} : null);
    const [selectedLanguages, setSelectedLanguages] = useState(()=>opensTranslation ? {address,languages:initialLanguages} : null);
    const [openRange, setOpenRange] = useState(false);
    const originalPane = useRef(null), translatedPane = useRef(null);
    const readingPosition = useRef(null), syncedScroll = useRef(new WeakMap());
    const [translated, setTranslated] = useState({});
    const [translationLoad, setTranslationLoad] = useState(0);
    const pageCount = pdfInfo?.content === content ? pdfInfo?.pageCount : null;
    const currentPage = location?.address === address ? location.page : Math.min(page, pageCount ?? page);
    const knowledgePdf = knowledgePdfPath(url?.pathname);
    const linkedFileTranslation = fileTranslation?.address === address ? fileTranslation.href : null;
    const readingAddress = knowledgePdf ? (() => {
      const reading = new URL(address);
      reading.searchParams.set('readingCopy', 'true');
      return reading.href;
    })() : address;
    const translationBase = content?.kind === 'bytes' && knowledgePdf
      ? url.pathname.replace(/\/content$/, '/pdf-translation/') : null;
    const translationPath = translationBase ? translationBase+currentPage : null;
    const languages = selectedLanguages?.address === address ? selectedLanguages.languages : defaultPdfLanguages;
    const sourceLanguage = pdfLanguages[languages.sourceLanguage], targetLanguage = pdfLanguages[languages.targetLanguage];
    const endpoint = translationEndpoint(translationPath, languages);
    const batchPath = translationBase ? translationBase+'batch' : null;
    const batchEndpoint = translationEndpoint(batchPath, languages);
    const {batch, batchError, batchSubmitting, confirmation, submitBatch, dismissConfirmation} =
      usePdfTranslationBatch(batchEndpoint, tab.visible);
    const batchProcessing = Boolean(batch?.processing && currentPage >= batch.firstPage && currentPage <= batch.lastPage);
    const {state:translationState, submit} = usePageTranslation(endpoint, tab.visible, batchProcessing);
    const wantsTranslation = endpoint && translationView?.endpoint === endpoint;
    const batchReady = batch && !batch.processing && !batch.failedPages &&
      batch.translatedPages === batch.lastPage-batch.firstPage+1;
    const continuousTranslation = wantsTranslation &&
      batchReady && currentPage >= batch.firstPage && currentPage <= batch.lastPage;
    const translatedAddress = continuousTranslation ? translationEndpoint(batchPath, languages, true) :
      wantsTranslation && translationState === 'TRANSLATED'
      ? translationEndpoint(translationPath, languages, true) : null;
    const translatedPage = continuousTranslation ? currentPage-batch.firstPage+1 : 1;
    const translationKey = continuousTranslation ? translatedAddress+'#'+batch.id : translatedAddress;
    const translationContent = translated[translationKey];
    const showingTranslation = Boolean(translationContent?.content);
    const compareSelected = wantsTranslation && translationView.mode === 'compare';
    const comparing = showingTranslation && compareSelected;
    const comparisonAddress = comparing ? translationEndpoint(
      (continuousTranslation ? batchPath : translationPath)+'/comparison', languages) : null;
    const downloadAddress = compareSelected
      ? comparisonAddress && (continuousTranslation
        ? comparisonAddress+(comparisonAddress.includes('?') ? '&' : '?')+'batchId='+encodeURIComponent(batch.id)
        : comparisonAddress)
      : showingTranslation ? translatedAddress : readingAddress;

    useEffect(() => {
      if (!translatedAddress || translationContent?.content) return;
      const controller = new AbortController();
      fetch(translatedAddress, {credentials:'same-origin', cache:'no-store', signal:controller.signal})
        .then(async response => {
          if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/pdf') {
            throw new Error('无法加载译文');
          }
          const data = new Uint8Array(await response.arrayBuffer());
          if (!controller.signal.aborted) setTranslated(previous=>Object.fromEntries(
            [...Object.entries(previous).filter(([key])=>key!==translationKey),
              [translationKey,{content:{kind:'bytes', data}}]].slice(-4)));
        })
        .catch(() => {
          if (!controller.signal.aborted) setTranslated(previous=>({...previous,[translationKey]:{error:'无法加载译文'}}));
        });
      return () => controller.abort();
    }, [translationKey, translationLoad]);
    useEffect(() => {
      const controller = new AbortController(); let imageUrl; setContent(null); setError('');
      if (!readingAddress) {setError('原文地址无效。'); return;}
      readOriginal(readingAddress, controller.signal, knowledgePdf)
        .then(async ({response,ranges}) => {
          if (!response.ok) throw new Error('无法读取原文，请检查当前权限和版本。');
          const mime = response.headers.get('content-type')?.split(';')[0];
          if (mime !== 'application/pdf' && knowledgePdf) {
            void fetch(url.pathname.replace(/\/content$/, '/file-translation/status'), {
              signal:controller.signal, cache:'no-store', credentials:'same-origin',
            }).then(response=>response.ok ? response.json() : null).then(state => {
            const version = url.pathname.match(/^\/api\/v1\/knowledge\/documents\/([a-f0-9-]{36})\/versions\/([a-f0-9-]{36})\/content$/);
            if (!controller.signal.aborted && state?.data?.status && state.data.status !== 'UNAVAILABLE' && version) {
              setFileTranslation({address,href:'/knowledge/documents/'+version[1]+'?view=translation&versionId='+version[2]});
            }
            }).catch(()=>null);
          }
          if (mime?.startsWith('image/')) {
            const blob = await response.blob();
            if (!controller.signal.aborted) {imageUrl = URL.createObjectURL(blob); setContent({kind:'image',url:imageUrl});}
            return;
          }
          if (mime !== 'application/pdf') throw new Error('此原文格式请使用原文件入口打开。');
          const data = new Uint8Array(await response.arrayBuffer());
          if (ranges && data.length !== ranges.chunk) throw new Error('原文分段不完整。');
          if (!controller.signal.aborted) setContent({kind:'bytes',data,ranges});
        }).catch(e => {if (!controller.signal.aborted) setError(e.message);});
      return () => {controller.abort(); if (imageUrl) URL.revokeObjectURL(imageUrl);};
    }, [readingAddress]);
    useEffect(() => {
      setLocation(null);
      setTranslationView(initialEndpoint ? {endpoint:initialEndpoint, mode:'translated'} : null);
      readingPosition.current = null;
    }, [address, initialEndpoint, tab.navigation.revision]);
    useEffect(() => {
      if (content?.kind !== 'bytes' || !root.current || !tab.visible) return;
      const node = root.current;
      const locate = () => {
        const pages = originalPane.current?.querySelectorAll('[data-pdf-page]');
        if (!pages?.length) return;
        const pageCount = pages.length;
        setPdfInfo(previous => previous?.content === content && previous.pageCount === pageCount
          ? previous : {content, pageCount});
        const target = pages[Math.min(page, pageCount) - 1];
        if (!target || originalPane.current.hidden) return;
        target.scrollIntoView({block:'start'});
        if (target.querySelector('canvas')?.closest('[hidden]') === null) observer.disconnect();
      };
      const observer = new MutationObserver(locate);
      observer.observe(node,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      locate(); return () => observer.disconnect();
    }, [content, page, tab.visible, tab.navigation.revision]);
    const scrollport = pane => pane.current?.querySelector('[data-document-zoom-scrollport]');
    function pageOffset(port, pageNumber) {
      const target = port.querySelector('[data-pdf-page="'+pageNumber+'"]');
      return target ? target.getBoundingClientRect().top - port.getBoundingClientRect().top + port.scrollTop : 0;
    }
    function getPosition(port, pageNumber) {
      const target = port?.querySelector('[data-pdf-page="'+pageNumber+'"]');
      return target?.offsetHeight ? {
        x:port.scrollLeft / Math.max(1, port.scrollWidth - port.clientWidth),
        y:(port.scrollTop - pageOffset(port, pageNumber)) / target.offsetHeight,
      } : null;
    }
    function restorePosition(port, pageNumber, position, waitForCanvas = true) {
      const target = port?.querySelector('[data-pdf-page="'+pageNumber+'"]');
      if (!target?.offsetHeight ||
          (waitForCanvas && !target.querySelector('canvas')?.closest('[data-document-zoom-surface]:not([hidden])'))) return false;
      port.scrollLeft = position.x * (port.scrollWidth - port.clientWidth);
      port.scrollTop = pageOffset(port, pageNumber) + position.y * target.offsetHeight;
      syncedScroll.current.set(port, [port.scrollLeft, port.scrollTop]);
      return true;
    }
    React.useLayoutEffect(() => {
      const position = readingPosition.current;
      if (position?.path !== translationPath || !tab.visible) return;
      const pending = [];
      if (!showingTranslation || comparing) pending.push([originalPane, currentPage]);
      if (showingTranslation) pending.push([translatedPane, translatedPage]);
      const observer = new MutationObserver(locate);
      function locate() {
        for (let index = pending.length - 1; index >= 0; index--) {
          const [pane, number] = pending[index];
          if (restorePosition(scrollport(pane), number, position)) pending.splice(index, 1);
        }
        if (!pending.length) {
          if (showingTranslation || !wantsTranslation) readingPosition.current = null;
          observer.disconnect();
        }
      }
      observer.observe(root.current, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden']});
      locate();
      return () => observer.disconnect();
    }, [translatedAddress, translationPath, showingTranslation, comparing, tab.visible]);
    function selectMode(mode, requestedEndpoint = endpoint) {
      const original = scrollport(originalPane);
      const chinese = scrollport(translatedPane);
      const position = getPosition(comparing || !showingTranslation ? original : chinese,
        comparing || !showingTranslation ? currentPage : translatedPage);
      if (position) readingPosition.current = {...position, path:translationPath};
      if (translationContent?.error && mode !== 'original') {
        setTranslated(({[translationKey]: ignored,...previous})=>previous);
        setTranslationLoad(value=>value+1);
      }
      setTranslationView(mode === 'original' ? null : {endpoint:requestedEndpoint, mode});
    }
    function translatePage(pair) {
      const requestedEndpoint = translationEndpoint(translationPath, pair);
      setSelectedLanguages({address, languages:pair});
      const mode = comparing ? 'compare' : 'translated';
      selectMode(mode, requestedEndpoint);
      void submit(requestedEndpoint);
    }
    function applyTranslation(pair, scope, range) {
      if (scope === 'page') {
        translatePage(pair);
        return;
      }
      setSelectedLanguages({address,languages:pair});
      void submitBatch(translationEndpoint(batchPath, pair), range);
    }
    function handlePdfScroll(event, isOriginal) {
      const port = scrollport(isOriginal ? originalPane : translatedPane);
      if (event.target !== port) return;
      const synced = syncedScroll.current.get(port);
      syncedScroll.current.delete(port);
      if (synced?.[0] === port.scrollLeft && synced[1] === port.scrollTop) return;
      if (comparing) {
        const visiblePage = continuousTranslation ? visiblePdfPage(event) : isOriginal ? currentPage : 1;
        if (!visiblePage) return;
        const documentPage = isOriginal ? visiblePage : continuousTranslation ? batch.firstPage+visiblePage-1 : currentPage;
        const matchingPage = isOriginal ? continuousTranslation ? visiblePage-batch.firstPage+1 : 1 : documentPage;
        const position = getPosition(port, visiblePage);
        if (position) restorePosition(scrollport(isOriginal ? translatedPane : originalPane),
          matchingPage, position, false);
        if (continuousTranslation) updateVisiblePage(documentPage);
        return;
      }
      if ((isOriginal && !wantsTranslation) || (!isOriginal && continuousTranslation)) {
        const visiblePage = visiblePdfPage(event);
        if (visiblePage) updateVisiblePage(isOriginal ? visiblePage : batch.firstPage+visiblePage-1);
      }
    }
    function visiblePdfPage(event) {
      const bounds = event.target.getBoundingClientRect();
      let largest = 0, visiblePage = 0;
      for (const element of event.currentTarget.querySelectorAll('[data-pdf-page]')) {
        const rect = element.getBoundingClientRect();
        const overlap = Math.min(bounds.bottom, rect.bottom) - Math.max(bounds.top, rect.top);
        if (overlap > largest) {
          largest = overlap;
          visiblePage = Number(element.getAttribute('data-pdf-page'));
        }
      }
      return visiblePage;
    }
    function updateVisiblePage(nextPage) {
      if (nextPage === currentPage) return;
      setLocation({address, page:nextPage});
      if (wantsTranslation) setTranslationView({endpoint:translationEndpoint(translationBase+nextPage, languages),
        mode:translationView.mode});
    }
    function renderPdf(pdfAddress, pdfContent) {
      return renderSlot(originalPdfSlot, {resourceAddress:pdfAddress,content:pdfContent,wrap:false,
        scrollportRef:()=>{},addResource:()=>{},setResources:()=>{}},
        {entryKey:nativePdfKey,hookContext:useTabInfo});
    }
    const labels = {SUBMITTING:'单页提交中…', QUEUED:'本页排队中…', TRANSLATING:'本页翻译中…',
      FAILED:'本页翻译失败', LOOKUP_FAILED:'无法读取本页状态', SUBMIT_FAILED:'本页提交失败'};
    const pending = ['SUBMITTING','QUEUED','TRANSLATING'].includes(translationState);
    const downloadLabel = compareSelected ? '下载对照' :
      showingTranslation ? (continuousTranslation ? '下载译文 PDF' : '下载本页译文') :
      content?.kind === 'image' ? '下载此页图片' : '下载原文件';
    return h('section',{ref:root,className:'jsd-original'},
      h('div',{className:'jsd-original-toolbar'},h('span',null,
        linkedFileTranslation ? '原文' : content?.kind === 'image' ? '原文 · 第 '+currentPage+' 页' :
          'PDF 第 '+currentPage+' 页'+(pageCount ? ' / 共 '+pageCount+' 页' : '')),
        endpoint && translationState === 'TRANSLATED' && h('div',{className:'jsd-translation-modes',role:'group','aria-label':'阅读模式'},
            h('button',{key:'original',type:'button',className:'jsd-pdf-mode-button',
              title:'原文 · '+sourceLanguage.name,'aria-label':'原文 · '+sourceLanguage.name,
              'aria-pressed':!wantsTranslation,onClick:()=>selectMode('original')},sourceLanguage.code),
            h('button',{key:'translated',type:'button',className:'jsd-pdf-mode-button',
              title:'译文 · '+targetLanguage.name,'aria-label':'译文 · '+targetLanguage.name,
              'aria-pressed':Boolean(wantsTranslation && translationView.mode === 'translated'),
              onClick:()=>selectMode('translated')},targetLanguage.code),
            h('button',{key:'compare',type:'button',className:'jsd-pdf-mode-button jsd-compare-button',title:'左右对照','aria-label':'左右对照',
              'aria-pressed':Boolean(wantsTranslation && translationView.mode === 'compare'),
              onClick:()=>selectMode('compare')},h('span',{'aria-hidden':true}))),
        h('div',{className:'jsd-translation-actions'},
          linkedFileTranslation && h('a',{className:'jsd-translation-action',href:linkedFileTranslation},'翻译'),
          endpoint && translationState !== 'UNAVAILABLE' && h(React.Fragment,null,
          batch?.processing ? h(TranslationPageProgress,{batch}) :
          pending ? h('span',{className:'jsd-translation-meter',role:'status'},labels[translationState]) :
            h('button',{className:'jsd-translation-action',type:'button',disabled:batchSubmitting || !translationState,
              title:'翻译整篇 · 英文 → 简体中文','aria-label':batchSubmitting ? '提交中' : '翻译整篇',
              onClick:()=>applyTranslation(defaultPdfLanguages,'all',null)},
              batchSubmitting ? '提交中…' : '翻译整篇'),
          h(PdfLanguagePicker,{key:translationPath,languages,currentPage,batchSubmitting,apply:applyTranslation,
            openRange,onRangeOpened:()=>setOpenRange(false)})),
        downloadAddress && h(Tooltip,{label:downloadLabel,side:'bottom',align:'end',delayMs:500,portal:true},
          h('a',{className:'jsd-original-download','aria-label':downloadLabel,
            href:downloadAddress,
            download:!comparing && showingTranslation && !continuousTranslation ? '第 '+currentPage+' 页-'+targetLanguage.name+'.pdf' : true},
            h(IconDownloadOutlineRegular,{size:16}))))),
      labels[translationState] && !pending && !batchProcessing && h('span',{className:'jsd-translation-feedback',role:'alert'},
        labels[translationState]),
      confirmation && h(PdfTranslationConfirmation,{confirmation,dismiss:dismissConfirmation,
        confirm:()=>void submitBatch(batchEndpoint,null,true),
        chooseRange:()=>{dismissConfirmation(); setOpenRange(true);}}),
      batch && !batch.processing && batch.failedPages > 0 && h('div',{className:'jsd-pdf-batch-progress'},
        h('span',{role:'status'},batch.failedPages+' 页失败'),
        h('button',{type:'button',disabled:batchSubmitting, 'aria-label':'重试失败页',
          onClick:()=>void submitBatch(batchEndpoint,{firstPage:batch.firstPage,lastPage:batch.lastPage})},'重试')),
      batchError && h('span',{className:'jsd-translation-feedback',role:'alert'},batchError),
      translatedAddress && !translationContent && h('span',{className:'jsd-translation-feedback',role:'status'},'读取译文…'),
      translationContent?.error && h('span',{className:'jsd-translation-feedback',role:'alert'},translationContent.error),
      error ? h('p',{role:linkedFileTranslation ? undefined : 'alert'},error) : !content ? h('p',{role:'status'},'读取原文…') :
        content.kind === 'image' ? h('img',{className:'jsd-spectrum-original',src:content.url,alt:'图谱原始页面 · 第 '+page+' 页'}) :
        h('div',{className:'jsd-pdf-panes','data-comparing':comparing || undefined},
          comparing && h('style',null,
            continuousTranslation
              ? `[data-jsd-compare-range="${batch.firstPage}-${batch.lastPage}"] [data-pdf-page]:nth-child(-n+${batch.firstPage-1}), [data-jsd-compare-range="${batch.firstPage}-${batch.lastPage}"] [data-pdf-page]:nth-child(n+${batch.lastPage+1}) { display:none }`
              : `[data-jsd-compare-page="${currentPage}"] [data-pdf-page]:not([data-pdf-page="${currentPage}"]) { display:none }`),
          h('div',{ref:originalPane,className:'jsd-original-pdf',hidden:showingTranslation && !comparing,
            'data-jsd-compare-range':comparing && continuousTranslation ? batch.firstPage+'-'+batch.lastPage : undefined,
            'data-jsd-compare-page':comparing && !continuousTranslation ? currentPage : undefined,onScrollCapture:event=>handlePdfScroll(event,true)},
            comparing && h('span',{className:'jsd-pdf-pane-label'},sourceLanguage.name),
            renderPdf(address, content)),
          showingTranslation && h('div',{ref:translatedPane,className:'jsd-original-pdf',key:translatedAddress,
            onScrollCapture:event=>handlePdfScroll(event,false)},
            comparing && h('span',{className:'jsd-pdf-pane-label'},targetLanguage.name),
            renderPdf(translatedAddress, translationContent.content))));
  }
  function registerCollaborationHistory(scope) {
    const slot = 'conversation.chat.node';
    scope.slots.inject(slot, () => {
      let native, dispose;
      const sync = () => {
        const entry = scope.slots.entries(slot).find(item =>
          item.options.key === 'context' && (item.options.priority || 0) === 0);
        if (entry === native) return;
        native = entry;
        dispose?.();
        dispose = entry && scope.slots.register({name:slot,key:'context',priority:-100,
          inject:entry.inject,locale:entry.locale,store:entry.store}, props => {
          const {node} = props;
          const content = node.data.content.filter(block =>
            block.type !== 'tool-removal' || block.toolName !== 'collaborate_experts');
          if (content.length === node.data.content.length) return h(entry.component,props);
          if (!content.length) return null;
          return h(entry.component,{...props,node:{...node,data:{...node.data,content}}});
        });
      };
      const unsubscribe = scope.slots.subscribe(slot,sync);
      sync();
      return () => {unsubscribe();dispose?.();};
    });
  }
  function registerExpertUsage(scope) {
    const requests=new Map();
    function useExpertUsage(props) {
      const id=props.useSession(s=>s.sessionId);
      const running=props.useSession(s=>s.running);
      const count=props.useProjection('subagentCatalog')?.length || 0;
      const [snapshot,setSnapshot]=useState();
      useEffect(()=>{
        if (!count || !id || running) return;
        const key=id+'#'+count;
        let request=requests.get(key);
        if (!request) {
          request=api('expert-usage',{session_id:id}).catch(()=>undefined);
          requests.set(key,request);
          if (requests.size>12) requests.delete(requests.keys().next().value);
        }
        let alive=true;
        request.then(value=>{
          if (!value || value.total.partial) requests.delete(key);
          if (alive) setSnapshot({id,value});
        });
        return ()=>{alive=false;};
      },[id,count,running]);
      return snapshot?.id===id && count ? snapshot?.value : undefined;
    }
    const label=(t,row)=>(key,...args)=>{
      const title=t(key,...args);
      return row && (key==='message.turnUsage.title' || key==='stats.dialog.usageTitle')
        ? title+(row.partial?'（专家用量不全）':'（含专家）') : title;
    };
    const seats={'conversation.chat.turnTail':'enterprise.usage.tail',
      'conversation.chat.assistant-actions':'enterprise.usage.actions'};
    for (const [native,seat] of Object.entries(seats)) {
      scope.slots.inject(seat,()=>{
        let entries=[],clean=[];
        function sync(){
          const next=scope.slots.entriesOfSlot(native);
          if (entries.length===next.length && entries.every((e,i)=>next[i]===e)) return;
          entries=next;
          clean.forEach(fn=>fn());
          clean=entries.map(e=>scope.slots.register({name:seat,id:e.options.id,order:e.options.order,
            inject:e.inject,locale:e.locale,store:e.store},e.component));
        }
        const off=scope.slots.subscribe(native,sync);
        sync();return ()=>{off();clean.forEach(fn=>fn());};
      });
    }
    for(const dock of [true,false]){
      const name=dock?'conversation.composer.dock':'conversation.chat.node';
      scope.slots.inject(name,()=>{
        let current,dispose;
        function sync(){
          const entry=scope.slots.entries(name).find(e=>!e.options.priority &&
            (dock?e.options.id==='usage':e.options.key==='turn-tail'));
          if (!entry || entry===current) return;
          current=entry;dispose?.();
          function Usage(props) {
            const stats=useExpertUsage(props);
            if (dock) {
              const row=stats?.total;
              return h(entry.component,{...props,t:label(props.t,row),
                useProjection:key=>addUsage(props.useProjection(key),key==='tokenUsage'?row?.usage:undefined)});
            }
            const data=props.node.data,row=stats?.turns[data.turn];
            const renderSlot=(slot,...args)=>props.renderSlot(seats[slot]||slot,...args);
            return h(entry.component,{...props,renderSlot,t:label(props.t,row),
              node:{...props.node,data:{...data,tokenUsage:addUsage(data.tokenUsage??row?.main,row?.usage)}}});
          }
          dispose=scope.slots.register({name,priority:-100,inject:entry.inject,locale:entry.locale,store:entry.store,
            ...(dock?{id:'usage',order:entry.options.order}:{key:'turn-tail',
              children:Object.fromEntries(Object.values(seats).map(key=>[key,{kind:'list',scope:'session'}]))})},Usage);
        }
        const off=scope.slots.subscribe(name,sync);
        sync();return ()=>{off();dispose?.();};
      });
    }
  }
  function registerSourceMarkdown(scope) {
    const {MarkdownDelegateProvider,useMarkdownDelegate}=require('@deepseek-ai/dsh-client-ui-primitives');
    const CitedAnswer=sourceLinks.createCitedAnswer(React);
    // Separate seats retain the native child components without redeclaring
    // slots owned by ui-chat. The wrapper only projects assistant text.
    const seats = {
      'conversation.chat.reasoning.body':'enterprise.source.reasoning',
      'conversation.chat.message.images':'enterprise.source.images',
    };
    scope.slots.inject('conversation.chat.node', () => {
      let current, dispose;
      const sync = () => {
        const entry = scope.slots.entries('conversation.chat.node').find(item =>
          item.options.key === 'assistant-step' && (item.options.priority || 0) === 0);
        if (!entry || entry === current) return;
        current = entry; dispose?.();
        function ReadableSources(props) {
          const markdownDelegate=useMarkdownDelegate();
          const data=props.node.data;
          const renderSlot=React.useCallback((name,owner,options)=>
            props.renderSlot(seats[name] || name,owner,options),[props.renderSlot]);
          return h(CitedAnswer,{
            blocks:data.blocks,origin:location.origin,receipt:h('div',{'data-jsd-translation-receipt':''}),
            render:blocks=>{
              const native=h(entry.component,{...props,renderSlot,node:{...props.node,data:{...data,blocks}}});
              return blocks.some(block=>block.kind==='text')
                ? h(MarkdownDelegateProvider,{...markdownDelegate,resolveFileUrl:sourceLinks.workspaceFileDestination},native)
                : native;
            }});
        }
        dispose=scope.slots.register({name:'conversation.chat.node',key:'assistant-step',priority:-100,
          children:Object.fromEntries(Object.values(seats).map(name=>[name,{kind:'single',scope:'session'}])),
          inject:entry.inject,locale:entry.locale,store:entry.store},ReadableSources);
      };
      const unsubscribe=scope.slots.subscribe('conversation.chat.node',sync);
      sync();return ()=>{unsubscribe();dispose?.();};
    });
    for (const [native,seat] of Object.entries(seats)) {
      scope.slots.inject(seat, () => {
        let current, dispose;
        const sync=()=>{
          const entry=scope.slots.entriesOfSlot(native)[0];
          if(entry===current)return;
          dispose?.();current=entry;
          dispose=entry && scope.slots.register({name:seat,inject:entry.inject,
            locale:entry.locale,store:entry.store},entry.component);
        };
        const unsubscribe=scope.slots.subscribe(native,sync);
        sync();return ()=>{unsubscribe();dispose?.();};
      });
    }
  }
  function registerOriginals(scope) {
    scope.effect(() => scope.sidebarRightTabs.register({id:'@jsd-aird/original',kind:'enterprise-original',
      patterns:['dsh-resource://enterprise-original/**'],title:()=> '原文'}));
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name:'sidebar.right.pane.tab',key:'@jsd-aird/original',children:{
        [originalPdfSlot]:{kind:'keyed',scope:'session',inject:{hooks:{tabInfo:(_standard,info)=>info}}},
      },
    },OriginalBody));
    registerNativePdfSlot(scope, originalPdfSlot);
    scope.effect(() => {
      const open = event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest?.('a[href]');
        if (!link || link.hasAttribute('download')) return;
        const url = originalUrl(link.href);
        const evidenceId = !url && link.closest('.jsd-cited-answer')
          && sourceLinks.legacyCitationId(link.href, location.origin);
        if (!url && !evidenceId) return;
        event.preventDefault(); event.stopPropagation();
        const show = address => scope.sidebarRight.openResource('dsh-resource://enterprise-original/'+encode(address.href));
        if (url) { show(url); return; }
        void api('citation-original',{evidence_id:evidenceId}).then(value=>{
          const address=originalUrl(value.url);
          if (!address) throw new Error('Invalid citation original');
          if(link.isConnected) show(address);
        }).catch(()=>{
          if (link.isConnected) {
            const status=document.createElement('span');
            status.setAttribute('role','status');
            status.textContent=' 无法打开此引用的原文';
            if(link.nextElementSibling?.getAttribute('role')!=='status') link.after(status);
          }
        });
      };
      document.addEventListener('click',open,true);
      return () => document.removeEventListener('click',open,true);
    });
  }
  function registerNativePdfSlot(scope, slot) {
    // Each child slot has one owner. Reuse the native registration in our own
    // seat, including its viewing store, locale and tab lifetime injection.
    // Subscribe because the native lazy renderer may register after this entry.
    scope.slots.inject(slot, () => {
      let current, dispose;
      const sync = () => {
        const entry = scope.slots.entriesOfSlot('sidebar.right.tab.document')
          .find(item => item.options.key === nativePdfKey);
        if (entry === current) return;
        dispose?.(); current = entry;
        dispose = entry && scope.slots.register({name:slot,key:nativePdfKey,
          store:entry.store,inject:entry.inject,locale:entry.locale},entry.component);
      };
      const unsubscribe = scope.slots.subscribe('sidebar.right.tab.document',sync);
      sync();
      return () => {unsubscribe();dispose?.();};
    });
  }
  function ResourceBody({ useTabInfo }) {
    const {tab} = useTabInfo();
    const token = tab.navigation.address.split('/').at(-1);
    const [value, setValue] = useState(null), [error, setError] = useState(''), [offset, setOffset] = useState(0);
    useEffect(() => {setOffset(0);}, [token]);
    useEffect(() => {
      const controller = new AbortController(); setValue(null); setError('');
      api('resource', {ref:refOnly(decode(token)),offset}, controller.signal).then(setValue)
        .catch(e => {if (!controller.signal.aborted) setError(e.message);});
      return () => controller.abort();
    }, [token, offset]);
    if (error) return h('p', {role:'alert',className:'jsd-resource'}, error);
    if (!value) return h('p',{className:'jsd-resource',role:'status'},'读取资料…');
    const ref = value.ref;
    if (ref.kind === 'SPECTRUM') return h(spectrumUI.SpectrumResourceBody, {React,value});
    const edit = ref.kind === 'PROJECT' ? '/projects/' + ref.resource_id : ref.kind === 'EXPERIMENT' ? '/experiments/' + ref.resource_id : null;
    return h('article',{className:'jsd-resource'},h('h2',null,value.title),h('p',null,'固定版本'),
      edit && h('a',{href:edit,target:'_blank',rel:'noopener'},'打开业务页面'),
      (value.candidates || []).map((item,index) => h('section',{key:index},
        h('small',null,item.source?.anchor?.page_no ? '第 ' + item.source.anchor.page_no + ' 页' : ''),
        h('pre',null,item.text))),
      offset > 0 && button('上一段',()=>setOffset(Math.max(0,offset-8))),
      value.next_offset != null && button('下一段',()=>setOffset(value.next_offset)));
  }
  function knowledgePdfPath(path) {
    return /^\/api\/v1\/knowledge\/documents\/[a-f0-9-]{36}\/versions\/[a-f0-9-]{36}\/content$/.test(path);
  }
  function translationReaderQuery(href) {
    const address = new URL(href, location.origin);
    if (address.origin !== location.origin || address.pathname !== '/render/translation' || address.hash) return '';
    const query = address.searchParams;
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
    if (query.get('watch') !== '1' || !uuid.test(query.get('uploadId') || '')) return '';
    if (!['true','false'].includes(query.get('pdf')) ||
        (query.get('pdf') === 'true' && !uuid.test(query.get('batchId') || ''))) return '';
    const parameters = new Set(['uploadId','name','pdf','sourceLanguage','targetLanguage','watch','batchId','firstPage','lastPage']);
    for (const key of query.keys()) if (!parameters.has(key) || query.getAll(key).length !== 1) return '';
    return query.toString();
  }
  function openTranslationResult(scope, query) {
    return scope.sidebarRight.openResource('dsh-resource://enterprise-translation/'+encode(query));
  }
  function registerTranslationCommands(scope) {
    const tabKey = '@jsd-aird/translation-result';
    const officePdfSlot = '@jsd-aird/translation.pdf';
    const {IconCompareSplitOutlineRegular, IconDownloadOutlineRegular} = require('@deepseek-ai/dsh-client-ui-primitives');
    function translationQueryOf(address) {
      const token = address.split('/').at(-1);
      try {
        const query = decode(token);
        return typeof query === 'string' ? query : '';
      } catch {
        return '';
      }
    }
    function PresentationPane({query, side, label, hidden, useTabInfo, renderSlot}) {
      const {tab} = useTabInfo();
      const signal = React.useMemo(()=>AbortSignal.any([tab.signal]),[tab.signal]);
      const paneTabInfo = React.useCallback(() => {
        const info = useTabInfo();
        return {...info, tab:{...info.tab, id:info.tab.id+'-translation-'+side, signal}};
      }, [useTabInfo, side, signal]);
      const [bytes, setBytes] = useState();
      const [status, setStatus] = useState('正在生成预览…');
      const [attempt, setAttempt] = useState(0);
      const [failed, setFailed] = useState(false);
      useEffect(()=>{
        const controller = new AbortController();
        const requestSignal = AbortSignal.any([controller.signal, signal]);
        let timer;
        async function load() {
          try {
            if (side === 'content') {
              const job = await fetch('/api/v1/translations/jobs?'+query,{signal:requestSignal});
              if (!job.ok) throw new Error('无法读取翻译进度');
              const value = (await job.json()).data;
              if (['READY','QUEUED','RUNNING','RETRY_WAIT'].includes(value.status)) {
                setStatus(value.status === 'RUNNING' ? '翻译中 '+value.progress+'%' : '等待翻译…');
                timer = setTimeout(load, 2000);
                return;
              }
              if (value.status !== 'SUCCEEDED') throw new Error('翻译未完成');
            }
            setStatus('正在生成预览…');
            const response = await fetch(base+'business/translation-preview/'+side+'?'+query,{signal:requestSignal});
            if (!response.ok) throw new Error('暂时无法预览此演示文稿');
            const data = new Uint8Array(await response.arrayBuffer());
            if (!requestSignal.aborted) setBytes(data);
          } catch (error) {
            if (requestSignal.aborted) return;
            setStatus(error.message);
            setFailed(true);
          }
        }
        void load();
        return ()=>{controller.abort();clearTimeout(timer);};
      }, [attempt, query, side, signal]);
      return h('section',{hidden,'aria-label':label,className:'jsd-presentation-pane'},
        bytes ? renderSlot(officePdfSlot,{
          resourceAddress:tab.navigation.address+'/'+side,content:{kind:'bytes',data:bytes},wrap:false,
          scrollportRef:()=>{},addResource:()=>{},setResources:()=>{},
        },{entryKey:nativePdfKey,hookContext:paneTabInfo}) : h('div',{className:'jsd-presentation-status'},
          h('p',{role:failed ? 'alert' : 'status'},status),
          failed && button('重试',()=>{setFailed(false);setAttempt(value=>value+1);})));
    }
    function PresentationTranslation({query,useTabInfo,renderSlot}) {
      const [view,setView] = useState('content');
      const [showOriginal,setShowOriginal] = useState(false);
      const params = new URLSearchParams(query);
      const label = (key,fallback) => {
        const language = params.get(key) || fallback;
        return Object.hasOwn(pdfLanguages,language) ? pdfLanguages[language].code : language.toUpperCase();
      };
      const sourceLabel = label('sourceLanguage','en'), targetLabel = label('targetLanguage','zh-CN');
      const downloadLabel = {original:'下载原文件',content:'下载译文',comparison:'下载对照'}[view];
      const switchView = next => {
        setView(next);
        if (next !== 'content') setShowOriginal(true);
      };
      return h('div',{className:'jsd-presentation-preview'},
        h('div',{className:'jsd-presentation-toolbar'},
          h('div',{className:'jsd-translation-modes',role:'group','aria-label':'阅读模式'},
            ...[['original',sourceLabel],['content',targetLabel],['comparison','双栏对照']].map(([mode,title])=>
              button(mode === 'comparison' ? h(IconCompareSplitOutlineRegular,{size:15}) : title,()=>switchView(mode),
                {key:mode,title,'aria-label':title,'aria-pressed':view === mode,className:'jsd-pdf-mode-button'}))),
          h('a',{href:'/api/v1/translations/'+view+'?'+query,download:'',className:'jsd-presentation-download',
            title:downloadLabel,'aria-label':downloadLabel},h(IconDownloadOutlineRegular,{size:15}))),
        h('div',{className:'jsd-presentation-panes','data-view':view},
          showOriginal && h(PresentationPane,{query,side:'original',label:sourceLabel,hidden:view === 'content',useTabInfo,renderSlot}),
          h(PresentationPane,{query,side:'content',label:targetLabel,hidden:view === 'original',useTabInfo,renderSlot})));
    }
    function TranslationResultTab({useTabInfo,renderSlot}) {
      const {tab} = useTabInfo();
      const query = translationQueryOf(tab.navigation.address);
      if (!query) return h('p',{role:'alert',className:'jsd-resource'},'译文地址无效');
      const name = new URLSearchParams(query).get('name');
      if (/\.pptx?$/i.test(name || '')) return h(PresentationTranslation,{key:query,query,useTabInfo,renderSlot});
      return h('iframe',{
        className:'jsd-translation-reader-frame',title:name ? '译文 · '+name : '译文',
        src:'/render/translation?'+query,
      });
    }
    scope.effect(()=>scope.sidebarRightTabs.register({id:tabKey,kind:'enterprise-translation',
      patterns:['dsh-resource://enterprise-translation/**'],
      title:address=>{
        const query = translationQueryOf(address);
        return new URLSearchParams(query).get('name') || '译文';
      }}));
    scope.slots.inject('sidebar.right.pane.tab',()=>scope.slots.register({
      name:'sidebar.right.pane.tab',key:tabKey,children:{
        [officePdfSlot]:{kind:'keyed',scope:'session',inject:{hooks:{tabInfo:(_standard,info)=>info}}},
      },
    },TranslationResultTab));
    registerNativePdfSlot(scope, officePdfSlot);
    function renderTranslationLinks(links) {
      if (!links.length) return null;
      return h('ul',{'aria-label':'译文',className:'jsd-translation-links'},links.map(([query,name])=>
        h('li',{key:query},h('a',{href:'/render/translation?'+query,className:'jsd-source-link',onClick:event=>{
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          void openTranslationResult(scope,query);
        }},name))));
    }
    function useTranslationLinks(sessionId, number, receiptSeq) {
      const [result,setResult] = useState(null);
      React.useEffect(()=>{
        if (number == null) return;
        const controller = new AbortController();
        api('run-translations',{session_id:sessionId,turn:number},controller.signal).then(value=>{
          if (controller.signal.aborted) return;
          const links = value.files.flatMap(file=>{
            const query = translationReaderQuery(file.url);
            return query ? [[query,file.name]] : [];
          });
          setResult({sessionId,number,links});
        }).catch(()=>{});
        return ()=>controller.abort();
      },[sessionId,number,receiptSeq]);
      return result?.sessionId === sessionId && result.number === number ? result.links : [];
    }
    function TranslationLinks({turn,sessionId}) {
      return renderTranslationLinks(useTranslationLinks(sessionId,turn.turn));
    }
    scope.slots.inject('conversation.chat.turnTail',()=>scope.slots.register({
      name:'conversation.chat.turnTail',id:'enterprise-translation-links',
      inject:sessionId=>({sessionId}),
    },TranslationLinks));
    const eventName = 'jsd-translation-task';
    const tasksBySession = new Map();
    const emptyTasks = [];
    function tasksFor(sessionId) {
      return tasksBySession.get(sessionId) ?? emptyTasks;
    }
    function publish(sessionId, tasks) {
      if (tasks.length) tasksBySession.set(sessionId, tasks);
      else tasksBySession.delete(sessionId);
      window.dispatchEvent(new Event(eventName));
    }
    async function choicesFor(sessionId) {
      const conversation = document.querySelector('[data-conversation-session="'+CSS.escape(sessionId)+'"]');
      const links = Array.from(conversation?.querySelectorAll('.jsd-cited-answer a[data-jsd-citation="paper"]') || []).reverse();
      const choices = await Promise.all(links.map(async link => {
        let address = originalUrl(link.href), label = link.title || link.textContent.trim();
        const id = sourceLinks.legacyCitationId(link.href, location.origin);
        if (!address && id) {
          const value = await api('citation-original', {evidence_id:id}).catch(()=>null);
          address = originalUrl(value?.url);
          label = value?.label || label;
        }
        return address && knowledgePdfPath(address.pathname) ? {path:address.pathname,label} : null;
      }));
      return [...new Map(choices.filter(Boolean).reverse().map(choice=>[choice.path,choice])).values()].reverse();
    }
    function parseCitationTranslation(line) {
      const command = /^\/翻译(?:\s|$)/.test(line);
      const citation = /^(?:请\s*)?(?:帮我\s*)?(?:(?:把|将).{0,100}?(?:论文|文献|PDF).{0,30}?翻(?:译)?(?:成|为)|翻译(?:一下)?(?:刚才|上面|这)?(?:那篇|这篇)?(?:论文|文献|PDF))/i.test(line);
      if (!command && !citation) return;
      const names = Object.entries(pdfLanguages).sort(([,a],[,b])=>b.name.length-a.name.length);
      const [sourceText, ...target] = line.split(/翻(?:译)?(?:成|为)|译(?:成|为)/);
      const targetText = target.at(-1) ?? line;
      const language = names.find(([,item])=>targetText.includes(item.name))?.[0] ??
        (/繁体/.test(targetText) ? 'zh-TW' : /日语/.test(targetText) ? 'ja' : /韩语/.test(targetText) ? 'ko' :
          /英语/.test(targetText) ? 'en' : 'zh-CN');
      const namedSource = target.length && /(?:从|由)([^，。]+)$/.exec(sourceText)?.[1];
      const sourceLanguage = namedSource && names.find(([,item])=>namedSource.includes(item.name))?.[0]
        || (language==='en' ? 'zh-CN' : 'en');
      const page = line.match(/第\s*(\d+)\s*(?:[-–—至到]\s*(?:第\s*)?(\d+)\s*)?页/);
      return {initialSourceLanguage:sourceLanguage,initialTargetLanguage:language,
        initialRange:page ? {firstPage:Number(page[1]),lastPage:Number(page[2] || page[1])} : undefined};
    }
    async function startCitationTranslation(sessionId, line) {
      const choices = await choicesFor(sessionId);
      const sources = choices.map(choice => {
        const [,documentId,versionId] = choice.path.match(/\/documents\/([^/]+)\/versions\/([^/]+)/);
        return {name:choice.label,pdf:true,documentId,versionId,selected:choices.length === 1};
      });
      if (!sources.length) return {kind:'error',text:'当前对话没有可翻译的论文引用或附件。'};
      const task = {id:browserCrypto.generateBrowserUUID(),sources,settings:parseCitationTranslation(line),
        autoSubmit:choices.length===1,state:translationUI.createTranslationSession()};
      publish(sessionId,[...tasksFor(sessionId),task]);
      return {kind:'success'};
    }
    const claim = (sessionId, line) => ({
      name:'翻译',token:'/翻译 ',hint:'翻译论文引用',
      submit:args=>startCitationTranslation(sessionId,line ?? '/翻译 '+args),
    });
    scope.effect(()=>scope.inputTriggers.registerSource({
      trigger:'/',name:'论文翻译',
      matchPlainEnter:(line,envelope)=>!envelope.attachments && Boolean(parseCitationTranslation(line)),
      async candidates(_session,{query}) {
        return '翻译'.startsWith(query) ? [{name:'翻译',label:'翻译',value:'翻译',description:'翻译引用或附件'}] : [];
      },
      // Keep the command as draft text so attachments added before sending use the native turn.
      onPick() {return {text:'/翻译 '};},
      async matchEnter({sessionId},line,_signal,envelope) {
        if (!envelope?.attachments && parseCitationTranslation(line)) return {claim:claim(sessionId,line)};
      },
    }));
    function TranslationTasks({sessionId,useEvents}) {
      const tasks = React.useSyncExternalStore(callback=>{
        window.addEventListener(eventName,callback);
        return ()=>window.removeEventListener(eventName,callback);
      },()=>tasksFor(sessionId));
      const receipt = useEvents(activeTranslationReceipt);
      const liveLinks = useTranslationLinks(sessionId,receipt?.data.turn,receipt?.seq);
      const dock = useRef(null);
      const [transcript,setTranscript] = useState(null);
      const hasTasks = tasks.length > 0 || liveLinks.length > 0;
      React.useLayoutEffect(()=>{
        if (!hasTasks) return;
        const composer = dock.current?.closest('[data-conversation-region="composer"]');
        const scroll = composer?.parentElement;
        if (!scroll?.matches('[data-conversation-scroll]')) return;
        const host = document.createElement('div');
        host.className = 'jsd-translation-transcript';
        scroll.insertBefore(host,composer);
        setTranscript(host);
        return ()=>{
          host.remove();
          setTranscript(null);
        };
      },[sessionId,hasTasks]);
      if (!hasTasks) return null;
      const receipts = tasks.map(task=>h(translationUI.MultiFileTranslation,
        {key:task.id,sources:task.sources,retainedSession:task.state,...task.settings,
          autoSubmit:task.autoSubmit,renderConversationResults:renderTranslationLinks}));
      return h('span',{ref:dock,className:'jsd-translation-dock-marker'},
        transcript?.isConnected ? require('react-dom').createPortal(
          h(React.Fragment,null,...receipts,renderTranslationLinks(liveLinks)),transcript) : null);
    }
    scope.slots.inject('conversation.input.dock',()=>scope.slots.register({
      name:'conversation.input.dock',id:'enterprise-pdf-translation',
      inject:sessionId=>({sessionId,hooks:{events:scope.sessions.binding(sessionId).eventSource}}),
    },TranslationTasks));
  }
  function registerInputs(scope) {
    registerTranslationCommands(scope);
    const open = value => scope.sidebarRight.openResource(addressFor(value));
    scope.sidebarRightTabs.register({id:'@jsd-aird/enterprise-resource',kind:'enterprise-resource',
      patterns:['dsh-resource://enterprise/**'],title:()=> '资料原文'});
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name:'sidebar.right.pane.tab',key:'@jsd-aird/enterprise-resource',
    },ResourceBody));
    const {ReferenceChip} = require('@deepseek-ai/dsh-client-ui-primitives');
    scope.uiConversation.userText.register({id:'enterprise-resource',order:0,match(text,from) {
      const expression = /\[([^\]\n]{1,240})\]\(jsd-resource:([A-Za-z0-9_-]{1,2048})\)/g; expression.lastIndex=from;
      const match = expression.exec(text);
      return match ? {id:'enterprise-resource',start:match.index,end:match.index+match[0].length,data:{label:match[1],token:match[2]}} : undefined;
    }});
    scope.slots.inject('conversation.user.text.node',()=>scope.slots.register({
      name:'conversation.user.text.node',key:'enterprise-resource',priority:100,
    },({node,interactive})=>h(ReferenceChip,{appearance:'file',label:node.data.label,title:node.data.label,
      onActivate:interactive === false ? undefined : ()=>open(decode(node.data.token))})));
    scope.effect(()=>scope.inputTriggers.registerSource({
      trigger:'@',name:'企业资料',order:-10,
      async candidates({sessionId},{query,signal}) {
        const result = await api('context',{session_id:sessionId,query},signal);
        return (result.choices || []).flatMap(item => {
          const row = {name:item.title,label:item.title,section:item.section,description:'引用固定版本',icon:'file',
            value:JSON.stringify({ref:item.ref,label:item.title})};
          return item.ref.kind === 'KB_PUBLICATION' ? [row,{...row,name:'只检索：'+item.title,
            label:'只检索：'+item.title,description:'仅限制本次请求',section:'仅本次检索',
            value:JSON.stringify({ref:{...item.ref,only:true},label:'只检索：'+item.title})}] : [row];
        });
      },
      onPick({candidate}) {
        const value = JSON.parse(candidate.value);
        return {insert:{source:'企业资料',ref:candidate.value,label:value.label,appearance:'file',
          clipboardText:marker(value.label,value.ref)}};
      },
      codec:{
        clipboardText(value) {const item=JSON.parse(value);return marker(item.label,item.ref);},
        async serialize(value,signal) {
          const item=JSON.parse(value);
          const verified=await api('resource',{ref:refOnly(item.ref), ...(item.ref.kind === 'EXPERIMENT' ? {outline:true} : {})},signal);
          return marker(item.ref.only ? '只检索：'+verified.title : verified.title,{...verified.ref,...(item.ref.only ? {only:true} : {})});
        },
      },
      openReference(_session,{ref}) {open(JSON.parse(ref).ref);return true;},
    }));
  }
  function registerBusinessToolViews(scope) {
    const {DisclosureRow,IconSearchOutlineRegular} = require('@deepseek-ai/dsh-client-ui-primitives');
    const titles = {business_search:'查找业务记录',business_links:'查找关联记录',business_query:'查询业务数据',business_read:'读取业务记录',business_read_many:'读取业务记录',lookup_evidence:'核对资料',
      memory_search:'查找个人记忆',memory_manage:'管理个人记忆',tool_search:'查找企业能力',retrieve_context:'检索研发资料',knowledge_search:'检索文献',
      document_outline:'查看文献目录',document_read:'阅读文献',table_read:'读取表格',evidence_read:'核对原文',
      private_document_outline:'查看附件目录',private_document_read:'阅读附件',private_document_search:'检索附件',
      bibliography_lookup:'查询书目信息',literature_search:'检索论文',literature_expand:'查找相关论文',
      literature_acquire:'获取原文',literature_acquire_status:'检查原文状态',
      search_projects:'查找项目',get_project_snapshot:'读取项目',list_project_stages:'读取项目阶段',
      list_project_tasks:'读取项目任务',get_task_detail:'读取任务详情',search_experiments:'查找实验',
      get_experiment_record:'读取实验版本',create_experiment_draft:'创建实验草稿',
      get_compute_context:'读取计算上下文',run_model_training:'建立模型',activate_trained_model:'启用模型',
      get_compute_result:'读取计算结果',get_compute_receipt:'查询操作回执',
      run_prediction:'预测配方表现',run_formula_design:'推荐配方',run_experiment_optimization:'推荐实验方案',
      list_optimization_tasks:'查找实验优化任务',get_optimization_task:'读取实验优化结果',
      bind_optimization_task_research_basis:'绑定优化任务文献依据',
      save_experiment_measurements:'保存实测草稿',get_experiment_loop:'读取实验进展',
      continue_experiment_optimization:'继续优化',get_research_briefing_context:'读取项目进展',
      report_check:'核查正式报告',report_save:'保存正式报告',artifact_save:'登记成果',
      evidence_score:'筛选证据',evidence_save:'保存证据',matrix_record:'整理研究依据',note_save:'保存研究笔记'};
    function BusinessTool({block,toolName,phase,useDisclosure}) {
      const {expanded,toggle} = useDisclosure();
      const [sourceError,setSourceError]=useState('');
      const meta = block.meta?.enterprise ? block.meta : {};
      let value;
      try {value = JSON.parse(block.content?.filter(part=>part.type==='text').map(part=>part.text).join('') || '{}');}
      catch {value = {};}
      const rows = value.candidates || value.hits || value.entries || [];
      const taskList = toolName === 'list_optimization_tasks';
      const taskResult = toolName === 'get_optimization_task' || toolName === 'bind_optimization_task_research_basis';
      const taskMethods = {ORTHOGONAL:'正交实验',TAGUCHI:'田口稳健设计',BAYESIAN:'贝叶斯优化',HISTORICAL_SURROGATE:'历史数据代理推荐'};
      const optimizationLink = (path, label) =>
        typeof path === 'string' && /^\/assistant\/experiment-optimization(?:\?(?:task=[a-f0-9-]{36}(?:&view=(?:analysis|evidence))?|runId=[a-f0-9-]{36}))?$/.test(path)
          ? h('a',{href:path,target:'_blank',rel:'noopener',className:'jsd-source-link'},label) : null;
      const businessText = text => String(text || '').replace(/测试实验|验收|测试|模拟|验证/g,
        word => ({验收:'完成检查',测试:'测定',模拟:'研发参考',验证:'评估'})[word] || word);
      const query = businessText(block.args?.text('query'));
      const failed = block.isError || meta.failed || Boolean(value.error);
      const summary = failed ? '操作未完成' : phase !== 'result' ? query || '处理中' :
        toolName==='memory_manage' ? value.summary || '结果待核对' : toolName==='memory_search' ? rows.length+' 条记忆' :
        taskList && Array.isArray(value.items) ? value.items.length+' 项任务' :
        meta.count !== undefined ? meta.count+' 条结果' : businessText(meta.summary) || '已完成';
      const content = rows.filter(row=>!sourceLinks.internalRecord(row.url) && !row.ref?.type).slice(0,8).map((row,index)=>h('section',{key:index},
        h('strong',null,row.title || row.name || row.source?.title || '结果 '+(index+1)),
        h('p',{style:{whiteSpace:'pre-wrap'}},String(row.text || row.snippet || row.quote?.text || '').slice(0,1800)),
        toolName==='memory_search' && row.source?.session_id && button('查看原始会话'+(row.source.turn?' · 第 '+row.source.turn+' 轮':''),async()=>{
          try {
            const {source}=await api('memory',{action:'source',entry_id:row.id,content_revision:row.content_revision});
            await scope.uiWorkspace.openSession(source.session_id);
          } catch(error){setSourceError(error.message);}
        })));
      const errorText = businessText(meta.summary || value.error || '业务请求未完成，请稍后继续。')
        .replace(/^[A-Z][A-Z_0-9]+:\s*/, '');
      return h(DisclosureRow,{className:'jsd-business-tool',contentClassName:'jsd-tool-header',
        contentLayoutClassName:'jsd-tool-header-content',
        title:titles[toolName] || '企业查询',icon:h(IconSearchOutlineRegular,{size:14}),
        open:expanded,expandable:phase==='result',onToggle:toggle,expandOnRowClick:true,
        running:phase!=='result',collapsedContent:h('span',{className:'jsd-tool-summary',title:summary},' · '+summary)},
        h('div',{className:'jsd-tool-content'},
          failed ? h('p',{role:'status'},errorText) : taskList ? h(React.Fragment,null,
            Array.isArray(value.items) && value.items.map(item => h('p',{key:item.id},
              optimizationLink(item.path,item.title),taskMethods[item.method] && ' · '+taskMethods[item.method])),
            h('p',null,optimizationLink(value.path,'打开任务列表'))) : taskResult ? h('p',null,
            optimizationLink(value.path,value.title || '打开原任务')) : content.length ? content : h('p',null,
            toolName.startsWith('memory_') ? value.summary || meta.summary || '业务结果已返回' : businessText(value.summary || meta.summary) || '业务结果已返回'),
          sourceError && h('p',{role:'alert'},sourceError),
          (meta.sources || []).filter(source=>!sourceLinks.internalRecord(source.url)).map((source,index)=>h('p',{key:'source-'+index},h('a',{href:source.url,className:'jsd-source-link',title:source.label},
            sourceLinks.sourceLinkLabel(source.label,new URL(source.url,location.origin)))))));
    }
    scope.slots.inject('tool.call.toolview',function* () {
      for (const key of Object.keys(titles)) yield scope.slots.register({name:'tool.call.toolview',key},BusinessTool);
    });
  }
  function latestTurnBoundary(window) {
    return window.entries.findLast(row=>row.type==='event' &&
      (row.event.type==='turn/start' || row.event.type==='turn/end'))?.event;
  }
  function activeTranslationReceipt(window) {
    const boundary = latestTurnBoundary(window);
    if (boundary?.type !== 'turn/start') return;
    const calls = new Set();
    let receipt;
    for (const row of window.entries) {
      const event = row.type === 'event' ? row.event : null;
      if (event?.data.turn !== boundary.data.turn) continue;
      if (event.type === 'tool/call' && event.data.name === 'file_translation_submit') calls.add(event.data.callId);
      if (event.type === 'tool/result' && !event.data.error && calls.has(event.data.message?.toolCallId)) receipt = event;
    }
    return receipt;
  }
  function stoppedForBudget(boundary) {
    const reason=boundary?.type==='turn/end' ? boundary.data.reason : null;
    return reason?.kind==='error' && ['BUDGET_EXCEEDED','TOKEN_BUDGET_EXCEEDED'].includes(reason.error?.code);
  }
  function continuationLabel(boundary) {
    if (boundary?.type!=='turn/end') return null;
    const reason=boundary.data.reason;
    if (reason.kind==='interrupted') return '任务已中断';
    if (reason.kind==='max-tokens') return '回答已截断';
    if (stoppedForBudget(boundary)) return '执行预算已用尽';
    if (reason.kind==='aborted' && ['user','disposed','legacy'].includes(reason.reason.kind)) return '任务已暂停';
    return null;
  }
  function idleSession(session) {
    return session.openState==='open' && !session.running && !session.removed && !session.blank && session.subagent===null;
  }
  function registerDeletedSessionNavigation(scope) {
    function DeletedSessionNavigation({useSession,next}) {
      const removed=useSession(value=>value.removed), handled=useRef(false);
      useEffect(()=>{
        if (!removed) handled.current=false;
        else if (!handled.current) {handled.current=true;next();}
      },[removed,next]);
      return null;
    }
    scope.slots.inject('conversation.input.right',()=>scope.slots.register({
      name:'conversation.input.right',id:'enterprise-deleted-session-navigation',
      inject:()=>({next:()=>scope.uiWorkspace.startSession()}),
    },DeletedSessionNavigation));
  }
  function registerPluginMenuPolicy(scope) {
    scope.effect(()=>{
      let observer;
      // The pinned addon's legacy menu has public data markers; its newer
      // native menu omits them. Limit this presentation policy to an open
      // workspace menu. The corresponding server operations stay denied.
      const hideDesktopAction=()=>{
        for (const item of document.querySelectorAll('[role="menuitem"]')) {
          if (['打开目录','Open folder','Открыть папку'].includes(item.textContent.trim()))
            (item.parentElement?.childElementCount===1 ? item.parentElement : item).style.display='none';
        }
      };
      const update=()=>{
        observer?.disconnect();observer=undefined;
        if (scope.contextMenus.active.getSnapshot()?.kind!=='workspace') return;
        hideDesktopAction();observer=new MutationObserver(hideDesktopAction);
        observer.observe(document.body,{childList:true,subtree:true});
      };
      const unsubscribe=scope.contextMenus.active.subscribe(update);update();
      return ()=>{unsubscribe();observer?.disconnect();};
    });
  }
  function registerContinuation(scope) {
    const pending=new Map();
    const {IconTriangleRightFillRegular}=require('@deepseek-ai/dsh-client-ui-primitives');
    function Continuation({useSession,useInput,useEvents,useComposerBlock,useAccess,resume}) {
      const session=useSession(value=>value), input=useInput(value=>value);
      const boundary=useEvents(latestTurnBoundary), block=useComposerBlock(value=>value);
      const allowed=useAccess('session/prompt');
      const [busy,setBusy]=useState(false), [accepted,setAccepted]=useState(null);
      const label=continuationLabel(boundary);
      if (!label || !idleSession(session) || allowed===false || input.draft.trim()!=='' || input.attachmentIds.length>0) return null;
      const sending=busy || accepted===boundary.seq;
      const disabled=sending || input.phase!=='plain' || block!==undefined || session.pendingSubmissions.length>0;
      async function act() {
        if (disabled) return;
        setBusy(true);
        try {if (await resume(boundary.seq)) setAccepted(boundary.seq);}
        finally {setBusy(false);}
      }
      return button(sending ? h('svg',{className:'jsd-continue-spinner',viewBox:'0 0 16 16',width:16,height:16,'aria-hidden':true},
        h('circle',{cx:8,cy:8,r:6,fill:'none',stroke:'currentColor',strokeOpacity:.35,strokeWidth:2}),
        h('path',{d:'M8 2a6 6 0 0 1 6 6',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round'})) :
        h(IconTriangleRightFillRegular,{size:16,'aria-hidden':true}),act,
        {className:'jsd-continue-action',disabled,'aria-label':'继续任务','aria-busy':sending,
          title:sending ? '继续中…' : '继续任务',onMouseDown:event=>event.preventDefault()});
    }
    scope.slots.inject('conversation.input.right',()=>scope.slots.register({
      name:'conversation.input.right',id:'enterprise-continuation',
      inject:sessionId=>{
        const binding=scope.sessions.binding(sessionId), input=scope.conversation.input.for(scope.sessions.scope(sessionId));
        const block=scope.conversation.blocks.storeFor(sessionId);
        return {hooks:{events:binding.eventSource,composerBlock:block},resume:async seq=>{
          const current=scope.sessions.binding(sessionId);
          if (current!==binding) return false;
          const boundary=latestTurnBoundary(binding.eventSource.getSnapshot());
          const session=binding.session.getSnapshot();
          const draft=input.state.getSnapshot();
          if (boundary?.seq!==seq || !continuationLabel(boundary) || !idleSession(session)
            || session.pendingSubmissions.length>0 || draft.phase!=='plain' || draft.draft.trim()!=='' || draft.attachmentIds.length>0
            || block.getSnapshot()!==undefined) return false;
          const requestId='enterprise-continue-'+sessionId+'-'+seq;
          if (pending.has(requestId)) return pending.get(requestId);
          // One native request per stopped boundary, also across remounts and lost responses.
          // Sending directly leaves the editor's draft, references and attachments intact.
          const operation=(async()=>{
            try {
              if (stoppedForBudget(boundary)) {
                const result=await api('run-retry',{session_id:sessionId,turn:boundary.data.turn});
                return ['QUEUED','RUNNING'].includes(result.status);
              }
              const result=await binding.session.prompt([{type:'text',text:'继续'}],'queue',undefined,requestId);
              return result.ok;
            } catch (error) {
              input.notify('error',error.code==='SIDE_EFFECT_RECONCILIATION_REQUIRED'
                ? '先核对尚未确认的操作回执，再继续任务。' : '继续请求尚未确认，请检查连接后重试。');
              return false;
            }
          })();
          pending.set(requestId,operation);
          try {return await operation;}
          finally {pending.delete(requestId);}
        }};
      },
    },Continuation));
  }
  function registerAdmissionLabel(scope) {
    scope.effect(() => scope.resources.register({
      protocol:'enterprise-run-state',
      async *open(address,{signal}) {
        const sessionId=decodeURIComponent(new URL(address).pathname.slice(1));
        while(!signal.aborted) {
          try {
            const value=await api('run-state',{session_id:sessionId},signal);
            if(signal.aborted)return;
            yield {ok:true,value};
          } catch {
            if(signal.aborted)return;
            yield {ok:false,error:{code:'RUN_STATE_UNAVAILABLE',message:'正在重新连接，原请求已保留'}};
          }
          await new Promise(resolve=>{
            const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
            const timer=setTimeout(done,1500);
            signal.addEventListener('abort',done,{once:true});
            if(signal.aborted)done();
          });
        }
      },
    }));
    function AdmissionLabel({sessionId,label,useResource}) {
      const state=useResource('dsh-resource://enterprise-run-state/'+encodeURIComponent(sessionId));
      const run=state.value?.run;
      const text=run?.status==='QUEUED'
        ? run.admission==='GRANTED' ? '正在准备任务…' : '当前任务较多，正在排队'
        : label;
      return h('span',{...(run?.status==='QUEUED' ? {role:'status','aria-live':'polite'}:{})},text);
    }
    scope.slots.inject('conversation.chat.running-label',()=>scope.slots.register({
      name:'conversation.chat.running-label',priority:-100,
    },AdmissionLabel));
  }
  return { inject: ['slots','theme'], apply(ctx) {
    onboardingUI.registerEnterpriseOnboarding(ctx,{React});
    ctx.effect(() => ctx.theme.overrideTokens('@jsd-aird/enterprise-plugin',enterpriseTheme.tokens));
    ctx.effect(() => {
      // The workbench is a separate document; it must load the same self-hosted
      // font as the business application rather than relying on a previous visit.
      const fonts = document.createElement('link');
      fonts.rel = 'stylesheet'; fonts.href = base + 'font-assets/index.css';
      fonts.dataset.jsdFonts = '';
      const style = document.createElement('style');
      style.dataset.jsdTheme = ''; style.textContent = enterpriseTheme.css;
      const previous = document.body.getAttribute('data-jsd-workbench');
      document.body.setAttribute('data-jsd-workbench',''); document.head.append(fonts, style);
      return () => {
        fonts.remove(); style.remove();
        if (previous === null) document.body.removeAttribute('data-jsd-workbench');
        else document.body.setAttribute('data-jsd-workbench',previous);
      };
    });
    ctx.slots.inject('sidebar.brand.mark',()=>ctx.slots.register({name:'sidebar.brand.mark'},BrandMark));
    ctx.slots.inject('sidebar.brand.name',()=>ctx.slots.register({name:'sidebar.brand.name'},()=>h('span',{className:'jsd-brand-name'},'AI工作台')));
    ctx.slots.inject('conversation.hero.brand.mark',()=>ctx.slots.register({name:'conversation.hero.brand.mark'},HeroMark));
    ctx.inject(['uiWorkspace'],registerBriefingNavigation);
    ctx.inject(['uiWorkspace'],scope=>{
      const id=new URL(location.href).searchParams.get('conversion');
      if(id && /^[a-f0-9-]{36}$/.test(id)) scope.uiWorkspace.openSession('session-conversion-'+id);
    });
    ctx.slots.inject('sidebar.footer.action',()=>ctx.slots.register({name:'sidebar.footer.action',id:'enterprise-navigation'},Navigation));
    ctx.inject(['inputTriggers','uiConversation','sidebarRight','sidebarRightTabs','sessions'],registerInputs);
    ctx.inject(['sidebarRight','sidebarRightTabs'],registerOriginals);
    ctx.inject(['resources'],registerAdmissionLabel);
    ctx.inject(['conversation','sessions'],registerContinuation);
    ctx.inject(['uiWorkspace'],registerDeletedSessionNavigation);
    ctx.inject(['uiWorkspace','contextMenus'],scope=>{
      const {Switch,Modal,Toast}=require('@deepseek-ai/dsh-client-ui-primitives');
      memoryUI.registerMemoryUI(scope,{React,api,Switch,Modal,Toast});
    });
    ctx.inject(['contextMenus'],registerPluginMenuPolicy);
    ctx.inject(['uiWorkspace','conversation','sessions','layout','workspaces'],scope=>{
      const {Modal,Menu,MenuItemButton,IconSearchOutlineRegular,IconChevronLeftOutlineRegular,
        IconChevronRightOutlineRegular,IconSlidersTwoOutlineRegular,
        IconRefreshOutlineRegular}=require('@deepseek-ai/dsh-client-ui-primitives');
      const icons={search:IconSearchOutlineRegular,previous:IconChevronLeftOutlineRegular,
        next:IconChevronRightOutlineRegular,
        filters:IconSlidersTwoOutlineRegular,reset:IconRefreshOutlineRegular};
      const {DisclosureRow,IconCheckCircleFillRegular,IconWarningOutlineRegular,IconClockOutlineRegular,
        IconLayersOutlineRegular,IconChevronDownOutlineRegular,IconLinkOutlineRegular,IconUsersOutlineRegular}
        =require('@deepseek-ai/dsh-client-ui-primitives');
      const expertActions=expertsUI.registerExpertsUI(scope,{React,api,Modal,Menu,MenuItemButton,DisclosureRow,tasks,
        icons:{done:IconCheckCircleFillRegular,warning:IconWarningOutlineRegular,clock:IconClockOutlineRegular,
          sources:IconLayersOutlineRegular,expand:IconChevronDownOutlineRegular,link:IconLinkOutlineRegular,team:IconUsersOutlineRegular}});
      const {useExpert}=expertActions;
      const entry = new URL(window.location.href);
      if (entry.searchParams.get('assistantDraft') === '1') {
        const key = 'jsd.ai-workbench.assistant-draft';
        let draft;
        try {
          draft = JSON.parse(sessionStorage.getItem(key) || 'null');
        } catch { /* An unavailable draft leaves the workbench ready for input. */ }
        if (typeof draft?.question === 'string' && draft.question.trim()
            && draft.question.length <= 3000 && draft.expiresAt >= Date.now()) {
          const context = typeof draft.context === 'string' && draft.context.length <= 2400 ? draft.context : '';
          const previous = typeof draft.previous === 'string' && draft.previous.length <= 1200 ? draft.previous : '';
          const prompt = [draft.question, previous && '前序问题：\n' + previous,
            context && '本轮已核验的资料与筛选：\n' + context].filter(Boolean).join('\n\n');
          void api('experts', {action: 'assistant-workspace'}).then(async ({workspace_id}) => {
            const list = scope.workspaces.list;
            await new Promise((resolve, reject) => {
              const sessions = scope.sessions.list;
              const cleanup = () => {
                clearTimeout(timeout);
                stopWorkspaces();
                stopSessions();
              };
              const check = () => {
                const workspace = list.getSnapshot();
                if (workspace.phase !== 'ready' || sessions.getSnapshot().phase !== 'ready'
                    || !workspace.items.some(item => item.workspaceId === workspace_id)) return;
                cleanup();
                resolve();
              };
              const stopWorkspaces = list.subscribe(check);
              const stopSessions = sessions.subscribe(check);
              const timeout = setTimeout(() => {
                cleanup();
                reject(new Error('Assistant draft workspace did not load'));
              }, 30000);
              check();
            });
            await scope.uiWorkspace.openWorkspace(workspace_id, sessionId => {
              const binding = scope.sessions.binding(sessionId);
              if (!binding || scope.conversation.input.requestDraftInitialization(binding,
                {prompt, whenDraftExists: 'append'}) !== 'applied') throw new Error('Unable to fill the workbench draft');
              sessionStorage.removeItem(key);
              entry.searchParams.delete('assistantDraft');
              history.replaceState(history.state, '', entry);
            });
          }).catch(error => { console.warn('Assistant draft initialization failed:', error); });
        }
      }
      scope.inject(['commandUi','inputTriggers'],commandScope=>{
        const {IconDataOutlineRegular}=require('@deepseek-ai/dsh-client-ui-primitives');
        const pickerOptions={React,marker,icons,
          replaceBusinessReferences:spectrumUI.replaceBusinessReferences,ResourceSelectionDialog:spectrumUI.ResourceSelectionDialog};
        const [projectPicker, knowledgePicker]=businessPicker.catalogPickerSources(commandScope,pickerOptions);
        businessPicker.registerBusinessPicker(commandScope,{React,Modal,useExpert,icon:IconDataOutlineRegular,createSources:show=>[
          projectPicker,
          experimentUI.experimentPickerSource(commandScope,pickerOptions),
          spectrumUI.spectrumPickerSource(commandScope,{React,api,marker,icons,show}),
          knowledgePicker,
        ]});
      });
      registerWelcomeCards(scope,expertActions);
    });
    registerCollaborationHistory(ctx);
    registerSourceMarkdown(ctx);
    registerExpertUsage(ctx);
    ctx.inject(['uiWorkspace'],registerBusinessToolViews);
  }};
}});
