import { freezeMessage } from '../../../vendor/deepseek-harness/packages/llm/llm/lib/index.js';

const businessReads = new Set(['business_read', 'business_read_many', 'business_search']);

/** Retire old, materialized record bodies before the next model request is priced. */
export function compactFileReads(session, turn, tokenMeter) {
  const nodes = [...session.surface.nodes];
  const events = nodes.map(seq => session.eventAt(seq));
  const latestStep = events.reduce((latest, event) => event?.type === 'tool/result' && event.data.turn === turn
    ? Math.max(latest, event.data.step) : latest, 0);
  const freshDatasets = new Set();
  let removed = 0;
  for (const event of events) {
    if (event?.type !== 'tool/result' || event.data.meta?.enterprise !== true || !businessReads.has(event.data.meta.name)) continue;
    const original = event.data.message;
    if (original.isError || original.content.length !== 1 || original.content[0].type !== 'text') continue;
    const text = original.content[0].text;
    if (text.length < 4096) continue;
    let result;
    try { result = JSON.parse(text); } catch { continue; }
    if (result.error || result.archived_record_bodies || result.dataset?.format !== 'business-records'
        || !/^\.business-data\/business-[a-f0-9]{20}\.json$/.test(result.dataset.path || '')
        || !result.candidates?.length || !result.candidates.every(item => item.ref && item.evidence_id)) continue;
    if (event.data.turn === turn && event.data.step === latestStep && !freshDatasets.has(result.dataset.path)) {
      freshDatasets.add(result.dataset.path);
      continue;
    }
    const candidateHandles = result.candidates.map(({text: body, ...handle}) => handle);
    const compact = JSON.stringify({...result, candidates: candidateHandles,
      archived_record_bodies: '原值、样品、单位、条件和来源仍保存在 dataset.path。按需用脚本读取数据文件，或按固定版本 ref 定向回读。'});
    if (compact.length >= text.length) continue;
    const {seq} = event;
    session.append('compaction/prune', {
      shadowedRange: {start: seq, end: seq}, shadowedSeqs: [seq],
      shadowedTokenCount: tokenMeter.estimateMessage(session.deriveEventMessage(event)),
    });
    session.append('tool/result', {
      ...event.data,
      message: freezeMessage({...original, content:[{type:'text', text:compact}]}),
    }, {surfaceOp:{op:'replace', startSeq:seq, endSeq:seq}, sourceEventSeqs:[seq]});
    removed += text.length - compact.length;
  }
  return removed;
}
