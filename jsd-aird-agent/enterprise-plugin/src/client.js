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
  const tasks = /* @workbench-tasks */ null;
  const spectrumUI = /* @spectrum-ui */ null;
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
      h('img',{src:base+'favicon.svg',width:size,height:size,alt:'',draggable:false}));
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
  const originalPdfSlot = '@jsd-aird/original.pdf';
  const nativePdfKey = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/pdf';
  // Only immutable, same-origin source endpoints enter this adapter. Content
  // authorization remains in Java; the PDF renderer and sidebar belong to dsh.
  function originalUrl(value) {
    try {
      const url = new URL(value, location.origin), id = '[0-9a-f-]{36}';
      if (url.origin !== location.origin) return null;
      const privateSource = new RegExp('^/api/v1/agents/private-sources/'+id+'/content$').test(url.pathname)
        && new RegExp('^'+id+'$').test(url.searchParams.get('version_id') || '');
      const publishedSource = new RegExp('^/api/v1/knowledge/documents/'+id+'/versions/'+id+'/content$').test(url.pathname);
      const spectrumPage = new RegExp('^/api/v1/agents/business/images/SPECTRUM/'+id+'$').test(url.pathname)
        && url.searchParams.has('ref') && /^[1-9]\d*$/.test(url.searchParams.get('page') || '');
      return privateSource || publishedSource || spectrumPage ? url : null;
    } catch { return null; }
  }
  function OriginalBody({useTabInfo, renderSlot}) {
    const {tab} = useTabInfo(), root = useRef(null);
    const url = originalUrl(decode(tab.navigation.address.split('/').at(-1)));
    const address = url?.href, page = Number(new URLSearchParams(url?.hash.slice(1)).get('page')) || 1;
    const [content, setContent] = useState(null), [error, setError] = useState('');
    useEffect(() => {
      const controller = new AbortController(); let imageUrl; setContent(null); setError('');
      if (!address) {setError('原文地址无效。'); return;}
      fetch(address, {signal:controller.signal, cache:'no-store', credentials:'same-origin'})
        .then(async response => {
          if (!response.ok) throw new Error('无法读取原文，请检查当前权限和版本。');
          const mime = response.headers.get('content-type')?.split(';')[0];
          if (mime === 'image/png') {
            const blob = await response.blob();
            if (!controller.signal.aborted) {imageUrl = URL.createObjectURL(blob); setContent({kind:'image',url:imageUrl});}
            return;
          }
          if (mime !== 'application/pdf') throw new Error('此原文格式请使用原文件入口打开。');
          const data = new Uint8Array(await response.arrayBuffer());
          if (!controller.signal.aborted) setContent({kind:'bytes',data});
        }).catch(e => {if (!controller.signal.aborted) setError(e.message);});
      return () => {controller.abort(); if (imageUrl) URL.revokeObjectURL(imageUrl);};
    }, [address]);
    useEffect(() => {
      if (!content || !root.current || !tab.visible) return;
      const node = root.current;
      const locate = () => {
        const target = node.querySelector('[data-pdf-page="'+page+'"]');
        if (!target) return;
        target.scrollIntoView({block:'start'});
        if (target.querySelector('canvas')?.closest('[hidden]') === null) observer.disconnect();
      };
      const observer = new MutationObserver(locate);
      observer.observe(node,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      locate(); return () => observer.disconnect();
    }, [content, page, tab.visible]);
    return h('section',{ref:root,className:'jsd-original'},
      h('div',{className:'jsd-original-toolbar'},h('span',null,'原文 · 第 '+page+' 页'),
        address && h('a',{href:address,download:true},content?.kind === 'image' ? '下载此页图片' : '下载原文件')),
      error ? h('p',{role:'alert'},error) : !content ? h('p',{role:'status'},'读取原文…') :
        content.kind === 'image' ? h('img',{className:'jsd-spectrum-original',src:content.url,alt:'图谱原始页面 · 第 '+page+' 页'}) :
        renderSlot(originalPdfSlot, {resourceAddress:address,content,wrap:false,
          scrollportRef:()=>{},addResource:()=>{},setResources:()=>{}},
          {entryKey:nativePdfKey,hookContext:useTabInfo}));
  }
  function registerSourceMarkdown(scope) {
    const {MarkdownDelegateProvider,useMarkdownDelegate}=require('@deepseek-ai/dsh-client-ui-primitives');
    const sourceTitles=new Map();
    const sourceTitleAtPage=(title,address)=>{
      const page=new URLSearchParams(address.hash.slice(1)).get('page');
      if(!/^[1-9]\d*$/.test(page||''))return title;
      const pageSuffix=new RegExp('(?:\\s*[·・]\\s*)?(?:第\\s*'+page+'\\s*页|p\\s*'+page+')$','i');
      return title.replace(pageSuffix,'').trimEnd()+' · 第 '+page+' 页';
    };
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
          const [names,setNames]=React.useState(()=>new Map());
          const {blocks,sources,links}=React.useMemo(()=>sourceLinks.projectSourceBlocks(data.blocks,location.origin,names),[data.blocks,names]);
          const projectEndpoints=[...new Set(links.filter(link=>link.endpoint).map(link=>link.endpoint))].join(',');
          React.useEffect(()=>{
            let active=true;
            for(const endpoint of projectEndpoints.split(',').filter(Boolean)) {
              if(!sourceTitles.has(endpoint))sourceTitles.set(endpoint,fetch(endpoint,{credentials:'same-origin'})
                .then(response=>response.ok ? response.json() : null)
                .then(value=>typeof value?.data?.name==='string' ? value.data.name.replace(/\s+/g,' ').trim() : '')
                .catch(()=>''));
              void sourceTitles.get(endpoint).then(name=>{
                if(active&&name)setNames(previous=>previous.get(endpoint)===name ? previous : new Map([...previous,[endpoint,name]]));
              });
            }
            return ()=>{active=false;};
          },[projectEndpoints]);
          const renderSlot=React.useCallback((name,owner,options)=>
            props.renderSlot(seats[name] || name,owner,options),[props.renderSlot]);
          const native=h(entry.component,{...props,renderSlot,node:{...props.node,data:{...data,blocks}}});
          if(!blocks.some(block=>block.kind==='text')) return native;
          const showSourceTitle=event=>{
            const link=event.target.closest?.('a[data-jsd-citation="paper"]');
            if(!link)return;
            const address=sourceLinks.originalAddress(link.href,location.origin);
            const id=address?.pathname.match(/^\/api\/v1\/knowledge\/documents\/([a-f0-9-]{36})\/versions\//)?.[1];
            if(!id)return;
            if(!sourceTitles.has(id)) sourceTitles.set(id,fetch('/api/v1/knowledge/documents/'+id,{credentials:'same-origin'})
              .then(response=>response.ok ? response.json() : null)
              .then(value=>String(value?.data?.title||'').replace(/\.pdf$/i,'').replace(/^(?:PMC\d+|W\d+)[_\s-]+/i,'').replace(/[_\s]+/g,' ').trim())
              .catch(()=>''));
            void sourceTitles.get(id).then(title=>{
              if(!title||!link.isConnected)return;
              link.title=sourceTitleAtPage(title,address);
              link.setAttribute('aria-label','查看 '+link.textContent.trim()+'：'+link.title);
            });
          };
          return h('div',{className:'jsd-cited-answer',ref:node=>{
            node?.querySelectorAll('a[data-dsh-markdown-link][href]:not([download])').forEach(link=>{
              // Inline programs and linked images retain their native treatment.
              if(link.closest('code,pre,[data-markdown-variant="compact"]')||link.querySelector('img'))return;
              const item=sources.find(candidate=>candidate.locations.some(place=>place.url===link.href));
              const address=sourceLinks.originalAddress(link.href,location.origin);
              const other=address ? null : links.find(candidate=>candidate.url===link.href)
                ?? sourceLinks.describeSourceLink(link.textContent,link.href,location.origin,link.title,names);
              if(other) {
                link.title=other.title+'\n'+other.url;
                link.setAttribute('aria-label','查看'+(other.kind==='project' ? '项目：' : other.kind==='business' ? '业务资料：' : '网页来源：')+other.title);
                link.setAttribute('data-jsd-citation',other.kind);
                return;
              }
              if(!address)return;
              const title=sourceTitleAtPage(item?.title || link.textContent.trim() || '原文',address);
              link.title=title;link.setAttribute('aria-label','查看 '+link.textContent.trim()+'：'+title);
              link.setAttribute('data-jsd-citation','paper');
            });
          },onPointerOverCapture:showSourceTitle,onFocusCapture:showSourceTitle},
            h(MarkdownDelegateProvider,{...markdownDelegate,resolveFileUrl:sourceLinks.workspaceFileDestination},native));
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
    // Each child slot has one owner. Reuse the native registration in our own
    // seat, including its viewing store, locale and tab lifetime injection.
    // Subscribe because the native lazy renderer may register after this entry.
    scope.slots.inject(originalPdfSlot, () => {
      let current, dispose;
      const sync = () => {
        const entry = scope.slots.entriesOfSlot('sidebar.right.tab.document')
          .find(item => item.options.key === nativePdfKey);
        if (entry === current) return;
        dispose?.(); current = entry;
        dispose = entry && scope.slots.register({name:originalPdfSlot,key:nativePdfKey,
          store:entry.store,inject:entry.inject,locale:entry.locale},entry.component);
      };
      const unsubscribe = scope.slots.subscribe('sidebar.right.tab.document',sync);
      sync();
      return () => {unsubscribe();dispose?.();};
    });
    scope.effect(() => {
      const open = event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest?.('a[href]');
        if (!link || link.hasAttribute('download')) return;
        const url = originalUrl(link.href);
        if (!url) return;
        event.preventDefault(); event.stopPropagation();
        scope.sidebarRight.openResource('dsh-resource://enterprise-original/'+encode(url.href));
      };
      document.addEventListener('click',open,true);
      return () => document.removeEventListener('click',open,true);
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
  function registerInputs(scope) {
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
          const item=JSON.parse(value), verified=await api('resource',{ref:refOnly(item.ref)},signal);
          return marker(item.ref.only ? '只检索：'+verified.title : verified.title,{...verified.ref,...(item.ref.only ? {only:true} : {})});
        },
      },
      openReference(_session,{ref}) {open(JSON.parse(ref).ref);return true;},
    }));
  }
  function registerBusinessToolViews(scope) {
    const {DisclosureRow,IconSearchOutlineRegular} = require('@deepseek-ai/dsh-client-ui-primitives');
    const titles = {memory_search:'查找个人记忆',memory_manage:'管理个人记忆',tool_search:'查找企业能力',retrieve_context:'检索研发资料',knowledge_search:'检索文献',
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
      const businessText = text => String(text || '').replace(/测试实验|验收|测试|模拟|验证/g,
        word => ({验收:'完成检查',测试:'测定',模拟:'研发参考',验证:'评估'})[word] || word);
      const query = businessText(block.args?.text('query'));
      const failed = block.isError || meta.failed || Boolean(value.error);
      const summary = failed ? '操作未完成' : phase !== 'result' ? query || '处理中' :
        toolName==='memory_manage' ? value.summary || '结果待核对' : toolName==='memory_search' ? rows.length+' 条记忆' :
        meta.count !== undefined ? meta.count+' 条结果' : businessText(meta.summary) || '已完成';
      const content = rows.slice(0,8).map((row,index)=>h('section',{key:index},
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
          failed ? h('p',{role:'status'},errorText) : content.length ? content : h('p',null,
            toolName.startsWith('memory_') ? value.summary || meta.summary || '业务结果已返回' : businessText(value.summary || meta.summary) || '业务结果已返回'),
          sourceError && h('p',{role:'alert'},sourceError),
          (meta.sources || []).map((source,index)=>h('p',{key:'source-'+index},h('a',{href:source.url,className:'jsd-source-link',title:source.label},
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
    ctx.inject(['inputTriggers','uiConversation','sidebarRight','sidebarRightTabs'],registerInputs);
    ctx.inject(['sidebarRight','sidebarRightTabs'],registerOriginals);
    ctx.inject(['resources'],registerAdmissionLabel);
    ctx.inject(['conversation','sessions'],registerContinuation);
    ctx.inject(['uiWorkspace'],registerDeletedSessionNavigation);
    ctx.inject(['uiWorkspace','contextMenus'],scope=>{
      const {Switch,Modal,Toast}=require('@deepseek-ai/dsh-client-ui-primitives');
      memoryUI.registerMemoryUI(scope,{React,api,Switch,Modal,Toast});
    });
    ctx.inject(['contextMenus'],registerPluginMenuPolicy);
    ctx.inject(['uiWorkspace','conversation','sessions','layout'],scope=>{
      const {Modal,Menu,MenuItemButton}=require('@deepseek-ai/dsh-client-ui-primitives');
      const expertActions=expertsUI.registerExpertsUI(scope,{React,api,Modal,Menu,MenuItemButton,tasks});
      const {useExpert}=expertActions;
      spectrumUI.registerSpectrumUI(scope,{React,api,Modal,useExpert,marker});
      registerWelcomeCards(scope,expertActions);
    });
    registerSourceMarkdown(ctx);
    ctx.inject(['uiWorkspace'],registerBusinessToolViews);
  }};
}});
