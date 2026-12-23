import { StatusTag } from '@/components/status/StatusTag';
import { DesktopListFilters } from '@/components/list-controls/DesktopListFilters';
import { ListPagination } from '@/components/list-controls/ListPagination';
import { AppstoreOutlined, ReloadOutlined, SearchOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Can } from '@/components/auth/Can';
import { ListFeedback } from '@/components/loading/ListQueryFeedback';
import {
  Button,
  Empty,
  Input,
  message,
  Popconfirm,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  getProjects,
  getStages,
  getTasks,
  getTaskOwners,
  deleteProjectTask,
  formatProjectPriority,
  formatTaskStatus,
  projectPriorities,
  taskStatuses,
  type Project,
  type ProjectPriority,
  type ProjectStage,
  type ProjectTask,
  type TaskQuery,
} from '@/services/project/project-api';

import './project-pages.css';
import './task-page.css';
import './project-work-list.css';
import '@/styles/management-list.css';

type ViewMode = 'card' | 'list';
const TASK_TABLE_MIN_WIDTH = 1340;

const defaultQuery: TaskQuery = {
  keyword: '',
  projectId: undefined,
  stageId: undefined,
  status: undefined,
  owner: undefined,
  priority: undefined,
  page: 1,
  size: 10,
};

function priorityColor(value?: ProjectPriority) {
  return value === 'HIGH' ? 'red' : value === 'MEDIUM' ? 'gold' : value === 'LOW' ? 'green' : 'default';
}


export default function TaskPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const mine = searchParams.get('mine') === '1';
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string>();
  const [listLoaded, setListLoaded] = useState(false);
  const [tasks, setTasks] = useState<ProjectTask[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState<TaskQuery>({ ...defaultQuery });
  const [view, setView] = useState<ViewMode>('list');
  const listRef = useRef<HTMLElement>(null);
  const [compactView, setCompactView] = useState(false);
  const effectiveView = compactView ? 'card' : view;
  useEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const updateView = () => {
      if (element.clientWidth > 0) setCompactView(element.clientWidth < TASK_TABLE_MIN_WIDTH);
    };
    const observer = new ResizeObserver(updateView);
    observer.observe(element);
    updateView();
    return () => observer.disconnect();
  }, []);

  const [projects, setProjects] = useState<Project[]>([]);
  const [stages, setStages] = useState<ProjectStage[]>([]);
  const [owners, setOwners] = useState<string[]>([]);
  const [deletingTaskId, setDeletingTaskId] = useState<string>();

  // Load filter options
  useEffect(() => {
    const loadOptions = async () => {
      try {
        const [projectRes, ownerRes] = await Promise.all([
          getProjects({ page: 1, size: 1000 }),
          getTaskOwners(),
        ]);
        setProjects(projectRes.items);
        setOwners(ownerRes);
      } catch (e) {
        message.error('加载筛选选项失败');
      }
    };
    loadOptions();
  }, []);

  // Load stages when selected project changes
  useEffect(() => {
    const loadStages = async () => {
      if (!query.projectId) {
        setStages([]);
        return;
      }
      try {
        const res = await getStages({ projectId: query.projectId, page: 1, size: 1000 });
        setStages(res.items);
      } catch (e) {
        setStages([]);
      }
    };
    loadStages();
  }, [query.projectId]);

  // Load task list
  const loadTasks = async (q: TaskQuery) => {
    setLoading(true);
    try {
      const res = await getTasks({ ...q, mine });
      setTasks(res.items);
      setTotal(res.total);
      setListError(undefined); setListLoaded(true);
    } catch (e) {
      setListError(e instanceof Error ? e.message : '加载任务列表失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTasks(query);
  }, [query.page, query.size, query.keyword, query.projectId, query.stageId, query.status, query.owner, query.priority, mine]);

  const handleFilterChange = <K extends keyof TaskQuery>(key: K, value: TaskQuery[K]) => {
    setQuery((prev) => {
      const next = { ...prev, [key]: value, page: 1 };
      if (key === 'projectId') {
        next.stageId = undefined;
      }
      return next;
    });
  };

  const handleReset = () => {
    setQuery({ ...defaultQuery });
    setSearchParams({});
  };

  const handleView = (task: ProjectTask) => {
    if (task.projectId) {
      navigate(`/projects/${task.projectId}?section=tasks&stageId=${task.stageId}&taskId=${task.id}`);
    }
  };

  const handleDelete = async (task: ProjectTask) => {
    setDeletingTaskId(task.id);
    try {
      await deleteProjectTask(task.id, task.version);
      message.success('任务已删除');
      await loadTasks(query);
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '任务删除失败');
    } finally {
      setDeletingTaskId(undefined);
    }
  };

  const priorityOptions = useMemo(
    () => [{ value: '', label: '全部优先级' }, ...projectPriorities],
    [],
  );
  const statusOptions = useMemo(() => [{ value: '', label: '全部状态' }, ...taskStatuses], []);

  const projectOptions = useMemo(
    () => [
      { value: '', label: '全部项目' },
      ...projects.map((p) => ({ value: p.id, label: `${p.name} (${p.projectCode})` })),
    ],
    [projects],
  );

  const stageOptions = useMemo(
    () => [
      { value: '', label: query.projectId ? '全部阶段' : '请先选择项目' },
      ...stages.map((s) => ({ value: s.id, label: s.name })),
    ],
    [stages, query.projectId],
  );

  const ownerOptions = useMemo(
    () => [
      { value: '', label: '全部执行人' },
      ...owners.map((o) => ({ value: o, label: o })),
    ],
    [owners],
  );

  const columns: ColumnsType<ProjectTask> = [
    {
      title: '任务编号',
      dataIndex: 'taskCode',
      className: 'pm-code-column',
      width: '9%',
    },
    {
      title: '任务名称',
      dataIndex: 'name',
      className: 'pm-name-column',
      width: '17%',
      render: (value: string, record: ProjectTask) => (
        <Button type="link" className="pm-task-name-link" onClick={() => handleView(record)}>
          {value}
        </Button>
      ),
    },
    {
      title: '所属项目',
      dataIndex: 'projectName',
      className: 'pm-project-column',
      width: '14%',
      render: (value: string | undefined) => <div className="pm-task-project">{value || '—'}</div>,
    },
    {
      title: '所属阶段',
      dataIndex: 'stageName',
      width: '11%',
      render: (value: string | undefined) => value || '—',
    },
    {
      title: '执行人',
      dataIndex: 'owner',
      width: '8%',
      render: (value: string | undefined) => value || '—',
    },
    {
      title: '结束日期',
      dataIndex: 'plannedEnd',
      width: '9%',
      render: (value: string | undefined) => value || '—',
    },
    {
      title: '优先级',
      dataIndex: 'priority',
      width: '7%',
      render: (value: string | undefined) => {
        const label = formatProjectPriority(value as 'HIGH' | 'MEDIUM' | 'LOW');
        return value ? <Tag color={priorityColor(value as ProjectPriority)}>{label}</Tag> : '—';
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: '7%',
      render: (value: string) => {
        const label = formatTaskStatus(value);
        return <StatusTag status={value} label={label} />;
      },
    },
    {
      title: '实验数',
      dataIndex: 'experimentCount',
      width: '6%',
      align: 'right' as const,
    },
    {
      title: '操作',
      key: 'action',
      width: '12%',
      render: (_: unknown, record: ProjectTask) => (
        <Space className="management-table-actions" size={0}>
          <Button type="link" onClick={() => handleView(record)}>查看</Button>
          <Can permission="project.task.delete"><Popconfirm
            title="确认删除该任务？"
            description={record.experimentCount > 0 ? '任务下存在实验，不能删除。' : '删除后不可恢复。'}
            disabled={record.experimentCount > 0}
            onConfirm={() => void handleDelete(record)}
          >
            <Button type="link" danger disabled={record.experimentCount > 0 || deletingTaskId === record.id} loading={deletingTaskId === record.id}>
              删除
            </Button>
          </Popconfirm></Can>
        </Space>
      ),
    },
  ];

  return (
    <div className="pm-page pm-unified-list-page pm-task-page">
      <div className="page-heading">
        <div>
          <h1>任务</h1>
          <p>集中查看并筛选全部项目任务，数据来自项目管理原有项目结构。</p>
        </div>
        <div className="pm-page-actions">
          <Segmented options={[{ label: '全部任务', value: 'all' }, { label: '我的任务', value: 'mine' }]}
            value={mine ? 'mine' : 'all'} onChange={(value) => {
              setSearchParams(value === 'mine' ? { mine: '1' } : {});
              setQuery((current) => ({ ...current, owner: undefined, page: 1 }));
            }} />
          <Button type="primary" onClick={() => navigate('/projects/list')}>
            项目列表
          </Button>
          <Space.Compact>
            <Tooltip title="卡片视图">
              <Button
                aria-label="卡片视图"
                className={effectiveView === 'card' ? 'pm-view-btn active' : 'pm-view-btn'}
                aria-pressed={effectiveView === 'card'}
                icon={<AppstoreOutlined />}
                onClick={() => setView('card')}
              />
            </Tooltip>
            <Tooltip title="列表视图">
              <Button
                aria-label="列表视图"
                className={effectiveView === 'list' ? 'pm-view-btn active' : 'pm-view-btn'}
                aria-pressed={effectiveView === 'list'}
                icon={<UnorderedListOutlined />}
                onClick={() => setView('list')}
              />
            </Tooltip>
          </Space.Compact>
        </div>
      </div>

      <section ref={listRef} className="pm-list-surface" aria-label="任务筛选与记录">
      <DesktopListFilters responsive title="筛选任务" labels={['所属项目', '所属阶段', '任务状态', '执行人', '优先级']}><div className="pm-task-filters">
        <Input
          prefix={<SearchOutlined />}
          placeholder="搜索任务名称、编号或目标"
          allowClear
          value={query.keyword}
          onChange={(e) => {
            handleFilterChange('keyword', e.target.value || undefined);
          }}
        />
        <Select
          placeholder="全部项目"
          value={query.projectId || ''}
          options={projectOptions}
          onChange={(v) => handleFilterChange('projectId', v || undefined)}
          showSearch
          optionFilterProp="label"
          allowClear
        />
        <Select
          placeholder="全部阶段"
          value={query.stageId || ''}
          options={stageOptions}
          onChange={(v) => handleFilterChange('stageId', v || undefined)}
          disabled={!query.projectId}
          showSearch
          optionFilterProp="label"
          allowClear
        />
        <Select
          placeholder="全部状态"
          value={query.status || ''}
          options={statusOptions}
          onChange={(v) => handleFilterChange('status', v || undefined)}
          allowClear
        />
        <Select
          placeholder="全部执行人"
          value={query.owner || ''}
          options={ownerOptions}
          onChange={(v) => handleFilterChange('owner', v || undefined)}
          disabled={mine}
          showSearch
          optionFilterProp="label"
          allowClear
        />
        <Select
          placeholder="全部优先级"
          value={query.priority || ''}
          options={priorityOptions}
          onChange={(v) => handleFilterChange('priority', (v || undefined) as ProjectPriority | undefined)}
          allowClear
        />
        <Button icon={<ReloadOutlined />} onClick={handleReset}>
          重置
        </Button>
      </div></DesktopListFilters>

      <div className="pm-task-content">
        <ListFeedback loading={loading && listLoaded} hasData={listLoaded} error={listError} onRetry={() => void loadTasks(query)} />
        {effectiveView === 'card' ? (
          <Spin spinning={loading}>
            <div className="pm-card-grid pm-task-card-grid">
              {tasks.map((task) => (
                <div className="pm-card pm-task-card" key={task.id}>
                  <div className="pm-card-head">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <h4 className="pm-card-title" title={task.name}>
                        <Button type="link" onClick={() => handleView(task)}>{task.name}</Button>
                      </h4>
                      <div className="pm-card-code">{task.taskCode}</div>
                    </div>
                    <div className="pm-card-tags">
                      {task.priority && <Tag color={priorityColor(task.priority)}>{formatProjectPriority(task.priority)}</Tag>}
                      <StatusTag status={task.status} label={formatTaskStatus(task.status)} />
                    </div>
                  </div>
                  <div className="pm-card-info-grid">
                    <div className="pm-card-info-item">
                      <span className="pm-card-info-label">所属项目</span>
                      <strong className="pm-card-info-value" title={task.projectName}>{task.projectName || '—'}</strong>
                    </div>
                    <div className="pm-card-info-item">
                      <span className="pm-card-info-label">所属阶段</span>
                      <strong className="pm-card-info-value" title={task.stageName}>{task.stageName || '—'}</strong>
                    </div>
                    <div className="pm-card-info-item">
                      <span className="pm-card-info-label">执行人</span>
                      <strong className="pm-card-info-value">{task.owner || '—'}</strong>
                    </div>
                    <div className="pm-card-info-item">
                      <span className="pm-card-info-label">结束日期</span>
                      <strong className="pm-card-info-value">{task.plannedEnd || '—'}</strong>
                    </div>
                    <div className="pm-card-info-item">
                      <span className="pm-card-info-label">实验数</span>
                      <strong className="pm-card-info-value">{task.experimentCount}</strong>
                    </div>
                  </div>
                  <div className="pm-card-actions">
                    <Button type="link" onClick={() => handleView(task)}>查看</Button>
                    <Can permission="project.task.delete"><Popconfirm
                      title="确认删除该任务？"
                      description={task.experimentCount > 0 ? '任务下存在实验，不能删除。' : '删除后不可恢复。'}
                      disabled={task.experimentCount > 0}
                      onConfirm={() => void handleDelete(task)}
                    >
                      <Button type="link" danger disabled={task.experimentCount > 0 || deletingTaskId === task.id} loading={deletingTaskId === task.id}>删除</Button>
                    </Popconfirm></Can>
                  </div>
                </div>
              ))}
              {!loading && !listError && !tasks.length && <Empty description={query.keyword || query.projectId || query.stageId || query.status || query.owner || query.priority ? '暂无符合条件的任务' : '暂无任务'} />}
            </div>
          </Spin>
        ) : (
          <div className="pm-table-scroll">
            <Table
              rowKey="id"
              loading={loading}
              size="small"
              columns={columns}
              dataSource={tasks}
              locale={{ emptyText: listError ? <span /> : <Empty description={query.keyword || query.projectId || query.stageId || query.status || query.owner || query.priority ? '暂无符合条件的任务' : '暂无任务'} /> }}
              pagination={false}
            />
          </div>
        )}
      </div>
      </section>

      <ListPagination current={query.page} pageSize={query.size} total={total}
        onChange={(page, size) => setQuery((prev) => ({ ...prev, page: size !== prev.size ? 1 : page, size }))} />
    </div>
  );
}
