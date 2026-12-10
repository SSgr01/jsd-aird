import { createHash, randomUUID } from 'node:crypto';
import { renderModelResult } from './model-view.mjs';
import { attachSpectrumPage, spectrumPageReadArgs } from './business-dataset.mjs';
import { researchChildSessionPrefix } from '../../deepseek/src/session-policy.mjs';
import { collaborationTaskCounts, collaborationTool, plannedCollaborationCall, routeCollaboration, routingInput } from './collaboration-routing.mjs';

const toolName = 'delegate_research';
const expertChecks = new Set(['record_validate', 'quantity_check', 'specification_compare']);
const experimentTypes = new Set(['EXPERIMENT', 'RESEARCH_TEST']);
const roles = {
  experiment: {
    title: '实验数据核对',
    tools: ['business_search', 'business_read'],
    guidance: '核对实验记录及检测结果，保留记录版本、测量值、单位、条件和已读位置。检查范围仅限当前子任务。'
  },
  literature: {
    title: '文献证据审阅',
    tools: ['knowledge_search', 'document_outline', 'document_read', 'evidence_read', 'evidence_context'],
    guidance: '查阅已授权的知识库文献，区分原文结论、适用条件和证据缺口。只引用实际读取的证据。'
  },
};
const pilotGuidance = '\n同时需要实验数据核对和文献证据审阅，且两项工作可以独立开展时，优先用 delegate_research 一次并行派发。'
  + '逐项给出目标和必要的获准资料引用，不复制整个会话，不重复委派。简单任务和有依赖的步骤由你直接处理。'
  + '该工具返回时子任务已结束。incomplete 或 stopped 表示本次未完成，不会再自动收到结果。你负责复核来源、综合各项结果和告知未完成的范围。';

export const isResearchChild = session => session?.header?.origin === 'subagent';

export function installResearchDelegation(ctx, { runs, business, prepareBinding, timing }) {
  const active = new Map();
  const delegated = new WeakMap();
  const routing = new WeakMap();
  let candidates;
  let candidateRows = [];
  let refreshAt = 0;
  async function loadCandidates(signal) {
    if (Date.now() >= refreshAt) {
      refreshAt = Date.now() + 60000;
      candidates = business('experts', { action: 'collaboration' }, signal).then(value => {
        candidateRows = Array.isArray(value.experts) ? value.experts : [];
        return candidateRows;
      }).catch(() => { refreshAt = Date.now() + 5000; candidateRows = []; return candidateRows; });
    }
    return candidates;
  }
  const automatic = (session, bound) => Boolean(bound && !isResearchChild(session) && !bound.automation && !bound.expert_id && !bound.task_expert_id);
  const routeFor = (session, bound) => {
    const state = routing.get(session);
    return state && state.run === bound?.id && state.epoch === bound.epoch && state.turn === bound.dsh_turn ? state : undefined;
  };
  const cursorFor = (agent, bound) => ({ session_id: agent.id, run_id: bound.id, epoch: bound.epoch, turn: bound.dsh_turn });

  const toolList = (bound, role) => roles[role].tools.filter(name => bound.tools?.some(tool => tool.name === name));
  function eligible(session, bound) {
    return !isResearchChild(session) && !bound?.automation && bound?.expert_id === 'materials-advisor'
      && toolList(bound, 'experiment').length === roles.experiment.tools.length
      && toolList(bound, 'literature').includes('knowledge_search')
      && toolList(bound, 'literature').includes('document_read');
  }

  function recordedCall(session, turn, name = toolName) {
    return session.snapshotEvents().find(event => event.type === 'tool/call'
      && event.data.turn === turn && event.data.name === name);
  }

  function child(id) {
    const delegation = active.get(id);
    if (!delegation) return undefined;
    const bound = runs.get(delegation.cursor.session_id);
    if (delegation.signal.aborted || bound?.id !== delegation.cursor.run_id
      || bound.epoch !== delegation.cursor.epoch || bound.dsh_turn !== delegation.cursor.turn) return undefined;
    return { ...delegation, bound };
  }

  function requireChild(id) {
    const current = child(id);
    if (!current) throw new Error('DELEGATED_RUN_INACTIVE');
    return current;
  }

  function allowsTool(child, name, args) {
    if (!child?.tools.includes(name)) return false;
    if (name === 'skill') return child.skills.includes(args?.name);
    if (name === 'business_search') {
      if (args?.types != null) {
        return args.type == null && Array.isArray(args.types) && args.types.length > 0
          && args.types.length <= 8 && args.types.every(type => child.recordTypes.has(type));
      }
      return child.recordTypes.has(args?.type);
    }
    if (name === 'record_validate' && args?.record_type != null) return child.recordTypes.has(args.record_type);
    if (name === 'business_read') {
      args = spectrumPageReadArgs(name, args);
      const type = args?.ref?.type;
      return child.recordTypes.has(type) && !args.file_id
        && (!args.include_file || (type === 'SPECTRUM' && args.section === 'page' && Number.isInteger(args.page)));
    }
    return true;
  }

  async function runChild(parent, bound, task, cwd, signal, expert) {
    const childId = researchChildSessionPrefix + randomUUID();
    const role = roles[task.role];
    const cursor = cursorFor(parent, bound);
    const tools = expert ? expert.tools.filter(name => bound.tools.some(tool => tool.name === name)) : toolList(bound, task.role);
    if (!tools.length) return { role: task.role, ...(expert ? { name: expert.name } : {}), status: 'incomplete' };
    const skills = expert?.skills || [];
    const recordTypes = expert ? new Set(expert.record_types) : experimentTypes;
    if (skills.length && bound.pack_ids?.includes('files')) tools.push('skill');
    active.set(childId, { cursor, tools, signal, skills, recordTypes, expertId: expert?.id });
    let activation;
    let stopping;
    const dispose = () => (stopping ??= activation.dispose());
    const onAbort = () => { void dispose().catch(() => {}); };
    try {
      activation = await ctx.subagents.startActivation({
        parent, childId, cwd, provider: 'spawn', label: expert?.name || role.title, maxDepth: 1, delivery: 'caller', signal,
        prompt: [{ type: 'text', text: [
          expert?.instructions || role.guidance,
          '本次子任务\n' + task.task,
          '本次可用工具为 ' + tools.join('、') + '。',
          ...(tools.includes('business_search') ? [
            '业务检索须指定 type 或 types，允许的类型为 ' + [...recordTypes].join('、') + '。'
              + '查指定编号或名称时，按给定类型和完整关键词检索。确认没有匹配后报告缺口，别改查无关类型或缩短编号。',
          ] : []),
          '返回发现、实际读取的来源句柄和仍有的缺口。每项发现用 [E:…] 引用支持它的正文或原始页。目录和登记摘要只支持定位。',
        ].join('\n') }],
      });
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
      const result = await activation.result;
      const text = result.output.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
      return { role: task.role, ...(expert ? { name: expert.name } : {}),
        status: signal.aborted ? 'stopped' : result.stopReason === 'completed' && text ? 'completed' : 'incomplete',
        ...(text && !signal.aborted ? { findings: text.slice(0, 9000) } : {}) };
    } catch (error) {
      ctx.logger.warn('Research subagent ended role=%s code=%s', task.role, error.code || error.name);
      return { role: task.role, ...(expert ? { name: expert.name } : {}), status: signal.aborted ? 'stopped' : 'incomplete' };
    } finally {
      signal.removeEventListener('abort', onAbort);
      active.delete(childId);
      if (activation) await dispose();
    }
  }

  ctx.effect(() => ctx.tools.register({
    name: collaborationTool,
    description: 'consult 加载一位专家的规则；delegate 委派一项专业任务；parallel 并行委派两项；sequence 按依赖顺序委派两项。委派返回终态。',
    parameters: {
      type: 'object', additionalProperties: false, required: ['mode', 'tasks'],
      properties: {
        mode: { type: 'string', enum: Object.keys(collaborationTaskCounts) },
        tasks: { type: 'array', minItems: 1, maxItems: 2, items: {
          type: 'object', additionalProperties: false, required: ['expert_id', 'task'], properties: {
            expert_id: { type: 'string', minLength: 1, maxLength: 80 },
            task: { type: 'string', minLength: 1, maxLength: 4000 },
          },
        } },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => renderModelResult(value, 48000),
      presentationMeta: (_args, value) => ({ collaboration: true, mode: value.mode,
        tasks: value.tasks.map(({ role, name, task, status }) => ({ role, name, task, status })) }),
    },
    async execute({ mode, tasks }, { agent, signal, callId }) {
      const bound = runs.get(agent.id);
      if (!automatic(agent.session, bound)) throw new Error('COLLABORATION_NOT_AVAILABLE');
      const state = routeFor(agent.session, bound);
      if (state && state.call?.id !== callId) throw new Error('COLLABORATION_NOT_SCHEDULED');
      if (!Object.hasOwn(collaborationTaskCounts, mode) || !Array.isArray(tasks) || tasks.length !== collaborationTaskCounts[mode]
        || tasks.some(task => typeof task.task !== 'string' || !task.task.trim()))
        throw new Error('COLLABORATION_TASKS_INVALID');
      const first = recordedCall(agent.session, bound.dsh_turn, collaborationTool);
      if (delegated.get(agent.session) === bound.dsh_turn || (first && first.data.callId !== callId))
        throw new Error('COLLABORATION_ALREADY_SELECTED');
      delegated.set(agent.session, bound.dsh_turn);
      const cursor = cursorFor(agent, bound);
      await business('gate', { ...cursor, kind: 'tool', tool_name: collaborationTool, call_id: callId }, signal);
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
      const profiles = await Promise.all(tasks.map(task => business('experts', {
        ...cursor, expert_id: task.expert_id, action: mode === 'consult' ? 'collaboration-consult' : 'collaboration-profile',
      }, deadline)));
      if (mode === 'consult') {
        const [expert] = profiles;
        return { mode, tasks: [{ role: expert.id, name: expert.name, task: tasks[0].task, status: 'selected' }],
          instructions: expert.instructions };
      }
      const cwd = ctx.fs.hostPath(await ctx.workingDirectory.ensure(agent, deadline));
      const execute = async (index, prior) => {
        const profile = profiles[index], task = tasks[index].task;
        try {
          const result = await runChild(agent, bound, { role: profile.id, task: prior ? task + '\n前一步已取得的结果：\n' + prior : task },
            cwd, deadline, profile);
          return { ...result, task };
        } catch {
          return { role: profile.id, name: profile.name, task, status: 'incomplete' };
        }
      };
      let results;
      if (mode === 'delegate') results = [await execute(0)];
      else if (mode === 'parallel') results = await Promise.all([execute(0), execute(1)]);
      else {
        const firstResult = await execute(0);
        results = [firstResult, firstResult.status === 'completed' ? await execute(1, firstResult.findings)
          : { role: profiles[1].id, name: profiles[1].name, task: tasks[1].task, status: 'blocked' }];
      }
      signal.throwIfAborted();
      return { mode, tasks: results };
    },
  }, { when: async ({ agent, signal }) => {
    if (isResearchChild(agent.session)) return false;
    const bound = await prepareBinding(agent, signal);
    return automatic(agent.session, bound) && delegated.get(agent.session) !== bound.dsh_turn
      && !routeFor(agent.session, bound) && !recordedCall(agent.session, bound.dsh_turn, collaborationTool)
      && Boolean((await loadCandidates(signal)).length);
  } }));

  ctx.effect(() => ctx.tools.register({
    name: toolName,
    title: '委派研发子任务',
    description: '并行委派两项相互独立的只读工作。各提交一个实验数据核对任务和文献证据审阅任务。返回即为终态，未完成的任务不会再回传。',
    parameters: {
      type: 'object', required: ['tasks'], additionalProperties: false,
      properties: { tasks: {
        type: 'array', minItems: 2, maxItems: 2,
        items: { type: 'object', additionalProperties: false, required: ['role', 'task'], properties: {
          role: { type: 'string', enum: ['experiment', 'literature'] },
          task: { type: 'string', minLength: 1, maxLength: 4000 },
        } },
      } },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => renderModelResult(value, 24000),
    },
    async execute({ tasks }, { agent, signal, callId }) {
      const bound = runs.get(agent.id);
      if (!eligible(agent.session, bound)) throw new Error('DELEGATION_NOT_AVAILABLE');
      if (tasks.length !== 2 || new Set(tasks.map(task => task.role)).size !== 2
        || tasks.some(task => !Object.hasOwn(roles, task.role) || !task.task.trim()))
        throw new Error('DELEGATION_REQUIRES_TWO_DISTINCT_TASKS');
      const first = recordedCall(agent.session, bound.dsh_turn);
      if (delegated.get(agent.session) === bound.dsh_turn || (first && first.data.callId !== callId))
        throw new Error('DELEGATION_ALREADY_USED');
      signal.throwIfAborted();
      delegated.set(agent.session, bound.dsh_turn);
      await business('gate', { session_id: agent.id, run_id: bound.id, epoch: bound.epoch,
        turn: bound.dsh_turn, kind: 'tool', tool_name: toolName, call_id: callId }, signal);
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
      const cwd = ctx.fs.hostPath(await ctx.workingDirectory.ensure(agent, deadline));
      const results = await Promise.allSettled(tasks.map(task => runChild(agent, bound, task, cwd, deadline)));
      signal.throwIfAborted();
      return { tasks: results.map((result, index) => result.status === 'fulfilled' ? result.value
        : { role: tasks[index].role, status: 'incomplete' }) };
    },
  }, { when: async ({ agent, signal }) => {
    if (isResearchChild(agent.session)) return false;
    const bound = await prepareBinding(agent, signal);
    return eligible(agent.session, bound) && delegated.get(agent.session) !== bound.dsh_turn
      && !recordedCall(agent.session, bound.dsh_turn);
  } }));

  return {
    child, requireChild,
    prepareRoute({agent, step, messages}, bound) {
      if (step !== 1 || !automatic(agent.session, bound) || routeFor(agent.session, bound)
        || !messages.some(message => message.source?.kind === 'user')) return;
      routing.set(agent.session, { run:bound.id, epoch:bound.epoch, turn:bound.dsh_turn, messages });
    },
    async routeCall(agent, bound, options) {
      const state = routeFor(agent.session, bound);
      if (!state || !state.messages || !options.tools?.some(tool => tool.name === collaborationTool)
        || recordedCall(agent.session, bound.dsh_turn, collaborationTool)) return;
      const { messages } = state;
      delete state.messages;
      const start = performance.now();
      const signal = AbortSignal.any([options.signal, AbortSignal.timeout(16000)]);
      let mode = 'direct';
      let reason;
      try {
        const input = routingInput(bound, messages, candidateRows);
        const plan = await routeCollaboration(ctx, options, input, signal);
        options.signal.throwIfAborted();
        mode = plan.mode;
        if (mode !== 'direct') state.call = plannedCollaborationCall(plan);
      } catch (error) {
        options.signal.throwIfAborted();
        reason = signal.aborted ? 'TIMEOUT' : error instanceof SyntaxError ? 'INVALID_JSON'
          : error.message?.startsWith('INVALID_COLLABORATION_') ? error.message : error.code || 'ROUTING_FAILED';
        ctx.logger.warn('Expert routing fell back to direct run=%s reason=%s', bound.id, reason);
      } finally {
        timing?.emit('expert_routing', {run_id:bound.id, turn:bound.dsh_turn, mode, reason,
          elapsed_ms:performance.now()-start});
      }
      return state.call;
    },
    guidance(agent) {
      const bound = runs.get(agent.id);
      if (eligible(agent.session, bound)) return pilotGuidance;
      if (!automatic(agent.session, bound)) return '';
      return '\n本轮的专家协作由系统开工前安排。有协作结果时，核对后综合回答；未完成项按实际缺口说明。引用实际读取的证据时，直接写原始句柄 [E:…]，使用正文格式。';
    },
    restrict(agent) {
      agent.ctx.tools.restrict({ allow: requireChild(agent.id).tools });
    },
    allows({ agent, name, callId, arguments: args }) {
      if (isResearchChild(agent.session)) return allowsTool(child(agent.id), name, args);
      if (name === toolName) return eligible(agent.session, runs.get(agent.id));
      if (name === collaborationTool) {
        const bound = runs.get(agent.id);
        const state = routeFor(agent.session, bound);
        return automatic(agent.session, bound) && (!state || state.call?.id === callId);
      }
    },
    async gateNative(execution) {
      const current = requireChild(execution.agent.id);
      if (!allowsTool(current, execution.name, execution.arguments)) throw new Error('ENTERPRISE_TOOL_DENIED');
      const call_id = createHash('sha256').update(JSON.stringify([execution.agent.id, execution.callId])).digest('hex');
      await business('gate', { ...current.cursor, kind: 'native-tool', native_name: execution.name, call_id },
        AbortSignal.any([current.signal, execution.signal]));
    },
    async read(name, args, execution) {
      const current = requireChild(execution.agent.id);
      args = spectrumPageReadArgs(name, args);
      if (!allowsTool(current, name, args)) throw new Error('ENTERPRISE_TOOL_DENIED');
      const signal = AbortSignal.any([current.signal, execution.signal]);
      const call_id = createHash('sha256').update(JSON.stringify([execution.agent.id, execution.callId])).digest('hex');
      await business('gate', { ...current.cursor, kind: 'tool', tool_name: name, call_id }, signal);
      const response = await business('tool', { ...current.cursor, call_id, name, arguments: args,
        ...(current.expertId && expertChecks.has(name) ? { delegated_expert_id: current.expertId } : {}) }, signal);
      const result = await attachSpectrumPage(ctx, {...execution,signal}, name, args, response);
      Object.assign(current.bound.citation_links ||= {}, result.citation_links || {});
      return result;
    },
  };
}
