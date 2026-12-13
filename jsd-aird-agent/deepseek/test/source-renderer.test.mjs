import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as sourceLinks from '../../enterprise-plugin/src/source-links.mjs';

test('live translation links wait for the matching submit result in the current turn',()=>{
 const source=readFileSync(new URL('../../enterprise-plugin/src/client.js',import.meta.url),'utf8');
 const start=source.indexOf('  function latestTurnBoundary(window) {');
 const end=source.indexOf('  function stoppedForBudget(boundary) {',start);
 const select=new Function(source.slice(start,end)+';return activeTranslationReceipt;')();
 const row=(type,data)=>({type:'event',event:{type,data}});
 const history=[row('turn/start',{turn:1}),row('tool/call',{turn:1,name:'file_translation_submit',callId:'old'}),
  row('tool/result',{turn:1,message:{toolCallId:'old'}}),row('turn/end',{turn:1}),row('turn/start',{turn:2}),
  row('tool/call',{turn:2,name:'file_translation_submit',callId:'current'})];
 assert.equal(select({entries:history}),undefined);
 const result=row('tool/result',{turn:2,message:{toolCallId:'current'}});
 const wrong=row('tool/result',{turn:2,message:{toolCallId:'different'}});
 assert.equal(select({entries:[...history,wrong]}),undefined);
 assert.equal(select({entries:[...history,result,wrong]}),result.event);
 assert.equal(select({entries:[...history,result,row('turn/end',{turn:2})]}),undefined);
});

test('source projection keeps native reasoning and image renderers with authorized child seats',()=>{
 const source=readFileSync(new URL('../../enterprise-plugin/src/client.js',import.meta.url),'utf8');
 const start=source.indexOf('  function registerSourceMarkdown(scope) {');
 const code=source.slice(start,source.indexOf('  function registerOriginals(scope)',start));
 const nativeAssistant=()=>{}, nativeReasoning=()=>{}, nativeImages=()=>{};
 const entries=new Map([
  ['conversation.chat.node',[{options:{key:'assistant-step'},component:nativeAssistant}]],
  ['conversation.chat.reasoning.body',[{options:{},component:nativeReasoning}]],
  ['conversation.chat.message.images',[{options:{},component:nativeImages}]],
 ]);
 const slots={
  entries:name=>entries.get(name)||[],entriesOfSlot:name=>entries.get(name)||[],
  subscribe:()=>()=>{},inject:(_name,fn)=>fn(),
  register:(options,component)=>{entries.set(options.name,[{options,component}]);return ()=>{};},
 };
 const h=(component,props,...children)=>({component,props,children:children.filter(Boolean)});
 const React={createElement:h,useMemo:fn=>fn(),useCallback:fn=>fn,useState:fn=>[fn(),()=>{}],useEffect:()=>{}};
 const MarkdownDelegateProvider=()=>{}, openFile=()=>{};
 const require=()=>({MarkdownDelegateProvider,useMarkdownDelegate:()=>({openFile})});
 new Function('React','h','sourceLinks','location','require',code+';return registerSourceMarkdown;')(
  React,h,sourceLinks,{origin:'http://localhost'},require)({slots});
 const wrapper=entries.get('conversation.chat.node')[0];
 const renderAnswer=props=>{
  const shared=wrapper.component(props);
  return shared.component(shared.props);
 };
 const calls=[];
 const block={kind:'image',file:'figure.png'};
 const rendered=renderAnswer({node:{data:{blocks:[block,{kind:'text',text:'Hello'}]}},
  renderSlot:(name,owner)=>{assert.ok(wrapper.options.children[name]);calls.push([name,owner]);},
  loadImage:'native-loader',useDisclosure:'native-disclosure'});
 const [delegateView]=rendered.children;
 assert.equal(delegateView.component,MarkdownDelegateProvider);
 assert.equal(delegateView.props.openFile,openFile);
 assert.equal(delegateView.props.resolveFileUrl,sourceLinks.workspaceFileDestination);
 const [nativeView]=delegateView.children;
 assert.equal(nativeView.component,nativeAssistant);
 assert.equal(nativeView.props.node.data.blocks[0],block);
 assert.equal(nativeView.props.loadImage,'native-loader');
 assert.equal(nativeView.props.useDisclosure,'native-disclosure');
 for(const [native,seat,component] of [
  ['conversation.chat.reasoning.body','enterprise.source.reasoning',nativeReasoning],
  ['conversation.chat.message.images','enterprise.source.images',nativeImages],
 ]){
  const owner={text:'reasoning',images:['figure.png']};
  nativeView.props.renderSlot(native,owner);
  assert.deepEqual(calls.at(-1),[seat,owner]);
  assert.equal(entries.get(seat)[0].component,component);
 }
 const url='http://localhost/api/v1/knowledge/documents/11111111-1111-1111-1111-111111111111/versions/22222222-2222-2222-2222-222222222222/content#page=5';
 const props={node:{data:{blocks:[block,{kind:'text',text:'实验方法 [实验方法]('+url+' "Full paper title")'}]}},renderSlot:()=>{}};
 const compact=renderAnswer(props);
 assert.equal(compact.props.className,'jsd-cited-answer');
 const [compactView]=compact.children[0].children;
 assert.equal(compactView.component,nativeAssistant);
 assert.equal(compactView.props.node.data.blocks[0],block);
 assert.equal(compactView.props.node.data.blocks[1].text,'实验方法 [实验方法 · p5]('+url+')');
 assert.equal(compact.children.length,2);
 assert.equal(compact.children[1].props['data-jsd-translation-receipt'],'');
 assert.equal(compact.props.onClickCapture,undefined);
 const attrs={};
 const link={textContent:'实验方法 · p5',href:url,closest:()=>null,querySelector:()=>null,setAttribute:(key,value)=>{attrs[key]=value;}};
 compact.props.ref({querySelectorAll:selector=>{
  assert.equal(selector,'a[data-dsh-markdown-link][href]:not([download])');
  return [link];
 }});
 assert.equal(link.title,'Full paper title · 第 5 页');
 assert.ok(Object.hasOwn(attrs,'data-jsd-citation'));
 assert.equal(attrs['aria-haspopup'],undefined);
 const web=renderAnswer({node:{data:{blocks:[{kind:'text',text:'[time.is](https://time.is/)'}]}},renderSlot:()=>{}});
 const webAttrs={};
 const webLink={...link,href:'https://time.is/',textContent:'time.is',setAttribute:(key,value)=>{webAttrs[key]=value;}};
 web.props.ref({querySelectorAll:()=>[webLink]});
 assert.equal(webAttrs['data-jsd-citation'],'web');
 assert.equal(webLink.title,'time.is\nhttps://time.is/');
 assert.equal(webAttrs['aria-label'],'查看网页来源：time.is');
 assert.equal(web.props.onClickCapture,undefined);

 const references=renderAnswer({node:{data:{blocks:[{kind:'text',text:'[资料][ref]\n\n[ref]: '+url}]}},renderSlot:()=>{}});
 const mark=(options={})=>{
  const attributes={};
  return {attributes,element:{...link,title:'',setAttribute:(key,value)=>{attributes[key]=value;},...options}};
 };
 const paper=mark({textContent:'实验方法 · 第5页'});
 const record=mark({href:'http://localhost/experiments/11111111-1111-1111-1111-111111111111?version_id=v1',textContent:'实验记录 · V1'});
 const inlineCode=mark({closest:()=>({})}), image=mark({querySelector:()=>({})}), navigation=mark({href:'http://localhost/agent/#top'});
 references.props.ref({querySelectorAll:()=>[paper,record,inlineCode,image,navigation].map(item=>item.element)});
 assert.equal(paper.attributes['data-jsd-citation'],'paper');
 assert.equal(paper.element.title,'实验方法 · 第 5 页');
 assert.equal(record.attributes['data-jsd-citation'],'business');
 for(const excluded of [inlineCode,image,navigation])assert.deepEqual(excluded.attributes,{});
});
