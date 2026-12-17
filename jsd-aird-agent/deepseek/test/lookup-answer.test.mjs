import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareLookupAnswer,lookupAnswerStream} from '../../enterprise-plugin/src/lookup-answer.mjs';

const tools = [{name:'lookup_evidence'}, {name:'tool_search', parameters:{type:'object'}}];
const links = {e1:{url:'/source'}};
test('a broken expert summary returns to discovery rather than closing with a single excerpt',async()=>{
  async function* malformed(){
    yield {type:'block-end',block:{type:'text',text:'invalid'}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
  const output=await Array.fromAsync(lookupAnswerStream(malformed(),links,()=> 'next',undefined,
    'verified excerpt',[{gap:'not a complete answer'}],undefined,true));
  assert.equal(output.find(item=>item.block?.type==='tool-call').block.name,'tool_search');
  assert.equal(output.at(-1).reason.kind,'tool-calls');
});
test('native lookup keeps the conversation and cannot execute out-of-scope calls',async()=>{
  const options=request({hits:[],knowledge:{hits:[{evidence_id:'e1',text:'read'}]}});
  options.messages.unshift({role:'user',content:[{type:'text',text:'original correction'}]});
  options.tools=[...tools,{name:'web_search'},{name:'bash'}];
  const snapshot=structuredClone(options);
  const lookup=prepareLookupAnswer(options,links,'context note',true);
  assert.equal(lookup.native,true);
  assert.match(lookup.instruction,/JSON/);
  assert.doesNotMatch(lookup.instruction,/context note/);
  assert.deepEqual(options,snapshot);
  assert.deepEqual([...lookup.allowed],['tool_search','web_search']);
  async function* stream() {
    for(const name of ['bash','web_search'])yield {type:'block-end',block:{type:'tool-call',name,id:name,arguments:'{}'}};
    yield {type:'finish',reason:{kind:'tool-calls'}};
  }
  const result=await Array.fromAsync(lookupAnswerStream(stream(),links,()=> 'id',undefined,'',undefined,lookup.allowed));
  assert.deepEqual(result.filter(c=>c.block).map(c=>c.block.name),['web_search']);
});
test('grounded synthesis retains active research readers and can continue external retrieval', async () => {
  const options = request({candidates:[{ref:{type:'PROJECT',id:'p'},evidence_id:'e1',text:'## Project\n- result: recorded'}]});
  options.messages[0].content[0].arguments = JSON.stringify({types:['PROJECT']});
  options.tools = [...tools,...['knowledge_search','web_search','skill','report_save','bash'].map(name => ({name}))];
  const prepared = prepareLookupAnswer(options, links);
  assert.deepEqual(prepared.request.tools.map(tool => tool.name), ['tool_search','knowledge_search','web_search','skill']);
  const call = {type:'tool-call',id:'external-read',name:'web_search',arguments:'{"query":"polymer wettability aging"}'};
  async function* stream() {
    yield {type:'block-start',index:3,blockType:'tool-call'};
    yield {type:'block-end',index:3,block:call};
    yield {type:'finish',reason:{kind:'tool-calls'}};
  }
  const output = await Array.fromAsync(lookupAnswerStream(stream(),links,()=> 'fallback'));
  assert.deepEqual(output.find(chunk => chunk.type === 'block-end').block, call);
  assert.deepEqual(output.at(-1), {type:'finish',reason:{kind:'tool-calls'}});
  assert.equal(output.some(chunk => chunk.type === 'text-delta'),false);
});

test('parallel receipts keep corrections, skip raw record previews and require both verified handoffs', () => {
  const tasks=['e1','e2'].map(evidence_id=>({name:evidence_id,status:'completed',
    reported_findings:[{evidence_id,quote:'Reported '+evidence_id,whole_record:true}]}));
  const options=request({mode:'parallel',tasks,answer_question:true});
  options.messages[0].content[0].name='collaborate_experts';
  options.messages.unshift(...['改成按上周那批','现在还够吗'].map(text=>({role:'user',content:[{type:'text',text}]})));
  const prepared=prepareLookupAnswer(options,{...links,e2:{url:'/two'}});
  assert.equal(prepared.receipts.length,2);
  assert.equal(prepared.excerpt,'');
  const data=JSON.parse(prepared.request.messages.at(-1).content[0].text);
  assert.equal(data.recent[0].text,'改成按上周那批');
  assert.equal(data.question,'现在还够吗');
  const direct=prepareLookupAnswer(options,{...links,e2:{url:'/two'}},undefined,true);
  assert.equal(direct.direct,true);
  assert.deepEqual(direct.request.tools.map(t=>t.name),['tool_search']);
  assert.doesNotMatch(direct.request.messages[0].content[0].text,/JSON/);
  assert.equal(prepareLookupAnswer(options,links,undefined,true).direct,undefined);
  assert.equal(prepareLookupAnswer(options,links).receipts,undefined);
});

test('a delegated answer requires a sourced receipt and an explicit question-only handoff', () => {
  const completed = {status:'completed', findings:'A finding [E:e1]'};
  const located = {status:'stopped',located_sources:[{evidence_id:'e1'}]};
  const stopped = {...located,read_pages:[{evidence_id:'e1',excerpt:'A1: 8'}]};
  for (const [task,answer_question,enabled] of [[completed,true,true],[stopped,true,true],
    [located,true,false],[completed,false,false],[{...completed,findings:'Missing [E:other]'},true,false]]) {
    const options = request({tasks:[task],answer_question});
    options.messages[0].content[0].name = 'collaborate_experts';
    assert.equal(Boolean(prepareLookupAnswer(options,links)),enabled);
  }
});
function request(page) {
  return {system:'Existing policy', tools, messages:[
    {role:'assistant',content:[{type:'tool-call',name:'lookup_evidence',id:'call',arguments:'{}'}]},
    {role:'tool',toolCallId:'call',content:[{type:'text',text:JSON.stringify(page)}]},
  ]};
}

test('a delegated preview quotes only a linked reported passage, preserving row boundaries', () => {
  const options = request({answer_question:true,tasks:[{status:'completed',reported_findings:[
    {quote:'unbound',evidence_id:'unknown'},
    {quote:'A1 control\nA2 14',title:'Record',evidence_id:'e1',gap:'unverified interpretation'},
  ]}]});
  options.messages[0].content[0].name = 'collaborate_experts';
  const {excerpt,request:answer} = prepareLookupAnswer(options,links);
  assert.deepEqual(answer.tools.map(tool => tool.name),['tool_search']);
  assert.match(excerpt,/Record.*\[E:e1\][\s\S]*> A1 control\n> A2 14/);
  assert.doesNotMatch(excerpt,/unbound|unverified/);
});

test('sampling a business type requires linked record fields before synthesis', () => {
  const row = {ref:{id:'id',type:'PRODUCTION_ORDER'},evidence_id:'e1',text:'## Order\n- quantity: 3'};
  const options = request({candidates:[row]});
  options.messages[0].content[0].arguments = JSON.stringify({types:['PRODUCTION_ORDER']});
  assert.deepEqual(prepareLookupAnswer(options,links).request.tools.map(tool => tool.name),['tool_search']);
  for (const override of [{text:'## Order'},{evidence_id:'unlinked'},{reading:{section:'summary'}}]) {
    options.messages.at(-1).content[0].text = JSON.stringify({candidates:[{...row,...override}]});
    assert.equal(prepareLookupAnswer(options,links),false);
  }
});

test('a relationship lookup can synthesize from linked record fields after a question-only lookup', () => {
  const row = {ref:{id:'record'},relation:'所属客户',evidence_id:'e1',text:'## Record\n- code: C-12'};
  const options = request({candidates:[row]});
  options.messages[0].content[0].name = 'business_links';
  options.messages.unshift({role:'assistant',content:[{type:'tool-call',id:'find',name:'lookup_evidence',arguments:'{}'}]},
    {role:'tool',toolCallId:'find',content:[{type:'text',text:'{}'}]});
  assert.ok(prepareLookupAnswer(options,links));
  for (const override of [{text:'## Record'}, {evidence_id:'missing'}, {reading:{section:'outline'}}]) {
    options.messages.at(-1).content[0].text = JSON.stringify({candidates:[{...row,...override}]});
    assert.equal(prepareLookupAnswer(options,links),false);
  }
});

test('an explicit question-only business search still enables synthesis after a targeted read', () => {
  const options = request({candidates:[{text:'Recorded value',evidence_id:'e1',reading:{section:'record'}}]});
  options.messages[0].content[0].name = 'business_read';
  const search = {role:'assistant',content:[{type:'tool-call',name:'business_search',id:'find',arguments:'{"answer_question":true}'}]};
  options.messages.unshift(search,{role:'tool',toolCallId:'find',content:[{type:'text',text:'{}'}]});
  assert.ok(prepareLookupAnswer(options,links));
  options.messages.splice(2,0,{role:'user',content:[{type:'text',text:'Prepare a file'}]});
  assert.equal(prepareLookupAnswer(options,links),false);
});

test('a sourced page enables one synthesis step and preserves an exit for missing evidence', () => {
  const options = request({match_read:{delivered:true},candidates:[
    {reading:{section:'content'},text:'A4: measured value',evidence_id:'e1'},
  ]});
  const {request:answer} = prepareLookupAnswer(Object.freeze(options), links);
  assert.deepEqual(answer.tools.map(tool => tool.name), ['tool_search','submit_lookup_answer']);
  assert.match(answer.system, /^Existing policy/);
  assert.equal(options.tools, tools);
  options.messages.push({role:'assistant',content:[{type:'tool-call',name:'tool_search',id:'next'}]},
    {role:'tool',toolCallId:'next',content:[]});
  assert.equal(prepareLookupAnswer({...options,tools}, links), false);
});

test('catalogs, missing text, errors and mismatched turns cannot trigger synthesis', () => {
  const hit = {text:'Source passage',evidence_id:'e1'};
  for (const page of [{candidates:[hit]}, {knowledge:{hits:[{...hit,requires_read:true}]}},
    {knowledge:{hits:[{...hit,evidence_id:'unknown'}]}}, {error:'denied',knowledge:{hits:[hit]}}]) {
    assert.equal(prepareLookupAnswer(request(page), links), false);
  }
  const options = request({knowledge:{hits:[hit]}});
  assert.ok(prepareLookupAnswer(options, links));
  options.messages[1].toolCallId = 'other';
  assert.equal(prepareLookupAnswer(options, links), false);
  options.messages[1].role = 'user';
  assert.equal(prepareLookupAnswer(options, links), false);
});

test('parallel record and knowledge searches preserve the question, sources and scope', () => {
  const question = {role:'user',content:[{type:'text',text:'Compare the authorized records'}]};
  const options = request({match_read:{delivered:true},
    candidates:[{reading:{section:'content'},text:'Sheet!B3 0.48%',evidence_id:'e1'}]});
  options.messages.unshift(question);
  options.messages[1].content[0].name = 'business_search';
  options.messages[1].content[0].arguments = '{"answer_question":true}';
  options.messages[1].content.push({type:'tool-call',name:'knowledge_search',id:'paper',arguments:'{}'});
  options.messages.push({role:'tool',toolCallId:'paper',content:[{type:'text',text:'{"hits":[]}'}]});
  const {request:answer} = prepareLookupAnswer(Object.freeze(options), links);
  assert.equal(answer.messages[0].role, 'system');
  const data = JSON.parse(answer.messages.at(-1).content[0].text);
  assert.equal(data.dialogue[0].text,question.content[0].text);
  const rows = data.source_results;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].result.candidates[0].text, 'Sheet!B3 0.48%');
  assert.deepEqual(rows[1].result.hits, []);
  const literature = options.messages.at(-1);
  literature.isError = true;
  literature.content = [{type:'text',text:'Unsupported filter'}];
  const {request:partial} = prepareLookupAnswer(options, links);
  assert.deepEqual(JSON.parse(partial.messages.at(-1).content[0].text).source_results[1].result,
    {error:'Unsupported filter'});
  options.messages.at(-1).content.push({type:'image'});
  assert.equal(prepareLookupAnswer(options, links), false);
});

test('sourced answers complete or publish before optional authorized discovery', async () => {
  async function render(answer, lookup) {
    const stream = [{type:'block-end',index:0,block:{type:'text',text:JSON.stringify({answer,lookup})}},
      {type:'usage',usage:{totalTokens:19}}, {type:'finish',reason:{kind:'stop'}}];
    return Array.fromAsync(lookupAnswerStream(stream,links,()=>'test-call'));
  }
  const partial = await render('Reading 11. [E:e1]', 'document_read');
  assert.equal(partial.find(chunk => chunk.type === 'text-delta').text,'Reading 11. [E:e1]');
  assert.deepEqual(JSON.parse(partial.find(chunk => chunk.type === 'tool-call-delta').argumentsDelta),{query:'document_read'});
  assert.equal(partial.at(-1).reason.kind,'tool-calls');
  assert.equal(partial.find(chunk => chunk.type === 'usage').usage.totalTokens,19);
  const complete = await render('Reading 11. [E:e1]', null);
  assert.equal(complete.at(-1).reason.kind,'stop');
  assert.equal(complete.some(chunk => chunk.type === 'tool-call-delta'),false);
  const invalid = await render('Reading 11. [E:unknown]',null);
  assert.equal(invalid.some(chunk => chunk.type === 'text-delta'),false);
  assert.equal(invalid.at(-1).reason.kind,'tool-calls');
});

test('a cited first fact reaches the reader while the model is still generating', async () => {
  const first = '{"fact":"Measured 11. [E:e1]",';
  async function* upstream() {
    yield {type:'text-delta',index:0,text:first.slice(0,12)};
    yield {type:'text-delta',index:0,text:first.slice(12) + '\n'};
    assert.ok(published);
    const rest = '"answer":"A repeat measurement is needed.","lookup":null}';
    yield {type:'block-end',index:0,block:{type:'text',text:first + '\n' + rest}};
    yield {type:'finish',reason:{kind:'stop'}};
  }
  let published = false;
  const output = [];
  for await (const chunk of lookupAnswerStream(upstream(), links, ()=>'call')) {
    if (chunk.type === 'text-delta' && chunk.index === 0) published = true;
    output.push(chunk);
  }
  assert.deepEqual(output.filter(c => c.type === 'text-delta').map(c => c.text),
    ['Measured 11. [E:e1]', '\n\nA repeat measurement is needed.']);
  assert.equal(output.at(-1).reason.kind, 'stop');
});

test('invalid or truncated responses resume discovery without publishing unverified text', async () => {
  for (const kind of ['stop','max-tokens']) {
    const first = '{"fact":"Direct reading [E:e1]",';
    const chunks = [{type:'block-end',block:{type:'text',text:first + '\n"answer":"unfinished'}},
      {type:'finish',reason:{kind}}];
    const output = await Array.fromAsync(lookupAnswerStream(chunks, links, ()=>'call'));
    assert.deepEqual(output.filter(c => c.type === 'text-delta').map(c => c.text), ['Direct reading [E:e1]']);
    assert.equal(output.at(-1).reason.kind, 'tool-calls');
  }
  async function* interrupted() {
    yield {type:'text-delta',text:'{"fact":"unsupported [E:constructor]"}\n'};
    throw new Error('disconnected');
  }
  const iterator = lookupAnswerStream(interrupted(), links, ()=>'call');
  await assert.rejects(iterator.next(), /disconnected/);
});

test('ranked worksheet excerpt preserves row addresses and precedes the synthesis call', async () => {
  const page = {title:'Run A',reading:{section:'content',sheet:'Results'},evidence_id:'e1',
    text:'C2 {"value":"Temperature"}\nC3 {"value":23}\n'};
  const {excerpt} = prepareLookupAnswer(request({match_read:{delivered:true},candidates:[page]}),links);
  assert.match(excerpt,/Results.*\[E:e1\]/);
  assert.match(excerpt,/C2 Temperature[\s\S]*C3 23/);
  const args = JSON.stringify({fact:'Reading 23 [E:e1]',answer:'',lookup:null});
  const chunks = [{type:'block-end',block:{type:'tool-call',name:'submit_lookup_answer',arguments:args}},
    {type:'finish',reason:{kind:'tool-calls'}}];
  const output = await Array.fromAsync(lookupAnswerStream(chunks,links,()=>'call',undefined,excerpt));
  assert.deepEqual(output.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text),
    [excerpt, 'Reading 23 [E:e1]']);
  assert.equal(output.at(-1).reason.kind,'stop');
});

test('knowledge hits remain available for synthesis without publishing the top hit as an answer', () => {
  const hit = {text:'文档：Test record\nAn exact observation from the report.',evidence_id:'e1'};
  const ready = prepareLookupAnswer(request({knowledge:{hits:[hit]}}),links);
  assert.equal(ready.excerpt,'');
  assert.match(ready.request.messages.at(-1).content[0].text,/An exact observation from the report\./);
  const metadata = {...hit,text:'文档：Test record\n页码：1 来源类型：paragraph'};
  assert.equal(prepareLookupAnswer(request({knowledge:{hits:[metadata]}}),links).excerpt,'');
  assert.equal(prepareLookupAnswer(request({knowledge:{hits:[{...hit,requires_read:true}]}}),links),false);
});
