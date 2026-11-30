import test from 'node:test';
import assert from 'node:assert/strict';
import {businessError,deliveryError} from '../../enterprise-plugin/src/business-error.mjs';

test('tool schema failures expose repairable paths without submitted values', async()=>{
  const response = new Response(JSON.stringify({detail:{code:'INVALID_TOOL_ARGUMENTS',path:['claims',0,'qualifiers'],
    rule:'type',expected:'object',submitted:'private input'}}),{status:422});
  const error=await businessError(response);
  assert.match(error.message,/qualifiers/);assert.match(error.message,/object/);
  assert.doesNotMatch(error.message,/private input/);
});

test('internal failures never forward server bodies or stack traces', async()=>{
  const error=await businessError(new Response(JSON.stringify({detail:'connection-string secret'}),{status:500}));
  assert.equal(error.code,'ENTERPRISE_GATE_500');
  assert.match(error.message,/业务服务暂时不可用/);
  assert.doesNotMatch(error.message,/secret|ENTERPRISE_GATE/);
});

test('permission refusals use a readable diagnosis and never copy internal host fields', async()=>{
  const error=await businessError(new Response(JSON.stringify({detail:'DATA_SCOPE_DENIED SHIPMENT private field'}),{status:403}));
  assert.match(error.message,/无权执行/);
  assert.doesNotMatch(error.message,/DATA_SCOPE_DENIED|SHIPMENT|private|ENTERPRISE_GATE/);
});

test('native turn failures retain a useful business or budget diagnosis', async()=>{
  const budget=await businessError(new Response(JSON.stringify({detail:'TOKEN_BUDGET_EXCEEDED'}),{status:409}));
  assert.equal(budget.failure.code,'TOKEN_BUDGET_EXCEEDED');
  assert.match(budget.failure.message,/预算/);
  const delivery=deliveryError({completion:{gaps:['CITATION_INVALID']}});
  assert.equal(delivery.failure.code,'CITATION_INVALID');
  assert.match(delivery.failure.message,/引用/);
  const permission=deliveryError({completion:{gaps:['ARTIFACT_EXPORT_DENIED']}});
  assert.equal(permission.failure.code,'ARTIFACT_EXPORT_DENIED');
  assert.match(permission.failure.message,/无权交付/);
  assert.doesNotMatch(permission.failure.message,/重试/);
});

test('budget errors keep the exhausted limit and delivery stage',async()=>{
  const detail={code:'BUDGET_EXCEEDED',axis:'tool_calls',used:128,limit:128,phase:'registration'};
  const error=await businessError(new Response(JSON.stringify({detail}),{status:409}));
  assert.equal(error.failure.code,'BUDGET_EXCEEDED');
  assert.match(error.failure.message,/登记下载.*工具调用次数.*128\/128/);
  assert.equal(deliveryError({completion:{budget:detail}}).failure.message,error.failure.message);
});
