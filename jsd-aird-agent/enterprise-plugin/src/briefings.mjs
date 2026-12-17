import { createUserMessage } from '../../../vendor/deepseek-harness/packages/llm/llm/lib/index.js';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { installingBriefing } from './session-lifecycle.mjs';

/** Continue only while durable coverage advances; refusals cannot spin a loop. */
export function briefingCoverageContinuation(coverage, events, turn, runId) {
  if (coverage.complete) return;
  const signature=createHash('sha256').update(JSON.stringify(coverage.missing)).digest('hex');
  if (events.some(event=>event.type==='user/message'
      && event.data.source?.kind==='enterprise-briefing-coverage'
      && event.data.source.turn===turn && event.data.source.run_id===runId
      && event.data.source.coverage_signature===signature)) return;
  return {kind:'enterprise-briefing-coverage',turn,run_id:runId,coverage_signature:signature};
}

/** Controller pages contain projection records; replay only their native events. */
export async function pendingSessionEvents(controller, sessionId, afterSeq, signal) {
  const events = [];
  let beforeSeq;
  do {
    const page = await controller.events({address:{kind:'session',sessionId},
      ...(beforeSeq === undefined ? {} : {beforeSeq}),maxMessages:100},signal);
    const batch = page.records.map(record => record.event);
    if (batch.some(event => !Number.isSafeInteger(event?.seq) || event.seq < 0))
      throw new Error('SESSION_EVENT_CURSOR_INVALID');
    events.push(...batch.filter(event => event.seq > afterSeq));
    if (!page.hasMore || !batch.length || batch.some(event => event.seq <= afterSeq)) break;
    const cursor = Math.min(...batch.map(event => event.seq));
    if (beforeSeq !== undefined && cursor >= beforeSeq) throw new Error('SESSION_EVENT_CURSOR_STALLED');
    beforeSeq = cursor;
  } while (true);
  return events.sort((a,b)=>a.seq-b.seq);
}

/** Default enterprise tasks use the native scheduler, native Inbox and stable Sessions. */
export const briefingDefaults = Object.freeze([
  {id:'project-morning', title:'项目晨报', time:'09:00:00', weekdays:[1,2,3,4,5], prompt:
    '请整理项目晨报。先用 get_research_briefing_context 获取 project-morning 的当前研发索引，读完各分区及分页，再用 business_read 读取固定记录。根据真实状态和计划日期列出在研项目、逾期及今日到期任务、阻塞阶段、资料缺口和优先行动。区分事实、判断与建议，给出可打开的项目、阶段和任务入口。没有记录时如实说明。只在本会话保留完整正文，不创建草稿、正式报告或文件。'},
  {id:'research-weekly', title:'研发周报', time:'16:00:00', weekdays:[5], prompt:
    '请整理研发周报。先用 get_research_briefing_context 获取 research-weekly 的本周活动索引，读完各分区及分页，再用 business_read 读取固定记录；实验优先用 section=record 一次完整读取，仅记录过大时按返回的非空分区和 next_offset 分页。以服务端确定的周一零点至当前时刻为窗口，梳理项目、阶段、任务与实验的实际进展、成果、风险和下周安排。区分本周更新与当前状态；没有前态依据时不推断具体变化。沿真实关联联动分析，注明不同单位、方法和条件的可比边界，给出记录及版本入口。只在本会话保留完整正文，不创建草稿、正式报告或文件。'},
  {id:'experiment-review', title:'实验复盘', time:'17:30:00', weekdays:[1,2,3,4,5], prompt:
    '请完成本期实验复盘。先用 get_research_briefing_context 获取 experiment-review 的活动索引，读完全部分页；以服务端确定的时间窗口为准，包含独立实验。用 business_read 的 section=record 一次读取每条实验的固定版本背景、方案、样品、配方、工艺、条件及结果；仅记录过大时按返回的非空分区和 next_offset 分页。必要时沿明确的实验与版本关联回读历史依据。比较配方、工艺、方法、条件和结果，区分历史依据、本次实测、缺失、未测与零值，不把不同单位或不同条件直接比较。给出有依据的结论、局限和下一步建议，附真实版本入口；覆盖不完整时明确说明，不声称完成。只在本会话保留完整正文，不创建草稿、正式报告或文件。'},
].map(task=>Object.freeze({...task,prompt:task.prompt+' 使用 get_experiment_loop 读取项目相关的建模、推荐与实验轮次，沿 activities 的 kind 和 runId 调用 get_compute_result 读取模型与预测成果，按正式实验版本说明实际执行差异、预测偏差、优化进展和下一步；需解释配方时沿 RAW_MATERIAL 与 RAW_MATERIAL_SOURCE 读取牌号、组成、物性及来源位置，结合已读取文献说明条件和边界。后台仅可读取，正文保留在本对话。正文直接呈现业务事实、判断与建议，用记录名称和版本链接提供入口。正文采用实测、测定、评估、研发参考等业务用词；标准模板原名与原始证据保持完整。'})));

export function reconcileBriefings(plan, catalog) {
  return Object.values(plan.tasks).map(saved => {
    const matches = saved.native_id ? catalog.filter(task=>task.id===saved.native_id)
      : catalog.filter(task=>task.target?.kind==='session' && task.target.sessionId===saved.session_id);
    if(matches.length>1) throw new Error('BUILTIN_TASK_RECONCILIATION_REQUIRED');
    const native=matches[0];
    return {...saved, native_id:native?.id || saved.native_id,
      status:native ? (native.target?.kind==='session' && native.target.sessionId===saved.session_id ? native.status : 'target_changed')
        : saved.native_id ? 'deleted' : saved.status, native};
  });
}

/** Prepare synthetic input at the native pre-step boundary, never in a log observer. */
export function installBriefingPeriods(ctx, {binding}) {
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision=await next();
    return binding(payload.agent)?.automation ? beginBriefingPeriod(payload,decision) : decision;
  });
}

/** Archive completed periods in the native log without carrying their stale evidence forward. */
export function beginBriefingPeriod({agent, turn, signal}, decision) {
  if(decision.kind!=='enter')return decision;
  signal?.throwIfAborted();
  const session=agent.session;
  const start=session.snapshotEvents().find(event=>event.type==='turn/start' && event.data.turn===turn)?.seq;
  if(start===undefined)return decision;
  if(session.snapshotEvents().some(event=>{
    const message=event.type==='user/message'?event.data:event.data.message;
    return message?.source?.kind==='enterprise-briefing-period' && message.source.turn===turn;
  }))return decision;
  const nodes=[...session.surface.nodes];
  const first=nodes.findIndex(seq=>seq<start && session.eventAt(seq)?.type!=='system/message');
  let end=first;
  while(end+1<nodes.length && nodes[end+1]<start)end++;
  const previous=first<0?[]:nodes.slice(first,end+1);
  // Surface replacement is a native, durable context operation. It leaves all
  // original messages and tool receipts readable in the conversation timeline.
  // A coding-task checkpoint would incorrectly frame an earlier period's facts
  // and errors as unfinished work for this newly scheduled business period.
  const message=createUserMessage({
    source:{kind:'enterprise-briefing-period',turn},content:[{type:'text',text:
      '本期是独立的研发简报周期。前期正文和过程仍保留在会话历史中；本期从服务端活动索引重新读取固定记录。历史工具结果不代表本期读取，记录更新时间不代表已知前后变化。需要比较历史时，沿真实版本关联重新读取。日报使用上次成功报告截止至本次截止，首次回看24小时；周报使用上海时区本周范围，以服务端window为准。先取得get_research_briefing_context，再连续调用business_read_many({})，由服务端按冻结索引选择每批未读固定记录及分页，直到没有剩余正文。不要手抄ID、挑读几条后跳过其余记录。按每批briefing_progress的剩余数量继续，批间不写长篇汇总或表格；正文全部送达后再一次整理报告。成功送达的正文同时覆盖该条索引；RELATED_ACTIVITY目录仍沿pending_index_requests读完。目录不能代替正文。资料变化按报告需要展开关联正文和附件，不要求逐个附件全部读取。files仅是原文件目录，include_file下载原件后用read读取business_file.reading_path，图片用read_image实际阅读；文本投影不包含内嵌图片和版式。正文、原件及下载目录不能相互替代。后台只可阅读任务目录中的文件，不得执行脚本、编辑或交付。'+
      ' 正文开头使用“## 本期重点”，用60至120字概括有依据的重点或结论；随后用“## 建议行动”列出最多三项建议，每项在同一行附对应业务来源引用，再展开完整正文。摘要与建议只能依据本期已读资料，没有可建议的事项时如实说明。'+
      ' 使用get_experiment_loop读取项目的建模、推荐、正式实测与优化轮次，沿activities调用get_compute_result读取具体运行；比较推荐与实际配方、预测与实测偏差，按实验版本和样品核对数字。解释原料时读取RAW_MATERIAL及其来源位置，结合已读文献说明适用条件。日报说明当日进展、待办、阻塞和建议；周报说明本周变化、成果与下周安排；复盘说明偏差与下一轮建议。正文采用实测、测定、评估和研发参考等用词，全文保留在本会话。后台只读取，不保存项目文档。'}],
  });
  if(previous.length) {
    // A replacement needs an existing system node and is legal before a step
    // opens. Fresh sessions instead let the driver commit the system first.
    session.append('user/message',message,{surfaceOp:{op:'replace',startSeq:previous[0],endSeq:previous.at(-1)},sourceEventSeqs:previous});
    return decision;
  }
  return {...decision,messages:[...decision.messages,message]};
}

export class NativeBriefings {
  constructor(ctx,{business,executionRoot,workspace,asBackground,reconcileSession}) {
    Object.assign(this,{ctx,business,executionRoot,workspace,asBackground,reconcileSession});
    this.turns=new Map();
  }
  async sync({install=false}={}) {
    if(this.syncing) return this.syncing;
    this.syncing=this.performSync(install).finally(()=>{this.syncing=undefined;});
    return this.syncing;
  }
  async performSync(install) {
    this.plan=await this.business(install?'builtin-plan':'builtin-state',{});
    let catalog=await this.ctx.schedule.catalog();
    const tasks=reconcileBriefings(this.plan,catalog);
    for(const task of tasks) {
      if(task.native_id || task.status!=='INSTALLING') continue;
      if(typeof this.ctx.schedule.createPaused!=='function') throw new Error('BUILTIN_PAUSED_SCHEDULE_UNAVAILABLE');
      let state;
      try {state=await this.ctx.sessionController.projections({sessionId:task.session_id},new AbortController().signal);}
      catch(error) {if(error.code!=='session/not-found')throw error;}
      const definition=briefingDefaults.find(item=>item.id===task.builtin_id);
      if(!state) {
        await this.ctx.sessionController.create({[installingBriefing]:true,sessionId:task.session_id,workspaceId:this.workspace.id,agentPreset:'enterprise'});
        await this.ctx.sessionController.rename({sessionId:task.session_id,title:definition.title});
      }
      const attempt=await this.business('builtin-start',{builtin_id:task.builtin_id,session_id:task.session_id});
      if(!attempt.claimed) throw new Error('BUILTIN_TASK_RECONCILIATION_REQUIRED');
      try {
        task.native=await this.ctx.schedule.createPaused({title:definition.title,prompt:definition.prompt,
          timing:{kind:'weekly',weekly:{time:definition.time,time_zone:'Asia/Shanghai',weekdays:definition.weekdays}},
          target:{kind:'session',sessionId:task.session_id}});
      } catch(error) {
        // Native creation can commit before its response is observed. Read the
        // durable catalog by the reserved target, never by a mutable title.
        catalog=await this.ctx.schedule.catalog();
        task.native=reconcileBriefings({tasks:{[task.builtin_id]:task}},catalog)[0].native;
        if(!task.native) throw error;
      }
      task.native_id=task.native.id; task.status=task.native.status;
    }
    this.plan=await this.business('builtin-sync',{tasks:tasks.map(({native,...task})=>task)});
    await this.reconcileWorkspace();
    if(this.reconcileSession) {
      const pending=await this.business('builtin-pending',{});
      for(const sessionId of pending.sessions) await this.reconcileSession(sessionId);
    }
    return this.plan;
  }
  async reconcileWorkspace() {
    const tasks=Object.values(this.plan?.tasks || {});
    if (!tasks.length) return;
    const accounted=new Set(this.ctx.workspaceRegistry.list().flatMap(workspace=>workspace.sessionIds));
    for (const {session_id:sessionId} of tasks) {
      if (accounted.has(sessionId)) continue;
      try {
        const stored=await this.ctx.sessionPersistence.stat(sessionId);
        if (!stored?.header.cwd) continue;
        const cwd=await realpath(stored.header.cwd);
        if (cwd===this.workspace.path) await this.workspace.attachSession(sessionId);
        else if (cwd===await realpath(this.executionRoot)) await this.workspace.attachSession(sessionId,cwd);
      } catch (error) {
        this.ctx.logger.warn(`Briefing workspace registration pending for ${sessionId}: ${String(error)}`);
      }
    }
  }
  owns(sessionId) {
    return Object.values(this.plan?.tasks || {}).some(task=>task.session_id===sessionId && ['active','paused','ended'].includes(task.status));
  }
  async delivery(sessionId,input) {
    const key=sessionId+':'+input.turn;
    if(this.turns.has(key))return this.turns.get(key);
    const scheduled=input.messages.filter(message=>message.source?.kind==='schedule');
    if(!scheduled.length)return undefined;
    if(input.messages.some(message=>message.source?.kind==='user')) throw new Error('BACKGROUND_MIXED_INPUT_DENIED');
    await this.asBackground(()=>this.sync());
    const task=Object.values(this.plan.tasks).find(task=>task.session_id===sessionId && ['active','paused','ended'].includes(task.status));
    if(!task)return undefined;
    // The native Inbox can claim a message before the scheduler has appended
    // its acknowledged delivery receipt. Wait briefly for that exact identity.
    for(let attempt=0;attempt<20;attempt++) {
      const history=await this.ctx.schedule.history({id:task.native_id,limit:100});
      const receipt=history.records?.find(record=>record.targetSessionId===sessionId && scheduled.some(message=>message.id===record.messageId));
      if(receipt) {
        const binding={builtin_id:task.builtin_id,task_id:task.native_id,message_id:receipt.messageId,
          scheduled_at:receipt.scheduledAt,delivered_at:receipt.deliveredAt};
        this.turns.set(key,binding);
        return binding;
      }
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    // Change notices have the same native source kind as deliveries. They
    // never receive a background grant just because they mention a task.
    return undefined;
  }
}
