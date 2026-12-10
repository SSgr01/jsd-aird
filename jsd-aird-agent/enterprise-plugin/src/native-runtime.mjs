import { AsyncLocalStorage } from 'node:async_hooks';
import { dirname, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { LocalBashExecutor } from '../../../vendor/deepseek-harness/packages/shell/bash-local/lib/index.js';
import { LocalSubprocessRuntime } from '../../../vendor/deepseek-harness/packages/subprocess/subprocess-local/lib/index.js';
import { sha256 } from './filesystem.mjs';
import { scheduleTools } from './scheduling.mjs';
import { SandboxProcess } from './sandbox-process.mjs';
import { workbookInspectionCommand } from './xlsx-runtime.mjs';
import { recordExportScript } from './business-dataset.mjs';
import {backgroundNativeTools,confineBackgroundRead} from './background-reads.mjs';

export const nativeTools = new Set(['read','read_image','write','edit','apply_patch','bash','present','todo_write',
  'glob','grep','skill','ask_user_question','web_search','web_fetch','working_directory',
  'enter_plan_mode','exit_plan_mode','get_goal','create_goal','update_goal','job_output','job_list','job_kill', ...scheduleTools]);

export function installNativeToolGuard(ctx, {runs, delegation, sandboxEnabled}) {
  const masks = new WeakMap();
  const allowed = (bound,name) => !(name === 'bash' && sandboxEnabled === false)
    && !(bound?.profile === 'assistant' && nativeTools.has(name))
    && !(bound?.automation && nativeTools.has(name) && !backgroundNativeTools.has(name))
    && ((nativeTools.has(name) && bound && (scheduleTools.has(name) || bound.pack_ids?.includes('files')))
      || bound?.tools.some(tool => tool.name === name));
  ctx.effect(() => ctx.tools.guard(execution => {
    if (!execution.agent) return 'ENTERPRISE_TOOL_DENIED';
    if (execution.name === 'bash' && sandboxEnabled === false) return 'SANDBOX_UNAVAILABLE: 当前环境未启用命令沙箱。';
    const delegated = delegation?.allows(execution);
    if (delegated !== undefined) return delegated ? undefined : 'ENTERPRISE_TOOL_DENIED';
    const bound = runs.get(execution.agent.id);
    if (bound?.automation && nativeTools.has(execution.name) && !backgroundNativeTools.has(execution.name))
      return 'BACKGROUND_READ_ONLY';
    return allowed(bound,execution.name)
      ? undefined : 'ENTERPRISE_TOOL_DENIED';
  }));
  // Restrict the agent's declarations and dispatch together. Business tools
  // keep their own step-time discovery conditions; never mask the global registry.
  return (agent,bound) => {
    if(bound?.profile === 'assistant')return;
    masks.get(agent)?.();
    masks.delete(agent);
    const deny=ctx.tools.definitions(agent).map(tool=>tool.name)
      .filter(name=>nativeTools.has(name) && !allowed(bound,name));
    if(deny.length)masks.set(agent,agent.ctx.tools.restrict({deny}));
  };
}

export function searchProcessSpec(fs, spec, platform=process.platform) {
  const argv = [...spec.argv], separator=argv.indexOf('--');
  const cwd=fs.hostPath(spec.cwd);
  if(separator>=0)argv[separator+1]=fs.hostPath(argv[separator+1],spec.cwd);
  if(platform!=='win32' || cwd.length<260)return {...spec,argv,cwd};
  // CreateProcess cannot use a long task directory as its current directory.
  // Ripgrep still needs an explicit authorized target when the caller omits one.
  if(separator<0)argv.push('--',cwd);
  return {...spec,argv,cwd:dirname(argv[0])};
}

/** Native tools retain their schemas, editing semantics, terminal cards and delivery cards. */
export function installNativeRuntime(ctx, {business,runs,profileOf,delegation,searchAvailable=false}) {
  const current = new AsyncLocalStorage();
  const invalidWorkbooks = new Map();
  const bodyFor = (exec, more={}) => {
    const bound=runs.get(exec.agent?.id);
    if(!bound || profileOf(exec.agent)!=='agent' || !bound.pack_ids.includes('files')) throw new Error('CAPABILITY_NOT_AUTHORIZED');
    return {run_id:bound.id,session_id:exec.agent.id,turn:bound.dsh_turn,call_id:exec.callId,...more};
  };
  const pathOf = target => relative(ctx.fs.root,String(target.targetKey)).split(sep).join('/');
  const register = async(exec,path,index=0,source_quotes=[])=> {
    const cwd=await ctx.workingDirectory.ensure(exec.agent,exec.signal), target=await ctx.fs.resolve(path,{cwd,signal:exec.signal});
    const content=await ctx.fs.readBytes(target,exec.signal,10*1024*1024);
    const pathKey = pathOf(target), hash = sha256(content);
    const save = async suffix => {
      const call_id=exec.callId+'/file-'+index+suffix;
      const value=await business('native-tool',bodyFor(exec,{name:'artifact_save',call_id,
        arguments:{path:pathKey,base64:Buffer.from(content).toString('base64'),sha256:hash,source_quotes}}),exec.signal);
      if(value.error==='TOOL_RESULT_UNKNOWN') {
        // Read the original authority receipt once. Never replay a possibly committed save.
        const receipt=await business('operation-reconcile',bodyFor(exec,{call_id}),exec.signal);
        if(receipt.outcome==='CONFIRMED_SUCCEEDED' && receipt.result?.id)return receipt.result;
        if(receipt.outcome==='CONFIRMED_FAILED')return receipt.result;
      }
      return value;
    };
    const freeze = async(command, suffix) => {
      const bound=bodyFor(exec,{call_id:exec.callId+'/'+suffix+'-'+index,file_checkpoint:true});
      await business('gate',{...bound,kind:'tool',native_name:'artifact_checkpoint'},exec.signal);
      const checkpoint=new SandboxProcess(ctx,{
        argv:['bash','-c',command],cwd:ctx.fs.processPath(await ctx.fs.resolve(cwd)),env:{},signal:exec.signal,
        stdio:{stdout:{maxBytes:4096},stderr:{maxBytes:4096}},
      },{business,payload:bound,agent:exec.agent});
      const result=await checkpoint.done;
      if(result.signal || result.exitCode===null) {
        exec.signal?.throwIfAborted();
        throw new Error('ARTIFACT_CHECKPOINT_CANCELLED: file was not registered');
      }
      if(result.exitCode!==0) {
        const detail=checkpoint.collected.stderr.readFrom(0);
        const error = new Error((suffix==='xlsx'?'EXPORT_FORMAT_INVALID: Excel workbook could not be opened':'ARTIFACT_CHECKPOINT_FAILED: file was not registered')
          + (detail.text ? '\n'+detail.text : ''));
        if (suffix === 'xlsx' && /File is not a zip file|missing workbook parts|damaged workbook part|expanded document exceeds limits|workbook has no worksheets/.test(detail.text || '')) {
          const key = JSON.stringify([bodyFor(exec).run_id, pathKey, hash]);
          invalidWorkbooks.set(key, error.message);
          if (invalidWorkbooks.size > 128) invalidWorkbooks.delete(invalidWorkbooks.keys().next().value);
        }
        throw error;
      }
      exec.signal?.throwIfAborted();
      const currentContent=await ctx.fs.readBytes(target,exec.signal,10*1024*1024);
      if(sha256(currentContent)!==hash)throw new Error('WORKSPACE_CHANGED_DURING_REGISTRATION');
    };
    const isWorkbook=pathKey.toLowerCase().endsWith('.xlsx');
    // Opening the exact bytes also freezes an execution receipt, so edited
    // workbooks need no additional no-op checkpoint or speculative save.
    if (isWorkbook) {
      let verified = false;
      if (/(?:^|\/)业务记录-[a-f0-9]{12}\.xlsx$/.test(pathKey)) {
        ({verified} = await business('artifact-validation', bodyFor(exec, {
          path: pathKey, sha256: hash, script_sha256: sha256(await recordExportScript),
        }), exec.signal));
      }
      if (!verified) {
        const previousFailure = invalidWorkbooks.get(JSON.stringify([bodyFor(exec).run_id, pathKey, hash]));
        if (previousFailure) throw new Error(previousFailure);
        await freeze(workbookInspectionCommand(ctx.fs.processPath(target),hash), 'xlsx');
      } else if (sha256(await ctx.fs.readBytes(target,exec.signal,10*1024*1024)) !== hash) {
        throw new Error('WORKSPACE_CHANGED_DURING_REGISTRATION');
      }
    }
    let value=await save('');
    if(value.error?.startsWith('ARTIFACT_EXECUTION_HASH_MISMATCH:')) {
      // Native write/edit can follow bash. Freeze the current workspace through
      // the same broker, rather than requiring the model to invent a shell retry.
      // This creates a real receipt; unknown outcomes are never replayed here.
      if(isWorkbook)throw new Error(value.error);
      await freeze(':','checkpoint');
      value=await save('-checkpointed');
    }
    if(value.error)throw new Error(value.error);
    return value;
  };
  ctx.on('tools/execute',async(exec,next)=>{
    if(!nativeTools.has(exec.name)) return next();
    if (delegation && exec.agent?.session?.header?.origin === 'subagent') {
      await delegation.gateNative(exec);
      return next();
    }
    const bound=runs.get(exec.agent?.id);
    if(!bound)throw new Error('ENTERPRISE_TOOL_DENIED');
    if(bound.automation)await confineBackgroundRead(ctx,exec);
    if(exec.name==='present' && (!Array.isArray(exec.arguments?.files) || !exec.arguments.files.length
      || exec.arguments.files.length>8 || exec.arguments.files.some(file=>!file || typeof file.path!=='string' || !file.path.trim())))
      throw new Error('INVALID_ARGUMENT: files 必须是包含 1 至 8 项的数组，每项为 {"path":"已有文件路径","description":"简要说明"}，不能传入字符串。按此格式修正一次；不要重复提交相同参数。尚未登记或交付文件。');
    if (['glob','grep'].includes(exec.name)) {
      await ctx.fs.resolve(exec.arguments.path || '.', {cwd:await ctx.workingDirectory.ensure(exec.agent,exec.signal),signal:exec.signal});
    }
    await business('gate',{run_id:bound.id,session_id:exec.agent.id,turn:bound.dsh_turn,kind:['bash','present','web_search'].includes(exec.name)?'tool':'native-tool',native_name:exec.name,call_id:exec.callId,
      ...(['read','read_image'].includes(exec.name)?{native_path:exec.arguments.file_path}:{})},exec.signal);
    return current.run(exec,async()=>{
      if(exec.name==='present') {
        const delivered = [], failed = [];
        for (const [index, file] of exec.arguments.files.entries()) {
          try {
            await register(exec, file.path, index);
            delivered.push(file);
          } catch (error) {
            exec.signal?.throwIfAborted();
            failed.push(error);
            if (error.code === 'SIDE_EFFECT_RECONCILIATION_REQUIRED'
                || /TOOL_RESULT_UNKNOWN|SANDBOX_RESULT_UNKNOWN/.test(error.message)) break;
          }
        }
        if (failed.length) {
          const session = exec.agent.session;
          if (delivered.length) {
            const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal);
            const files = await Promise.all(delivered.map(async file => ({
              ...file, path:ctx.fs.processPath(await ctx.fs.resolve(file.path, {cwd, signal:exec.signal})),
            })));
            session.append('deliverables/presented', {
              turn: ctx.agents.turnBoundaryOf(session).lastTurn, callId: exec.callId, files,
            });
          }
          throw failed[0];
        }
      }
      return next();
    });
  });
  ctx.web.registerSearchProvider({
    id:'enterprise-search', title:'企业联网搜索',
    available:()=>searchAvailable, ready:async()=>searchAvailable,
    async search(request,signal) {
      const exec=current.getStore();
      if(!exec || exec.name!=='web_search')throw new Error('ENTERPRISE_SEARCH_REQUIRES_TOOL');
      const query={query:request.query,max_results:request.maxResults ?? 10};
      const key=createHash('sha256').update(JSON.stringify(query)).digest('hex').slice(0,16);
      const result=await business('native-tool',bodyFor(exec,{name:'dsh_web_search',call_id:exec.callId+'/search-'+key,
        arguments:query}),signal);
      if(result.error)throw new Error(result.error);
      return result;
    },
  });
  // Native glob/grep own their argv and parsers. Only map their verified file
  // target into the managed filesystem; never expose a generic host spawn.
  class EnterpriseSubprocess extends LocalSubprocessRuntime {
    constructor(scope) {
      super(scope);
      this.remote=new Set();
      scope.effect(()=>async()=>{
        const handles=[...this.remote];
        for(const handle of handles)handle.terminate();
        const results=await Promise.allSettled(handles.map(async handle=>{
          if(!await handle.waitForExit(AbortSignal.timeout(12000)))throw new Error('SANDBOX_CLEANUP_PENDING');
        }));
        const failures=results.filter(value=>value.status==='rejected').map(value=>value.reason);
        if(failures.length)throw new AggregateError(failures,'Sandbox disposal requires receipt reconciliation');
      });
    }
    spawn(spec) {
      const exec = current.getStore();
      if (!exec) return super.spawn(spec);
      if(exec.name==='bash' && spec.argv.length===3 && spec.argv[0]==='bash' && spec.argv[1]==='-c') {
        const handle=new SandboxProcess(this.ctx,spec,{business,payload:bodyFor(exec),agent:exec.agent});
        this.remote.add(handle);
        void handle.done.finally(()=>{if(handle.quiescent)this.remote.delete(handle);}).catch(()=>{});
        return handle;
      }
      if (!['glob','grep'].includes(exec.name) || !/[\\/]rg(?:\.exe)?$/.test(spec.argv[0]))
        throw new Error('ENTERPRISE_HOST_PROCESS_DENIED');
      return super.spawn(searchProcessSpec(ctx.fs,spec));
    }
    async spawnTerminal() {throw new Error('ENTERPRISE_HOST_TERMINAL_DENIED');}
  }
  ctx.plugin(EnterpriseSubprocess);
  class EnterpriseShell extends LocalBashExecutor {
    get sandboxMode(){return 'workspace-write';}
    resolve(request) {
      if(request.sandboxPolicy?.mode==='danger-full-access'||request.sandboxPolicy?.mode==='read-only')throw new Error('ENTERPRISE_SHELL_POLICY_DENIED');
      const exec=current.getStore();
      const spec=super.resolve({...request,workdir:request.workdir||(exec?ctx.workingDirectory.get(exec.agent.session):ctx.fs.processPath({targetKey:ctx.fs.root}))});
      return {...spec,timeoutMs:Math.min(spec.timeoutMs,600000)};
    }
    async execute(spec) {
      if(!current.getStore())throw new Error('ENTERPRISE_SHELL_REQUIRES_TOOL');
      const handle=await super.execute(spec), result=handle.result.bind(handle);
      handle.result=async()=>({...await result(),sandbox:{mode:'workspace-write',denied:false,enforcement:'full'}});
      return handle;
    }
  }
  ctx.plugin(EnterpriseShell);
  const exportRecords=async(exec,dataset,name)=>{
    if(dataset?.format!=='business-records' || !/^[a-f0-9]{64}$/.test(dataset.sha256 || '')
        || dataset.path !== `.business-data/business-${dataset.sha256.slice(0,20)}.json`
        || dataset.export_script!=='.business-data/export-records.py' || name!=='业务记录.xlsx')
      throw new Error('EXPORT_SOURCE_INCOMPLETE');
    const cwd=await ctx.workingDirectory.ensure(exec.agent,exec.signal);
    const output='业务记录-'+sha256(exec.callId).slice(0,12)+'.xlsx';
    const payload=bodyFor(exec,{call_id:exec.callId+'/export'});
    await business('gate',{...payload,kind:'tool',native_name:'bash'},exec.signal);
    const target=await ctx.fs.resolve(output,{cwd,signal:exec.signal});
    const scriptHash = sha256(await recordExportScript);
    const process=new SandboxProcess(ctx,{
      argv:['bash','-c','/usr/local/bin/python3 -I -B .business-data/export-records.py --input '+dataset.path+' --output '+output],
      cwd:ctx.fs.processPath(await ctx.fs.resolve(cwd)),env:{},signal:exec.signal,
      expectedInputs:{[dataset.path]:dataset.sha256, [dataset.export_script]:scriptHash},
      recordExport:{path:pathOf(target), script_sha256:scriptHash},
      stdio:{stdout:{maxBytes:4096},stderr:{maxBytes:4096}},
    },{business,payload,agent:exec.agent});
    const result=await process.done;
    if(result.exitCode!==0 || result.signal) {
      exec.signal?.throwIfAborted();
      throw new Error('BUSINESS_EXPORT_FAILED: '+process.collected.stderr.readFrom(0).text);
    }
    const bytes=await ctx.fs.readBytes(target,exec.signal,8*1024*1024);
    return {path:output,sha256:sha256(bytes),bytes:bytes.length,
      notice:'原值表格已生成并逐值核对；调用present登记后才可提供下载。'};
  };
  const deliverReport = async (exec, report) => {
    const unavailable = {status:'unavailable', message:'报告已保存，下载附件暂未交付。'};
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(report.id)
        || typeof report.title !== 'string' || typeof report.text !== 'string')
      return unavailable;
    const path = '研发报告-' + report.id + '.md';
    const callId = exec.callId + '/report-download';
    try {
      const delivery = {...exec, callId};
      const payload = bodyFor(delivery);
      await business('gate', {...payload, kind:'tool', native_name:'present'}, exec.signal);
      const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal);
      const target = await ctx.fs.resolve(path, {cwd, signal:exec.signal});
      const bytes = Buffer.from('# ' + report.title + '\n\n' + report.text);
      await ctx.fs.publish(String(target.targetKey), bytes);
      await register(delivery, path);
      exec.signal?.throwIfAborted();
      const session = exec.agent.session;
      if (!session.snapshotEvents().some(event => event.type === 'deliverables/presented' && event.data.callId === callId)) {
        session.append('deliverables/presented', {
          turn:ctx.agents.turnBoundaryOf(session).lastTurn, callId,
          files:[{path:ctx.fs.processPath(target), description:report.title}],
        });
      }
      return {status:'delivered', path, format:'markdown'};
    } catch {
      exec.signal?.throwIfAborted();
      return unavailable;
    }
  };
  return {register,exportRecords,deliverReport};
}
