import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import EnterpriseFileSystem, { sha256, worldRoot } from '../../enterprise-plugin/src/filesystem.mjs';
import { recordExportScript } from '../../enterprise-plugin/src/business-dataset.mjs';
import { installNativeRuntime } from '../../enterprise-plugin/src/native-runtime.mjs';

const require=createRequire(new URL('../../../vendor/deepseek-harness/packages/fs/fs-local/package.json',import.meta.url));
const {Context}=await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href);

async function harness(t,{initialError='ARTIFACT_EXECUTION_HASH_MISMATCH: regenerate',checkpointError,finalError,
  filename='PET基材厚度更正说明.md',checkpointExitCode=0,checkpointStderr='',mutateDuringCheckpoint=false,
  checkpointStatus='SUCCEEDED',verifiedHash,registrationError,reconciliation={outcome:'STILL_UNKNOWN'}}={}) {
  const root=await mkdtemp(join(tmpdir(),'aird-delivery-')),previous=process.env.JSD_DSH_EXECUTION_ROOT;
  process.env.JSD_DSH_EXECUTION_ROOT=root;
  const owner=new Context(),fs=new EnterpriseFileSystem(owner),calls=[],hooks=[],events=[];
  t.after(async()=>{await owner.fiber.dispose();
    if(previous===undefined)delete process.env.JSD_DSH_EXECUTION_ROOT;else process.env.JSD_DSH_EXECUTION_ROOT=previous;
    await rm(root,{recursive:true,force:true});});
  const target=await fs.resolve(filename);
  await fs.writeText(target,'按用户指定更正为 18.8 μm。',{kind:'createIfAbsent'});
  const ctx={fs,workingDirectory:{ensure:async()=>worldRoot},web:{registerSearchProvider:()=>{}},
    agents:{turnBoundaryOf:()=>({lastTurn:1})},
    on:(event,hook)=>{if(event==='tools/execute')hooks.push(hook);},plugin:()=>{},logger:{warn:()=>{}}};
  const business=async(action,body)=>{
    calls.push({action,body});
    if(action==='artifact-validation')return {verified:verifiedHash===body.sha256};
    if(action==='operation-reconcile')return reconciliation;
    if(action==='native-output') {
      const bytes=Buffer.from(checkpointStderr),offset=body.stderr_offset;
      return {status:checkpointStatus,streams:{stderr:{base64:bytes.subarray(offset).toString('base64'),
        from_offset:offset,next_offset:bytes.length,total_bytes:bytes.length}}};
    }
    if(action==='native-cancel')return {status:'CANCELLED'};
    if(action!=='native-tool')return {};
    if(body.name==='dsh_execute') {
      if(checkpointError)return {error:checkpointError};
      if(mutateDuringCheckpoint)await fs.publish(String(target.targetKey),Buffer.from('concurrent edit'));
      return {exit_code:checkpointExitCode,files:body.arguments.files,receipt:{status:checkpointStatus}};
    }
    const error=registrationError?.(body.arguments) ?? (body.call_id.endsWith('-checkpointed')?finalError:initialError);
    return error?{error}:{id:'registered',name:'PET基材厚度更正说明.md'};
  };
  const runs=new Map([['session',{id:'run',pack_ids:['files'],dsh_turn:1}]]);
  const native=installNativeRuntime(ctx,{business,runs,profileOf:()=> 'agent'});
  let presented=false;
  const present=(files=[{path:filename}])=>hooks[0]({name:'present',callId:'present-1',agent:{id:'session',
    session:{append:(type,data)=>events.push({type,data})}},
    arguments:{files},signal:new AbortController().signal},
    async()=>{presented=true;return 'native delivery card';});
  return {present,calls,events,fs,target,native,wasPresented:()=>presented};
}

test('invalid delivery collections fail before any registration or sandbox operation',async t=>{
  const {present,calls,wasPresented}=await harness(t);
  for(const files of ['[]',[],[{}],[{path:'  '}],Array(9).fill({path:'a.md'})])
    await assert.rejects(present(files),/INVALID_ARGUMENT: files/);
  assert.equal(calls.length,0);assert.equal(wasPresented(),false);
});

test('saved reports automatically present the authoritative Markdown in the conversation', async t => {
  const {native,calls,events,fs} = await harness(t,{initialError:null});
  const report = {id:'6a1ace78-3954-47c8-bcd2-55fa93fb9f2f', title:'水凝胶恢复后拉伸时间核查',
    text:'按原文条件，装夹后再过 2 min 进行正式测定。[E:example]'};
  const session = {snapshotEvents:()=>events, append:(type,data)=>events.push({type,data})};
  const exec = {callId:'report-save-1',agent:{id:'session',session},signal:new AbortController().signal};
  const first = await native.deliverReport(exec,report);
  assert.equal(first.status,'delivered');
  assert.equal(first.format,'markdown');
  assert.match(first.path,/\.md$/);
  const registered = calls.find(call=>call.body.name==='artifact_save').body;
  assert.equal(Buffer.from(registered.arguments.base64,'base64').toString('utf8'),
    '# '+report.title+'\n\n'+report.text);
  const target = await fs.resolve(first.path);
  assert.deepEqual(events,[{type:'deliverables/presented',data:{
    turn:1,callId:'report-save-1/report-download',
    files:[{path:fs.processPath(target),description:report.title}],
  }}]);
  await native.deliverReport(exec,report);
  assert.equal(events.length,1);
  assert.ok(calls.filter(call=>call.body.name==='artifact_save')
    .every(call=>call.body.call_id===registered.call_id));
});

test('a saved report remains saved when its automatic file registration fails', async t => {
  const {native,events} = await harness(t,{initialError:'ARTIFACT_SAVE_FORBIDDEN'});
  const session = {snapshotEvents:()=>events, append:(type,data)=>events.push({type,data})};
  const exec = {callId:'report-save-2',agent:{id:'session',session},signal:new AbortController().signal};
  const result = await native.deliverReport(exec,{
    id:'6a1ace78-3954-47c8-bcd2-55fa93fb9f2f',title:'Checked report',text:'Saved text.',
  });
  assert.equal(result.status,'unavailable');
  assert.match(result.message,/报告已保存/);
  assert.equal(events.length,0);
});

test('record export uses the broker and returns no workbook on a failed source conversion',async t=>{
  const {native,calls,fs}=await harness(t,{checkpointExitCode:1,checkpointStderr:'source incomplete'});
  const execution={callId:'export-1',agent:{id:'session'},signal:new AbortController().signal};
  const data=Buffer.from('{}'), hash=sha256(data);
  const dataset={format:'business-records',path:'.business-data/business-'+hash.slice(0,20)+'.json',
    sha256:hash,export_script:'.business-data/export-records.py'};
  await assert.rejects(native.exportRecords(execution,{...dataset,path:'../outside.json'},'业务记录.xlsx'),/EXPORT_SOURCE_INCOMPLETE/);
  assert.equal(calls.length,0);
  await fs.publish(String((await fs.resolve(dataset.path)).targetKey),data);
  const script = await fs.resolve(dataset.export_script);
  await fs.publish(String(script.targetKey),Buffer.from('changed script'));
  await assert.rejects(native.exportRecords(execution,dataset,'业务记录.xlsx'),/BUSINESS_EXPORT_INPUT_CHANGED/);
  assert.equal(calls.some(call=>call.action==='native-tool'),false);
  await fs.publish(String(script.targetKey),await recordExportScript);
  await assert.rejects(native.exportRecords(execution,dataset,'业务记录.xlsx'),/BUSINESS_EXPORT_FAILED: source incomplete/);
  const operation=calls.find(call=>call.body.name==='dsh_execute').body;
  assert.equal(operation.call_id,'export-1/export');
  assert.match(operation.arguments.command,/python3 -I -B \.business-data\/export-records.py --input \.business-data\/business-[a-f0-9]{20}\.json --output 业务记录-[a-f0-9]{12}\.xlsx$/);
  assert.equal(operation.arguments.record_export.script_sha256,sha256(await recordExportScript));
  assert.equal(calls.some(call=>call.body.name==='artifact_save'),false);
});

test('present checkpoints native edits once and registers the exact current Unicode bytes',async t=>{
  const {present,calls,wasPresented}=await harness(t);
  assert.equal(await present(),'native delivery card');assert.equal(wasPresented(),true);
  const tools=calls.filter(call=>call.action==='native-tool').map(call=>call.body);
  assert.deepEqual(tools.map(call=>call.name),['artifact_save','dsh_execute','artifact_save']);
  assert.equal(tools[1].arguments.command,':');
  assert.equal(tools[1].arguments.files.find(file=>file.path.endsWith('.md')).base64,tools[2].arguments.base64);
  assert.equal(tools[0].arguments.sha256,tools[2].arguments.sha256);
  assert.notEqual(tools[0].call_id,tools[2].call_id);
  assert.ok(calls.some(call=>call.action==='gate'&&call.body.native_name==='artifact_checkpoint'));
});

test('already registered bytes do not start a sandbox checkpoint',async t=>{
  const {present,calls}=await harness(t,{initialError:null});
  await present();assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,0);
});

test('record-export validation covers only the original bytes and skips one sandbox round',async t=>{
  const filename = '业务记录-0123456789ab.xlsx';
  const {present,calls,fs,target} = await harness(t,{filename,initialError:null,
    verifiedHash:sha256(Buffer.from('按用户指定更正为 18.8 μm。'))});
  await present();
  assert.deepEqual(calls.filter(call=>call.action==='native-tool').map(call=>call.body.name),['artifact_save']);
  await fs.publish(String(target.targetKey),Buffer.from('changed workbook'));
  await present();
  assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,1);
});

test('a known invalid workbook is not inspected twice for the same bytes',async t=>{
  const {present,calls} = await harness(t,{filename:'invalid.xlsx',checkpointExitCode:1,checkpointStderr:'File is not a zip file'});
  await assert.rejects(present(), /EXPORT_FORMAT_INVALID/);
  await assert.rejects(present(), /EXPORT_FORMAT_INVALID/);
  assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,1);
});

test('a refused file does not hide another successfully registered file',async t=>{
  const {present,events,fs,wasPresented}=await harness(t,{initialError:null,
    registrationError:({path})=>path.endsWith('denied.md') ? '没有导出权限' : undefined});
  await fs.publish(String((await fs.resolve('denied.md')).targetKey),Buffer.from('second file'));
  await assert.rejects(present([{path:'denied.md'},{path:'PET基材厚度更正说明.md'}]), /导出权限/);
  assert.equal(wasPresented(),false);
  assert.deepEqual(events.map(event=>[event.type,event.data.files.length]),[['deliverables/presented',1]]);
  assert.match(events[0].data.files[0].path,/PET基材厚度更正说明\.md$/);
});

test('an unknown artifact save reads its exact subcall receipt and never replays the save',async t=>{
  const {present,calls,wasPresented}=await harness(t,{initialError:'TOOL_RESULT_UNKNOWN',
    reconciliation:{outcome:'CONFIRMED_SUCCEEDED',result:{id:'registered'}}});
  assert.equal(await present(),'native delivery card');
  assert.equal(wasPresented(),true);
  assert.equal(calls.filter(call=>call.body.name==='artifact_save').length,1);
  assert.equal(calls.find(call=>call.action==='operation-reconcile').body.call_id,'present-1/file-0');
});

test('an unresolved artifact never creates a delivery card or replays a save',async t=>{
  const {present,calls,wasPresented}=await harness(t,{initialError:'TOOL_RESULT_UNKNOWN'});
  await assert.rejects(present(),/TOOL_RESULT_UNKNOWN/);
  assert.equal(wasPresented(),false);
  assert.equal(calls.filter(call=>call.body.name==='artifact_save').length,1);
});

test('export permission refusal never creates a delivery card or replays execution',async t=>{
  const {present,calls,wasPresented}=await harness(t,{initialError:'当前账号没有该业务资料的导出权限。'});
  await assert.rejects(present(),/导出权限/);
  assert.equal(wasPresented(),false);
  assert.equal(calls.filter(call=>call.body.name==='artifact_save').length,1);
  assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,0);
});

test('citation failures stay actionable and do not become successful delivery cards',async t=>{
  const message='ANALYSIS_SOURCE_QUOTES_REQUIRED: note.md:3 q000000000000000000000000';
  const {present,calls,wasPresented}=await harness(t,{finalError:message});
  await assert.rejects(present(),error=>error.message===message);
  assert.equal(wasPresented(),false);
  assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,1);
});

test('an unknown checkpoint outcome is not replayed or registered',async t=>{
  const {present,calls,wasPresented}=await harness(t,{checkpointError:'TOOL_RESULT_UNKNOWN'});
  await assert.rejects(present(),/TOOL_RESULT_UNKNOWN/);
  assert.equal(wasPresented(),false);
  assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,1);
  assert.equal(calls.filter(call=>call.body.name==='artifact_save').length,1);
});

test('xlsx presentation opens and freezes its exact bytes before the first registration',async t=>{
  const {present,calls}=await harness(t,{filename:"澄禾 电子's 台账.XLSX",initialError:null});
  await present();
  const tools=calls.filter(call=>call.action==='native-tool').map(call=>call.body);
  assert.deepEqual(tools.map(call=>call.name),['dsh_execute','artifact_save']);
  assert.match(tools[0].arguments.command,/python3 -I -B -c /);
  assert.match(tools[0].arguments.command,/load_workbook/);
  assert.ok(tools[0].arguments.command.includes(tools[1].arguments.sha256));
  assert.equal(tools[0].arguments.files.find(file=>file.path.endsWith('.XLSX')).base64,tools[1].arguments.base64);
});

test('an unreadable xlsx keeps the file and returns the inspection error without registering it',async t=>{
  const {present,calls,fs,target,wasPresented}=await harness(t,{filename:'台账.xlsx',initialError:null,
    checkpointExitCode:1,checkpointStderr:'EXPORT_FORMAT_INVALID: missing worksheet part\n'});
  await assert.rejects(present(),/missing worksheet part/);
  assert.equal(wasPresented(),false);
  assert.equal(calls.filter(call=>call.body.name==='artifact_save').length,0);
  assert.equal(await fs.readText(target),'按用户指定更正为 18.8 μm。');
});

test('unknown xlsx inspections and concurrent edits never register or replay a file',async t=>{
  for(const options of [{checkpointError:'TOOL_RESULT_UNKNOWN'},{mutateDuringCheckpoint:true}]) {
    const {present,calls,wasPresented}=await harness(t,{filename:'台账.xlsx',initialError:null,...options});
    await assert.rejects(present(),/TOOL_RESULT_UNKNOWN|WORKSPACE_CHANGED_DURING_EXECUTION/);
    assert.equal(wasPresented(),false);
    assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,1);
    assert.equal(calls.filter(call=>call.body.name==='artifact_save').length,0);
  }
});

test('an xlsx registration mismatch after inspection cannot cause a second inspection or checkpoint',async t=>{
  const {present,calls}=await harness(t,{filename:'台账.xlsx'});
  await assert.rejects(present(),/ARTIFACT_EXECUTION_HASH_MISMATCH/);
  assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,1);
  assert.equal(calls.filter(call=>call.body.name==='artifact_save').length,1);
});

test('a cancelled xlsx inspection retains the workbook and stops before registration',async t=>{
  const {present,calls,fs,target,wasPresented}=await harness(t,{
    filename:'台账.xlsx',initialError:null,checkpointStatus:'CANCELLED',
  });
  await assert.rejects(present(),/ARTIFACT_CHECKPOINT_CANCELLED/);
  assert.equal(wasPresented(),false);
  assert.equal(calls.filter(call=>call.body.name==='dsh_execute').length,1);
  assert.equal(calls.filter(call=>call.body.name==='artifact_save').length,0);
  assert.equal(await fs.readText(target),'按用户指定更正为 18.8 μm。');
});
