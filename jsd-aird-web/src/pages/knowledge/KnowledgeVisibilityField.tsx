import { Alert, Checkbox, Select, Space, TreeSelect, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { knowledgeApi, type KnowledgeAccessScope, type KnowledgeVisibilityOptions } from '@/services/knowledge';

import { defaultKnowledgeScope } from './knowledge-visibility';

export function KnowledgeVisibilityField({ value, onChange, disabled }: {
  value?: KnowledgeAccessScope; onChange?: (scope: KnowledgeAccessScope) => void; disabled?: boolean;
}) {
  const accountKey = useAuthStore(({ user }) => JSON.stringify([user?.organizationId, user?.userId, user?.authVersion]));
  const [options, setOptions] = useState<KnowledgeVisibilityOptions>();
  const [error, setError] = useState<string>();
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  useEffect(() => {
    if (disabled) return;
    let active = true;
    setError(undefined);
    setOptions(undefined);
    void knowledgeApi.visibilityOptions().then((result) => {
      if (!active) return;
      setOptions(result);
      const { value: current, onChange: change } = latest.current;
      if ((!current || current.mode === 'DEPARTMENT' && !current.departmentIds?.length) && result.defaultDepartmentId) {
        change?.({ ...defaultKnowledgeScope(), departmentIds: [result.defaultDepartmentId] });
      }
    }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : '可见范围加载失败'); });
    return () => { active = false; };
  }, [accountKey, disabled]);

  const scope = value || defaultKnowledgeScope();
  return <Space direction="vertical" style={{ width: '100%' }}>
    <Select aria-label="可见范围" value={scope.mode} disabled={disabled} style={{ width: '100%' }}
      options={[{ value: 'ALL', label: '全员可见' }, { value: 'DEPARTMENT', label: '指定部门可见' }, { value: 'PROJECT', label: '项目成员可见' }]}
      onChange={(mode: KnowledgeAccessScope['mode']) => onChange?.(mode === 'DEPARTMENT'
        ? { ...defaultKnowledgeScope(), departmentIds: options?.defaultDepartmentId ? [options.defaultDepartmentId] : [] }
        : mode === 'PROJECT' ? { mode, projectIds: [] } : { mode })} />
    {scope.mode === 'DEPARTMENT' && <>
      <TreeSelect aria-label="可见部门" treeCheckable treeDataSimpleMode showSearch allowClear
        treeNodeFilterProp="title" placeholder="选择组织架构中的部门" style={{ width: '100%' }}
        loading={!options && !error && !disabled} disabled={disabled} value={(scope.departmentIds || []).map((id) => ({ value: id }))}
        treeData={options?.departments.map((department) => ({ id: department.id, pId: department.parentId,
          value: department.id, title: department.name }))}
        treeCheckStrictly
        onChange={(items: Array<{ value: string }>) => onChange?.({ ...scope, departmentIds: items.map((item) => item.value) })} />
      <Checkbox disabled={disabled} checked={scope.includeSubdepartments === true}
        onChange={(event) => onChange?.({ ...scope, includeSubdepartments: event.target.checked })}>包含下级部门</Checkbox>
      {!options?.defaultDepartmentId && options && <Typography.Text type="secondary">当前账号未设置部门，请手动选择。</Typography.Text>}
    </>}
    {scope.mode === 'PROJECT' && <>
      <Select aria-label="可见项目" mode="multiple" showSearch allowClear optionFilterProp="label" placeholder="选择项目"
        style={{ width: '100%' }} loading={!options && !error && !disabled} disabled={disabled} value={scope.projectIds || []}
        options={options?.projects.map((project) => ({ value: project.id, label: `${project.projectCode} · ${project.name}` }))}
        onChange={(projectIds: string[]) => onChange?.({ ...scope, projectIds })} />
      <Typography.Text type="secondary">按当前项目成员判断，退出项目后失去访问权。</Typography.Text>
    </>}
    {scope.mode === 'ALL' && <Typography.Text type="secondary">本组织内具备知识库查看权限的人可见。</Typography.Text>}
    {error && <Alert type="error" message={error} showIcon />}
  </Space>;
}
