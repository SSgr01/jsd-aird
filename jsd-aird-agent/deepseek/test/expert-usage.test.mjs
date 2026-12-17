import test from 'node:test';
import assert from 'node:assert/strict';
import {addUsage,expertUsage} from '../../enterprise-plugin/src/expert-usage.mjs';

const catalog=s=>({type:'subagent/catalog',data:{childId:'session-research-child-'+s.repeat(36)}});
const start=turn=>({type:'turn/start',data:{turn}});
const end=turn=>({type:'turn/end',data:{turn}});
const billed=(inputTokens,outputTokens,cacheWriteTokens=0)=>({type:'assistant/message',
  data:{turn:1,step:2,usage:{inputTokens,outputTokens,cacheWriteTokens}}});
const projection=(uncachedInputTokens,cacheReadTokens,cacheWriteTokens,outputTokens)=>({
  values:{tokenUsage:{uncachedInputTokens,cacheReadTokens,cacheWriteTokens,outputTokens}}});

test('expert totals count child sessions once, separate turns, ignore unrelated sessions and preserve main usage',async()=>{
  const calls=[];
  const result=await expertUsage([catalog('e'),start(1),catalog('a'),catalog('b'),catalog('x'),billed(6,3471,18540),
    end(1),start(2),catalog('a'),catalog('c'),end(2)],async id=>{
    calls.push(id.at(-1));
    return {a:projection(72,132916,20309,2349),b:projection(6,0,6958,698),c:projection(0,5,0,1)}[id.at(-1)];
  });
  assert.deepEqual(calls.sort(),['a','b','c']);
  const row=result.turns[1],usage=addUsage(row.main,row.usage);
  assert.equal(usage.totalTokens,185325);
  assert.equal(usage.totalTokens-usage.outputTokens,178807);
  assert.equal(usage.cacheReadTokens,132916);
  assert.equal(result.total.usage.totalTokens,163314);
  assert.equal(row.main.totalTokens,22017);
});

test('unavailable child usage stays partial, same-step settlement replaces, retries accumulate',async()=>{
  const result=await expertUsage([start(1),catalog('a'),billed(2,3),billed(3,4),
    {type:'llm/retry-started',data:{turn:1,step:2}},billed(4,5),end(1)],async()=>{throw Error('unavailable')});
  assert.equal(result.total.partial,true);
  assert.equal(result.turns[1].partial,true);
  assert.equal(result.turns[1].main.totalTokens,16);
  assert.equal(result.total.usage,undefined);
  assert.deepEqual(await expertUsage([start(1),end(1)],()=>assert.fail()),{turns:{},total:{}});
});
