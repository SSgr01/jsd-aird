import test from 'node:test';
import assert from 'node:assert/strict';
import {expertPlan,parseExpertPlan,parallelReview} from '../../enterprise-plugin/src/collaboration-routing.mjs';
import {focusedLookup,missedLookupMessages} from '../../enterprise-plugin/src/evidence-progress.mjs';

test('project scopes and experiment metrics are validated before routing',()=>{
  const catalog=[{tools:['business_search'],record_types:['PROJECT','EXPERIMENT']}];
  const plan=(value,question)=>{let focus;parseExpertPlan(JSON.stringify(value),catalog,f=>focus=f,question);return focus;};
  const filters={owner:'小陈',status:'IN_PROGRESS',sort:'due_asc'};
  assert.deepEqual(plan({kind:'projects',filters},'小陈在做的哪个先到期').recordQuery.filters,filters);
  const question='小陈有几个项目？';
  assert.deepEqual(plan({kind:'projects',filters,anchor:question,count_only:true},question).countQuery,
    {type:'PROJECT',filters,metrics:[{op:'count'}]});
  assert.equal(plan({kind:'projects',filters},'小王在做的哪个先到期'),undefined);
  assert.equal(plan({kind:'projects',filters:{sort:'other'}},'哪个先到期'),undefined);
  const experiment=plan({kind:'experiments',anchor:'树脂',metrics:['固含','粘度']},'树脂哪锅黏度低');
  assert.equal(experiment.skill,'experiment-comparison');
  assert.deepEqual(experiment.recordQuery.metric_terms,['固含','粘度']);
});
test('document targeting uses only versions in the first authorized result and never repeats',()=>{
  const focus={locate:['term','Table 3']};
  const docs=[{ref:'d1',document_id:'a',publication_id:'v1'},{ref:'d2',document_id:'b',publication_id:'v2'}];
  const events=[{type:'tool/call',data:{turn:1,name:'knowledge_search',callId:'s',arguments:'{"query":"book"}'}},
    {type:'tool/result',data:{turn:1,message:{toolCallId:'s',content:[{type:'text',text:JSON.stringify({
      hits:[{document_ref:'d1'},{document_ref:'d1'}],document_sources:docs})}]}}}];
  assert.deepEqual(focusedLookup(events,1,focus).documents,[{document_id:'a',publication_id:'v1'}]);
  assert.equal(focusedLookup(events,2,focus),undefined);
  assert.equal(focusedLookup([...events,events[0]],1,focus),undefined);
});
import {turnEvidence,restoreRead,evidenceReminder,visibleComparisons} from '../../enterprise-plugin/src/evidence-progress.mjs';
import {imageArguments} from '../../enterprise-plugin/src/native-arguments.mjs';

const focus={subject:['polymer','弹性体'],goals:[{question:'热处理时间',terms:['hours','min']},{question:'模量变化',terms:['modulus']}]};
const doc={document_id:'d',publication_id:'fixed'};
test('method advice and clarification never seed an unrelated project search',()=>{
  const experts=[{id:'lab',skills:['research-design'],tools:['business_search'],record_types:['PROJECT']},
    {id:'experiment-assistant',skills:['experiment-comparison'],tools:['business_search']}];
  let routed;
  const plan=value=>parseExpertPlan(JSON.stringify(value),experts,x=>{routed=x;},'只剩四块怎么安排');
  plan({kind:'projects',filters:{status:'IN_PROGRESS'}});
  assert.equal(routed,undefined);
  assert.deepEqual(plan({kind:'design',expert_id:'lab'}),{kind:'consult',expert_id:'lab'});
  assert.deepEqual(plan({kind:'design',expert_id:'experiment-assistant'}),{kind:'consult',expert_id:'lab'});
  assert.equal(routed.skill,'research-design');
  plan({kind:'clarify'});
  assert.equal(routed.recordQuery,undefined);
  assert.equal(routed.intent,'clarify');
});
test('missed subjects trigger a global synonym lookup before ending a scoped question',()=>{
  const plan={subject:['材料'],core:['材料','polymer'],goals:[],answerOnly:true,locate:['strain']};
  const events=[{type:'turn/start',data:{turn:1}}];
  const add=(query,text)=>events.push({type:'tool/call',data:{turn:1,callId:query,name:'knowledge_search',arguments:JSON.stringify({query})}},
    {type:'tool/result',data:{turn:1,message:{toolCallId:query,content:[{type:'text',text:JSON.stringify({
      retrieval_status:'PARTIAL',document_sources:[{...doc,ref:'d1'}],hits:[{document_ref:'d1',text}]})}]}}});
  add('first','other');
  assert.deepEqual(focusedLookup(events,1,plan),{query:'材料 polymer',match_mode:'any'});
  add('材料 polymer','another');
  assert.deepEqual(focusedLookup(events,1,{...plan,core:undefined,locate:['材料','polymer']}),{query:'材料 polymer',match_mode:'any'});
  assert.ok(turnEvidence(events,1,plan).noTopic);
  assert.ok(!turnEvidence(events,1,{...plan,exhaustive:true}).exhausted);
  add('new','polymer');
  assert.ok(!turnEvidence(events,1,plan).exhausted);
});
test('a parallel context call and unrelated quotes do not prevent a single subject retry',()=>{
  const goal={question:'变形原因',terms:['变形']};
  const plan={subject:['聚合物'],core:['聚合物','polymer','变形'],answerOnly:true,goals:[goal],locate:['变形']};
  const events=[{type:'turn/start',data:{turn:1}}];
  const add=(step,name,args,value)=>{const callId=String(events.length);
    events.push({type:'tool/call',data:{turn:1,step,name,callId,arguments:JSON.stringify(args)}},
      {type:'tool/result',data:{turn:1,step,message:{toolCallId:callId,content:[{type:'text',text:JSON.stringify(value)}]}}});};
  add(1,'knowledge_search',{query:'聚合物 变形'},{document_sources:[{...doc,title:'金属',ref:'d1'}],
    hits:[{document_ref:'d1',text:'金属变形',evidence_id:'a',quote_id:'q'}]});
  add(1,'retrieve_context',{}, {candidates:[]});
  const retry=focusedLookup(events,1,plan);
  assert.deepEqual(retry,{query:'聚合物 polymer',match_mode:'any'});
  add(2,'knowledge_search',retry,{hits:[]});
  const state=turnEvidence(events,1,plan);
  assert.ok(state.noTopic && state.exhausted);
  assert.ok(!turnEvidence(events,1,{...plan,goals:[goal,goal]}).exhausted);
  const u={role:'user',source:{kind:'user'},content:[{type:'text',text:'怎么会变形？'}]};
  const history=[{role:'system',content:[{type:'text',text:'保留'}]},u,{role:'tool',content:[]}];
  const result=missedLookupMessages(state,history,'2026-12-17');
  assert.equal(result[0].content[0].text,'保留');
  assert.deepEqual(result[1],u);
  assert.match(result.at(-1).content[0].text,/可用原文为零/);
  assert.equal(missedLookupMessages({...state,multiTurn:true},history),undefined);
  add(3,'knowledge_search',{query:'polymer',documents:[doc]},{hits:[]});
  assert.ok(!turnEvidence(events,1,plan).exhausted);
});
test('literal codes are checked as whole identifiers even without a routing plan',()=>{
  const events=[{type:'turn/start',data:{turn:1}},
    {type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'对比CX-15和CX-151'}]}},
    {type:'tool/call',data:{turn:1,callId:'b',name:'business_read'}},
    {type:'tool/result',data:{turn:1,message:{toolCallId:'b',content:[{type:'text',text:JSON.stringify({
      candidates:[{evidence_id:'a',text:'CX-151',ref:{type:'SHIPMENT'}}]})}]}}}];
  const [row]=turnEvidence(events,1).identityMatches;
  assert.deepEqual(row.matched,['CX-151']);
  assert.deepEqual(row.unconfirmed,['CX-15']);
  assert.equal(row.type,'SHIPMENT');
});
test('prior business facts follow visible linked originals but not a topic change or compaction',()=>{
  const events=[{type:'turn/start',data:{turn:1}},
    {type:'tool/call',data:{turn:1,callId:'a',name:'business_read'}},
    {seq:3,type:'tool/result',data:{message:{toolCallId:'a',content:[{type:'text',text:JSON.stringify({candidates:[
      {ref:{type:'SHIPMENT'},evidence_id:'s',text:'- 数量: 28 kg'}]})}]}}},
    {type:'turn/start',data:{turn:2}}];
  const linked={s:{}};
  assert.equal(turnEvidence(events,2,undefined,linked).previousFacts[0].type,'SHIPMENT');
  assert.deepEqual(turnEvidence(events,2).previousFacts,[]);
  assert.deepEqual(turnEvidence(events,2,{continuation:false},linked).previousFacts,[]);
  const next={type:'turn/start',data:{turn:3}};
  assert.equal(turnEvidence([...events,next],3,undefined,linked).previousFacts.length,1);
  assert.deepEqual(turnEvidence([...events,{type:'plugin:jsd-aird/turn-focus',data:{turn:2,focus:{continuation:false}}},next],3,undefined,linked).previousFacts,[]);
  events.push({type:'compaction/summary',data:{shadowedSeqs:[3]}});
  assert.deepEqual(turnEvidence(events,2,undefined,linked).previousFacts,[]);
});
test('customer and product are attributed to individual receipts',()=>{
  const plan={subject:[],business:true,identity:['星河','CX-15'],goals:[]};
  const events=[{type:'turn/start',data:{turn:1}},{type:'tool/call',data:{turn:1,callId:'c',name:'business_search'}},
    {type:'tool/result',data:{turn:1,message:{toolCallId:'c',content:[{type:'text',text:JSON.stringify({candidates:[
      {evidence_id:'a',text:'星河 CX-14'},{evidence_id:'b',text:'星河 CX-15'}]})}]}}}];
  assert.deepEqual(turnEvidence(events,1,plan).identityMatches.map(m=>m.unconfirmed),[[],['CX-15']]);
});
test('a direct record lookup needs a usable catalog entry and a literal user anchor',()=>{
  const experts=[{tools:['business_search'],record_types:['PROJECT_DOCUMENT','QUALITY_MANUAL']}];
  const routed=(record_type,anchor)=>{
    let focus;
    parseExpertPlan(JSON.stringify({kind:'record',record_type,anchor,answer_question:true}),experts,
      value=>{focus=value;},'A201的说明呢？');
    return focus?.recordQuery;
  };
  assert.equal(routed('PROJECT_DOCUMENT','A201'),undefined);
  assert.equal(routed('QUALITY_RECORD','A201'),undefined);
  assert.equal(routed('QUALITY_MANUAL','A202'),undefined);
  assert.deepEqual(routed('QUALITY_MANUAL','A201'),{type:'QUALITY_MANUAL',query:'A201',limit:5,answer_question:true,read_records:true});
});
test('automatic work splitting requires two independently quoted requests',()=>{
  const catalog=['QUALITY_RECORD','INVENTORY_BALANCE'].map((type,i)=>({id:String(i),record_types:[type],tools:['business_search']}));
  const parse=requests=>parseExpertPlan(JSON.stringify({kind:'parallel',independent_business:true,
    tasks:catalog.map((e,i)=>({expert_id:e.id,record_type:e.record_types[0],anchor:'A201',request:requests[i],task:'查'+i}))}),
    catalog,undefined,'A201合格没，还够补吗？');
  assert.equal(parse(['合格没','还够补吗']).independent,true);
  const review=parallelReview(parse(['合格没','还够补吗']),'A201合格没，还够补吗？');
  assert.deepEqual(review.tasks.map(row=>row.request),['合格没','还够补吗']);
  assert.equal(review.answer_question,true);
  assert.equal(parse(['合格没','合格没']),undefined);
  assert.equal(parse(['合格没','答应了没']),undefined);
});
test('a change of topic separates archived user messages and quoted evidence',()=>{
  const events=start();
  read(events,1,'old fact','old');
  events.push({type:'turn/start',seq:5,data:{turn:4}},
    {type:'user/message',seq:6,data:{source:{kind:'user'},content:[{type:'text',text:'下一件'}]}},
    {type:'plugin:jsd-aird/turn-focus',seq:7,data:{turn:4,focus:{...focus,continuation:false}}},
    {type:'turn/start',seq:8,data:{turn:5}},
    {type:'user/message',seq:9,data:{source:{kind:'user'},content:[{type:'text',text:'再看一下'}]}},
    {type:'compaction/summary',seq:10,data:{shadowedSeqs:[2,4,6]}});
  const state=turnEvidence(events,5,{...focus,continuation:true},{old:{}});
  assert.deepEqual(state.reminder,['下一件','再看一下']);
  assert.deepEqual(state.priorRows,[]);
});
test('a restored turn uses its own goals and only authorized evidence from hidden history',()=>{
  const events=start();
  read(events,1,'modulus = 40','known');
  events.push({type:'turn/start',seq:5,data:{turn:4}},
    {type:'user/message',seq:6,data:{source:{kind:'user'},content:[{type:'text',text:'换成另一批'}]}},
    {type:'plugin:jsd-aird/turn-focus',seq:7,data:{turn:4,focus:{...focus,continuation:true}}},
    {type:'compaction/summary',seq:8,data:{shadowedSeqs:[2,4]}});
  const links={known:{url:'/source'}};
  const state=turnEvidence(events,4,undefined,links);
  assert.deepEqual(state.reminder,['热处理后的模量？','换成另一批']);
  assert.match(evidenceReminder(state,state.focus,links),/modulus = 40/);
  assert.equal(turnEvidence(events,4).priorRows.length,0);
  assert.equal(turnEvidence(events,4,{...focus,continuation:false},links).reminder.length,0);
});
test('hidden attachment and business windows refresh only their exact version',()=>{
  const events=start();
  const ref={id:'a',type:'EXPERIMENT',revision:'r'};
  for (const [name,args] of [['private_document_read',{document_id:'a'}],['business_read',{ref}]]) {
    events.push({seq:events.length+1,type:'tool/call',data:{name,turn:3,callId:name,step:1,arguments:JSON.stringify(args)}});
    const value={candidates:[{evidence_id:name,text:'modulus = 40',offset:15,ref}]};
    events.push({seq:events.length+1,type:'tool/result',data:{message:{toolCallId:name,content:[{type:'text',text:JSON.stringify(value)}]}}});
  }
  events.push({type:'compaction/summary',seq:7,data:{shadowedSeqs:[4,6]}});
  const state=turnEvidence(events,3,focus);
  assert.equal(restoreRead(state,'private_document_read',{document_id:'a',offset:4}).refresh,true);
  assert.equal(restoreRead(state,'private_document_read',{document_id:'a',offset:3}).refresh,undefined);
  assert.equal(restoreRead(state,'document_read',{document_id:'a',offset:4}).refresh,undefined);
  const requests=[{ref},{ref:{...ref,revision:'r2'}}];
  assert.deepEqual(restoreRead(state,'business_read_many',{requests}).requests.map(x=>x.refresh),[true,undefined]);
});
test('only identical answered lookups settle, never a full review or a fresh conflicting value',()=>{
  const events=start(),plan={...focus,answerOnly:true},links={known:{}};
  for (const step of [1,2,3])read(events,step,'modulus = 40','known');
  assert.equal(turnEvidence(events,3,plan,links).exhausted,true);
  assert.ok(!turnEvidence(events,3,{...plan,exhaustive:true},links).exhausted);
  assert.ok(!turnEvidence(events,3,plan,{}).exhausted);
  read(events,4,'modulus = 41','known');
  assert.ok(!turnEvidence(events,3,plan,links).exhausted);
});
test('terms from different conditions are not combined, unread search results supply positions',()=>{
  const events=start(),plan={subject:[],goals:[{question:'modulus',terms:['modulus'],conditions:[['60 min','1 hour']]}]};
  read(events,1,'modulus 2 hours','other');
  events.push({type:'tool/call',seq:5,data:{turn:3,step:2,name:'private_document_search',arguments:'{"document_id":"abc"}',callId:'s'}},
    {type:'tool/result',seq:6,data:{message:{toolCallId:'s',content:[{type:'text',text:'{"candidates":[{"offset":25,"text":"modulus at 60 min"}]}'}]}}});
  const state=turnEvidence(events,3,plan);
  assert.equal(state.targets[0].offset,25);
  assert.deepEqual(state.matched[0].sources,[]);
  read(events,3,'modulus 1 hour','right');
  assert.deepEqual(turnEvidence(events,3,plan).matched[0].sources,['right']);
});
test('only compare same-row measured values and positive limits on complete visible records',()=>{
  const compare=(text,clipped=false)=>visibleComparisons([
    {role:'assistant',content:[{type:'tool-call',id:'job',name:'collaborate_experts'}]},
    {role:'tool',toolCallId:'job',content:[{type:'text',text:JSON.stringify({tasks:[{read_pages:[
      {evidence_id:'a1',ref:{type:'QUALITY_RECORD'},excerpt:text,clipped}
    ]}]})}]},
  ]);
  const heading='|数值|单位|lowerLimit|upperLimit|\n|---|---|---|---|\n';
  assert.match(compare(heading+'|4.8|Pa|9|缺失|')[0],/53\.33%.*高于/);
  assert.match(compare(heading+'|12|Pa|0|10|')[0],/120\.00%/);
  assert.deepEqual(compare(heading+'|2|Pa|9|缺失|',true),[]);
  assert.deepEqual(compare(heading+'|缺失|Pa|9|缺失|\n|2|Pa|缺失|缺失|'),[]);
  assert.deepEqual(compare(heading+'|4|Pa|0|0|'),[]);
  assert.deepEqual(compare('|数值|单位|\n|4|Pa|'),[]);
});
test('parallel suggestions require real search anchors, separate expert scopes and distinct work',()=>{
  const catalog=['QUALITY_RECORD','INVENTORY_BALANCE'].map((type,i)=>({id:String(i),record_types:[type],tools:['business_search']}));
  const tasks=catalog.map(e=>({expert_id:e.id,record_type:e.record_types[0],anchor:'A201',task:'核对'+e.record_types[0]}));
  const question='A201这批判得对吗，另一半还够不够补？';
  const parse=(rows,answer_question)=>parseExpertPlan(JSON.stringify({kind:'parallel',tasks:rows,answer_question}),catalog,undefined,question);
  assert.deepEqual(parse(tasks),{kind:'parallel',tasks,answer_question:false});
  const review=parallelReview(parse(tasks,true),question);
  assert.equal(review.mode,'parallel');
  assert.equal(review.answer_question,true);
  assert.equal(review.subject,question);
  const linked={kind:'parallel',tasks:[{...tasks[0],task:'A201这批质量如何',anchor:'这批'},tasks[1]]};
  assert.equal(parallelReview(linked,question).tasks[0].lookup.query,'A201');
  assert.equal(parallelReview(linked,question+'与B202比较').tasks[0].lookup.query,'这批');
  assert.deepEqual(review.tasks.map(t=>t.expert_id),['0','1']);
  assert.equal(parallelReview(parse(tasks,false),question).answer_question,false);
  assert.equal(parallelReview(parse(tasks,true),question.repeat(50)),undefined);
  assert.equal(parallelReview({kind:'review',expert_id:'0'},question),undefined);
  assert.equal(parse([tasks[0],{...tasks[1],task:tasks[0].task}]),undefined);
  assert.equal(parse([tasks[0],tasks[0]]),undefined);
  assert.equal(parse([tasks[0],{...tasks[1],anchor:'A202'}]),undefined);
  assert.equal(parse([tasks[0],{...tasks[1],record_type:'EXPERIMENT'}]),undefined);
});
test('routing can infer the right expert from an ambiguous follow-up and the authorized catalog',async()=>{
  const question='那之前那批后来咋处理的？';
  const prior='上次送给客户的胶又被退回来了';
  const reply='上次有一批被退回，登记的是附着力异常。';
  const agent={id:'s',model:{current:()=>({provider:'test',model:'test'})}};
  const ctx={llm:{prepareCall:async()=>({stream:async function*({messages}){
    const data=JSON.parse(messages[0].content[0].text);
    assert.deepEqual(data.recent,[{role:'user',text:prior},{role:'assistant',text:reply}]);
    assert.equal(data.catalog[0].id,'quality');
    assert.deepEqual(data.catalog[0].capabilities,['核查质量异常']);
    const text=JSON.stringify({kind:'review',expert_id:'quality',task:'核查上批退货处置记录'});
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'block-end',index:0,block:{type:'text',text}};
    yield {type:'finish',reason:{kind:'stop'}};
  }})}};
  const messages=[prior,question].map(text=>({role:'user',source:{kind:'user'},content:[{type:'text',text}]}));
  messages.splice(1,0,
    {role:'assistant',content:[{type:'text',text:'正在查找'},{type:'tool-call'}]},
    {role:'tool',content:[{type:'text',text:'记录全文'}]},
    {role:'assistant',content:[{type:'thinking',text:'内部内容'},{type:'text',text:reply}]});
  const plan=await expertPlan(ctx,agent,{messages},[{id:'quality',name:'质量助理',capabilities:['核查质量异常']}],question);
  assert.deepEqual(plan,{kind:'review',expert_id:'quality'});
});
const start=()=>[{type:'turn/start',seq:1,data:{turn:3}},{seq:2,type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'热处理后的模量？'}]}}];
test('mixed lookups preserve publication boundaries and exclude unauthorized evidence',()=>{
  const events=start();
  const keys=['a','b','other'];
  const value={document_sources:keys.map(ref=>({ref,document_id:'same',publication_id:ref,title:'同一资料'})),
    knowledge:{hits:keys.map(document_ref=>({document_ref,evidence_id:document_ref,text:'modulus',quote_id:'q'}))}};
  events.push({type:'tool/call',seq:3,data:{turn:3,step:1,name:'lookup_evidence',callId:'op',arguments:'{}'}},
    {type:'tool/result',seq:4,data:{message:{toolCallId:'op',content:[{type:'text',text:JSON.stringify(value)}]}}});
  const state=turnEvidence(events,3,undefined,{a:{},b:{}});
  assert.deepEqual(state.documents.map(group=>group.sources),[['a'],['b']]);
});
test('business progress tracks delivered bodies and expert findings without promoting directory rows',()=>{
  const events=start(),ref={type:'EXPERIMENT',id:'a',revision:'a1'};
  function push(step,name,value){
    const callId='op'+step;
    events.push({type:'tool/call',seq:events.length+1,data:{turn:3,step,name,callId,arguments:'{}'}});
    events.push({type:'tool/result',seq:events.length+1,data:{message:{toolCallId:callId,content:[{type:'text',text:JSON.stringify(value)}]}}});
  }
  const result={candidates:[{ref,evidence_id:'real',text:'polymer 2 hours'},
    {ref,evidence_id:'directory',text:'polymer modulus',reading:{section:'summary'}},
    {ref,evidence_id:'old',text:'polymer modulus'}],
    reads:[{ref,candidate_indexes:[0,1]},{ref:{...ref,revision:'old'},candidate_indexes:[2]}]};
  push(1,'business_search',result);
  push(2,'business_search',result);
  push(3,'business_search',{candidates:[]});
  const target={...focus,business:true};
  let state=turnEvidence(events,3,target);
  assert.equal(state.unchanged,2);
  assert.deepEqual(state.matched.map(x=>x.sources),[['real'],[]]);
  push(4,'collaborate_experts',{tasks:[{reported_findings:[{evidence_id:'from-expert',quote:'polymer modulus 20'}]}]});
  events.push({type:'compaction/summary',seq:11,data:{shadowedSeqs:[4,6,10]}});
  state=turnEvidence(events,3,target);
  assert.equal(state.unchanged,0);
  assert.deepEqual(state.matched.map(x=>x.sources),[['real'],['from-expert']]);
  const note=evidenceReminder(state,target,{'from-expert':{}});
  assert.match(note,/modulus 20/);
  assert.doesNotMatch(note,/polymer 2 hours|directory/);
});
function read(events,step,text,id,offset=0,title='polymer',name='document_read') {
  const value={document_sources:[{...doc,title,ref:'d1'}],candidates:[{evidence_id:id,offset,document_ref:'d1',text}]};
  const callId='call'+events.length;
  events.push({type:'tool/call',seq:events.length+1,data:{step,turn:3,callId,name,arguments:JSON.stringify(doc)}});
  events.push({type:'tool/result',seq:events.length+1,data:{step,turn:3,message:{toolCallId:callId,content:[{type:'text',text:JSON.stringify(value)}]}}});
}
test('the lookup router extracts conditions and never delegates that question',()=>{
  let received;
  assert.equal(parseExpertPlan(JSON.stringify({kind:'document',...focus}),[],value=>{received=value;}),undefined);
  assert.deepEqual(received,{...focus,locate:focus.goals.flatMap(g=>g.terms)});
});
test('recover only hidden receipts of the same immutable version, then resume normal de-duplication',()=>{
  const events=start();
  read(events,1,'2 hours, modulus = 40','k',12);
  read(events,2,'modulus = 42','other',45);
  events.push({type:'compaction/summary',seq:7,data:{shadowedSeqs:[2,4]}});
  const state=turnEvidence(events,3,focus);
  assert.equal(restoreRead(state,'evidence_read',{evidence_id:'k'}).refresh,true);
  assert.equal(restoreRead(state,'evidence_read',{evidence_id:'other'}).refresh,undefined);
  assert.equal(restoreRead(state,'document_read',{...doc,offset:10}).refresh,true);
  assert.equal(restoreRead(state,'document_read',{...doc,publication_id:'different',offset:10}).refresh,undefined);
  assert.equal(restoreRead(state,'document_read',{...doc,offset:20}).refresh,undefined);
  const note=evidenceReminder(state,focus,{k:{url:'/doc'}});
  assert.match(note,/热处理后的模量/);
  assert.match(note,/modulus = 40/);
  assert.doesNotMatch(evidenceReminder(state,focus,{}),/modulus = 40/);
  read(events,3,'2 hours, modulus = 40','k',12);
  assert.equal(turnEvidence(events,3,focus).missing.length,0);
  assert.deepEqual(turnEvidence(events,4,focus).reminder,[]);
});
test('unrelated windows and duplicate passages do not count as progress, parallel reads are one step',()=>{
  const events=start();
  read(events,1,'2 hours','one');
  for(let step of [2,2,3])read(events,step,'modulus = 10','wrong'+step,step,'other material');
  assert.equal(turnEvidence(events,3,focus).stalls,2);
  read(events,4,'2 hours','one');
  const stalled=turnEvidence(events,3,focus);
  assert.equal(stalled.stalls,3);
  assert.equal(stalled.finish,undefined);
  assert.match(evidenceReminder(stalled,focus),/最近3轮/);
  assert.equal(turnEvidence(events,3,undefined).stalls,undefined);
  read(events,5,'modulus at 2 hours = 40','right');
  assert.equal(turnEvidence(events,3,focus).stalls,0);
});
test('image repair only uses the exact file returned to this turn',()=>{
  const path='.business-data/source-a0793.png';
  const s=JSON.stringify({file_path:'.workspaces/tasks/session-12/run-34/'+path});
  assert.equal(imageArguments(s,new Set()),s);
  assert.equal(JSON.parse(imageArguments(s,new Set([path]))).file_path,path);
  assert.equal(imageArguments(s.replace('run-34','../unknown'),new Set([path])),s.replace('run-34','../unknown'));
});

test('first explicit quote read after a preview includes text and does not loop',()=>{
  const events=start();
  events.push({type:'tool/call',seq:3,data:{turn:3,step:1,name:'knowledge_search',callId:'k'}});
  events.push({type:'tool/result',seq:4,data:{message:{toolCallId:'k',content:[{type:'text',text:'{"hits":[{"evidence_id":"e"}]}'}]}}});
  const args={evidence_id:'e'};
  assert.equal(restoreRead(turnEvidence(events,3),'evidence_read',args).refresh,true);
  events.push({type:'tool/call',seq:5,data:{turn:3,step:2,name:'evidence_read',callId:'r',arguments:JSON.stringify(args)}});
  events.push({type:'tool/result',seq:6,data:{message:{toolCallId:'r',content:[{type:'text',text:'{"evidence_id":"e","quotes":[{"text":"实测原句"}]}'}]}}});
  assert.equal(restoreRead(turnEvidence(events,3),'evidence_read',args).refresh,undefined);
  assert.equal(restoreRead(turnEvidence(events,3),'evidence_read',{...args,quote_offset:6}).refresh,true);
});
