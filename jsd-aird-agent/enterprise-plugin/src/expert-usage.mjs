const fields=['uncachedInputTokens','cacheReadTokens','cacheWriteTokens','outputTokens'];

export function addUsage(main,extra) {
  if (!extra) return main;
  const result={...main};
  for (const key of fields) result[key]=(main?.[key]??0)+extra[key];
  result.totalTokens=fields.reduce((sum,key)=>sum+result[key],0);
  return result;
}

// The client supplies only the parent session. Never accept child IDs or
// attribute an old catalog replay to a subsequent turn.
export async function expertUsage(events,readProjection,streamUsage) {
  const children=new Map(),turns={},main=new Map();
  let turn;
  for (const {type,data} of events) {
    if (type==='turn/start') turn=data.turn;
    if (type==='turn/end') turn=undefined;
    // Native turn usage is absent when the router started with a tool-only
    // step. Mirror token-meter's same-step replacement and retry boundary.
    if (turn!==undefined && data?.turn===turn && ['assistant/message','assistant/attempt','llm/retry-started'].includes(type)) {
      if(!main.has(turn))main.set(turn,new Map());
      const samples=main.get(turn);
      if(type==='llm/retry-started') {
        if(samples.has(data.step)) {
          samples.set(Symbol(),samples.get(data.step));
          samples.delete(data.step);
        }
      } else {
        const u=data.usage ?? streamUsage?.(data.stream||[]);
        if(u) samples.set(data.step,{uncachedInputTokens:u.inputTokens,outputTokens:u.outputTokens,
          cacheReadTokens:u.cacheReadTokens??0,cacheWriteTokens:u.cacheWriteTokens??0});
      }
    }
    if (type==='subagent/catalog' && Number.isSafeInteger(turn)
        && /^session-research-child-[a-f0-9-]{36}$/i.test(data.childId) && !children.has(data.childId))
      children.set(data.childId,turn);
  }
  const queue=children.entries();
  async function collect() {
    for (const [id,n] of queue) {
      const row=turns[n]??={};
      let usage;
      try { usage=(await readProjection(id))?.values?.tokenUsage; }
      catch { /* A removed or unavailable child must not mask the main usage. */ }
      if (!fields.every(k=>Number.isSafeInteger(usage?.[k]) && usage[k]>=0)) row.partial=true;
      else row.usage=addUsage(row.usage,usage);
    }
  }
  await Promise.all([collect(),collect()]);
  const total={};
  for (const [n,row] of Object.entries(turns)) {
    for (const sample of main.get(Number(n))?.values()||[]) row.main=addUsage(row.main,sample);
    if (row.usage) total.usage=addUsage(total.usage,row.usage);
    if (row.partial) total.partial=true;
  }
  return {turns,total};
}
