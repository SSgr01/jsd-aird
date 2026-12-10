import {
  AppstoreOutlined,
  ProjectOutlined,
} from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { useMemo } from 'react';
import { useBusinessQuery } from '@/services/query/use-business-query';
import { useAuthStore } from '@/stores/auth-store';
import { canViewPathWithMenus } from '@/routes/route-permissions';

import { inventoryApi } from '@/services/inventory/inventory-api';
import { listExperiments, type ExperimentSummary } from '@/services/experiments/experiment-api';
import { getProjects, getTasks } from '@/services/project/project-api';
import { ResearchBriefings } from './ResearchBriefings';
import './dashboard-prototype.css';

interface StatMetric {
  key: string;
  label: string;
  value: number;
  to: string;
}

interface DashboardModule {
  key: string;
  title: string;
  entryName?: string;
  items: DashboardModuleItem[];
  emptyHint: string;
  to: string;
}

interface DashboardModuleItem {
  key: string;
  title: string;
  meta?: string;
  badge?: string;
  to?: string;
}

const DASHBOARD_STATS: StatMetric[] = [
  {
    key: 'projects',
    label: '我的项目',
    value: 0,
    to: '/projects/list?mine=1',
  },
  {
    key: 'tasks',
    label: '我的任务',
    value: 0,
    to: '/projects/tasks?mine=1',
  },
  {
    key: 'experiments',
    label: '最近实验',
    value: 0,
    to: '/experiments/list',
  },
  {
    key: 'pending-review',
    label: '待审核',
    value: 0,
    to: '/experiments/list?status=PENDING_REVIEW',
  },
  {
    key: 'to-be-filled',
    label: '待完善',
    value: 0,
    to: '/experiments/list?status=RETURNED',
  },
  {
    key: 'inventory',
    label: '库存/复用',
    value: 0,
    to: '/inventory/query',
  },
];

const DASHBOARD_MODULES: DashboardModule[] = [
  {
    key: 'my-projects',
    title: '我的项目',
    items: [],
    emptyHint: '进入项目模块',
    entryName: '项目',
    to: '/projects/list?mine=1',
  },
  {
    key: 'pending-review',
    title: '待审核事项',
    items: [],
    emptyHint: '进入审核模块',
    entryName: '审核',
    to: '/experiments/list?status=PENDING_REVIEW',
  },
  {
    key: 'to-be-filled',
    title: '待完善数据',
    items: [],
    emptyHint: '进入完善模块',
    entryName: '数据完善',
    to: '/experiments/list?status=RETURNED',
  },
  {
    key: 'inventory',
    title: '库存/临期提醒',
    items: [],
    emptyHint: '进入提醒模块',
    entryName: '库存',
    to: '/inventory/query',
  },
  {
    key: 'my-tasks',
    title: '我的任务',
    items: [],
    emptyHint: '进入任务模块',
    entryName: '任务',
    to: '/projects/tasks?mine=1',
  },
  {
    key: 'recent-experiments',
    title: '最近实验',
    items: [],
    emptyHint: '进入实验模块',
    entryName: '实验',
    to: '/experiments/list',
  },
];

function fmtNumber(value: number): string {
  return value >= 1000 ? value.toLocaleString() : String(value);
}

function experimentItem(item: ExperimentSummary): DashboardModuleItem {
  return {
    key: item.id,
    title: item.title,
    meta: item.experimentNo,
    badge: item.status === 'PENDING_REVIEW' ? '待审核' : item.status === 'RETURNED' ? '待完善' : '实验',
    to: `/experiments/${item.id}`,
  };
}

function MetricCard({ metric }: { metric: StatMetric }) {
  return (
    <Link to={metric.to} className="dashboard-stat">
      <div className="dashboard-stat-body">
        <div className="dashboard-stat-label">{metric.label}</div>
        <div className="dashboard-stat-value">{fmtNumber(metric.value)}</div>
      </div>
    </Link>
  );
}

function EmptyModule({ label, entryName, to }: { label: string; entryName?: string; to: string }) {
  return (
    <div className="dashboard-module-empty">
      <AppstoreOutlined className="dashboard-module-empty-icon" />
      <div className="dashboard-module-empty-text">{label}</div>
      <Link to={to} className="dashboard-module-empty-cta">进入模块{entryName ? `“${entryName}”` : ''}</Link>
    </div>
  );
}

function ModuleCard({ module }: { module: DashboardModule }) {
  const hasItems = module.items.length > 0;
  return (
    <section className="dashboard-module">
      <header className="dashboard-module-head">
        <h4 className="dashboard-module-title">{module.title}</h4>
        <Link to={module.to} className="dashboard-module-more">查看全部</Link>
      </header>
      <div className={`dashboard-module-body${hasItems ? ' has-items' : ' is-empty'}`}>
        {hasItems ? (
          <ul className="dashboard-module-list">
            {module.items.map((item) => (
              <li key={item.key} className="dashboard-module-item">
                {item.to ? (
                  <Link to={item.to} className="dashboard-module-item-main">
                    <span className="dashboard-module-item-title">{item.title}</span>
                    {item.meta ? <span className="dashboard-module-item-meta">{item.meta}</span> : null}
                  </Link>
                ) : (
                  <span className="dashboard-module-item-main">
                    <span className="dashboard-module-item-title">{item.title}</span>
                    {item.meta ? <span className="dashboard-module-item-meta">{item.meta}</span> : null}
                  </span>
                )}
                {item.badge ? (
                  <span className="dashboard-module-item-badge">{item.badge}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyModule label="暂无相关事项" entryName={module.entryName} to={module.to} />
        )}
      </div>
    </section>
  );
}

export function DashboardPage() {
  const user = useAuthStore(state => state.user);
  const canOpen = (path: string) => Boolean(user && canViewPathWithMenus(path.split('?')[0]!, user.permissions, user.menuKeys));
  const projectsQuery = useBusinessQuery('projects', {mine:true,page:1,size:6}, signal=>getProjects({mine:true,page:1,size:6},signal), { enabled: canOpen('/projects/list') });
  const tasksQuery = useBusinessQuery('tasks', {mine:true,page:1,size:6}, signal=>getTasks({mine:true,page:1,size:6},signal), { enabled: canOpen('/projects/tasks') });
  const experimentsQuery = useBusinessQuery('experiments', {page:1,size:6}, signal=>listExperiments({page:1,size:6},signal), { enabled: canOpen('/experiments/list') });
  const pendingQuery = useBusinessQuery('experiments', {status:'PENDING_REVIEW',page:1,size:6}, signal=>listExperiments({status:'PENDING_REVIEW',page:1,size:6},signal), { enabled: canOpen('/experiments/list') });
  const returnedQuery = useBusinessQuery('experiments', {status:'RETURNED',page:1,size:6}, signal=>listExperiments({status:'RETURNED',page:1,size:6},signal), { enabled: canOpen('/experiments/list') });
  const inventoryQuery = useBusinessQuery('inventory', {page:1,size:100}, signal=>inventoryApi.balances({page:1,size:100},signal), { enabled: canOpen('/inventory/query') });
  const projects = projectsQuery.data?.items ?? []; const projectTotal = projectsQuery.data?.total ?? 0;
  const tasks = tasksQuery.data?.items ?? []; const taskTotal = tasksQuery.data?.total ?? 0;
  const experiments = experimentsQuery.data?.items ?? []; const experimentTotal = experimentsQuery.data?.total ?? 0;
  const pendingReviews = pendingQuery.data?.items ?? []; const pendingReviewTotal = pendingQuery.data?.total ?? 0;
  const returnedExperiments = returnedQuery.data?.items ?? []; const returnedTotal = returnedQuery.data?.total ?? 0;
  const inventoryAlertTotal = inventoryQuery.data ? inventoryQuery.data.summary.lowStockCount + inventoryQuery.data.summary.outOfStockCount : 0;
  const inventoryReminders = useMemo(() => (inventoryQuery.data?.items ?? []).filter(item=>item.alertStatus!=='NORMAL').slice(0,6).map(item=>({key:item.scope+'-'+item.productId,title:item.productName+' · '+(item.alertStatus==='NEGATIVE_STOCK'?'负库存':item.alertStatus==='LOW_STOCK'?'低库存':'无库存'),meta:item.productCode+' / '+item.quantityKg+' KG',badge:'库存提醒',to:'/inventory/query'})), [inventoryQuery.data]);

  const dashboardStats = useMemo(() => DASHBOARD_STATS.map((metric) => ({
    ...metric,
    value: {
      projects: projectTotal,
      tasks: taskTotal,
      experiments: experimentTotal,
      'pending-review': pendingReviewTotal,
      'to-be-filled': returnedTotal,
      inventory: inventoryAlertTotal,
    }[metric.key] ?? 0,
  })), [projectTotal, taskTotal, experimentTotal, pendingReviewTotal, returnedTotal, inventoryAlertTotal]);

  const dashboardModules = useMemo(
    () => DASHBOARD_MODULES.map((module) => ({
      ...module,
      items: {
        'my-projects': projects.map((item) => ({ key: item.id, title: item.name, meta: item.projectCode, badge: '项目', to: `/projects/${item.id}` })),
        'pending-review': pendingReviews.map(experimentItem),
        'to-be-filled': returnedExperiments.map(experimentItem),
        inventory: inventoryReminders,
        'my-tasks': tasks.map((item) => ({ key: item.id, title: item.name, meta: item.projectName, badge: '任务', to: '/projects/tasks?mine=1' })),
        'recent-experiments': experiments.map(experimentItem),
      }[module.key] ?? [],
    })),
    [projects, pendingReviews, returnedExperiments, inventoryReminders, tasks, experiments],
  );

  return (
    <div className="dashboard-page">
      <header className="dashboard-page-head">
        <div>
          <h1 className="dashboard-page-title">工作台</h1>
          <p className="dashboard-page-desc">看清今天的重点，把研判接到行动。</p>
        </div>
        <div className="dashboard-page-extra">
          <time className="dashboard-page-date">{new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date())}</time>
        </div>
      </header>

      <section className="dashboard-stats">
        {dashboardStats.filter(metric => canOpen(metric.to)).map((metric) => (
          <MetricCard key={metric.key} metric={metric} />
        ))}
      </section>

      <ResearchBriefings />

      <section className="dashboard-modules">
        <div className="dashboard-modules-row dashboard-modules-row-primary">
          {[dashboardModules[0]!, dashboardModules[4]!, dashboardModules[5]!].filter(module => canOpen(module.to)).map(module => <ModuleCard key={module.key} module={module} />)}
        </div>
        <div className="dashboard-modules-row dashboard-modules-row-secondary">
          {dashboardModules.slice(1, 4).filter(module => canOpen(module.to)).map((m) => (
            <ModuleCard key={m.key} module={m} />
          ))}
        </div>
      </section>


      <div className="dashboard-page-footer" aria-hidden="true">
        <ProjectOutlined /> <span>研发数据中台 · 一站式工作台</span>
      </div>
    </div>
  );
}
