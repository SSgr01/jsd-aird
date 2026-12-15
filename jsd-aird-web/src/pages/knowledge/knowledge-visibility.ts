import type { KnowledgeAccessScope } from '@/services/knowledge';

export const defaultKnowledgeScope = (): KnowledgeAccessScope => ({ mode: 'DEPARTMENT', departmentIds: [], includeSubdepartments: false });

export const visibilityLabel = (scope: KnowledgeAccessScope) => ({ ALL: '全员可见', DEPARTMENT: '指定部门可见', PROJECT: '项目成员可见' })[scope.mode];

export function visibilityError(scope?: KnowledgeAccessScope) {
  if (!scope) return '请选择可见范围';
  if (scope.mode === 'DEPARTMENT' && !scope.departmentIds?.length) return '请选择可见部门';
  if (scope.mode === 'PROJECT' && !scope.projectIds?.length) return '项目成员可见时必须选择项目';
  return undefined;
}
