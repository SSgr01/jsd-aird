import test from 'node:test';
import assert from 'node:assert/strict';
import {orderedTools,progressMessages,prefixDiagnostic} from '../../enterprise-plugin/src/turn-prefix.mjs';

test('discovery appends tools but always uses current schemas, grants and turn',()=>{
  const session={},a={name:'a'},b={name:'b'},c={name:'c'},updated={name:'c',description:'changed'};
  assert.deepEqual(orderedTools(session,'r',1,[c,b]),[b,c]);
  assert.deepEqual(orderedTools(session,'r',1,[a,b,c]),[b,c,a]);
  assert.deepEqual(orderedTools(session,'r',1,[a,updated]),[updated,a]);
  assert.deepEqual(orderedTools(session,'r',1,[]),[]);
  assert.deepEqual(orderedTools(session,'r',2,[c,a]),[a,c]);
});

const tool=(toolCallId,text)=>({role:'tool',toolCallId,content:[{type:'text',text}]});
test('unchanged tool membership preserves the previous ordering on followup without reusing schemas',()=>{
  const session={},a={name:'a'},b={name:'b'},updated={name:'b',description:'updated'};
  orderedTools(session,'one',1,[b]);
  orderedTools(session,'one',1,[a,b]);
  assert.deepEqual(orderedTools(session,'two',2,[a,updated]),[updated,a]);
  assert.deepEqual(orderedTools(session,'three',3,[a]),[a]);
});
test('stable prefix, no duplicate reminders or changes to source messages',()=>{
  const session={},a=tool('a','first'),b=tool('b','second');
  const before=progressMessages(session,'run',1,[a],'note');
  const next=progressMessages(session,'run',1,[a,b],'update');
  assert.deepEqual(next.slice(0,before.length),before);
  assert.deepEqual(progressMessages(session,'run',1,[a,b],'note'),[...before,b]);
  assert.deepEqual(a,tool('a','first'));
});
test('replaced receipts, new turns and new sessions cannot restore old reminders',()=>{
  const session={},a=tool('a','first'),b=tool('b','second');
  progressMessages(session,'run',1,[a],'note');
  const changed=[tool('a','redacted'),b];
  assert.deepEqual(progressMessages(session,'run',1,changed),changed);
  assert.deepEqual(progressMessages({},'run',1,[a,b]),[a,b]);
  assert.deepEqual(progressMessages(session,'run',2,[a,b]),[a,b]);
});
test('oversized notes are delivered once',()=>{
  const session={},a=tool('a','first'),b=tool('b','second');
  assert.equal(progressMessages(session,'run',1,[a],'x'.repeat(6001)).length,2);
  assert.deepEqual(progressMessages(session,'run',1,[a,b]),[a,b]);
});
test('an original user message can anchor fast-path guidance across turns',()=>{
  const session={},question={role:'user',source:{kind:'user'},id:'q1',content:[{type:'text',text:'核对实测'}]};
  const first=progressMessages(session,'r',1,[question],'快速回答条件',true);
  const answer={role:'assistant',content:[{type:'text',text:'已核对'}]};
  const follow={...question,id:'q2',content:[{type:'text',text:'那改为下周？'}]};
  assert.deepEqual(progressMessages(session,'s',2,[question,answer,follow],'沿用已读证据',true).slice(0,2),first);
  assert.equal(progressMessages(session,'t',3,[{...question,content:[]},answer],undefined,true).length,2);
});
test('followups preserve notes only over an unchanged authorized prefix',()=>{
  const session={},a=tool('a','first'),b=tool('b','second'),q={role:'user',content:[{type:'text',text:'again'}]};
  const first=progressMessages(session,'r',1,[a,b],'note',true);
  const next=progressMessages(session,'s',2,[a,b,q],'now',true);
  assert.deepEqual(next.slice(0,first.length),first);
  prefixDiagnostic(session,{messages:first});
  const info=prefixDiagnostic(session,{messages:next});
  assert.equal(info.common_items,first.length);
  assert.ok(!JSON.stringify(info).includes('note'));
  assert.deepEqual(progressMessages(session,'t',3,[b,q],undefined,true),[b,q]);
});
