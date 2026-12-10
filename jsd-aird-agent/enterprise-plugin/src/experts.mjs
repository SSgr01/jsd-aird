import {randomUUID} from 'node:crypto';
import {symbols} from '../../../vendor/deepseek-harness/vendor/cordis/lib/index.js';
import {presetForProfile} from '../../deepseek/src/session-policy.mjs';
import {executionDirectory} from '../../deepseek/src/paths.mjs';
import {ensureDefaultWorkspace} from './default-workspace.mjs';
import {createUserMessage} from '../../../vendor/deepseek-harness/packages/llm/llm/lib/index.js';

/** Use the native main Agent and native sessions for every expert conversation. */
export function installExperts(ctx, {business, executionRoot}) {
  const controller = ctx.sessionController?.[symbols.original] ?? ctx.sessionController;
  // Native New Session may nominate any blank workspace member for reuse.
  // An expert-bound blank must not become the default ordinary conversation.
  const createDescriptor=Object.getOwnPropertyDescriptor(controller,'create');
  const originalCreate=controller.create;
  if(typeof originalCreate==='function') {
    const create=async function(request,...rest) {
      const workspace=request.workspaceId && ctx.workspaceRegistry.get?.(request.workspaceId);
      if(request.sessionId && workspace?.sessionIds.includes(request.sessionId)) {
        const source=await business('experts',{action:'session',session_id:request.sessionId});
        if(source.expert) {const {sessionId,...ordinary}=request;request=ordinary;}
      }
      return Reflect.apply(originalCreate,this,[request,...rest]);
    };
    Object.defineProperty(controller,'create',{configurable:true,writable:true,value:create});
    ctx.effect(()=>()=>{
      if(controller.create!==create)return;
      if(createDescriptor)Object.defineProperty(controller,'create',createDescriptor);
      else delete controller.create;
    });
  }
  // The native fork copies messages. Carry the expert identity in the business
  // projection before releasing the child to any client.
  const descriptor = Object.getOwnPropertyDescriptor(controller, 'fork');
  const original = controller.fork;
  if (typeof original === 'function') {
    const fork = async function(request, ...rest) {
      const source = await business('experts', {action:'session',session_id:request.sessionId});
      if (source.expert) await business('experts', {action:'resolve',expert_id:source.expert.id});
      const result = await Reflect.apply(original, this, [request,...rest]);
      if (source.expert) await business('experts', {action:'fork',source_session_id:request.sessionId,session_id:result.sessionId});
      return result;
    };
    Object.defineProperty(controller, 'fork', {configurable:true,writable:true,value:fork});
    ctx.effect(()=>()=>{
      if (controller.fork !== fork) return;
      if (descriptor) Object.defineProperty(controller, 'fork', descriptor);
      else delete controller.fork;
    });
  }
  return async body => {
    if(body.action==='assistant-workspace') {
      const workspace=await ensureDefaultWorkspace(ctx.workspaceRegistry,executionRoot);
      return {workspace_id:workspace.id};
    }
    if(body.action==='general') {
      const workspace=await ensureDefaultWorkspace(ctx.workspaceRegistry,executionRoot);
      const value=await ctx.sessionController.create({workspaceId:workspace.id,agentPreset:presetForProfile(),sessionId:'session-'+randomUUID()});
      return {session_id:value.sessionId,expert:null};
    }
    if (!['list','session','pin','summon','retry'].includes(body.action)) throw new Error('EXPERT_ACTION_DENIED');
    if (!['summon','retry'].includes(body.action)) return business('experts',body);
    // Validate first; no arbitrary prompt/skills/preset enter through the client.
    const expert = await business('experts',{action:'resolve',expert_id:body.expert_id});
    let retryContent;
    if (body.action === 'retry') {
      await business('ownership', { session_id: body.session_id, profile: 'agent' });
      const found = await ctx.sessionController.resolveAgent(body.session_id);
      if ('error' in found || found.agent.session.header?.origin === 'subagent') throw new Error('EXPERT_RETRY_UNAVAILABLE');
      const events = found.agent.session.snapshotEvents();
      const call = events.find(event => event.type === 'tool/call' && event.data.name === 'collaborate_experts'
        && event.data.callId === body.call_id);
      const start = call && events.findLast(event => event.type === 'turn/start' && event.data.turn === call.data.turn && event.seq < call.seq);
      if (!start || !events.some(event => event.type === 'turn/end' && event.data.turn === call.data.turn))
        throw new Error('EXPERT_RETRY_UNAVAILABLE');
      retryContent = events.filter(event => event.seq > start.seq && event.seq < call.seq && event.type === 'user/message'
        && event.data.source?.kind === 'user').flatMap(event => event.data.content);
      if (!retryContent.length) throw new Error('EXPERT_RETRY_UNAVAILABLE');
    }
    // The native composer requires Workspace membership. The execution root
    // contains workspaces; it is not itself the default Workspace directory.
    const directory = await executionDirectory(executionRoot,'/workspaces/default');
    const workspace = await ctx.workspaceRegistry.create(directory);
    const value = await ctx.sessionController.create({workspaceId:workspace.id,agentPreset:presetForProfile(),sessionId:'session-'+randomUUID()});
    await business('experts',{action:'bind',session_id:value.sessionId,expert_id:expert.id});
    if (retryContent) {
      const target = await ctx.sessionController.resolveAgent(value.sessionId);
      if ('error' in target) throw new Error('EXPERT_RETRY_UNAVAILABLE');
      target.agent.followup(createUserMessage({ source: { kind: 'user' }, content: retryContent }));
    }
    return {session_id:value.sessionId,expert};
  };
}
