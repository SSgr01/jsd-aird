import { Select } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { iamApi, type ProjectOwnerOption } from '@/services/iam/iam-api';

interface Props {
  value?: string[];
  onChange?: (value: string[]) => void;
}

export function ProjectTeamMemberSelect({ value = [], onChange }: Props) {
  const [users, setUsers] = useState<ProjectOwnerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    void iamApi.projectMemberOptions().then((items) => {
      if (active) setUsers(items);
    }).catch(() => {
      if (active) setError(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const options = useMemo(() => {
    const names = new Set<string>();
    const available = users.filter((user) => {
      if (!user.displayName || names.has(user.displayName)) return false;
      names.add(user.displayName);
      return true;
    }).map((user) => ({ value: user.displayName, label: `${user.displayName} (${user.username})` }));
    return [
      ...available,
      ...value.filter((name) => !names.has(name)).map((name) => ({ value: name, label: `${name}（原成员）`, disabled: true })),
    ];
  }, [users, value]);

  return <Select mode="multiple" showSearch optionFilterProp="label" allowClear
    placeholder="请选择团队成员" style={{ width: '100%' }} loading={loading}
    value={value} onChange={onChange} options={options}
    notFoundContent={error ? '用户列表加载失败' : '暂无可选用户'} />;
}
