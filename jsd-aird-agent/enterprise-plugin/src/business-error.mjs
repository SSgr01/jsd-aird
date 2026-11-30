import { LlmError } from '../../../vendor/deepseek-harness/packages/llm/llm/lib/index.js';

const explanations = {
  TOKEN_BUDGET_EXCEEDED: '本轮 Token 预算已用尽，任务尚未完成。请缩小范围后继续。',
  BUDGET_EXCEEDED: '本轮执行预算已用尽，任务尚未完成。',
  OUTPUT_LIMIT_EXCEEDED: '回答被截断，本轮任务尚未完成，可在原会话继续。',
  CITATION_INVALID: '回答的原文引用缺失或无效，本轮未通过来源检查。',
  CITATION_REPAIR_BUDGET_EXCEEDED: '引用修复已达到请求上限，仍有引用未通过核对，本轮尚未完成。',
  CITATION_REPAIR_READ_BUDGET_EXCEEDED: '定向补读已达到上限，请用已有证据完成答复，并说明仍缺少的依据。',
  CITATION_REPAIR_FINAL_RESPONSE_REQUIRED: '这是最后一次引用修复请求，请直接完成答复并说明资料缺口。',
  CITATION_REPAIR_TARGETED_READ_ONLY: '引用修复只允许定向核对已有来源，不能扩展检索或新增业务操作。',
  CITATION_REPAIR_SOURCE_NOT_READ: '只能定向核对本轮已有证据或其固定版本文献。',
  SOURCE_CITATIONS_REQUIRED: '回答缺少可核对的原文引用，本轮未通过来源检查。',
  BRIEFING_COVERAGE_INCOMPLETE: '本期仍有业务记录或分页未完整读取，复盘位置已保留，可在任务中重新执行。',
  CURRENT_MATRIX_CHECKED_REPORT_REQUIRED: '研究报告尚未通过原文核查并保存。',
  USER_DELIVERABLES_MISSING: '本轮要求的报告或文件尚未完成保存。',
  ARTIFACT_EXPORT_DENIED: '当前账号无权交付这些业务资料，文件未提供下载；可继续查阅已授权内容。',
  EXPERT_CHECKS_REQUIRED: '本轮专业核验尚未取得完整计算回执，不能确认核对已完成。',
  SIDE_EFFECT_RECONCILIATION_REQUIRED: '有一项业务操作的结果尚未确认，需要先核对回执，不能重复执行。',
};

const budgetAxes = {
  tokens:'累计 Token', steps:'执行步数', model_calls:'模型调用次数',
  tool_calls:'工具调用次数', active_seconds:'运行时长（秒）',
};
const budgetPhases = {
  reading:'读取资料', generation:'生成文件', validation:'校验文件', registration:'登记下载',
  model:'模型生成', step:'推进任务', tool:'调用工具',
};

function budgetError(detail, status) {
  const axis = budgetAxes[detail?.axis], phase = budgetPhases[detail?.phase];
  if (!['BUDGET_EXCEEDED','TOKEN_BUDGET_EXCEEDED'].includes(detail?.code) || !axis || !phase
      || !Number.isSafeInteger(detail.used) || !Number.isSafeInteger(detail.limit)) return;
  return new LlmError(`${phase}时已达到${axis}上限（${detail.used}/${detail.limit}）。可在原会话检查已有成果后继续。`,
    detail.code, {status});
}

export function deliveryError(result) {
  const budget = budgetError(result.completion?.budget, 409);
  if (budget) return budget;
  const gap = result.completion?.gaps?.[0] || 'ENTERPRISE_DELIVERY_FAILED';
  const code = /^[A-Z][A-Z0-9_]+/.exec(gap)?.[0] || 'ENTERPRISE_DELIVERY_FAILED';
  // The native turn error surface retains this structured failure and its code.
  return new LlmError(explanations[code] || '本轮业务检查未通过，尚不能确认交付完成。', code);
}

/** Public validation instructions, without response bodies from server failures. */
export async function businessError(response) {
  const prefix = 'ENTERPRISE_GATE_' + response.status;
  const refused = message => Object.assign(new Error(message), {code:prefix,status:response.status});
  if ([401,403].includes(response.status)) return refused('当前账号无权执行这项业务操作。');
  if (response.status === 404) return refused('所需记录不存在，请重新查找。');
  if (![400, 409, 422, 429].includes(response.status)) return refused('业务服务暂时不可用。');
  let detail;
  try { detail = (await response.json()).detail; } catch { return new Error(prefix); }
  if (typeof detail === 'string') {
    // A refused write must be a normal tool error: the agent still needs its
    // read-only jobs and receipts. Final delivery keeps its separate hard gate.
    if(detail==='SIDE_EFFECT_RECONCILIATION_REQUIRED')return Object.assign(new Error(explanations[detail]),{code:detail,status:response.status});
    if (explanations[detail]) return new LlmError(explanations[detail], detail, {status:response.status});
    return Object.assign(new Error(prefix + ': ' + detail.slice(0, 2000)), {code:detail,status:response.status});
  }
  const budget = budgetError(detail, response.status);
  if (budget) return budget;
  if (detail?.code === 'INVALID_TOOL_ARGUMENTS') {
    const safe = {code: detail.code, path: detail.path, rule: detail.rule,
      expected: detail.expected, unexpected_fields: detail.unexpected_fields};
    return Object.assign(new Error(prefix + ': ' + JSON.stringify(safe).slice(0, 2000)
      + '；按规则修正一次，明确拒绝的相同参数不要重试。'),{code:detail.code,status:response.status,repair:safe});
  }
  if(detail?.code==='TOOL_NOT_AVAILABLE') {
    return Object.assign(new Error('工具不可用；立即通过 tool_search 按准确工具名重新发现一次，仍不可用则说明阻断。'),
      {code:detail.code,status:response.status});
  }
  return new Error(prefix);
}
