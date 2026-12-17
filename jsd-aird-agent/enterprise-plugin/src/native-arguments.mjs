/** Decode one JSON-encoded collection without guessing paths or delivery intent. */
export function normalizePresentArguments(raw) {
  try {
    const args=JSON.parse(raw);
    if(!args || typeof args!=='object' || Array.isArray(args) || typeof args.files!=='string')return raw;
    const files=JSON.parse(args.files);
    if(!Array.isArray(files) || !files.length || files.length>8 || files.some(file=>
      !file || typeof file!=='object' || Array.isArray(file) || typeof file.path!=='string' || !file.path.trim()
      || Object.keys(file).some(key=>!['path','description'].includes(key))
      || ('description' in file && typeof file.description!=='string')))return raw;
    return JSON.stringify({...args,files});
  } catch { return raw; }
}

/** Canonicalize before the executor freezes arguments; keep live and stored calls aligned. */
export function imageArguments(raw,images) {
  if(!images?.size)return raw;
  try {
    const args=JSON.parse(raw);
    const path=args.file_path?.replaceAll('\\','/');
    if (!/^\.?\/?workspaces\/tasks\/[^/]+\/[^/]+\/\.business-data\/source-[a-z0-9]+\.(png|jpe?g|webp)$/i.test(path))return raw;
    const local=path.slice(path.indexOf('.business-data/'));
    return images.has(local)?JSON.stringify({...args,file_path:local}):raw;
  }catch{return raw;}
}

const collections=new Map([['business_search','types'],['lookup_evidence','types'],['collaborate_experts','tasks']]);
function normalizeCollection(name,raw) {
  const key=collections.get(name);
  if(!key)return raw;
  try {
    const args=JSON.parse(raw);
    if(name==='business_search' && args && typeof args==='object'){
      let changed=false;
      for (const field of ['read_records','answer_question','refresh']) {
        if (args[field]==='true' || args[field]==='false') {
          args[field]=args[field]==='true';
          changed=true;
        }
      }
      for (const field of ['limit','offset']) {
        if (typeof args[field]==='string' && /^\d{1,8}$/.test(args[field])) {
          args[field]=Number(args[field]);
          changed=true;
        }
      }
      if(changed)raw=JSON.stringify(args);
    }
    if(typeof args?.[key]!=='string')return raw;
    const items=JSON.parse(args[key]);
    if(!Array.isArray(items) || !items.length)return raw;
    if(!items.every(item=>key==='types' ? typeof item==='string' : item && typeof item==='object' && !Array.isArray(item)))return raw;
    return JSON.stringify({...args,[key]:items});
  } catch {return raw;}
}
export async function* nativeArgumentsStream(stream,images) {
  const pending=new Map();
  for await(const chunk of stream) {
    if(chunk.type==='tool-call-delta') {
      const state=pending.get(chunk.index);
      if(state || collections.has(chunk.name) || chunk.name==='present' || (chunk.name==='read_image' && images?.size)) {
        const value=state || {chunks:[]};
        value.chunks.push(chunk);pending.set(chunk.index,value);
        continue;
      }
    }
    if(chunk.type==='block-end' && (pending.has(chunk.index) || (chunk.block.name==='read_image' && images?.size))) {
      const chunks=pending.get(chunk.index)?.chunks||[];pending.delete(chunk.index);
      const raw=chunk.block.type==='tool-call' ? chunk.block.arguments : undefined;
      const normalized=chunk.block.name==='read_image'?imageArguments(raw,images)
        :chunk.block.name==='present'?normalizePresentArguments(raw):normalizeCollection(chunk.block.name,raw);
      if(normalized!==raw) {
        yield {type:'tool-call-delta',index:chunk.index,id:chunk.block.id,name:chunk.block.name,argumentsDelta:normalized};
        yield {...chunk,block:{...chunk.block,arguments:normalized}};
        continue;
      }
      for(const original of chunks)yield original;
    }
    if(chunk.type==='finish') {
      for(const {chunks} of pending.values())for(const original of chunks)yield original;
      pending.clear();
    }
    yield chunk;
  }
  for(const {chunks} of pending.values())for(const original of chunks)yield original;
}
