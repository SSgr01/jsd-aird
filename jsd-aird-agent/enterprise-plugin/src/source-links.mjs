/** Presentation only: retain immutable destinations and use the native Markdown renderer. */
const paperField = /^([ \t]{0,3}(?:>[ \t]*)?(?:[-*][ \t]+)?)(?:\\\*\\\*|\*\*)(题名|标题|作者|期刊|年份|DOI|限制)([：:])(?:\\\*\\\*|\*\*)[ \t]*(\S.*)$/i;

export function normalizeAnswerMarkdownLine(line) {
  const heading = line.replace(/^([ \t]{0,3}#{1,6}[ \t]+\d+)\\\.(?=[ \t])/, '$1.');
  const bibliography = heading.replace(paperField, (_, prefix, field, punctuation, value) => {
    const body = value.replace(/\\$/, '  ').replace(/^&#(?:x([0-9a-f]{4})|(\d{4,5}));(?=[^\s])/i, (entity, hex, decimal) => {
      const point = hex ? parseInt(hex, 16) : Number(decimal);
      return point >= 0x3400 && point <= 0x9fff ? String.fromCodePoint(point) : entity;
    });
    return prefix + '**' + field + punctuation + '** ' + body;
  });
  if (/^[ \t]*>/.test(bibliography)) return bibliography;
  return bibliography.replace(/\x60+[^`\n]*\x60+|\[[^\]\n]*\]\([^\n]*?\)|(?<=[\p{L}\p{N}])\*\*"([^"*\n]+)"\*\*/gu,
    (match, quoted) => quoted === undefined ? match : '"**' + quoted + '**"');
}

function normalizeAnswerMarkdown(text) {
  let fence;
  return text.split('\n').map(line => {
    const marker = /^[ \t]{0,3}(?:>[ \t]*)?(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return line;
    }
    return fence ? line : normalizeAnswerMarkdownLine(line);
  }).join('\n');
}

export function shortSourceTitle(value = '') {
  return String(value).replace(/\.pdf$/i,'').replace(/^(?:PMC\d+|W\d+)[_\s-]+/i,'')
    .replace(/_?sub_?(\d+)_?sub_?/gi,'$1').replace(/[_\s]+/g,' ').trim().slice(0,64) || '论文';
}
export function legacyCitationId(value, origin) {
  try {
    const url=new URL(value,origin), current=new URL(origin);
    const localPreview=url.hostname===current.hostname && url.protocol===current.protocol
      && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if (url.origin!==current.origin && !localPreview) return null;
    if (url.pathname!=='/agent/' || url.hash || [...url.searchParams].length!==1) return null;
    const id=url.searchParams.get('e');
    return /^(?:e)?[a-f0-9]{24}$/.test(id || '') ? 'e'+id.slice(-24) : null;
  } catch { return null; }
}
export function originalAddress(value, origin) {
  try {
    const url=new URL(String(value).replace(/\\([&()])/g,'$1'),origin), id='[0-9a-f-]{36}';
    const current = new URL(origin);
    if (url.origin !== current.origin) {
      const localPreview = url.hostname === current.hostname && url.protocol === current.protocol
        && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
      if (!localPreview || url.username || url.password) return null;
      url.port = current.port;
    }
    if(new RegExp('^/api/v1/agents/business/images/SPECTRUM/'+id+'$').test(url.pathname)
      && url.searchParams.has('ref') && /^[1-9]\d*$/.test(url.searchParams.get('page')||'')) return url;
    if(new RegExp('^/api/v1/knowledge/documents/'+id+'/versions/'+id+'/content$').test(url.pathname)) return url;
    if(new RegExp('^/api/v1/agents/private-sources/'+id+'/content$').test(url.pathname)
      && new RegExp('^'+id+'$').test(url.searchParams.get('version_id')||'')) return url;
  } catch {}
  return null;
}

export function workspaceFileDestination(href) {
  const match=/^file:\/\/(?:localhost)?(\/workspaces\/[^?#]+)(#[^\r\n]*)?$/i.exec(href);
  if(!match || !match[1].startsWith('/workspaces/')) return undefined;
  const [,path,fragment='']=match;
  const filePath=fragment ? path : path.replace(/:\d+(?::\d+|-\d+)?$/,'');
  try {
    const segments=filePath.slice(1).split('/').map(segment=>decodeURIComponent(segment));
    if(segments.some(segment=>!segment || segment==='.' || segment==='..' || /[\\/\x00-\x1f\x7f]/.test(segment)))return undefined;
  } catch { return undefined; }
  return path+fragment;
}

function labelText(value) {return String(value).replace(/[\[\]`\r\n]/g,' ').trim();}
export function sourceLinkLabel(label, url) {
  const page=new URLSearchParams(url.hash.slice(1)).get('page');
  let topic=labelText(label).replace(/(?:\s*[·・]\s*)?(?:原文\s*[·・]?\s*)?第\s*\d+\s*页\s*$/,'').trim();
  if(!topic || /^(?:https?:|\/api\/|原文$|总入口$|同上链接$)/.test(topic)) topic='论文原文';
  topic=shortSourceTitle(topic);
  return topic+(page&&/^[1-9]\d*$/.test(page)?' · 第'+page+'页':'');
}
export function normalizeOriginalLinks(text, origin='http://localhost', renderLink, renderOtherLink, renderImage) {
  let base=null, fence=false;
  const address=String.raw`(?:jsd-resource:[A-Za-z0-9_-]{1,2048}|(?:https?:\/\/|\/(?:api\/v1|projects|experiments)\/)(?:\\[^\r\n]|[^\s<>\x60\x00()\\]|\((?:[^()\s]|\([^()\s]*\))*\))+)`;
  const definitionPattern=new RegExp(String.raw`^(\s{0,3}\[(?:\\.|[^\]\\])+\]:[ \t]*<?)(${address})(?=>|\s|$)`);
  const wrappedLinkPattern=new RegExp(String.raw`^\[(?:\\.|[^\]\\])+\]\((${address})\)$`);
  return String(text).split('\n').map(line=>{
    if(/^\s*(```|~~~)/.test(line)){fence=!fence;return line;}
    if(fence) return line;
    if(renderOtherLink && /^\s{0,3}\[(?:\\.|[^\]\\])+\]:/.test(line)) return line.replace(
      definitionPattern,(all,prefix,target)=>prefix+businessDestination(target,origin));
    if(/^#{1,6}\s/.test(line)) base=null;
    // A new top-level literature entry starts a different source scope.
    if(/^[-*]\s/.test(line)&&!/#page=/.test(line)) base=null;
    const protectedLinks=[];
    const raw=value=>{const token='\u0000SOURCE'+protectedLinks.length+'\u0000';protectedLinks.push(value);return token;};
    const save=(label,url,title)=>raw(renderLink ? renderLink(label,url,title) : '['+labelText(label)+']('+url.href+')');
    // Preserve code except when the model quotes a complete spectrum evidence link.
    line=line.replace(/(`+)([^`]*?)\1|!\[(?:\\.|[^\]\\])*\]\((?:\\.|[^)\\])*\)/g,
      (value,ticks,body)=>{
        if(!ticks)return raw(renderImage?.(value) ?? value);
        if(/^`#page=[1-9]\d*`$/.test(value))return value;
        if(ticks==='`') {
          const target=wrappedLinkPattern.exec(body)?.[1];
          const url=target && originalAddress(target,origin);
          if(url?.pathname.startsWith('/api/v1/agents/business/images/SPECTRUM/')) {
            const locator=new URLSearchParams(url.hash.slice(1));
            if(locator.get('page')===url.searchParams.get('page')
              && /^[eq]?[a-f0-9]{24}$/.test(locator.get('evidence')||'')) {
              try {
                const ref=JSON.parse(url.searchParams.get('ref'));
                if(typeof ref?.revision==='string' && ref.revision.trim())return body;
              } catch {}
            }
          }
        }
        return raw(value);
      });
    // A streaming Markdown destination must finish before it becomes a citation.
    line=line.replace(/\[(?:\\.|[^\]\\\n])*\]\([^\n)]*$/g,raw);
    const linkPattern=new RegExp(String.raw`(📄[ \t]*)?\[((?:\\.|[^\]\\\n])*)\]\(\s*<?(${address})>?(?:[ \t]+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'))?\s*\)`,'g');
    line=line.replace(linkPattern,(all,icon='',label,target,title,singleTitle)=>{
      if(legacyCitationId(target,origin)) return raw(all.slice(icon.length));
      const url=originalAddress(target,origin);
      if(!url) {
        const rendered=renderOtherLink?.(label,target,title||singleTitle);
        return raw(rendered == null ? all : icon+rendered);
      }
      if(!url.hash)base=url;
      return icon+save(renderLink ? label : sourceLinkLabel(label,url),url,title||singleTitle);
    });
    if(renderOtherLink) line=line.replace(/<(https?:\/\/[^\s<>]+)>/g,(all,target)=>raw(renderOtherLink('',target) ?? all));
    line=line.replace(new RegExp(address,'g'),target=>{
      // Sentence punctuation is prose, not part of a bare URL. Explicit Markdown
      // destinations above retain their exact punctuation and query strings.
      const clean=renderOtherLink ? target.replace(/[.,;!?，。；！？、：）]+$/u,'') : target;
      const suffix=target.slice(clean.length);
      const url=originalAddress(clean,origin);
      if(!url)return raw((renderOtherLink?.('',clean) ?? clean)+suffix);
      if(!url.hash)base=url;
      return save(sourceLinkLabel('论文原文',url),url)+suffix;
    });
    line=line.replace(/([^；;\n]*?)[：:]\s*(?:同上链接\s*)?`?#page=([1-9]\d*)`?/g,(all,prefix,page)=>{
      // Keep list/indent structure outside the clickable description.
      const match=prefix.match(/^(\s*(?:[-*]\s+)?)(.*)$/), topic=match?.[2]?.trim();
      if(!base||!topic||topic.includes('\u0000'))return all;
      const url=new URL(base);url.hash='page='+page;
      return (match?.[1]||'')+save(topic+' · 第'+page+'页',url);
    });
    // An unbound fragment is not a navigable source: show a readable unresolved location.
    line=line.replace(/`?#page=([1-9]\d*)`?/g,(_all,page)=>'第'+page+'页（来源待确认）');
    return line.replace(/\u0000SOURCE(\d+)\u0000/g,(_all,index)=>protectedLinks[Number(index)]);
  }).join('\n');
}

export function internalRecord(target,origin='http://localhost') {
  if(!target)return false;
  try {
    const url=new URL(target,origin);
    return /^\/api\/v1\/agents\/business\/(?:records|query|compute)(?:\/|$)/.test(url.pathname);
  } catch {return false;}
}

function businessDestination(target,origin) {
  if(!target.startsWith('/') || !(originalAddress(target,origin)||describeSourceLink('',target,origin)))return target;
  return new URL(origin).origin+target;
}

// Only known, same-origin business routes may resolve a name through our API.
// External sites are labelled locally; displaying a citation never fetches them.
export function describeSourceLink(label, target, origin='http://localhost', title, names=new Map()) {
  if(/^jsd-resource:[A-Za-z0-9_-]{1,2048}$/.test(target)) {
    return {kind:'business',url:target,title:labelText(title||label)||'业务资料',
      label:explicitCitationLabel(label,title)};
  }
  let url;
  try { url=new URL(String(target).replace(/\\([&()])/g,'$1'),origin); } catch { return null; }
  if(!/^https?:$/.test(url.protocol))return null;
  const project=url.origin===new URL(origin).origin
    && url.pathname.match(/^\/projects\/([a-f0-9-]{36})\/?$/i);
  const clean=value=>labelText(String(value||'').replace(/\\([\\[\]*_`])/g,'$1').replace(/\*\*|__/g,'')).replace(/\s+/g,' ').trim();
  const authored=clean(label);
  const meaningful=authored&&!/^(?:https?:\/\/|\/|\d+$|来源$|链接$)/i.test(authored);
  if(url.origin===new URL(origin).origin) {
    const id='[a-f0-9-]{36}';
    const record=new RegExp('^/api/v1/agents/business/records/[A-Z_]+/'+id+'$').test(url.pathname)&&url.searchParams.has('ref');
    const query=url.pathname==='/api/v1/agents/business/query'&&url.searchParams.has('q')&&url.searchParams.has('snapshot_hash');
    const compute=new RegExp('^/api/v1/agents/business/compute/[A-Za-z_-]+/'+id+'$').test(url.pathname)&&url.searchParams.has('revision');
    const experiment=new RegExp('^/experiments/'+id+'/?$').test(url.pathname);
    if(record||query||compute||experiment)return {kind:'business',url:url.href,
      title:clean(title)||(meaningful?authored:'业务资料'),label:meaningful?authored:'业务资料'};
  }
  if(project) {
    const endpoint='/api/v1/projects/'+project[1];
    const name=names.get(endpoint);
    return {kind:'project',url:url.href,endpoint,title:name|| (meaningful ? authored : '项目详情'),
      label:name ? '项目 · '+name : meaningful ? authored : '项目详情'};
  }
  // Leave unrelated internal API/file links and in-page navigation to native UI.
  if(url.origin===new URL(origin).origin || !/^https?:\/\//i.test(target))return null;
  const hostname=url.hostname.replace(/^www\./i,'');
  const sourceTitle=clean(title);
  return {kind:'web',url:url.href,title:sourceTitle|| (meaningful ? authored : hostname),
    label:meaningful ? authored : sourceTitle||hostname};
}

function markdownSourceLabel(value) {
  // A fetched business name is plain text, never Markdown instructions or HTML.
  return String(value).replace(/\s+/g,' ').replace(/[\\`*_{}\[\]<>!~|]/g,'\\$&');
}

function explicitCitationLabel(label, title) {
  // Labels come from the reference itself, never nearby prose, headings, or a
  // subject dictionary. Missing locator metadata cannot be invented by the UI.
  const clean=value=>labelText(String(value||'').replace(/\\([\\\[\]*_`])/g,'$1').replace(/\*\*|__/g,''))
    .replace(/(?:\s*[·・]\s*)?(?:第\s*\d+\s*页|p\s*\d+)\s*$/i,'').replace(/\s+/g,' ').trim();
  const useful=value=>value&&!/^(?:\d+|原文|论文|论文原文|来源|总入口|同上链接)$/.test(value)&&!/^(?:https?:|\/api\/)/.test(value);
  const named=clean(label), sourceTitle=clean(title);
  const value=useful(named)?named:useful(sourceTitle)?sourceTitle:'内容标签缺失';
  const limit=/[\u3400-\u9fff]/.test(value)?14:28;
  return value.length>limit ? value.slice(0,limit-1).trimEnd()+'…' : value;
}

/** A display projection only; stored answers and immutable evidence URLs are untouched. */
export function projectSourceBlocks(blocks, origin='http://localhost', names=new Map()) {
  const sources=[], links=[], byDocument=new Map(), citations=[], otherCitations=[], spectrumImages=[];
  const projected=blocks.map(block=>{
    if(block.kind!=='text') return block;
    const labels={endDate:'截止日期',startDate:'开始日期',owner:'负责人'};
    const prose=block.text.includes('/api/v1/agents/business/') && !block.text.includes('```')
      ? block.text.replace(/^《[^\n]+》(?:原文|的 [^\n]+ 原表摘录) \[[^\n]*?\]\(([^\s]+)\)\r?\n\r?\n(?:> [^\n]*\n)+\r?\n/g,
          (preview,target)=>internalRecord(target,origin) && target.includes('#evidence=')?'':preview)
        .replace(/`?\bquantity\\?_semantics\b`?/g,'数量说明')
        .replace(/\bPRODUCTION\s+库存域/g,'生产库存范围')
        .replace(/\bPRODUCTION\s*(?:库存)?域/g,'生产库存范围')
      : block.text;
    const display=normalizeAnswerMarkdown(prose).replace(/^(>\s*[-*]\s*)(endDate|startDate|owner)(?=[:：])/gm,
      (_,prefix,key)=>prefix+labels[key]).replace(/(\*\*待核对\*\*\s*1\) [^\n]+)/g,
        list=>list.replace(/；\s*(?=\d+\) )/g,'\n'));
    const text=normalizeOriginalLinks(display,origin,(label,url,linkTitle)=>{
      const key=url.origin+url.pathname+(url.searchParams.has('version_id') ? '?version_id='+url.searchParams.get('version_id') : '');
      let source=byDocument.get(key);
      const title=labelText(String(linkTitle||label).replace(/\\([\\\[\]*_`])/g,'$1').replace(/\*\*|__/g,''))
        .replace(/(?:\s*[·・]\s*)?(?:原文\s*[·・]?\s*)?第\s*\d+\s*页\s*$/,'')
        .replace(/\.pdf$/i,'').replace(/^(?:PMC\d+|W\d+)[_\s-]+/i,'').replace(/[_\s]+/g,' ').trim();
      const informative=title && !/^(?:\[?\d+\]?$|https?:|\/api\/|原文$|论文原文$|总入口$|同上链接$)/.test(title);
      if(!source){
        source={number:sources.length+1,title:informative ? title : '论文原文',locations:[]};
        byDocument.set(key,source);sources.push(source);
      } else if(informative && (source.title==='论文原文'||title.length>source.title.length)) source.title=title;
      if(!source.locations.some(item=>item.url===url.href)) {
        const page=new URLSearchParams(url.hash.slice(1)).get('page');
        source.locations.push({url:url.href,page:page&&/^[1-9]\d*$/.test(page) ? Number(page) : null});
      }
      const page=new URLSearchParams(url.hash.slice(1)).get('page');
      const topic=explicitCitationLabel(label,source.title);
      const tag=topic+(page&&/^[1-9]\d*$/.test(page) ? ' · p'+page : '');
      const token='\u0000CITE'+citations.length+'\u0000';
      citations.push({source,url:url.href,topic,tag});return token;
    },(label,target,title)=>{
      if(internalRecord(target,origin))return '';
      const link=describeSourceLink(label,target,origin,title,names);
      if(!link)return null;
      if(!links.some(item=>item.url===link.url))links.push(link);
      const token='\u0000LINK'+otherCitations.length+'\u0000';
      otherCitations.push({url:link.url,text:'['+markdownSourceLabel(explicitCitationLabel(link.label,link.title))+']('+businessDestination(target,origin)+')'});
      return token;
    },image=>{
      const match=/^!\[([^\]\r\n]*)\]\((?:\.\/)?spectrum-([a-f0-9-]{36})-page-([1-9]\d*)\.png\)$/.exec(image);
      if(!match)return image;
      const [,alt,id,page]=match;
      const token='\u0000SPECTRUM_IMAGE'+spectrumImages.length+'\u0000';
      spectrumImages.push({image,alt,id,page});
      return token;
    });
    // Opaque retrieval IDs following a real citation are diagnostics, not prose.
    const readable=text.replace(/(\u0000CITE\d+\u0000)[ \t]*[（(]\s*`?q[a-f0-9]{24}`?(?:[、,，;；\s]+`?q[a-f0-9]{24}`?)*\s*[）)]/g,'$1')
      // Source-only parentheses are redundant around a chip. Ordinary prose,
      // scientific notation, programs and parentheses inside URLs stay intact.
      .replace(/\([ \t]*(\u0000(?:CITE|LINK)\d+\u0000(?:[ \t,，;；、]*\u0000(?:CITE|LINK)\d+\u0000)*)[ \t]*\)/g,'$1')
      .replace(/（[ \t]*(\u0000(?:CITE|LINK)\d+\u0000(?:[ \t,，;；、]*\u0000(?:CITE|LINK)\d+\u0000)*)[ \t]*）/g,'$1');
    // Only adjacent references collapse; all immutable targets remain in the
    // projection metadata and the stored answer retains the original references.
    const compact=readable.replace(/\u0000CITE\d+\u0000(?:[ \t]*(?:\n[ \t]*)?\u0000CITE\d+\u0000)*/g,run=>{
      const seen=new Set();
      return [...run.matchAll(/\u0000CITE(\d+)\u0000/g)].flatMap(match=>{
        const {source,url,tag}=citations[Number(match[1])],key=source.number+':'+tag;
        if(seen.has(key)) return [];
        seen.add(key);
        return ['['+labelText(tag)+']('+url+')'];
      }).join(' ');
    }).replace(/\u0000LINK\d+\u0000(?:[ \t]*\u0000LINK\d+\u0000)*/g,run=>{
      const seen=new Set();
      return [...run.matchAll(/\u0000LINK(\d+)\u0000/g)].flatMap(match=>{
        const citation=otherCitations[Number(match[1])];
        if(seen.has(citation.url))return [];
        seen.add(citation.url);return [citation.text];
      }).join(' ');
    });
    return compact===block.text ? block : {...block,text:compact};
  });
  if(!spectrumImages.length)return {blocks:projected,sources,links};
  const pageLinks=new Map();
  for(const citation of citations) {
    const url=new URL(citation.url);
    const id=/^\/api\/v1\/agents\/business\/images\/SPECTRUM\/([a-f0-9-]{36})$/.exec(url.pathname)?.[1];
    const page=url.searchParams.get('page'), fragment=new URLSearchParams(url.hash.slice(1));
    if(!id || page!==fragment.get('page') || !/^[eq]?[a-f0-9]{24}$/.test(fragment.get('evidence')||''))continue;
    let ref;
    try { ref=JSON.parse(url.searchParams.get('ref')); } catch { continue; }
    if(ref?.type!=='SPECTRUM' || ref.id!==id || typeof ref.revision!=='string' || !ref.revision.trim())continue;
    const key=id+':'+page, previous=pageLinks.get(key);
    if(!pageLinks.has(key))pageLinks.set(key,{url:url.href,revision:ref.revision});
    else if(previous?.revision!==ref.revision)pageLinks.set(key,null);
  }
  const restored=projected.map(block=>{
    if(block.kind!=='text' || !block.text.includes('\u0000SPECTRUM_IMAGE'))return block;
    const text=block.text.replace(/\u0000SPECTRUM_IMAGE(\d+)\u0000/g,(token,index)=>{
      const entry=spectrumImages[Number(index)];
      if(!entry)return token;
      const {image,alt,id,page}=entry;
      const source=pageLinks.get(id+':'+page);
      return source ? '[!['+markdownSourceLabel(alt || '图谱原图')+']('+source.url+')]('+source.url+')' : image;
    });
    return text===block.text ? block : {...block,text};
  });
  return {blocks:restored,sources,links};
}

/** Resolve only references included in the authorized answer payload. */
export function withVerifiedCitations(text, citations, origin) {
  const authorized = new Map(citations.map(citation => [citation.evidenceId, citation]));
  return text.replace(/\[E:([a-zA-Z0-9_-]+)\]/g, (_, id) => {
    const citation = authorized.get(id);
    if (!citation) return '';
    if(internalRecord(citation.url,origin))return '';
    const source = originalAddress(citation.url, origin)
      || describeSourceLink(citation.title, citation.url, origin);
    const url = source instanceof URL ? source : source?.url && new URL(source.url, origin);
    const title = labelText(citation.title).replace(/[\\*]/g, '');
    if (!url || url.origin !== origin || !title) return title ? '（' + title + '）' : '';
    const fragment = new URLSearchParams(url.hash.slice(1));
    fragment.set('evidence', id);
    url.hash = fragment.toString();
    return '[' + title + '](' + url.href.replace(/[()]/g, char => char === '(' ? '%28' : '%29') + ')';
  });
}

export function createCitedAnswer(React) {
  const h = React.createElement;
  const sourceTitles = new Map();
  const titleAtPage = (title, address) => {
    const page = new URLSearchParams(address.hash.slice(1)).get('page');
    if (!/^[1-9]\d*$/.test(page || '')) return title;
    const suffix = new RegExp('(?:\\s*[·・]\\s*)?(?:第\\s*' + page + '\\s*页|p\\s*' + page + ')$', 'i');
    return title.replace(suffix, '').trimEnd() + ' · 第 ' + page + ' 页';
  };

  return function CitedAnswer({blocks, origin, render, compact = false, receipt = null, additionalSources = []}) {
    const [names, setNames] = React.useState(() => new Map());
    const projection = React.useMemo(() => projectSourceBlocks(blocks, origin, names), [blocks, origin, names]);
    const {sources, links} = projection;
    const endpoints = [...new Set(links.filter(link => link.endpoint).map(link => link.endpoint))].join(',');
    React.useEffect(() => {
      let active = true;
      for (const endpoint of endpoints.split(',').filter(Boolean)) {
        if (!sourceTitles.has(endpoint)) sourceTitles.set(endpoint, fetch(endpoint, {credentials: 'same-origin'})
          .then(response => response.ok ? response.json() : null)
          .then(value => typeof value?.data?.name === 'string' ? value.data.name.replace(/\s+/g, ' ').trim() : '')
          .catch(() => ''));
        void sourceTitles.get(endpoint).then(name => {
          if (active && name) setNames(previous => previous.get(endpoint) === name ? previous
            : new Map([...previous, [endpoint, name]]));
        });
      }
      return () => { active = false; };
    }, [endpoints]);

    const content = render(projection.blocks);
    if (!blocks.some(block => block.kind === 'text') && !additionalSources.length) return content;
    const showSourceTitle = event => {
      const link = event.target.closest?.('a[data-jsd-citation="paper"]');
      const address = link && originalAddress(link.href, origin);
      const id = address?.pathname.match(/^\/api\/v1\/knowledge\/documents\/([a-f0-9-]{36})\/versions\//)?.[1];
      if (!id) return;
      if (!sourceTitles.has(id)) sourceTitles.set(id, fetch('/api/v1/knowledge/documents/' + id, {credentials: 'same-origin'})
        .then(response => response.ok ? response.json() : null)
        .then(value => value?.data?.title ? shortSourceTitle(value.data.title) : '')
        .catch(() => ''));
      void sourceTitles.get(id).then(title => {
        if (!title || !link.isConnected) return;
        link.title = titleAtPage(title, address);
        link.setAttribute('aria-label', '查看 ' + link.textContent.trim() + '：' + link.title);
      });
    };
    const annotate = node => {
      const selector = compact ? 'a[href]:not([download])' : 'a[data-dsh-markdown-link][href]:not([download])';
      node?.querySelectorAll(selector).forEach(link => {
        if(internalRecord(link.href,origin)){
          link.hidden=true;
          link.removeAttribute('href');
          return;
        }
        if (link.closest('code,pre,[data-markdown-variant="compact"],.operation-assistant-sources') || link.querySelector('img')) return;
        if (legacyCitationId(link.href, origin)) {
          link.setAttribute('data-jsd-citation', 'paper');
          link.removeAttribute('target');
          link.title = link.textContent.trim() || '论文原文';
          link.setAttribute('aria-label', '查看论文原文：' + link.title);
          return;
        }
        const item = sources.find(candidate => candidate.locations.some(place => place.url === link.href));
        const address = originalAddress(link.href, origin);
        const other = address ? null : links.find(candidate => candidate.url === link.href)
          ?? describeSourceLink(link.textContent, link.href, origin, link.title, names);
        if (other) {
          link.title = other.title + '\n' + other.url;
          link.setAttribute('aria-label', '查看' + (other.kind === 'project' ? '项目：'
            : other.kind === 'business' ? '业务资料：' : '网页来源：') + other.title);
          link.setAttribute('data-jsd-citation', other.kind);
        } else if (address) {
          const title = titleAtPage(item?.title || link.textContent.trim() || '原文', address);
          link.title = title;
          link.setAttribute('aria-label', '查看 ' + link.textContent.trim() + '：' + title);
          link.setAttribute('data-jsd-citation', 'paper');
          if (compact) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
        }
      });
    };
    const locations = compact ? [...new Map([
      ...sources.flatMap(source => source.locations.map(location => [location.url, source.title])),
      ...additionalSources.filter(source=>!internalRecord(source.url,origin)).map(source => [source.url, source.title]),
    ])] : [];
    return h('div', {className: 'jsd-cited-answer', ref: annotate,
      onPointerOverCapture: showSourceTitle, onFocusCapture: showSourceTitle},
      content,
      locations.length > 0 && h('ul', {className: 'operation-assistant-sources', 'aria-label': '知识库来源'},
        locations.map(([href, title]) => h('li', {key: href},
          h('a', {href, target: '_blank', rel: 'noopener noreferrer'}, titleAtPage(title, new URL(href, origin)))))),
      receipt);
  };
}
