import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {registerExpertsUI} from '../../enterprise-plugin/src/experts-client.mjs';

function turnSummary(entries,turn=2) {
  const require=createRequire(new URL('../../../jsd-aird-web/package.json',import.meta.url));
  const React=require('react'),slots=[];
  const snapshot={entries:entries.map(event=>({type:'event',event}))};
  const events={getSnapshot:()=>snapshot,subscribe:()=>()=>{}};
  registerExpertsUI({slots:{inject:(_,fn)=>fn(),register:(options,component)=>slots.push({options,component})}},{React});
  const {component}=slots.find(row=>row.options.name==='conversation.chat.turnTail');
  return require('react-dom/server').renderToStaticMarkup(React.createElement(component,{turn:{turn},events}));
}

test('turn summary shows one expert, both steps and a visible gap without requiring the tool drawer',()=>{
  const entries=[
    {type:'tool/call',data:{turn:2,name:'collaborate_experts',callId:'id'}},
    {type:'plugin:jsd-aird/research-finding',data:{turn:2,callId:'id',expert:'项目助理',evidence_id:'e',quote:'摘录',gap:'交期待确认'}},
    {type:'tool/result',data:{message:{toolCallId:'id'},meta:{collaboration:true,mode:'consult_then_delegate',tasks:[
      {name:'项目助理',status:'selected'},{name:'项目助理',status:'completed',sourceCount:1,task:'business_search'}]}}},
  ];
  const html=turnSummary(entries);
  assert.match(html,/已核对 · 1 个来源，仍有待确认项.*<\/summary>.*已参考专家规则.*交期待确认/);
  assert.equal(html.match(/项目助理/g).length,1);
  assert.doesNotMatch(html,/business_search/);
  assert.equal(turnSummary(entries,1),'');
});

test('record findings display a result without exposing internal record fields or snapshot actions',()=>{
  const item={turn:2,callId:'r',expert:'库存助理',url:'/api/v1/agents/business/records/INVENTORY_BALANCE/id?ref=r',
    title:'商品 · PRODUCTION',evidence_id:'e',quote:'## 商品\n- productId: abc'};
  const html=turnSummary([
    {type:'tool/call',data:{turn:2,callId:'r',name:'collaborate_experts'}},
    {type:'plugin:jsd-aird/research-finding',data:item},
    {type:'tool/result',data:{message:{toolCallId:'r'},meta:{collaboration:true,tasks:[{name:item.expert,status:'completed',sources:[item]}]}}},
  ]);
  assert.match(html,/已核对业务记录/);
  assert.doesNotMatch(html,/打开原件|productId|PRODUCTION|href=|<details/);
});

test('separate calls merge by expert and one source keeps all quotes and unique pending items',()=>{
  const task={role:'project-assistant',name:'项目助理'};
  const finding={turn:2,callId:'second',expert:task.name,evidence_id:'e1',title:'项目原文',url:'/projects/1',gap:'1) 交期；2) 实际用量'};
  const entries=[
    {type:'tool/call',data:{turn:2,name:'collaborate_experts',callId:'first'}},
    {type:'tool/result',data:{message:{toolCallId:'first'},meta:{collaboration:true,mode:'consult',tasks:[{...task,status:'selected'}]}}},
    {type:'tool/call',data:{turn:2,name:'collaborate_experts',callId:'second'}},
    ...['- owner: 小王\n…\n- endDate: 2026-12-25','交付安排'].map(quote=>({type:'plugin:jsd-aird/research-finding',data:{...finding,quote}})),
    {type:'tool/result',data:{message:{toolCallId:'second'},meta:{collaboration:true,mode:'delegate',tasks:[{...task,status:'completed'}]}}},
  ];
  const html=turnSummary(entries);
  assert.equal(html.match(/项目助理/g).length,1);
  assert.match(html,/已核对 · 1 个来源.*<\/summary>.*已参考专家规则.*项目原文.*负责人.*小王 ….*截止日期.*2026-12-25.*交付安排.*href="\/projects\/1"/);
  assert.equal(html.match(/<li>/g).length,2);
  assert.doesNotMatch(turnSummary([...entries,{type:'assistant/message',data:{turn:2,message:{content:[{type:'text',text:finding.gap}]}}}]),/待核对/);
});

for (const mode of ['parallel','sequence']) test(mode+' experts show matching independently of task outcome',()=>{
  const html=turnSummary([
    {type:'tool/call',data:{turn:2,name:'collaborate_experts',callId:'id'}},
    {type:'plugin:jsd-aird/research-finding',data:{turn:2,callId:'id',expert:'实验助理',title:'实验原文',evidence_id:'e1',quote:'摘录',url:'javascript:invalid'}},
    {type:'tool/result',data:{message:{toolCallId:'id'},meta:{collaboration:true,mode,tasks:[
      {role:'experiment-assistant',name:'实验助理',status:'completed',sourceCount:2},
      {role:'project-assistant',name:'项目助理',status:'no_evidence',sourceCount:0}]}}},
  ]);
  assert.match(html,/实验助理.*已核对 · 1 个来源.*实验原文.*项目助理.*未取得原文依据/);
  assert.doesNotMatch(html,/已匹配专家|0 个来源|2 个来源/);
  assert.doesNotMatch(html,/并行核对|依次核对/);
  assert.equal(html.match(/<details/g).length,2);
  assert.doesNotMatch(html,/href=/);
});

test('expert summaries never promise invisible sources or infer cancellation',()=>{
  const show=task=>turnSummary([
    {type:'tool/call',data:{turn:2,name:'collaborate_experts',callId:'id'}},
    {type:'tool/result',data:{message:{toolCallId:'id'},meta:{collaboration:true,tasks:[{name:'项目助理',...task}]}}},
  ]);
  assert.match(show({status:'selected'}),/已参考专家规则.*<\/summary>/);
  const stopped=show({status:'stopped',sourceCount:0});
  assert.match(stopped,/专家核对未完成/);
  assert.doesNotMatch(stopped,/超时|已取消|个来源|collab-sources/);
  assert.match(show({status:'stopped',stop_reason:'timeout',task:'核对同批次签样凭证'}),/核对超时.*<\/summary>.*核对同批次签样凭证/);
  const item={url:'/original',title:'资料',quote:'原文',evidence_id:'e1'};
  const html=show({status:'completed',sources:[item,{...item,evidence_id:'e2',quote:'另一段'}]});
  assert.match(html,/已核对 · 1 个来源.*原文.*另一段.*href="\/original"/);
});

test('a running collapsed collaboration displays only its own sourced findings',()=>{
  const require=createRequire(new URL('../../../jsd-aird-web/package.json',import.meta.url));
  const React=require('react'),h=React.createElement,slots=[];
  const snapshot={entries:['call','another'].map(callId=>({type:'event',event:{
    type:'plugin:jsd-aird/research-finding',data:{callId,expert:'项目专家',evidence_id:'e1',quote:'原文 '+callId,title:'项目原文',url:'/projects/1'},
  }}))};
  const scope={slots:{inject:(_name,fn)=>fn(),register:(options,component)=>slots.push({options,component})},
    sessions:{binding:()=>({eventSource:{getSnapshot:()=>snapshot,subscribe:()=>()=>{}}})}};
  registerExpertsUI(scope,{React,DisclosureRow:()=>null});
  const {component,options}=slots.find(row=>row.options.key==='collaborate_experts');
  const markup=require('react-dom/server').renderToStaticMarkup(h(component,{...options.inject('parent'),
    callId:'call',block:{},phase:'running',useDisclosure:()=>({expanded:false,toggle:()=>{}})}));
  assert.match(markup,/原文 call/);
  assert.match(markup,/href="\/projects\/1"/);
  assert.doesNotMatch(markup,/原文 another/);
});

test('composer and current list row clear the expert independently without nested buttons or auto sending',async()=>{
  const require=createRequire(new URL('../../../jsd-aird-web/package.json',import.meta.url));
  const {JSDOM}=require('jsdom'),dom=new JSDOM('<html><body></body></html>');
  const saved=new Map();
  for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})) {
    saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
  }
  let cleanup;
  try {
    const React=require('react'),testing=require('@testing-library/react');cleanup=testing.cleanup;
    const h=React.createElement,expert={id:'customer-assistant',name:'客户跟进助理',enabled:true,capabilities:[]};
    const catalog=[expert,...Array.from({length:6},(_,i)=>({id:'expert-'+i,name:'专家'+i,enabled:true,capabilities:[]}))];
    const calls=[],opened=[],entries=[];
    let released=0;
    const scope={slots:{inject:(_name,fn)=>fn(),register:(options,component)=>{entries.push({options,component});}},
      sessions:{retain:()=>({ready:Promise.resolve({}),release:()=>released++})},
      uiWorkspace:{openSession:id=>opened.push(id)},layout:{selectPanel:()=>{}},conversation:{input:{requestDraftInitialization:()=>assert.fail('must not send or fill a draft')}}};
    const api=async(_route,body)=>{calls.push(body);return body.action==='session'?{expert}:body.action==='list'?{experts:catalog,pinned:['expert-0'],recent:[expert.id,'expert-1']}:{session_id:'ordinary-session'};};
    const Menu=({anchor,children,open})=>h(React.Fragment,null,anchor,open&&h('div',{role:'menu'},children));
    const MenuItemButton=({children,onSelect,disabled})=>h('button',{role:'menuitem',disabled,onClick:onSelect},children);
    registerExpertsUI(scope,{React,api,Menu,MenuItemButton,Modal:()=>null});
    const Selector=entries.find(e=>e.options.id==='enterprise-expert-selector').component;
    let view;
    await testing.act(async()=>{view=testing.render(h(Selector,{sessionId:'expert-session'}));});
    assert.equal(view.getByRole('button',{name:'取消专家选择'}).hasAttribute('aria-busy'),false,'clear must not match the native send/stop styling contract');
    assert.equal(view.container.querySelector('button button'),null);
    await testing.act(async()=>testing.fireEvent.click(view.getByRole('button',{name:'取消专家选择'})));
    assert.equal(calls.filter(b=>b.action==='general').length,1);
    assert.deepEqual(opened,['ordinary-session']);
    assert.equal(released,1);
    await testing.act(async()=>testing.fireEvent.click(view.getByRole('button',{name:/当前专家/})));
    await testing.waitFor(()=>assert.ok(view.getByRole('menuitem',{name:'取消选择客户跟进助理'})));
    await testing.waitFor(()=>assert.ok(view.getByRole('menuitem',{name:'专家5'})));
    for(const row of catalog)assert.ok(view.getByRole('menuitem',{name:new RegExp('^'+row.name)}));
    assert.equal(view.queryByText('不选择专家'),null);
    assert.equal(view.container.querySelector('button button'),null);
    await testing.act(async()=>testing.fireEvent.click(view.getByRole('menuitem',{name:'取消选择客户跟进助理'})));
    assert.equal(calls.filter(b=>b.action==='general').length,2);
    assert.equal(calls.filter(b=>b.action==='summon').length,0);
    assert.equal(released,2);
    assert.deepEqual(opened,['ordinary-session','ordinary-session']);
  } finally {
    cleanup?.();dom.window.close();for(const [key,value] of saved){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}
  }
});
