// Anthropic-compatible clients mark the last user block for prefix caching.
// Notes are tied to the original message prefix, never to a tool name alone.
import { createHash } from 'node:crypto';
const fingerprint=message=>createHash('sha256').update(JSON.stringify(message.content)).digest('hex');
const prefixes=new WeakMap();
const toolOrders=new WeakMap();
const checkpoints=new WeakMap();
export function prefixDiagnostic(session,{tools=[],messages=[]}) {
  const items=[...tools.filter(t=>!t.deferLoading).map(t=>['tool-schema',{name:t.name,description:t.description,parameters:t.parameters}]),
    ...messages.map(m=>[m.source?.kind||m.role,m.content])];
  const snapshot=items.map(([kind,content])=>{
    const value=JSON.stringify(content)??'';
    return {kind,size:value.length,hash:createHash('sha256').update(value).digest('hex')};
  });
  const prior=checkpoints.get(session);
  checkpoints.set(session,snapshot);
  if(!prior)return {first:true};
  let index=0,chars=0;
  while(index<snapshot.length && prior[index]?.kind===snapshot[index].kind && prior[index].hash===snapshot[index].hash)
    chars+=snapshot[index++].size;
  return {common_items:index,common_chars:chars,prior:prior[index]?.kind,current:snapshot[index]?.kind};
}

// Remember ordering only. Every schema and permission comes from this request.
export function orderedTools(session,run,turn,tools) {
  if(!Array.isArray(tools))return tools;
  const prior=toolOrders.get(session);
  const current=new Map(tools.map(t=>[t.name,t]));
  if(current.size!==tools.length)return tools;
  const ordered=[];
  if(prior && (prior.run===run && prior.turn===turn || prior.turn+1===turn && prior.names.length===current.size && prior.names.every(name=>current.has(name)))) {
    for(const name of prior.names) {
      if(!current.has(name))continue;
      ordered.push(current.get(name));
      current.delete(name);
    }
  }
  for(const name of [...current.keys()].sort())ordered.push(current.get(name));
  toolOrders.set(session,{run,turn,names:ordered.map(t=>t.name)});
  return ordered.every((tool,i)=>tool===tools[i]) ? tools : ordered;
}
export function progressMessages(session,run,turn,messages,note,keepHistory=false) {
  let state=prefixes.get(session);
  if(!state || state.run!==run || state.turn!==turn) {
    const retain=keepHistory && state?.turn+1===turn;
    state={run,turn,notes:retain?state.notes:new Map(),size:retain?state.size:0};
    prefixes.set(session,state);
  }
  const last=messages.at(-1);
  const anchorFor=message=>message?.role==='tool' ? message.toolCallId :
    message?.role==='user' && message.source?.kind==='user' && message.id ? 'user:'+message.id : undefined;
  const tail=anchorFor(last);
  const result=[];
  let previous;
  const chain=createHash('sha256');
  for(const message of messages) {
    result.push(message);
    chain.update(message.role).update(fingerprint(message));
    const anchor=anchorFor(message);
    if(!anchor)continue;
    const entry=state.notes.get(anchor);
    if(entry && message!==last && entry.anchor===chain.copy().digest('hex')){
      result.push(entry.message);
      if(entry.turn===turn)previous=entry.text;
    }else if(entry && message!==last){
      state.notes.delete(anchor);
      state.size-=entry.text.length;
    }
  }
  if(note && previous!==note) {
    const message={role:'user',content:[{type:'text',text:note}]};
    result.push(message);
    if(tail && !state.notes.has(tail) && state.size+note.length<=6000 && state.notes.size<12){
      state.notes.set(tail,{turn,anchor:chain.digest('hex'),message,text:note});
      state.size+=note.length;
    }
  }
  return result;
}
