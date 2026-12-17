import {FolderConversionRuntime,isFolderSession,folderNativeTools} from './folder-conversion.mjs';
import { readFile as readChemistryAsset } from 'node:fs/promises';
import { serveFontAsset } from './font-assets.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { NativeBriefings, installBriefingPeriods, beginBriefingPeriod, pendingSessionEvents, briefingCoverageContinuation } from './briefings.mjs';
import { NativeMemory } from './memory.mjs';
import { installNativeRuntime, installNativeToolGuard, nativeTools } from './native-runtime.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { timingSafeEqual } from 'node:crypto';
import { isAssistantSessionId, isResearchChildSessionId, presetForProfile, profileForPreset } from '../../deepseek/src/session-policy.mjs';
import { executionDirectory } from '../../deepseek/src/paths.mjs';
import { sameOwner } from '../../deepseek/src/security.mjs';
import { installScheduling, requestText, scheduleTools } from './scheduling.mjs';
import { businessError, deliveryError } from './business-error.mjs';
import { recoverControlRead } from './control-recovery.mjs';
import { bindingCursor, mergeBinding, hasBindingInput } from './binding-state.mjs';
import { EventProjection, StreamProjection } from './event-projection.mjs';
import { updateNativeInbox } from './inbox-actions.mjs';
import { expertUsage } from './expert-usage.mjs';
import { lastAssistantStreamChunk } from '../../../vendor/deepseek-harness/packages/llm/llm/lib/index.js';
import { citationStream } from './citation-stream.mjs';
import { researchWordingStream } from './research-wording.mjs';
import { modelResult, renderModelResult, presentation, recordExportResult, serviceRef } from './model-view.mjs';
import { repairInstruction } from './citation-repair.mjs';
import { nativeArgumentsStream } from './native-arguments.mjs';
import { StageTiming } from './stage-timing.mjs';
import { readExecutionPolicy } from './read-policy.mjs';
import { checkedCheckpoint } from './compaction-request.mjs';
import { turnEvidence, restoreRead, evidenceReminder, visibleComparisons,focusEvent } from './evidence-progress.mjs';
import { appendPluginRecord } from '../../../vendor/deepseek-harness/packages/core/session/lib/index.js';
import { prepareLookupAnswer, lookupAnswerStream } from './lookup-answer.mjs';
import { progressMessages,orderedTools,prefixDiagnostic } from './turn-prefix.mjs';
import { focusedLookup,missedLookupMessages } from './evidence-progress.mjs';
import { recoverDeepSeekThinking } from './deepseek-thinking-recovery.mjs';
import { compactFileReads } from './file-context.mjs';
import { attachSpectrumPage, materializeBusinessDataset, spectrumPageReadArgs } from './business-dataset.mjs';
import { prepareConversionResources } from './conversion-resources.mjs';
import { conversionLauncher, conversionContext, conversionId, conversionError, reportConversion } from './conversion-launch.mjs';
import { installSessionLifecycle } from './session-lifecycle.mjs';
import { installTaskDirectories, ensureTaskDirectory } from './task-directories.mjs';
import { installExperts } from './experts.mjs';
import { ensureDefaultWorkspace, reconcileDefaultWorkspace } from './default-workspace.mjs';
import { installAdmission, inputSignature, previewTurnInput } from './admission.mjs';
import { serveTranslationPreview } from './translation-preview.mjs';
import { expertTools, installResearchDelegation, isResearchChild, reuseExpertRead, reviewFirstPage } from './research-delegation.mjs';
import {localDate,parallelReview,collaborationTool} from './collaboration-routing.mjs';
import { assistantRoutingPurpose, routeAssistant, takeAssistantLookup } from './assistant-routing.mjs';
import { createUserMessage, createAssistantMessage, BlockAssembler } from '../../../vendor/deepseek-harness/packages/llm/llm/lib/index.js';

export const name = 'jsd-enterprise';
export const inject = ['tools', 'agents', 'sessions', 'sessionPersistence', 'sessionQuery', 'sessionProjectionCache', 'systemPrompt', 'webServer', 'sessionController', 'llm', 'agentDefaultModel', 'connection', 'workspaceRegistry', 'storageDomain', 'agentPresets', 'workingDirectory', 'attachments', 'fs', 'web', 'schedule', 'tokenMeter', 'subagents'];

/** Host-owned adapter. Identity and tool-call keys never come from model arguments. */
export async function apply(ctx) {
  const appliedAt = performance.now();
  const bootTiming = process.env.JSD_DSH_BOOT_TIMING === 'true';
  const cpu = bootTiming ? process.cpuUsage() : undefined;
  const stages = {};
  async function bootStage(name, operation) {
    const start = performance.now();
    try { return await operation(); }
    finally { if (bootTiming) stages[name] = Math.round(performance.now() - start); }
  }
  const identity = JSON.parse(process.env.JSD_DSH_IDENTITY);
  let interactiveIdentity = identity.automation_grant_id ? undefined : identity;
  let backgroundIdentity = identity.automation_grant_id && identity.scope!=='folder-conversion' ? identity : undefined;
  const authorizationContext = new AsyncLocalStorage();
  const sessionAuthorities = new Map();
  const folderTickets = new Map();
  async function folderTicket({batchId,sessionId}) {
    const key=batchId || sessionId;
    const cached=folderTickets.get(key);
    if(cached?.expires_at>Date.now()/1000+60)return cached.ticket;
    const response=await fetch(process.env.JSD_DSH_CONTROL_URL+'/internal/v1/harness/background/folder-ticket',{
      method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+process.env.JSD_DSH_RUNTIME_SECRET},
      body:JSON.stringify(batchId?{owner_id:batchId}:{session_id:sessionId}),signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw await businessError(response);
    const value=await response.json();
    if(value.organization_id!==identity.organization_id || value.actor_id!==identity.actor_id || value.auth_version!==identity.auth_version || value.scope!=='folder-conversion')throw new Error('FOLDER_IDENTITY_MISMATCH');
    folderTickets.set(key,value);return value.ticket;
  }

  const asBackground = operation => authorizationContext.run({background:true}, operation);
  let renewing;
  async function backgroundTicket() {
    if (backgroundIdentity?.expires_at > Date.now()/1000+60) return backgroundIdentity.ticket;
    if (!backgroundIdentity?.automation_grant_id) throw new Error('BACKGROUND_AUTHORIZATION_REQUIRED');
    const grantId=backgroundIdentity.automation_grant_id;
    renewing ||= recoverControlRead('background-ticket',{owner_id:grantId},async()=>{
      const response=await fetch(process.env.JSD_DSH_CONTROL_URL + '/internal/v1/harness/background/ticket', {
        method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+process.env.JSD_DSH_RUNTIME_SECRET},
        body:JSON.stringify({owner_id:grantId}),signal:AbortSignal.timeout(10000),
      });
      if(!response.ok)throw await businessError(response);
      const renewed=await response.json();
      if(backgroundIdentity?.automation_grant_id!==grantId)throw new Error('BACKGROUND_AUTHORIZATION_REVOKED');
      backgroundIdentity=renewed;return renewed.ticket;
    }).finally(()=>{renewing=undefined;});
    return renewing;
  }
  const control = process.env.JSD_DSH_CONTROL_URL;
  const secret = process.env.JSD_DSH_RUNTIME_SECRET;
  const internalKey = process.env.JSD_DSH_INTERNAL_KEY;
  const executionRoot = process.env.JSD_DSH_EXECUTION_ROOT;
  const profileOf = agent => isAssistantSessionId(agent.id) ? 'assistant'
    : profileForPreset(ctx.agentPresets.presetForSession(agent.session));
  async function sessionProfile(sessionId, signal) {
    if (isResearchChildSessionId(sessionId)) throw Object.assign(new Error('INTERNAL_SESSION'), { code: 'INTERNAL_SESSION' });
    const state = await ctx.sessionController.projections({ sessionId }, signal);
    if (!state) throw Object.assign(new Error('SESSION_NOT_FOUND'), {code:'SESSION_NOT_FOUND'});
    return isAssistantSessionId(sessionId) ? 'assistant' : profileForPreset(state.values.agentPreset);
  }
  const runs = new Map();
  const serial = new Map();
  const cancelled = new Set();
  const pendingEvents = new Map();
  const outputLimited = new Set();
  const claimedInputs = new Map();
  const currentTurns = new Map();
  const preparedBindings = new Map();
  const timing = new StageTiming(ctx.logger);
  let admission;
  async function business(action, body, signal) {
    const grant = admission?.grants.get(body.session_id);
    const bound = runs.get(body.session_id);
    if (body.run_id && body.epoch === undefined && (grant?.run_id === body.run_id || bound?.id === body.run_id))
      body = {...body, epoch: grant?.run_id === body.run_id ? grant.epoch : bound.epoch};
    const started=performance.now(), started_at_ms=Date.now();
    const metadata={action,session_id:body.session_id,run_id:body.run_id,turn:body.turn,kind:body.kind,
      tool:body.native_name ?? body.tool_name ?? body.name};
    const background = authorizationContext.getStore()?.background ?? (body.session_id ? sessionAuthorities.get(body.session_id)?.background : undefined) ?? !interactiveIdentity;
    const folderSession=isFolderSession(body.session_id), folderBatch=authorizationContext.getStore()?.folderBatch;
    const ticket = folderSession || folderBatch || (!interactiveIdentity && identity.scope==='folder-conversion')
      ? await folderTicket(folderSession?{sessionId:body.session_id}:{batchId:folderBatch || identity.automation_grant_id})
      : background ? await backgroundTicket() : interactiveIdentity?.ticket;
    if (!ticket) throw new Error('INTERACTIVE_AUTHORIZATION_REQUIRED');
    const timeoutMs=action==='native-tool' && body.name==='dsh_execute'
      ? Math.min(600000,Math.max(1,body.arguments?.timeout_ms || 120000))+15000
      // Output is a read of an accepted command, not a new execution. A short
      // read deadline can cancel healthy work during transient broker latency.
          : ['admission-renew','conversion-status'].includes(action) ? 5000 : action==='native-output' ? 30000 : action==='native-cancel' ? 7000 : 120000;
    const encoded=JSON.stringify(body,action==='tool' ? serviceRef : undefined), encodedAt=performance.now();
    let response, headersAt, responseBytes, completed=false;
    try {
    return await recoverControlRead(action,body,async()=>{
    response = await fetch(control + '/internal/v1/harness/dsh/' + action, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + secret,
        'x-jsd-agent-ticket': ticket }, body: encoded,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
    headersAt=performance.now();
    if (!response.ok) throw await businessError(response);
    let value;
    if(timing.enabled && response.text) {
      const text=await response.text();responseBytes=Buffer.byteLength(text);value=JSON.parse(text);
    } else value=await response.json();
    completed=true;
    return value;
    },{signal,onRetry:attempt=>{
      ctx.logger.warn('Enterprise request retry action=%s attempt=%s',action,attempt);
      timing.emit('control.retry',{...metadata,attempt});
    }});
    } catch(error) {
      // Native activation wraps the error and otherwise loses which enterprise
      // request failed. Keep operational diagnostics free of arguments/tickets.
      process.stderr.write('Enterprise control failure '+JSON.stringify({action,session_id:body.session_id,
        run_id:body.run_id,status:error.status,code:error.code || error.cause?.code || error.name})+'\n');
      throw error;
    } finally {
    timing.emit('control.request',{...metadata,started_at_ms,elapsed_ms:performance.now()-started,completed,status:response?.status,
      encode_ms:encodedAt-started,http_headers_ms:(headersAt ?? performance.now())-encodedAt,decode_ms:headersAt===undefined ? 0 : performance.now()-headersAt,
      request_bytes:Buffer.byteLength(encoded),response_bytes:responseBytes,
      trace_id:response?.headers?.get('x-jsd-trace-id'),server_timing:response?.headers?.get('server-timing')});
    }
  }
  async function readBriefingState() {
    try { return await bootStage('briefing_state_ms', () => business('builtin-state', {})); }
    catch (error) { if (error.code !== 'ENTERPRISE_GATE_404') throw error; }
  }
  installTaskDirectories(ctx);
  const prepareWorkspace = () => bootStage('workspace_ms', async () => {
    const workspace = await ensureDefaultWorkspace(ctx.workspaceRegistry,executionRoot);
    await reconcileDefaultWorkspace(ctx.workspaceRegistry,ctx.sessionQuery,workspace, {
      home:process.env.DSH_HOME,
      membership:id=>ctx.storageDomain.get('workspace').table('workspaces').get(id)?.sessionIds ?? [],
    }).catch(error => {
      ctx.logger.warn(`Default workspace reconciliation pending: ${String(error)}`);
    });
    return workspace;
  });
  const readCatalog = () => bootStage('catalog_ms', () => business('catalog', { profile:'agent' }));
  const workspace=await prepareWorkspace();
  const expertActions = installExperts(ctx,{business,executionRoot});
  const startConversions = conversionLauncher(ctx,{business,executionRoot});
  const folders=new FolderConversionRuntime(ctx,{business,executionRoot,
    withBatch:(folderBatch,operation)=>authorizationContext.run({folderBatch},operation)});
  ctx.effect(()=>ctx.tools.guard(execution=>isFolderSession(execution.agent?.id) &&
    !folderNativeTools.has(execution.name) && !['folder_conversion','tool_search'].includes(execution.name)
    ? 'FOLDER_MODE_TOOL_DENIED' : undefined));
  ctx.on('session/event',(session,event)=>{
    if(isFolderSession(session.id) && event.type==='turn/end' && event.data.reason?.kind!=='disposed')
      void ready.then(()=>business('folder-ended',{session_id:session.id})).catch(error=>ctx.logger.warn('Folder completion pending: %s',error.message));
  });
  function enqueue(sessionId, operation) {
    const queuedAt=performance.now(), started_at_ms=Date.now();
    const next = (serial.get(sessionId) || Promise.resolve()).catch(() => {}).then(()=>{
      timing.emit('projection.queue_wait',{session_id:sessionId,started_at_ms,elapsed_ms:performance.now()-queuedAt});
      return operation();
    });
    serial.set(sessionId, next);
    // Persistence remains in DeepSeek. A failed projection is replayed from its log on restore.
    void next.catch(error => ctx.logger.warn('Enterprise projection pending: %s', error.message));
    return next;
  }
  const projection = new EventProjection({enqueue,
    send:(session_id,event)=>business('event',{session_id,event}),
    onCoalesce:fields=>timing.emit('projection.coalesced',fields)});
  const streams = new StreamProjection({enqueue,
    send:(session_id,bound,frames)=>business('stream',{run_id:bound.id,epoch:bound.epoch,session_id,turn:bound.dsh_turn,frames})});
  async function drainProjection(sessionId) {
    projection.flush(sessionId);streams.flush(sessionId);
    let pending;
    do {pending=serial.get(sessionId);await pending?.catch(()=>{});} while(pending!==serial.get(sessionId));
    projection.check(sessionId);
  }
  async function replayEvents(sessionId,events) {
    projection.clear(sessionId);
    for(const event of events)projection.push(sessionId,event);
    await drainProjection(sessionId);
  }
  installSessionLifecycle(ctx, {business, executionRoot,
    drain: async sessionId => {
      // Await all already queued business receipts after native cancellation.
      await drainProjection(sessionId);
    },
    clear: sessionId => {
      projection.clear(sessionId);streams.clear(sessionId);
      for (const map of [runs,serial,pendingEvents,claimedInputs,currentTurns,
        preparedBindings,sessionAuthorities]) map.delete(sessionId);
      cancelled.delete(sessionId); outputLimited.delete(sessionId);
    },
  });
  async function reconcileRunSession(sessionId) {
    const {run}=await business('restore',{session_id:sessionId,profile:'agent'});
    if(!run || run.status!=='RUNNING')return;
    if(run.automation)sessionAuthorities.set(sessionId,{background:true,turn:run.dsh_turn});
    const bound = runs.get(sessionId);
    if (!bound || bound.id !== run.id || bound.epoch !== run.epoch) runs.set(sessionId,run);
    const records=await pendingSessionEvents(ctx.sessionController,sessionId,run.dsh_seq ?? -1,new AbortController().signal);
    await replayEvents(sessionId,records);
    const end=records.find(event=>event.type==='turn/end' && event.data.turn===run.dsh_turn);
    if(end?.data.reason.kind==='completed')
      await business('complete',{run_id:run.id,epoch:run.epoch,session_id:sessionId,turn:run.dsh_turn});
  }
  const briefings = new NativeBriefings(ctx,{business,executionRoot,workspace,asBackground,reconcileSession:reconcileRunSession});
  installBriefingPeriods(ctx,{binding:agent=>runs.get(agent.id)});
  // A recovered native timer may fire while the enterprise plugin initializes.
  // Hold activation and model admission until all guards and projections exist.
  let initialized;
  const ready = new Promise(resolve => { initialized = resolve; });
  const memory = new NativeMemory(ctx,{business,ready,runs});
  ctx.on('agent/created', ({agent,source}) => {
    // Resume already restores and authorizes this snapshot below. A second
    // concurrent restore doubles all historical source checks.
    if(source!=='resume' && !isResearchChild(agent.session) && !isAssistantSessionId(agent.id)
      && !isFolderSession(agent.id) && !briefings.owns(agent.id))void memory.recover(agent);
  });
  let scheduleSync;
  ctx.on('schedule/changed', () => {
    clearTimeout(scheduleSync);
    scheduleSync = setTimeout(() => {
      void ready.then(() => asBackground(() => briefings.sync()))
        .catch(error => ctx.logger.warn('Built-in task catalog pending: %s', error.message));
    }, 200);
    scheduleSync.unref();
  });
  ctx.effect(() => () => clearTimeout(scheduleSync));
  admission = installAdmission(ctx, { business, ready, isChild: isResearchChild, prepare: async (agent, input) => {
    const automation = await briefings.delivery(agent.id, input);
    sessionAuthorities.set(agent.id, {background:Boolean(automation),turn:input.turn});
    const {attachments} = await inputFiles(input.messages, input.signal);
    return {session_id:agent.id,turn:input.turn,profile:profileOf(agent),request:requestText(input.messages),
      attachments,input_signature:input.input_signature,...(automation ? {automation} : {})};
  }});
  ctx.on('agent/pre-step', async (_payload, next) => { await ready; return next(); });
  installScheduling(ctx, {business, sessionProfile, executionRoot,
    activation:async(sessionId, operation)=> {
      await ready;
      return briefings.owns(sessionId) ? asBackground(operation) : operation();
    }});
  const catalog = await readCatalog();
  const delegation = installResearchDelegation(ctx, {runs, business, prepareBinding});
  const reading = new WeakMap();
  const native = installNativeRuntime(ctx,{business,runs,profileOf,delegation,searchAvailable:catalog.web_search_available === true});
  function registerBusinessTool(scope, spec) {
    scope.effect(() => scope.tools.register({
      ...spec,
      ...readExecutionPolicy(spec.name),
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => {
          const { spectrum_page_image: image, ...result } = value;
          const content = renderModelResult(spec.name === 'business_export_records' ? recordExportResult(result) : result,
            ['business_search','business_read','business_read_many','get_research_briefing_context'].includes(spec.name) ? 45000 :
            ['knowledge_search','document_read','document_outline','table_read','private_document_search',
              'private_document_read','private_document_outline','evidence_read','evidence_context'].includes(spec.name)
              ? catalog.max_tool_characters : undefined);
          return image ? [...content, { type: 'image', attachment: image }] : content;
        },
        presentationMeta: (_args, value) => presentation(spec.name, value),
      },
      async execute(args, execution) {
        args = spectrumPageReadArgs(spec.name, args);
        if (isResearchChild(execution.agent?.session)) {
          const result = await delegation.read(spec.name, args, execution);
          if (result.error && result.access_denied) throw new Error(modelResult(result).error);
          return result;
        }
        const bound = runs.get(execution.agent?.id);
        if (!bound || !bound.tools.some(tool => tool.name === spec.name)) throw new Error('CAPABILITY_NOT_AUTHORIZED');
        const progress=reading.get(execution.agent.session);
        if (progress?.run===bound.id) args=restoreRead(progress.state,spec.name,args);
        if (spec.name === 'business_search' && bound.profile === 'agent' && !bound.automation
            && (args.type || args.types) && args.limit === undefined) {
          args = { ...args, limit: 6 };
        }
        await business('gate', { run_id: bound.id, epoch:bound.epoch, session_id: execution.agent.id, turn: bound.dsh_turn,
          kind: 'tool', tool_name: spec.name, call_id: execution.callId }, execution.signal);
        if(spec.name==='folder_conversion' && args.action==='export')return folders.export(execution,args,bound);
        if(spec.name==='artifact_save')return native.register(execution,args.path,0,args.source_quotes||[]);
        let result = await reuseExpertRead(bound,spec.name,args,()=>business('tool', { run_id: bound.id, epoch:bound.epoch, session_id: execution.agent.id,
          turn: bound.dsh_turn, call_id: execution.callId, name: spec.name, arguments: args,
          ...(spec.name === 'knowledge_search' && bound.profile === 'agent' && !bound.automation
            ? {skip_neighbor_preview:true} : {}) }, execution.signal));
        // The business ledger already records the refusal. Keep native error
        // presentation useful without exposing the host's internal diagnosis.
        if (result.error && result.access_denied) throw new Error(modelResult(result).error);
        if(spec.name==='folder_conversion') {
          result=await folders.materialize(execution,result);
          if(result.folder_dispatch)void folders.sync(result.batch_id).catch(error=>ctx.logger.warn('Folder dispatch pending: %s',error.message));
        }
        const withPage = await attachSpectrumPage(ctx, execution, spec.name, args, result);
        if (withPage !== result) {
          const { business_file, ...rest } = withPage;
          result = { ...await materializeBusinessDataset(ctx, execution, rest), business_file };
        } else if (!bound.automation || result.dataset || result.business_file)
          result = await materializeBusinessDataset(ctx, execution, result);
        if (spec.name === 'business_export_records' && !result.error)
          result = {...result, workbook:await native.exportRecords(execution,result.dataset,result.business_export?.name)};
        if (spec.name === 'report_save' && !result.error && result.id && !bound.automation)
          result = {...result, report_download:await native.deliverReport(execution, result)};
        if (spec.name === 'experiment_conversion') result = await prepareConversionResources(ctx, execution, result);
        if (result.activate_tools) bound.active_tools = [...new Set([...(bound.active_tools || []),
          ...result.activate_tools.filter(name => bound.tools.some(tool => tool.name === name))])];
        Object.assign(bound.citation_links ||= {}, result.citation_links || {});
        return result;
      },
    }, { when: async ({ agent, signal }) => {
      if (isResearchChild(agent.session)) return Boolean(delegation.child(agent.id)?.tools.includes(spec.name));
      const bound = await prepareBinding(agent, signal);
      return Boolean(bound?.tools.some(tool => tool.name === spec.name) && bound.active_tools?.includes(spec.name)
        && (bound.profile !== 'assistant' || (bound.assistant_route?.route === 'answer' && !bound.output_repair)));
    } }));
  }
  for (const spec of catalog.tools) registerBusinessTool(ctx, spec);
  const alignNativeTools=installNativeToolGuard(ctx,{runs,delegation,sandboxEnabled:catalog.sandbox_enabled});
  ctx.effect(() => ctx.systemPrompt.section({ name: 'enterprise-policy', order: 0,
    interpolate: false, text: ({ agent }) => {
      const bound = runs.get(agent?.id);
      if (bound?.profile === 'assistant') return bound.instructions;
      return (bound?.instructions || catalog.instructions) + '\n化学式和反应式使用 $ 或 $$ 内的 \\ce{...}。已知且有依据的分子结构使用 smiles 代码块，反应结构使用 reaction-smiles 代码块（反应物>试剂>产物）。不得猜测文献结构对应的 SMILES；不确定时展示原图并说明。绘图成功仅表示语法可解析，不代表原文结构核验。';
    } }));
  ctx.effect(() => ctx.systemPrompt.section({ name: 'enterprise-research-delegation', order: 1,
    interpolate: false, text: ({ agent }) => agent && !isAssistantSessionId(agent.id) ? delegation.guidance(agent) : '' }));
  ctx.effect(() => ctx.systemPrompt.section({ name: 'enterprise-lookup', order: 1, interpolate: false,
    text: ({ agent }) => {
      const bound = runs.get(agent?.id);
      if (bound?.profile !== 'agent' || bound.automation || bound.research_requirements?.require_report
          || !bound.tools?.some(tool => tool.name === 'lookup_evidence')) return '';
      if (isResearchChild(agent.session)) return '';
      return '仅在简单事实、状态、数量或列表查询时优先直接使用 lookup_evidence，把相关业务类型和可选知识库查询放在同一次调用中。专业判断、风险核验和跨领域分析先按协作规则选择分工。'
        + '按主题检索时加短词；用户让你任选一条、未指定所属项目时，传 types 和 sample_scope=true，不限主题时省略 query。按返回的业务字段和原始口径回答。缺少必要字段再定向补查。已有记录定位或用户指定了委派、操作、文件、研究报告时，按原任务选择工具。';
    } }));
  ctx.effect(() => ctx.systemPrompt.section({name:'enterprise-research-sources',order:1,interpolate:false,
    text:({agent}) => {
      const bound = runs.get(agent?.id);
      if (bound?.profile !== 'agent' || bound.automation) return '';
      return '分析项目或实验的原因、机理、测法适用性、技术路线或改进方案时，按问题读取 project-diagnosis、jsd-experiment-reading 或 literature-review 技能。'
        + '从实际内部记录提取材料类别、指标和条件，主动用 knowledge_search 检索授权知识库。'
        + '需要公开论文、专利、最新资料或内部证据不足以支撑技术判断时，用 tool_search 发现 literature_search、bibliography_lookup 等工具，按通用技术词检索并核对原文。'
        + '需要一般网络资料或官方说明时使用可用的 web_search，必要时 web_fetch 核对页面；普通状态、数量、登记字段查询直接依据内部记录回答。'
        + '用户明确只限内部、指定文档或禁止联网时遵守范围。公开检索仅使用通用技术条件，省去客户身份、内部编号和未公开配方。'
        + '分别引用内部事实与外部研究，核对材料、条件和指标；工具失败须说明实际失败范围，已有证据足够时交付。';
    }}));
  ctx.effect(() => ctx.systemPrompt.context({ name: 'enterprise-business', order: 0, required: true,
    interpolate: false, text: ({ agent }) => runs.get(agent?.id)?.context || '' }));
  ctx.effect(() => ctx.systemPrompt.context({ name: 'enterprise-conversion', order: 1, required: true,
    interpolate: false, text: ({ agent }) => conversionContext(agent?.id) }));
  ctx.effect(() => ctx.systemPrompt.section({name:'enterprise-document-references',order:1,
    interpolate:false,text:'读取结果的 document_sources 是本次返回的固定版本文献目录，片段的 document_ref 指向其中的 ref。继续读取时取目录中的 document_id、publication_id；引用仍使用片段的 evidence_id，document_ref 不能作为证据 ID。'}));
  ctx.on('agent/created', async ({ agent, source, signal }) => {
    if (isResearchChild(agent.session)) {
      delegation.restrict(agent);
      return;
    }
    if (isAssistantSessionId(agent.id)) {
      agent.ctx.effect(() => agent.ctx.tools.restrict({allow: []}));
      for (const spec of catalog.assistant_tools) registerBusinessTool(agent.ctx, spec);
    }
    await executionDirectory(executionRoot, ctx.fs.hostPath(ctx.workingDirectory.get(agent.session)));
    if (source === 'resume') {
      const profile = profileOf(agent);
      const restored = await business('restore', { session_id: agent.id, profile }, signal);
      if(restored.run?.automation)sessionAuthorities.set(agent.id,{background:true,turn:restored.run.dsh_turn});
      if (restored.run) {runs.set(agent.id, restored.run);alignNativeTools(agent,restored.run);}
      if(profile === 'agent' && restored.run?.status==='SUCCEEDED' && !restored.run.automation)await memory.capture(agent,restored.run);
      if (profile === 'agent' && restored.run?.pack_ids.includes('files')) {
        const messages = agent.session.snapshotEvents().filter(event=>event.type==='user/message').map(event=>event.data.message||event.data);
        await exposeFiles(agent, (await inputFiles(messages, signal)).files, signal);
      }
      // Reconcile committed events; no pi checkpoints and no model-state copy.
      await replayEvents(agent.id,agent.session.snapshotEvents().filter(event=>event.seq>(restored.run?.dsh_seq ?? -1)));
    } else if(source==='startup' && agent.session.inheritedEventCount > 0 && profileOf(agent)==='agent') {
      const messages=agent.session.snapshotEvents().filter(event=>event.type==='user/message').map(event=>event.data.message||event.data);
      await exposeFiles(agent,(await inputFiles(messages,signal)).files,signal);
    }
  });
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    if (isResearchChild(agent.session)) return;
    currentTurns.set(agent.id, turn);
    const input = claimedInputs.get(agent.id) || {turn, messages:[]};
    input.messages.push(message);
    claimedInputs.set(agent.id, input);
  });
  // dsh resolves asynchronous tool conditions before assembling the system
  // prompt, then invokes pre-step. Bind the claimed Inbox batch at that native
  // admission boundary so the first request has its actual policy and tools.
  async function prepareBinding(agent, signal, proposal) {
    if (preparedBindings.has(agent.id)) return preparedBindings.get(agent.id);
    const input = proposal || claimedInputs.get(agent.id) || {turn:currentTurns.get(agent.id),messages:[]};
    if (input.turn === undefined) return undefined;
    const pending = timing.time('bind.total',{session_id:agent.id,turn:input.turn},()=>bindInput(agent, signal, input));
    preparedBindings.set(agent.id, pending);
    try { const bound=await pending;claimedInputs.delete(agent.id);return bound; }
    catch (error) { preparedBindings.delete(agent.id); throw error; }
  }
  const pendingExpertQuestions=new WeakMap();
  async function bindInput(agent, signal, input) {
    const fields={session_id:agent.id,turn:input.turn};
    await timing.time('bind.workspace',fields,async()=>
      executionDirectory(executionRoot, ctx.fs.hostPath(await ctx.workingDirectory.ensure(agent, signal))));
    const profile = profileOf(agent);
    await timing.time('bind.queue_wait',{session_id:agent.id,turn:input.turn},()=>drainProjection(agent.id));
    const automation = await timing.time('bind.briefing',fields,()=>briefings.delivery(agent.id,input));
    sessionAuthorities.set(agent.id,{background:Boolean(automation),turn:input.turn});
    if(automation)await ensureTaskDirectory(ctx,agent,signal);
    const text = requestText(input.messages);
    const {attachments, files} = await timing.time('bind.input_files',fields,()=>inputFiles(input.messages, signal));
    if (files.length && profile === 'agent') await exposeFiles(agent, files, signal);
    const previous = runs.get(agent.id);
    const grant = admission?.grants.get(agent.id);
    const hasInput=hasBindingInput(input.messages);
    const current = await business('register', { session_id: agent.id, turn: input.turn,
      ...bindingCursor(previous,input.turn,hasInput),
      ...(grant ? {run_id:grant.run_id,epoch:grant.epoch,input_signature:grant.inputSignature} : {}),
      profile, request: text, attachments, ...(automation ? {automation} : {}) }, signal);
    const bound=mergeBinding(previous,current,hasInput);
    if (profile==='agent' && hasInput && !automation && !attachments.length && !files.length && !isFolderSession(agent.id)
        && input.messages.some(m=>m.source?.kind==='user'))
      pendingExpertQuestions.set(agent,{id:bound.id,turn:bound.dsh_turn,text});
    runs.set(agent.id, bound);
    alignNativeTools(agent,bound);
    if(hasInput && conversionId(agent.id)) {
      await reportConversion(business,agent.id,'RUNNING').catch(error =>
        ctx.logger.warn('Conversion running projection pending: %s',conversionError(error)));
    }
    // Tool resolution precedes native compaction. Archive the completed
    // background period here, before compaction can summarize its old bodies
    // into new high-sequence checkpoints. Fresh sessions still commit their
    // initial period message at pre-step, after the system head exists.
    if(bound.automation)beginBriefingPeriod({agent,turn:input.turn,signal},{kind:'enter',messages:[]});
    if (bound.dsh_file_work && !bound.automation && !isFolderSession(agent.id) && !conversionId(agent.id)) {
      const removed = compactFileReads(agent.session, input.turn, ctx.tokenMeter);
      if (removed) timing.emit('file_context.compacted', {run_id:bound.id, removed_characters:removed});
    }
    const waiting = pendingEvents.get(agent.id) || [];
    pendingEvents.delete(agent.id);
    for (const event of waiting)projection.push(agent.id,event);
    await timing.time('bind.flush_events',fields,()=>drainProjection(agent.id));
    if (profile === 'assistant' && !bound.assistant_route) {
      const search = bound.active_tools?.includes('business_search')
        && bound.tools.find(tool => tool.name === 'business_search');
      const knowledge = bound.active_tools?.includes('knowledge_search') && bound.tools.some(tool => tool.name === 'knowledge_search');
      const {route, message, lookup} = await routeAssistant(ctx, agent, text, signal, search?.parameters?.properties?.type?.enum, knowledge);
      const receipt = await business('assistant-route', { run_id: bound.id, session_id: agent.id,
        turn: bound.dsh_turn, epoch: bound.epoch, decision:{route, message} }, signal);
      bound.assistant_route = receipt.decision;
      if (lookup && receipt.decision.route === 'answer') bound.pendingAssistantLookup = lookup;
    }
    cancelled.delete(agent.id);
    return bound;
  }
  async function inputFiles(messages, signal) {
    const attachments = [], files = [];
    for (const message of messages.filter(message => message.source?.kind === 'user')) {
      for (const part of message.content.filter(part => part.type === 'image' && part.attachment)) {
        const {ref, data} = await ctx.attachments.readImage(part.attachment, signal);
        const extension = {'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp'}[ref.mediaType];
        if (!extension || data.byteLength > 10 * 1024 * 1024) continue;
        const name = ref.name?.toLowerCase().endsWith('.'+extension) ? ref.name : (ref.name || '图片')+'.'+extension;
        attachments.push({attachment_id:ref.attachmentId,name,base64:Buffer.from(data).toString('base64')});
      }
      for (const part of message.content.filter(part => part.type === 'file')) {
        if (part.attachment.bytes > 10 * 1024 * 1024) throw new Error('DOCUMENT_PARSE_LIMIT');
        const chunks = []; let bytes = 0;
        for await (const chunk of ctx.attachments.readFileStream(part.attachment, signal)) {
          bytes += chunk.byteLength;
          if (bytes > 10 * 1024 * 1024) throw new Error('DOCUMENT_PARSE_LIMIT');
          chunks.push(chunk);
        }
        const file = Buffer.concat(chunks);
        if (file.length !== part.attachment.bytes || 'sha256:' + createHash('sha256').update(file).digest('hex') !== part.attachment.attachmentId)
          throw new Error('NATIVE_ATTACHMENT_MISMATCH');
        files.push({ref:part.attachment,bytes:file});
        if (/\.(pdf|docx?|txt|xlsx?|pptx?|csv|md|markdown|png|jpe?g|gif|webp|bmp|tiff?)$/i.test(part.attachment.name))
          attachments.push({attachment_id:part.attachment.attachmentId,name:part.attachment.name,base64:file.toString('base64')});
      }
    }
    return {attachments,files};
  }
  async function exposeFiles(agent, files, signal) {
    const cwd = await ctx.workingDirectory.ensure(agent, signal);
    for (const {ref,bytes} of files)
      await ctx.fs.exposeAttachment(ref,bytes,cwd,ctx.attachments.fileHostPath(ref));
  }
  const firstStepStarts=new WeakMap();
  if(timing.enabled) ctx.on('session/event',(session,event)=>{
    if(event.type==='turn/start') firstStepStarts.set(session,event);
    if(event.type==='step/start' && event.data.step===1) {
      const start=firstStepStarts.get(session);
      if(start?.data.turn===event.data.turn)
        timing.emit('pre_step.total',{session_id:session.id,turn:event.data.turn,step:1,
          started_at_ms:start.time,elapsed_ms:event.time-start.time});
      firstStepStarts.delete(session);
    }
    if(event.type==='turn/end') firstStepStarts.delete(session);
  });
  ctx.on('agent/pre-step', async (payload, next) => {
    if (isResearchChild(payload.agent.session)) {
      const child = delegation.requireChild(payload.agent.id);
      await business('gate', { ...child.cursor, kind: 'step' }, AbortSignal.any([payload.signal, child.signal]));
      return next();
    }
    const fields={session_id:payload.agent.id,turn:payload.turn,step:payload.step};
    const start=firstStepStarts.get(payload.agent.session);
    if(start?.data.turn===payload.turn)
      timing.emit('pre_step.before_plugin',{...fields,started_at_ms:start.time,elapsed_ms:Date.now()-start.time});
    try {
      const bound = await prepareBinding(payload.agent, payload.signal, payload);
      if (!bound || bound.dsh_turn !== payload.turn) throw new Error('TURN_BINDING_CONFLICT');
      await business('gate', { run_id: bound.id, epoch:bound.epoch, session_id: payload.agent.id, turn: payload.turn, kind: 'step' }, payload.signal);
      const decision = await timing.time('pre_step.native_decision',fields,next);
      return isAssistantSessionId(payload.agent.id) || isFolderSession(payload.agent.id)
        ? decision : await timing.time('pre_step.memory',fields,()=>memory.prepare(payload,decision,bound));
    } finally { preparedBindings.delete(payload.agent.id); }
  });
  // Workbench conversations share enterprise admission and metering. Spectrum
  // jobs use Java's separate authorization, queue and result/usage persistence.
  // Title requests can precede the first Run and use their own session-bound budget.
  const admittedRequests = new WeakSet();
  const checkpointRequests = new WeakSet();
  ctx.on('llm/stream', async function* (options, next) {
    if (admittedRequests.has(options)) {
      // This dispatch shares the original request's admission and metering.
      yield* next();
      return;
    }
    // An auxiliary checkpoint must summarize, never resume tool execution.
    // Some compatible routes otherwise return a tool call with no summary,
    // repeatedly charging the same history while leaving it uncompressed.
    if (options.purpose==='compaction' && !checkpointRequests.has(options)) {
      yield* checkedCheckpoint(options, request=>{
        checkpointRequests.add(request);
        return ctx.llm.stream(request);
      }, (attempt,finish)=>timing.emit('invalid_checkpoint',{session_id:options.sessionId,attempt,finish}));
      return;
    }
    const callId = randomUUID();
    const agent = ctx.agents.get(options.sessionId);
    const child = isResearchChildSessionId(options.sessionId) || isResearchChild(agent?.session)
      ? delegation.requireChild(options.sessionId) : undefined;
    const title = options.purpose === 'session-title';
    if (child && title) throw new Error('DELEGATED_TITLE_NOT_ALLOWED');
    const bound = child?.bound ?? runs.get(options.sessionId);
    if (!title && !bound) throw new Error('UNBOUND_ENTERPRISE_SESSION');
    const assistant = bound?.profile === 'assistant';
    if (title) await sessionProfile(options.sessionId, options.signal);
    const conversation = !options.purpose || options.purpose === 'conversation';
    const firstSearch = conversation && child && delegation.takeFirstSearch(options.sessionId,options.tools);
    if (firstSearch) {
      const calls=[{id:callId,name:'business_search',arguments:JSON.stringify(firstSearch)}];
      const primary=child.skills[0];
      if (primary && child.tools.includes('skill') && options.tools?.some(t=>t.name==='skill'))
        calls.push({id:randomUUID(),name:'skill',arguments:JSON.stringify({name:primary})});
      for(const [index,call] of calls.entries()){
        yield {type:'block-start',index,blockType:'tool-call'};
        yield {type:'tool-call-delta',index,id:call.id,name:call.name,argumentsDelta:call.arguments};
        yield {type:'block-end',index,block:{type:'tool-call',...call}};
      }
      yield {type:'finish',reason:{kind:'tool-calls'}};
      return;
    }
    let suggestion;
    const pending=conversation && !child && !assistant && pendingExpertQuestions.get(agent);
    if (pending && pending.id===bound.id && pending.turn===bound.dsh_turn) {
      pendingExpertQuestions.delete(agent);
      timing.emit('expert_selection',{run_id:bound.id,tool_available:options.tools?.some(t=>t.name==='collaborate_experts')});
      reading.delete(agent.session);
      suggestion=await delegation.plan(agent,options,bound,pending.text,focus=>{
        reading.set(agent.session,{run:bound.id,focus});
        appendPluginRecord(agent.session,focusEvent,{turn:bound.dsh_turn,focus});
      },fields=>timing.emit('expert_route',{run_id:bound.id,...fields}));
      options.signal?.throwIfAborted();
      // Only a complete pair of independent, catalog-scoped reads is executable.
      // Single-role recommendations stay advisory for the main assistant.
      const parallel=parallelReview(suggestion,pending.text);
      timing.emit('expert_plan',{run_id:bound.id,kind:suggestion?.kind??'direct',parallel:Boolean(parallel)});
      const {knowledgeQuery,recordQuery,countQuery,skill,intent,continuation}=reading.get(agent.session)?.focus||{};
      const methodVisible=intent==='design' && continuation && options.messages.some(message=>
        message.role==='tool' && !message.isError && message.content?.some(block=>
          block.type==='text' && block.text?.startsWith('<skill_content name="research-design">')));
      if(methodVisible && suggestion?.kind==='consult')suggestion=undefined;
      const consult=suggestion?.kind==='consult' && pending.text.length<=600 && options.tools?.some(t=>t.name===collaborationTool)
        ? {mode:'consult',tasks:[{expert_id:suggestion.expert_id,task:pending.text}]} : undefined;
      const loadSkill=skill && !methodVisible && options.tools?.some(t=>t.name==='skill') && bound.pack_ids?.includes('files');
      const count=countQuery && options.tools?.some(t=>t.name==='business_query') && bound.tools?.some(t=>t.name==='business_query');
      const onlySkill=loadSkill && (intent==='design'||intent==='papers') && !consult;
      const name=parallel||consult?collaborationTool:onlySkill?'skill':count?'business_query':recordQuery?'business_search':'knowledge_search';
      if(parallel || consult || onlySkill || ((knowledgeQuery || recordQuery) && options.tools?.some(t=>t.name===name)
          && bound.tools?.some(t=>t.name===name))){
        const args=JSON.stringify(parallel || consult || (onlySkill && {name:skill}) || (count && countQuery) || recordQuery || {query:knowledgeQuery});
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'tool-call-delta',index:0,id:callId,name,argumentsDelta:args};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:callId,name,arguments:args}};
        if(loadSkill && !parallel && !onlySkill){
          const id=randomUUID(),argumentsDelta=JSON.stringify({name:skill});
          yield {type:'block-start',index:1,blockType:'tool-call'};
          yield {type:'tool-call-delta',index:1,id,name:'skill',argumentsDelta};
          yield {type:'block-end',index:1,block:{type:'tool-call',id,name:'skill',arguments:argumentsDelta}};
        }
        yield {type:'finish',reason:{kind:'tool-calls'}};
        return;
      }
      if(suggestion?.kind==='parallel')suggestion=undefined;
    }
    let progress;
    if(conversation && agent && !child && bound?.profile==='agent' && !bound.automation
        && !bound.research_requirements?.require_report && !bound.dsh_file_work && !isFolderSession(agent.id)) {
      const prior=reading.get(agent.session);
      const focus=prior?.run===bound.id ? prior.focus : undefined;
      const events=agent.session.snapshotEvents();
      const locate=focusedLookup(events,bound.dsh_turn,focus);
      if(locate && options.tools?.some(t=>t.name==='knowledge_search') && bound.tools?.some(t=>t.name==='knowledge_search')){
        const name='knowledge_search',args=JSON.stringify(locate);
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'tool-call-delta',index:0,id:callId,name,argumentsDelta:args};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:callId,name,arguments:args}};
        yield {type:'finish',reason:{kind:'tool-calls'}};
        return;
      }
      const state=turnEvidence(events,bound.dsh_turn,focus,bound.citation_links);
      progress={run:bound.id,focus:state.focus,state};
      reading.set(agent.session,progress);
    }
    if (assistant && conversation) {
      if (!bound.assistant_route) throw new Error('ASSISTANT_ROUTE_REQUIRED');
      if (bound.assistant_route.route !== 'answer') {
        yield {type:'block-start',index:0,blockType:'text'};
        yield {type:'block-end',index:0,block:{type:'text',text:bound.assistant_route.message}};
        yield {type:'finish',reason:{kind:'stop'}};
        return;
      }
      const lookup = takeAssistantLookup(bound, options);
      if (lookup) {
        options.signal?.throwIfAborted();
        const name = lookup.name, args = JSON.stringify(lookup.args);
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'tool-call-delta',index:0,id:callId,name,argumentsDelta:args};
        yield {type:'block-end',index:0,block:{type:'tool-call',id:callId,name,arguments:args}};
        yield {type:'finish',reason:{kind:'tool-calls'}};
        return;
      }
    }
    const request = { session_id: child?.cursor.session_id ?? options.sessionId, call_id: callId,
      ...(!title ? { run_id: bound.id, epoch:bound.epoch, turn: bound.dsh_turn, kind: 'model' } : {}),
      purpose: child ? 'subagent' : options.purpose || 'conversation', provider: options.provider, model: options.model };
    const signal = child ? AbortSignal.any([options.signal, child.signal].filter(Boolean)) : options.signal;
    const admitted = await business(title ? 'auxiliary-admit' : 'gate', request, signal);
    let finalAnswer;
    const finish=admitted.finalize_answer || progress?.state.exhausted;
    const today=progress && localDate();
    const missed=progress && missedLookupMessages(progress.state,options.messages,today);
    const note=progress && evidenceReminder(progress.state,progress.focus,bound.citation_links,finish,today);
    const cachePrefix=Boolean(progress && options.provider==='qwen-anthropic');
    const comparisons=progress && visibleComparisons(options.messages);
    const comparisonNote=comparisons?.length
      ? '已读记录的同一行算术结果。相关时沿用下列计算，更正前文误算。只说明数据能支持的结论。异常现象、原因记录和责任认定分别说明，不推测责任方。\n'+comparisons.join('\n')
      : '';
    let lookupAnswer = conversation && bound?.profile === 'agent' && !child && !bound.automation
      && !bound.research_requirements?.require_report && !finish && prepareLookupAnswer(options, bound.citation_links,note,cachePrefix);
    if (finish || lookupAnswer?.native || (!lookupAnswer && (note || suggestion))) {
      const messages=[...options.messages];
      let guidance='';
      if (finish || suggestion) {
        const instruction={type:'text',text:finish
          ? '本轮已进入最终作答。逐项回答原问题，依据已读原文给出结论和引用，说明具体条件、尚未核实的数据和判断边界。不要反问是否继续。'
          : '协作建议可根据完整对话调整。'+(suggestion.kind==='consult' ? '可用 consult 参考专业规则。' : '需要业务判断时主动调用 collaborate_experts 委派核查，可按领域分工。')
            +'候选专家 '+JSON.stringify(suggestion.expert_id)+'，选择适合该任务的人，无需询问用户选谁。追溯技术说法的出处时优先查资料原文。'};
        if(cachePrefix && !finish)guidance=instruction.text;
        else if(messages[0]?.role==='system')messages[0]={...messages[0],content:[...messages[0].content,instruction]};
        else messages.unshift({role:'system',content:[instruction]});
      }
      const history=cachePrefix && !finish
        ? progressMessages(agent.session,bound.id,bound.dsh_turn,messages,
          [guidance,note,lookupAnswer?.instruction,comparisonNote].filter(Boolean).join('\n'),true)
        : note ? [...messages,{role:'user',content:[{type:'text',text:note}]}] : messages;
      if(lookupAnswer?.native && !cachePrefix)history.push({role:'user',content:[{type:'text',text:lookupAnswer.instruction}]});
      finalAnswer = {...options, messages:missed||history, ...(finish?{tools:[],toolHistory:undefined}:{})};
    }
    const guardMemory = !child && !title && !isAssistantSessionId(options.sessionId) && !isFolderSession(options.sessionId);
    let rewrittenRequest = finalAnswer || lookupAnswer?.request || (conversation && child && reviewFirstPage(child,options));
    if(!missed && (cachePrefix || progress?.state.documents.length)) {
      const base=rewrittenRequest || options;
      const messages=[...base.messages];
      const method={type:'text',text:'针对原文核实问题，逐项区分观察现象、定量测量与应用判断。未测不等于零。没有对应数据或经确认的模型时，缺测点保持未知，不作插值或估算范围。用途、等待时间和允许载荷需要对应工况与判据，不能从单个恢复比例、演示或另一配方推出。若缺直接依据，明确答复无法据此判断，给出需要核实的条件即可。'};
      if(messages[0]?.role==='system')messages[0]={...messages[0],content:[...messages[0].content,method]};
      else messages.unshift({role:'system',content:[method]});
      rewrittenRequest={...base,messages};
    }
    if (comparisonNote && (!cachePrefix || finish || !finalAnswer)) {
      const base=rewrittenRequest || options;
      const messages=[...base.messages];
      const fact={type:'text',text:comparisonNote};
      if(cachePrefix) messages.push({role:'user',content:[fact]});
      else if(messages[0]?.role==='system')messages[0]={...messages[0],content:[...messages[0].content,fact]};
      else messages.unshift({role:'system',content:[fact]});
      rewrittenRequest={...base,messages};
    }
    if ((cachePrefix || (child && conversation && options.provider==='qwen-anthropic'))
        && !finish && (!lookupAnswer || lookupAnswer.native)) {
      const base=rewrittenRequest || options;
      const tools=orderedTools(agent.session,bound.id,bound.dsh_turn,expertTools(child,base.tools));
      if(tools!==base.tools)rewrittenRequest={...base,tools};
    }
    const modelOptions = rewrittenRequest || options;
    if (guardMemory) await memory.guardRequest(options);
    const assembler = new BlockAssembler();
    let contextTokens;
    if(timing.enabled) {
      try {
        const session=ctx.agents.get(options.sessionId)?.session;
        if(session)contextTokens=ctx.tokenMeter.measure(session).totalTokens;
        if(session && conversation && options.provider==='qwen-anthropic')
          timing.emit('prefix',{session_id:options.sessionId,turn:bound?.dsh_turn,...prefixDiagnostic(session,modelOptions)});
      } catch {} // Diagnostics must not change admission or model execution.
    }
    const modelStarted=performance.now(), modelStartedAt=Date.now();
    let firstChunkMs;
    let completed = false;
    try {
      const scopeAttachments = stream => agent ? ctx.fs.scopedAttachments(ctx.workingDirectory.get(agent.session), stream) : stream;
      if (rewrittenRequest) admittedRequests.add(rewrittenRequest);
      const downstream = recoverDeepSeekThinking(modelOptions,
        scopeAttachments(rewrittenRequest ? ctx.llm.stream(modelOptions) : next()), async function* (retry) {
        const retryRequest = { ...retry, signal };
        signal?.throwIfAborted();
        if (guardMemory) await memory.guardRequest(retryRequest);
        signal?.throwIfAborted();
        admittedRequests.add(retryRequest);
        // Native prepared calls are single-use and fix their reasoning effort at preparation.
        yield* scopeAttachments(ctx.llm.stream(retryRequest));
      });
      const answerStream = lookupAnswer && !lookupAnswer.direct ? lookupAnswerStream(downstream,bound.citation_links,randomUUID,
        fields => timing.emit('lookup_answer_validation',{run_id:bound.id,...fields}),lookupAnswer.excerpt,lookupAnswer.receipts,
        lookupAnswer.allowed,lookupAnswer.recoverSummary) : downstream;
      const stream = assistant || child || ['report-review', 'evidence-score', 'compaction', 'expert-routing', assistantRoutingPurpose].includes(options.purpose) || title
        ? (child ? nativeArgumentsStream(downstream) : downstream)
        : nativeArgumentsStream(citationStream(researchWordingStream(answerStream), bound.citation_links || {}),progress?.state.images);
      for await (const chunk of stream) {
        firstChunkMs ??= performance.now()-modelStarted;
        assembler.push(chunk); yield chunk;
      }
      completed = true;
    } finally {
      timing.emit('model_request',{run_id:bound?.id,session_id:options.sessionId,call_id:callId,
        purpose:request.purpose,started_at_ms:modelStartedAt,elapsed_ms:performance.now()-modelStarted,
        first_chunk_ms:firstChunkMs,context_tokens:contextTokens,lookup_answer:Boolean(lookupAnswer),usage:assembler.usage,completed});
      // Cancellation may abort the inference signal; persist already observed
      // usage independently and let a metering outage leave the request pending.
      try { await business(title ? 'auxiliary-result' : 'model-result', {
        ...request, usage: assembler.usage, completed,
      }); } catch (error) { ctx.logger.warn('Model usage projection pending: %s', error.message); }
    }
  });
  ctx.on('session/event', (session, event) => {
    if (isResearchChild(session)) return;
    if (event.type === 'turn/start') {
      projection.flush(session.id);streams.flush(session.id);
      outputLimited.delete(session.id);
      currentTurns.set(session.id, event.data.turn);
      if (runs.get(session.id)?.dsh_turn !== event.data.turn) {
        pendingEvents.set(session.id, []);
        runs.delete(session.id);
        preparedBindings.delete(session.id);
        claimedInputs.delete(session.id);
      }
    }
    if (pendingEvents.has(session.id)) {pendingEvents.get(session.id).push(event);return;}
    projection.push(session.id,event);
  });
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const bound = runs.get(agent.id);
    if (!bound) return;
    if (frame.type === 'chunk' && frame.chunk.type === 'finish' && frame.chunk.reason?.kind === 'max-tokens') outputLimited.add(agent.id);
    streams.push(agent.id,bound,frame);
  });
  ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
    if (isResearchChild(agent.session)) return;
    await drainProjection(agent.id);
    const bound = runs.get(agent.id);
    if (bound) {
      const input = { run_id: bound.id, session_id: agent.id, turn,
        epoch:bound.epoch,
        ...(outputLimited.has(agent.id) ? {stop_reason:'max-tokens'} : {}) };
      // Keep the native truncation/continue flow. A cut-off response is not a
      // completed business result and must not trigger a different task.
      if (outputLimited.has(agent.id)) {
        await business('complete', input, signal);
        if(conversionId(agent.id)) await reportConversion(business,agent.id,'FAILED',{reason:'模型输出达到上限，本轮未交付转换结果。'})
          .catch(error => ctx.logger.warn('Conversion failure projection pending: %s',conversionError(error)));
        return;
      }
      const checked = await business('complete', {...input, check_only:true}, signal);
      if(checked.status==='FAILED' && checked.coverage && !checked.coverage.complete) {
        const source=briefingCoverageContinuation(checked.coverage,agent.session.snapshotEvents(),turn,bound.id);
        if(source) {
          agent.steer(createUserMessage({source,content:[{type:'text',text:
            '本期业务读取尚未完整。连续调用business_read_many({})由服务端选取下一批未读固定记录及分页，无须复制ID。目录不能补齐正文。RELATED_ACTIVITY等剩余目录按pending_index_requests读取。逐项拒绝不能原样重试；按具体错误修正或说明阻断。补齐后再整理完整正文，不补造结果。'+JSON.stringify({...checked.coverage,
              missing:checked.coverage.missing.slice(0,8),missing_count:checked.coverage.missing.length})}]}));
          return;
        }
      }
      const correctionSource = 'enterprise-citation-correction';
      if (checked.status === 'FAILED' && checked.completion?.gaps?.[0] === 'CITATION_INVALID'
          && ['agent', 'assistant'].includes(profileOf(agent))) {
        const {repair} = await business('output-repair', input, signal);
        bound.output_repair = repair;
        if (repair.model_calls < repair.max_model_calls) {
          const alreadyQueued = agent.session.snapshotEvents().some(event => event.type === 'user/message'
            && event.data.source?.kind === correctionSource && event.data.source.turn === turn
            && event.data.source.run_id === bound.id && event.data.source.model_calls === repair.model_calls);
          if (!alreadyQueued) agent.steer(createUserMessage({source:{kind:correctionSource,turn,
            run_id:bound.id,model_calls:repair.model_calls},content:[{type:'text',text:repairInstruction(repair)
              + (bound.profile === 'assistant'
                ? '\n保留原任务的分流。若回答的是未找到相关知识库资料，仅输出 [[KNOWLEDGE_NO_MATCH]]。保留适用的手册编号和已有合法引用。'
                : '')}]}));
          return;
        }
      }
      const result = await business('complete', input, signal);
      bound.status = result.status;
      if(conversionId(agent.id) && ['FAILED','SUCCEEDED'].includes(result.status)) {
        const reason = result.status==='FAILED' ? conversionError(deliveryError(result)) : '专家已结束处理，但未提交可核对的转换结果。';
        await reportConversion(business,agent.id,'FAILED',{reason}).catch(error =>
          ctx.logger.warn('Conversion completion projection pending: %s',conversionError(error)));
      }
      if (result.status === 'FAILED') throw deliveryError(result);
      if (result.status === 'SUCCEEDED' && !isAssistantSessionId(agent.id) && !isFolderSession(agent.id)) await memory.capture(agent,bound);
    }
  });
  ctx.on('agent/error', ({ agent, error }) => {
    if (isResearchChild(agent.session)) return;
    projection.flush(agent.id);streams.flush(agent.id);
    const bound = runs.get(agent.id);
    if(conversionId(agent.id) && bound?.status === 'RUNNING') {
      enqueue(agent.id, () => reportConversion(business,agent.id,'FAILED',{reason:conversionError(error)}));
    }
    // An activation error for a later Inbox delivery cannot fail an earlier
    // terminal Run. Admission owns failures before the new binding exists.
    if (bound?.status === 'RUNNING') enqueue(agent.id, () => business('failure', { run_id: bound.id, session_id: agent.id,
      epoch:bound.epoch,diagnostic:{code:error?.code,phase:'native-turn',message:error?.message},
      cancelled: cancelled.has(agent.id), error_code: error?.code }));
  });

  async function readBody(req, limit = 20 * 1024 * 1024) {
    let size = 0; const chunks = [];
    for await (const chunk of req) { size += chunk.length; if (size > limit) throw new Error('PAYLOAD_TOO_LARGE'); chunks.push(chunk); }
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
  }
  // Public static code only; source structures stay in the browser URL fragment.
  ctx.effect(() => ctx.webServer.register({kind:'prefix',path:'/font-assets',handler:serveFontAsset}));
  ctx.effect(() => ctx.webServer.register({kind:'prefix',path:'/chemistry-assets',async handler(req,res){
    const file = new URL(req.url,'http://local').pathname.split('/').pop();
    const types = {'viewer.html':'text/html; charset=utf-8','viewer.js':'text/javascript','worker.js':'text/javascript','input.js':'text/javascript','limits.json':'application/json','viewer.css':'text/css','RDKit_minimal.js':'text/javascript','RDKit_minimal.wasm':'application/wasm','LICENSE':'text/plain'};
    if (!Object.hasOwn(types,file)) {res.writeHead(404);res.end();return;}
    try {const data=await readChemistryAsset(new URL('../lib/chemistry/'+file,import.meta.url));
      res.writeHead(200,{'content-type':types[file],'x-content-type-options':'nosniff','cache-control':'no-cache'});res.end(data);
    } catch {res.writeHead(503);res.end('Chemistry assets unavailable');}
  }}));
  let translationOffice;
  ctx.inject(['officeToPdf'], scope => {
    translationOffice = scope.officeToPdf;
    scope.effect(() => () => { translationOffice = undefined; });
  });
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/enterprise', async handler(req, res) {
    const provided = Buffer.from(req.headers.authorization || '');
    const expected = Buffer.from('Bearer ' + internalKey);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) { res.writeHead(401); res.end(); return; }
    const action = new URL(req.url, 'http://local').pathname.slice('/enterprise/'.length);
    if (action.startsWith('translation-preview/')) {
      await serveTranslationPreview(req, res, translationOffice, process.env.JSD_DSH_JAVA_URL);
      return;
    }
    try {
      const body = await readBody(req);
      if (body.ticket) interactiveIdentity = {...(interactiveIdentity || identity), ticket:body.ticket};
      let value;
      const signal = new AbortController().signal;
      if (action === 'identity') {
        if(body.identity)interactiveIdentity=body.identity;
        value = { accepted: true };
      } else if (action === 'host-ready' || action === 'prewarm-ready') {
        await ready;
        if (action === 'prewarm-ready' && typeof ctx.schedule.resumeDispatch !== 'function')
          throw new Error('UNSUPPORTED_PREWARM_SCHEDULER');
        value = { accepted: true };
      } else if (action === 'activate-prewarm') {
        const current = body.identity;
        if (!current || !sameOwner(current, identity)) throw new Error('PREWARM_IDENTITY_MISMATCH');
        await ready;
        if (body.background) {
          if (!current.automation_grant_id || current.scope === 'folder-conversion') throw new Error('PREWARM_IDENTITY_MISMATCH');
          interactiveIdentity = undefined;
          backgroundIdentity = current;
        } else interactiveIdentity = current;
        ctx.schedule.resumeDispatch();
        value = { accepted: true };
      } else if (action === 'folder-sync') {
        value=await folders.sync(body.batch_id);
      } else if (action === 'background-identity') {
        backgroundIdentity=body.identity;
        value=await asBackground(()=>briefings.sync());
      } else if (action === 'background-revoke') {
        backgroundIdentity=undefined;
        for(const [sessionId,auth] of sessionAuthorities) if(auth.background) {
          const agent=ctx.agents.get(sessionId);if(agent)agent.cancel({kind:'user'});
        }
        value={accepted:true};
      } else if (action === 'automations-install') {
        value=await authorizationContext.run({background:false},()=>briefings.sync({install:true}));
      } else if (action === 'automations-sync') {
        value=await asBackground(()=>briefings.sync());
      }
      else if (action === 'models') {
        const selected = ctx.agentDefaultModel.currentSelection();
        try {
          await ctx.llm.prepareCall(selected, signal);
          value = { available: true, ...selected };
        } catch {
          value = { available: false, ...selected };
        }
      }
      else if (action === 'memory-history') {
        value = await memory.history(body);
      }
      else if (action === 'create') {
        const profile = body.profile || 'agent';
        if (isAssistantSessionId(body.session_id) !== (profile === 'assistant')) throw new Error('SESSION_PROFILE_CHANGED');
        const location = body.workspace_id ? { workspaceId: body.workspace_id } : { cwd: executionRoot };
        const directory = body.workspace_id ? ctx.workspaceRegistry.get(body.workspace_id)?.path : executionRoot;
        await executionDirectory(executionRoot, directory);
        value = await ctx.sessionController.create({ ...location,
          agentPreset: presetForProfile(profile === 'assistant' ? 'agent' : profile), sessionId: body.session_id });
        await business('bind', { run_id: body.run_id, session_id: value.sessionId, profile });
      } else {
        const sessionId = body.session_id;
        if (!sessionId) throw new Error('SESSION_REQUIRED');
        const profile = await sessionProfile(sessionId, signal);
        if (body.profile && body.profile !== profile) throw new Error('SESSION_PROFILE_CHANGED');
        await business('ownership', { session_id: sessionId, profile,
          ...(action==='authorize' && body.purpose==='file-export' ? {purpose:'file-export'} : {}) });
        if (action === 'wake') {
          const resolved = await ctx.sessionController.resolveAgent(sessionId);
          if ('error' in resolved) throw new Error(resolved.error.code || 'SESSION_RESUME_FAILED');
          const agent=resolved.agent;
          const pending=Boolean(agent.inbox.nextStep.length || agent.inbox.nextTurn.length);
          if (pending && agent.status !== 'running') {
            if (typeof agent.wakePending !== 'function') throw new Error('ADMISSION_WAKE_UNAVAILABLE');
            agent.wakePending();
          }
          value = {accepted:true,pending,running:agent.status==='running'};
        } else if (action === 'prompt' || action === 'resume') {
          value = await ctx.sessionController.prompt({ sessionId, requestId: body.request_id || randomUUID(),
            mode: body.mode === 'steer' ? 'steer' : 'queue', content: [{ type: 'text', text: body.text || '继续' }],
            clientTimeZone: 'Asia/Shanghai' }, signal);
        } else if (action === 'review') {
          const purpose = body.purpose || 'report-review';
          if (!['report-review', 'evidence-score'].includes(purpose)) throw new Error('ANALYSIS_PURPOSE_DENIED');
          const bound = runs.get(sessionId);
          if (!bound || bound.id !== body.run_id) throw new Error('RUN_BINDING_CONFLICT');
          const agent = ctx.agents.get(sessionId);
          const route = agent?.model.current();
          if (!route) throw new Error('MODEL_SELECTION_REQUIRED');
          const call = await ctx.llm.prepareCall({ ...route, maxTokens: 8192 }, signal);
          const assembler = new BlockAssembler();
          const messages = body.messages.map(message => {
            const input = { content: [{ type: 'text', text: message.content }], source: { kind: 'enterprise-report-review' } };
            if (message.role === 'user') return createUserMessage(input);
            if (message.role === 'assistant') return createAssistantMessage({ ...input,
              source: { provider: call.config.provider, model: call.config.model } });
            throw new Error('REVIEW_MESSAGE_ROLE_INVALID');
          });
          for await (const chunk of call.stream({ ...call.config, system: body.system,
            messages, sessionId, purpose, signal })) assembler.push(chunk);
          if (assembler.finish?.kind !== 'stop') throw new Error('REVIEW_INCOMPLETE');
          value = { content: assembler.blocks().filter(block => block.type === 'text').map(block => block.text).join(''),
            model: call.config.model, provider: call.config.provider };
        } else if (action === 'cancel') {
          if(body.cancel_waiting && body.input_signature) {
            const found=await ctx.sessionController.resolveAgent(sessionId);
            if(!('error' in found) && inputSignature(previewTurnInput(found.agent))===body.input_signature) {
              found.agent.inbox.splice('next-step',0,found.agent.inbox.nextStep.length,[]);
              found.agent.inbox.splice('next-turn',0,1,[]);
            }
          }
          cancelled.add(sessionId); value = await ctx.sessionController.cancel({ sessionId });
        } else if (action === 'queue') {
          const kind = {delete:'remove',promote:'steer'}[body.action?.kind] || body.action?.kind;
          if (!['edit','remove','steer'].includes(kind)) throw new Error('NATIVE_QUEUE_ACTION_REQUIRED');
          const action = kind === 'edit' ? {kind,content:[{type:'text',text:body.action.text}]} : {kind};
          value = await ctx.sessionController.updateQueue({sessionId,itemId:body.item_id,action});
        } else if (action === 'authorize') {
          value = {allowed:true};
        } else if (action === 'state') {
          await reconcileRunSession(sessionId);
          value = await ctx.sessionController.state({ sessionId }, signal);
        }
        else throw new Error('UNKNOWN_COMMAND');
      }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value));
    } catch (error) {
      if (action === 'state' && error.code === 'SESSION_NOT_FOUND') {
        res.writeHead(200, {'content-type':'application/json'});
        res.end(JSON.stringify({running:false,pending:false,missing:true}));
        return;
      }
      process.stderr.write('Enterprise command refused: ' + error.message + '\n');
      res.writeHead(action==='authorize' && [401,403,404].includes(error.status) ? error.status : 409);
      res.end(JSON.stringify({ error: 'COMMAND_REFUSED' }));
    }
  } }));

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/business', async handler(req, res) {
    const denied = ctx.connection.requestRejection({ method: req.method, headers: req.headers });
    if (denied) { res.writeHead(denied); res.end(); return; }
    const action = new URL(req.url, 'http://local').pathname.slice('/business/'.length);
    if (!['context','resource','citation-original','inbox','expert-usage','run-state','run-diagnostics','run-translations','run-cancel','run-retry','memory','briefing-open','experts','conversion-start'].includes(action)) {res.writeHead(404);res.end();return;}
    try {
      const body = await readBody(req);
      let value;
      if (action === 'conversion-start') {
        value = await startConversions(body);
      } else if (action === 'experts') {
        value = await expertActions(body);
      } else if (action === 'memory') {
        // Browser callers cannot impersonate trusted lifecycle capture/validation.
        if (!['initialize','settings','set-settings','list','search','remember','correct','forget','status','source',
          'session-settings','set-session'].includes(body.action)) throw new Error('MEMORY_ACTION_DENIED');
        value = await business('memory',body);
      } else if (action.startsWith('run-')) {
        if (action === 'run-cancel' || action === 'run-retry') {
          const state = await business('run-state',body);
          if (!state.run) throw new Error('RUN_NOT_FOUND');
          value = await business(action, {...body,run_id:state.run.run_id});
        } else value = await business(action,body);
      } else if (action === 'inbox' || action === 'expert-usage') {
        if(isResearchChildSessionId(body.session_id)) throw new Error('INTERNAL_SESSION');
        const profile = await sessionProfile(body.session_id, new AbortController().signal);
        await business('ownership', {session_id:body.session_id,profile});
        // Restore the native durable Inbox without starting a model turn.
        const found = await ctx.sessionController.resolveAgent(body.session_id);
        if ('error' in found) throw found.error;
        if (action==='expert-usage') {
          const signal=AbortSignal.timeout(15000);
          value=await expertUsage(found.agent.session.snapshotEvents(),
            sessionId=>ctx.sessionController.projections({sessionId},signal),
            stream=>lastAssistantStreamChunk(stream,'usage')?.usage);
        } else value = updateNativeInbox(found.agent,body);
      } else value = await business(action, body);
      res.writeHead(200, {'content-type':'application/json','cache-control':'no-store'});
      res.end(JSON.stringify(value));
    } catch(error) {
      res.writeHead(action==='memory' ? error.status || 409 : 409, {'content-type':'application/json'});
      res.end(JSON.stringify({error:error.code || 'BUSINESS_ACCESS_REFUSED',
        ...(action==='conversion-start' ? {message:conversionError(error)} : {})}));
    }
  }}));
  if(identity.scope==='folder-conversion' && !interactiveIdentity) { /* Folder leases do not install research automations. */ }
  else if(backgroundIdentity) await bootStage('briefing_sync_ms', () => asBackground(()=>briefings.sync()));
  else {
    briefings.plan = await readBriefingState();
    await briefings.reconcileWorkspace();
  }
  initialized();
  if (cpu) process.stderr.write(JSON.stringify({ event:'workbench_plugin_boot',
    before_apply_ms:Math.round(appliedAt), before_apply_cpu_ms:Math.round((cpu.user + cpu.system) / 1000),
    enterprise_ms:Math.round(performance.now() - appliedAt), ...stages }) + '\n');
}
