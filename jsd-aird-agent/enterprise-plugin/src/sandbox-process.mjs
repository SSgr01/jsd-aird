import { mkdir, unlink } from 'node:fs/promises';
import { relative, sep, isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { OutputCollector } from '../../../vendor/deepseek-harness/packages/subprocess/subprocess-local/lib/output.js';
import { worldRoot, sha256 } from './filesystem.mjs';
import { transientControlError } from './control-recovery.mjs';

const terminal = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED']);
const processLogs = path => path.split('/').includes('.dsh-process-output');
const visibleFiles = files => files.filter(file => !processLogs(file.path));
const transfers = new WeakMap();

async function publishInOrder(fs, operation) {
  const previous = transfers.get(fs) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  transfers.set(fs, current);
  try { return await current; }
  finally { if (transfers.get(fs) === current) transfers.delete(fs); }
}

/** Broker transport implementing the native subprocess handle; deadlines and jobs belong to dsh. */
export class SandboxProcess {
  constructor(ctx, spec, { business, payload, agent }) {
    this.ctx=ctx; this.spec=spec; this.business=business; this.payload=Object.freeze({...payload}); this.agent=agent;
    this.quiescent=false; this.stopping=false; this.streams={};
    for(const name of ['stdout','stderr']) {
      const mode=spec.stdio[name];
      if(typeof mode!=='object')throw new Error('SANDBOX_COLLECTED_OUTPUT_REQUIRED');
      this.streams[name]={mode,collector:new OutputCollector(mode.maxBytes,name,undefined),offset:0,base:0,incomplete:false};
    }
    this.collected=Object.fromEntries(Object.entries(this.streams).map(([name,state])=>[name,{readFrom:offset=>{
      const read=state.collector.readFrom(Math.max(0,offset-state.base));
      const spill=read.spillPath && !state.incomplete ? ctx.fs.processPathFromHostPath(read.spillPath) : undefined;
      return {...read,nextOffset:read.nextOffset+state.base,lossy:read.lossy || offset<state.base,
        spillPath:spill};
    }}]));
    this.abort=()=>this.terminate();
    spec.signal?.addEventListener('abort',this.abort,{once:true});
    if(spec.signal?.aborted)this.terminate();
    this.done=this.run().finally(()=>{
      spec.signal?.removeEventListener('abort',this.abort);
      for(const state of Object.values(this.streams))state.collector.seal();
    });
    // The native executor observes the same promise; transport rejection must not be unhandled meanwhile.
    void this.done.catch(()=>{});
  }

  consume(name, value) {
    const state=this.streams[name], bytes=Buffer.from(value.base64,'base64');
    if(!Number.isSafeInteger(value.from_offset) || !Number.isSafeInteger(value.next_offset)
      || !Number.isSafeInteger(value.total_bytes) || value.from_offset<state.offset
      || value.next_offset!==value.from_offset+bytes.length || value.total_bytes<value.next_offset
      || bytes.length>65536)throw new Error('INVALID_SANDBOX_OUTPUT_CURSOR');
    if(value.from_offset!==state.offset) {
      state.collector.seal();
      state.collector=new OutputCollector(state.mode.maxBytes,name,undefined);
      state.base=value.from_offset;state.incomplete=true;
    }
    if(bytes.length)state.collector.push(bytes);
    state.offset=value.next_offset;
    return value.next_offset<value.total_bytes;
  }

  async run() {
    let submitted, reconciled;
    try {
      this.spec.signal?.throwIfAborted();
      const anchorSeq = this.agent.session?.snapshotEvents?.().findLast(event => event.type === 'user/message')?.seq;
      const fs=this.ctx.fs, base=await this.ctx.workingDirectory.ensure(this.agent,this.spec.signal);
      const baseTarget=await fs.resolve(base), prefix=relative(fs.root,String(baseTarget.targetKey)).split(sep).join('/');
      const work=await fs.resolve(this.spec.cwd,{cwd:base}), within=relative(String(baseTarget.targetKey),String(work.targetKey));
      if(within==='..'||within.startsWith('..'+sep)||isAbsolute(within))throw new Error('SHELL_WORKDIR_OUTSIDE_SESSION');
      const before=(await fs.snapshot(base,this.spec.signal)).map(file=>({...file,path:[prefix,file.path].filter(Boolean).join('/')}));
      for (const [path, hash] of Object.entries(this.spec.expectedInputs || {})) {
        const input = before.find(file => file.path === [prefix, path].filter(Boolean).join('/'));
        if (input?.sha256 !== hash) throw new Error('BUSINESS_EXPORT_INPUT_CHANGED');
      }
      const logTarget=await fs.resolve('.dsh-process-output/'+sha256(this.payload.run_id+'/'+this.payload.call_id).slice(0,24),{cwd:base});
      await mkdir(String(logTarget.targetKey),{recursive:true});
      await fs.checked(String(logTarget.targetKey));
      for(const [name,state] of Object.entries(this.streams)) {
        state.collector=new OutputCollector(state.mode.maxBytes,name,state.mode.spill ? {
          maxBytes:state.mode.spill.maxBytes,dir:String(logTarget.targetKey),
          onFailure:error=>this.ctx.logger.warn('Sandbox output spill unavailable: %s',error.message),
        }:undefined);
      }
      this.spec.signal?.throwIfAborted();
      let settled=false, response, failure;
      submitted=this.business('native-tool',{...this.payload,name:'dsh_execute',arguments:{
        command:this.spec.argv[2],cwd:relative(fs.root,String(work.targetKey)).split(sep).join('/'),files:before,
        timeout_ms:600000,env:Object.fromEntries(Object.entries(this.spec.env||{}).map(([key,value])=>[key,value??null])),
        ...(this.spec.recordExport ? { record_export: this.spec.recordExport } : {}),
        ...(typeof this.spec.stdio.stdin==='object'?{stdin:this.spec.stdio.stdin.data}:{}),
      }}).then(value=>{response=value;settled=true;},error=>{failure=error;settled=true;});
      let backlog=true, outputTerminal=false;
      let recoveryStarted, idleDelay=200, previousStatus;
      while(!settled || backlog || !outputTerminal) {
        if(settled && response?.error?.startsWith('SANDBOX_UNAVAILABLE:') && !response.requires_reconciliation && !response.receipt && !response.files
          && !Number.isInteger(response.exit_code)) {
          this.quiescent=true;
          throw new Error(response.error);
        }
        let output;
        const previousBytes=this.streams.stdout.offset+this.streams.stderr.offset;
        try {
          output=await this.business('native-output',{...this.payload,
            stdout_offset:this.streams.stdout.offset,stderr_offset:this.streams.stderr.offset});
        } catch(error) {
          if(!transientControlError(error) || this.spec.signal?.aborted)throw error;
          this.needsReconciliation=true;
          recoveryStarted ??= Date.now();
          if(Date.now()-recoveryStarted>30000)throw new Error('SANDBOX_RESULT_UNKNOWN: 执行状态暂时无法读取；不可重放命令或交付文件。');
          await delay(500);continue;
        }
        backlog=false;
        for(const [name,value] of Object.entries(output.streams||{})) {
          if(!this.streams[name])throw new Error('INVALID_SANDBOX_OUTPUT_STREAM');
          backlog=this.consume(name,value)||backlog;
        }
        if(output.reconciled_result) {
          reconciled=output.reconciled_result;response=reconciled;failure=undefined;settled=true;
        }
        outputTerminal=terminal.has(output.status);
        const progressed=previousBytes!==this.streams.stdout.offset+this.streams.stderr.offset || output.status!==previousStatus;
        previousStatus=output.status;
        if(outputTerminal)this.quiescent=true;
        const uncertain=output.status==='UNKNOWN' || (!settled && outputTerminal)
          || response?.requires_reconciliation || failure && transientControlError(failure);
        if(uncertain) {
          this.needsReconciliation=true;
          recoveryStarted ??= Date.now();
          if(Date.now()-recoveryStarted>30000)throw new Error('SANDBOX_RESULT_UNKNOWN: 文件尚未生成完成，执行结果仍待确认；不可重放命令或交付文件。');
        } else if(failure)throw failure;
        // A denied submission has no output receipt to wait for. Unknown accepted
        // writes are reconciled by readback, never resubmitted.
        if(settled && response?.error && !response.requires_reconciliation && !response.files && !Number.isInteger(response.exit_code)) {
          if(terminal.has(response.receipt?.status))this.quiescent=true;
          throw new Error(response.error);
        }
        // Quiet commands need no five-per-second authorization/readback loop.
        // Drain available bytes immediately; activity resets the delay, while
        // cancellation still reaches the broker through the abort listener.
        idleDelay=progressed?200:Math.min(1000,idleDelay*2);
        if((!settled || !outputTerminal) && !backlog)await delay(uncertain?1000:idleDelay);
      }
      if(!reconciled)await submitted;
      if(failure && !reconciled)throw failure;
      const outcome=reconciled ?? response;
      if(terminal.has(outcome.receipt?.status))this.quiescent=true;
      if(outcome.receipt?.status==='CANCELLED')return {exitCode:null,signal:'SIGTERM'};
      if(outcome.error && !outcome.files && !Number.isInteger(outcome.exit_code))throw new Error(outcome.error);
      if(!this.quiescent)throw new Error('SANDBOX_RESULT_UNKNOWN');
      // Cancellation never publishes an uncommitted workspace transfer.
      if(this.stopping || this.spec.signal?.aborted)return {exitCode:null,signal:'SIGTERM'};
      // A known nonzero exit without an export is an ordinary command failure.
      // Preserve its collected stderr and the existing workspace for the model;
      // only an authoritative file transfer can replace/delete workspace files.
      if(!outcome.files && Number.isInteger(outcome.exit_code))return {exitCode:outcome.exit_code,signal:null};
      const incoming=new Map();let size=0;
      for(const file of outcome.files||[]) {
        if(prefix && !file.path.startsWith(prefix+'/'))throw new Error('SANDBOX_OUTPUT_OUTSIDE_SESSION');
        const target=await fs.resolve(worldRoot+'/'+file.path), bytes=Buffer.from(file.base64,'base64');size+=bytes.length;
        if(incoming.has(file.path)||incoming.size>=50||size>10*1024*1024||sha256(bytes)!==file.sha256)throw new Error('SANDBOX_OUTPUT_INVALID');
        incoming.set(file.path,{target,bytes,sha256:file.sha256});
      }
      await publishInOrder(fs, async () => {
        const original = visibleFiles(before);
        const beforeByPath = new Map(original.map(file => [file.path, file]));
        const writes = [...incoming].filter(([path, file]) => !processLogs(path) && file.sha256 !== beforeByPath.get(path)?.sha256);
        const deletes = original.filter(file => !incoming.has(file.path));
        const assertUnchanged = async () => {
          this.spec.signal?.throwIfAborted();
          const current = await fs.snapshot(base, this.spec.signal, {excludeProcessOutput:true});
          const files = current.map(file => ({...file, path:[prefix,file.path].filter(Boolean).join('/')}));
          if (JSON.stringify(files) !== JSON.stringify(original)) throw new Error('WORKSPACE_CHANGED_DURING_EXECUTION');
        };
        await assertUnchanged();
        if (anchorSeq !== undefined && (writes.length || deletes.length)) {
          const changes = writes.map(([path, {target}]) => ({path:String(target.targetKey), before:beforeByPath.get(path)?.base64 ?? null}));
          for (const file of deletes) changes.push({path:await fs.checked(worldRoot+'/'+file.path), before:file.base64});
          try {
            await this.ctx.parallel('enterprise/sandbox-before-publish', {
              sessionId:this.agent.id, anchorSeq,
              callId:sha256(this.payload.run_id+'/'+this.payload.call_id), changes,
            });
          } catch (cause) {
            throw new Error('SANDBOX_FILE_CHECKPOINT_FAILED: 文件快照写入失败，沙箱改动未同步。', {cause});
          }
          await assertUnchanged();
        }
        this.spec.signal?.throwIfAborted();
        for (const [, {target,bytes}] of writes) await fs.publish(String(target.targetKey), bytes);
        for (const file of deletes) await unlink(await fs.checked(worldRoot+'/'+file.path));
      });
      return {exitCode:outcome.exit_code,signal:null};
    } catch(error) {
      // A lost query or UNKNOWN receipt is not a user cancellation. Leave the
      // accepted command for receipt reconciliation instead of cancelling it.
      if(submitted && (!this.needsReconciliation || this.spec.signal?.aborted))this.terminate();
      if(submitted && !reconciled && !this.needsReconciliation)await submitted;
      throw error;
    }
  }

  terminate() {
    if(this.quiescent || this.stopping)return;
    this.stopping=true;
    this.termination=this.business('native-cancel',this.payload).then(value=>{
      if(terminal.has(value.status))this.quiescent=true;
    });
    void this.termination.catch(error=>this.ctx.logger.warn('Sandbox cancellation requires reconciliation: %s',error.message));
  }

  async waitForExit(signal) {
    if(this.quiescent)return true;
    if(signal?.aborted)return false;
    const cancelled=Promise.withResolvers();
    const abort=()=>cancelled.resolve(false);
    signal?.addEventListener('abort',abort,{once:true});
    try {
      return await Promise.race([this.done.catch(()=>{}).then(async()=>{
        await this.termination;
        if(!this.quiescent)throw new Error('SANDBOX_CLEANUP_PENDING');
        return true;
      }),cancelled.promise]);
    } finally {signal?.removeEventListener('abort',abort);}
  }
}
