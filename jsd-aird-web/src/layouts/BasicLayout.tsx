import {
  DatabaseOutlined,
  DownOutlined,
  ExperimentOutlined,
  EyeOutlined,
  FileSearchOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  InboxOutlined,
  OrderedListOutlined,
  RobotOutlined,
  AuditOutlined,
  UploadOutlined,
  BankOutlined,
  CheckSquareOutlined,
  SafetyCertificateOutlined,
  ReconciliationOutlined,
  PartitionOutlined,
  ProjectOutlined,
  UnorderedListOutlined,
  LineChartOutlined,
  DoubleLeftOutlined,
  DoubleRightOutlined,
  HomeOutlined,
  LockOutlined,
  LogoutOutlined,
  AppstoreOutlined,
  SettingOutlined,
  UserOutlined,
  ApartmentOutlined,
  SearchOutlined,
  PlusOutlined,
  AimOutlined,
  ArrowLeftOutlined,
  QuestionCircleOutlined,
} from '@ant-design/icons';
import { ProLayout, type MenuDataItem } from '@ant-design/pro-components';
import { App, Avatar, Button, Dropdown, Input, Modal, Result, Typography, type InputRef, type MenuProps } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandMark } from '@/components/brand/BrandMark';
import './desktop-shell.css';
import './sidebar.css';

import { ContentBoundary } from '@/components/loading/ContentBoundary';
import { PrefetchLink } from '@/components/loading/PrefetchLink';
import { RouteScrollRestoration } from '@/components/loading/RouteScrollRestoration';
import { appEnv } from '@/app/config/env';
import { AuthGate } from '@/components/auth/AuthGate';
import { useAppStore } from '@/stores/app-store';
import { useAuthStore } from '@/stores/auth-store';
import { ChangePasswordForm, type PasswordValues } from '@/pages/auth/ChangePasswordForm';
import { HttpError } from '@/services/http/errors';
import { canViewPathWithMenus, filterMenuRoute, firstAccessiblePath, firstAccessibleSystemPath, requiredPermissionForPath } from '@/routes/route-permissions';

const route = {
  path: '/',
  routes: [
    {
      path: '/dashboard',
      name: '工作台',
      icon: <HomeOutlined />,
    },
    {
      path: '/partners',
      name: '客户管理',
      icon: <BankOutlined />,
    },
    {
      path: '/templates',
      name: '模板中心',
      icon: <FileTextOutlined />,
      routes: [
        { path: '/templates/upload', name: '模板上传', icon: <UploadOutlined /> },
        { path: '/templates/library', name: '模板查看', icon: <EyeOutlined /> },
      ],
    },
    {
      path: '/projects',
      name: '项目管理',
      icon: <ProjectOutlined />,
      routes: [
        { path: '/projects/list', name: '项目列表', icon: <UnorderedListOutlined /> },
        { path: '/projects/phases', name: '阶段', icon: <PartitionOutlined /> },
        { path: '/projects/tasks', name: '任务', icon: <CheckSquareOutlined /> },
      ],
    },
    {
      path: '/experiments-root',
      name: '电子实验记录本',
      icon: <ExperimentOutlined />,
      routes: [
        { path: '/experiments/new', name: '在线新建', icon: <PlusOutlined /> },
        { path: '/experiments/upload', name: '文件导入', icon: <UploadOutlined /> },
        { path: '/experiments/list', name: '实验查看', icon: <EyeOutlined /> },
      ],
    },
    {
      path: '/research-test-root',
      name: '研发测试中心',
      icon: <ReconciliationOutlined />,
      routes: [
        { path: '/research-test/upload', name: '报告上传', icon: <UploadOutlined /> },
        { path: '/research-test/reports', name: '报告查看', icon: <EyeOutlined /> },
        { path: '/research-test/standard-upload', name: '测试标准上传', icon: <UploadOutlined /> },
        { path: '/research-test/standards', name: '测试标准查看', icon: <FileTextOutlined /> },
      ],
    },
    {
      path: '/quality',
      name: '品管部数据',
      icon: <SafetyCertificateOutlined />,
      routes: [
        { path: '/quality/upload', name: '品管部数据上传', icon: <UploadOutlined /> },
        { path: '/quality/view', name: '品管部数据查看', icon: <EyeOutlined /> },
      ],
    },
    {
      path: '/spectrum',
      name: 'AI图谱中心',
      icon: <LineChartOutlined />,
      routes: [
        { path: '/spectrum/upload', name: '图谱上传', icon: <UploadOutlined /> },
        { path: '/spectrum/view', name: '图谱查看', icon: <EyeOutlined /> },
      ],
    },
    {
      path: '/production-orders',
      name: '生产单管理',
      icon: <OrderedListOutlined />,
      routes: [
        { path: '/production-orders/upload', name: '生产单上传', icon: <InboxOutlined /> },
        { path: '/production-orders/list', name: '生产单查看', icon: <EyeOutlined /> },
      ],
    },
    {
      path: '/quotations-root',
      name: '报价记录',
      icon: <FileTextOutlined />,
      routes: [
        { path: '/quotations/upload', name: '报价上传', icon: <UploadOutlined /> },
        { path: '/quotations/list', name: '报价查看', icon: <EyeOutlined /> },
      ],
    },
    {
      path: '/ai-assistant',
      name: 'AI研发助手',
      icon: <RobotOutlined />,
      routes: [
        { path: '/knowledge/search', name: '文件检索', icon: <FileSearchOutlined /> },
        { path: '/assistant', name: 'AI工作台', icon: <RobotOutlined /> },
        { path: '/assistant/formula-prediction', name: 'AI配方预测', icon: <AimOutlined /> },
        { path: '/assistant/performance-prediction', name: '性能预测', icon: <LineChartOutlined /> },
        { path: '/assistant/experiment-optimization', name: 'AI实验优化', icon: <ExperimentOutlined /> },
        { path: '/assistant/model-center', name: '模型中心', icon: <LineChartOutlined /> },
      ],
    },
    {
      path: '/knowledge',
      name: '研发知识库',
      icon: <FolderOpenOutlined />,
      routes: [
        { path: '/knowledge/library', name: '资料上传', icon: <FolderOpenOutlined /> },
        { path: '/knowledge/view', name: '知识库查看', icon: <EyeOutlined /> },
      ],
    },
    {
      path: '/data',
      name: '数据中心',
      icon: <DatabaseOutlined />,
      routes: [
        { path: '/data/upload', name: '数据上传', icon: <UploadOutlined /> },
        { path: '/data/view', name: '数据查看', icon: <EyeOutlined /> },
      ],
    },
    {
      path: '/inventory',
      name: '库存管理',
      icon: <AppstoreOutlined />,
      routes: [
        { path: '/inventory/query', name: '库存查询', icon: <EyeOutlined /> },
        { path: '/inventory/rnd', name: '研发库存表', icon: <ExperimentOutlined /> },
        { path: '/inventory/production', name: '生产库存表', icon: <OrderedListOutlined /> },
        { path: '/inventory/samples', name: '发样记录表', icon: <InboxOutlined /> },
        { path: '/inventory/shipments', name: '出货记录表', icon: <UnorderedListOutlined /> },
        { path: '/inventory/stocktakes', name: '月度盘点', icon: <CheckSquareOutlined /> },
      ],
    },
    {
      path: '/system',
      name: '系统设置',
      icon: <SettingOutlined />,
      routes: [
        { path: '/system/users', name: '用户管理', icon: <UserOutlined /> },
        { path: '/system/user-permissions', name: '用户权限配置', icon: <SettingOutlined /> },
        { path: '/system/departments', name: '组织架构管理', icon: <ApartmentOutlined /> },
        { path: '/system/dictionary', name: '基础字典', icon: <FileTextOutlined /> },
        { path: '/system/audit-logs', name: '操作日志', icon: <AuditOutlined /> },
        { path: '/system/parameters', name: '系统参数', icon: <SettingOutlined /> },
      ],
    },
  ],
};

const sectionDescriptions: Record<string, string> = {
  '/dashboard': '看清今天的重点，把研判接到行动。',
  '/partners': '统一管理客户档案、关联项目及沟通记录。',
  '/templates': '上传、查看并管理研发模板。',
  '/projects': '查看项目进展、阶段与待办任务。',
  '/experiments-root': '记录、导入并查看实验数据。',
  '/research-test-root': '管理研发测试报告与测试标准。',
  '/quality': '上传并查看品管部数据。',
  '/spectrum': '上传和查看 AI 图谱数据。',
  '/production-orders': '上传并管理生产单记录。',
  '/quotations-root': '上传并查看报价记录。',
  '/ai-assistant': '使用 AI 工具辅助研发分析。',
  '/knowledge': '管理和检索研发知识资料。',
  '/data': '上传、查看并管理业务数据。',
  '/inventory': '查询库存并维护出入库与盘点记录。',
  '/system': '管理用户、权限和系统配置。',
};

function UserMenu({ profile = false }: { profile?: boolean }) {
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [submittingPassword, setSubmittingPassword] = useState(false);
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const changePassword = useAuthStore((state) => state.changePassword);
  const submitPassword = async (values: PasswordValues) => {
    setSubmittingPassword(true);
    try {
      await changePassword(values.currentPassword, values.newPassword);
      setPasswordOpen(false);
      message.success('密码修改成功');
    } catch (error) {
      message.error(error instanceof HttpError ? error.message : '密码修改失败');
    } finally {
      setSubmittingPassword(false);
    }
  };
  if (!user) return null;
  const initial = (user.displayName || user.username || '用').slice(0, 1);
  const systemSettingsPath = firstAccessibleSystemPath(user.permissions ?? [], user.menuKeys ?? []);
  const items: MenuProps['items'] = [
    { key: 'workbench', icon: <HomeOutlined />, label: '工作台' },
    ...(systemSettingsPath ? [{ key: 'system-settings', icon: <SettingOutlined />, label: '系统设置' }] : []),
    { key: 'change-password', icon: <LockOutlined />, label: '修改密码' },
    { type: 'divider' },
    { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', danger: true },
  ];
  return <><Dropdown
    trigger={['click']}
    menu={{ items, onClick: ({ key }: { key: string }) => {
      if (key === 'workbench') navigate('/dashboard');
      if (key === 'system-settings' && systemSettingsPath) navigate(systemSettingsPath);
      if (key === 'change-password') setPasswordOpen(true);
      if (key === 'logout') void logout();
    } }}
    popupRender={(menu) => <div className="app-user-dropdown">
      <div className="app-user-profile"><Typography.Text strong>{user.displayName || user.username}</Typography.Text><Typography.Text type="secondary">{user.roleName || '未分配角色'}</Typography.Text>{user.email && <Typography.Text type="secondary">{user.email}</Typography.Text>}</div>
      {menu}
    </div>}
  >
    <button type="button" className={`app-user-trigger${profile ? ' app-user-trigger-profile' : ''}`} aria-label="打开用户菜单">
      <Avatar size={profile ? 30 : 34}>{initial}</Avatar>
      {profile && <span className="app-sidebar-user-copy"><strong>{user.displayName || user.username}</strong><span>{user.roleName || '个人工作空间'}</span></span>}
      {profile && <DownOutlined className="app-sidebar-user-chevron" />}
    </button>
  </Dropdown>
    <Modal title="修改密码" open={passwordOpen} onCancel={() => { if (!submittingPassword) setPasswordOpen(false); }} footer={null} destroyOnHidden>
      <ChangePasswordForm onSubmit={submitPassword} submitting={submittingPassword} onCancel={() => setPasswordOpen(false)} />
    </Modal></>;
}

function AppHeaderTools({ permissions, menuKeys }: { permissions: string[]; menuKeys: string[] }) {
  const navigate = useNavigate();
  const searchRef = useRef<InputRef>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const searchInput = searchRef.current;
      if (searchInput && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const search = (value: string) => {
    const query = value.trim();
    if (query) navigate(`/knowledge/search?q=${encodeURIComponent(query)}`);
  };

  return (
    <div className="app-header-tools">
      {canViewPathWithMenus('/knowledge/search', permissions, menuKeys) && <Input
        ref={searchRef}
        className="app-command-search"
        aria-label="全局搜索"
        aria-keyshortcuts="Control+K Meta+K"
        prefix={<SearchOutlined />}
        placeholder="搜索知识库、文档、问题…"
        suffix={<kbd>Ctrl K</kbd>}
        onPressEnter={(event) => search(event.currentTarget.value)}
      />}
      <UserMenu />
    </div>
  );
}

function AccessDenied({ permissions, menuKeys }: { permissions: string[]; menuKeys?: string[] }) {
  const navigate = useNavigate();
  const home = firstAccessiblePath(permissions, menuKeys);
  return <Result status="403" title="暂无权限访问此页面" subTitle="请联系系统管理员开通查看权限" extra={<Button type="primary" onClick={() => navigate(home || '/login', { replace: true })}>{home ? '返回工作台' : '返回登录'}</Button>} />;
}

export function BasicLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const isPartnerDetail = /^\/partners\/[^/]+$/.test(location.pathname);
  const [pageInfo, setPageInfo] = useState({ pathname: '', title: '', description: '' });
  useEffect(() => {
    const main = document.getElementById('main-content');
    if (!main) return;
    const sync = () => {
      const partnerPage = isPartnerDetail ? main.querySelector<HTMLElement>('.cm-partner-detail-page') : null;
      const name = partnerPage?.dataset.partnerName ?? '';
      const detailDescription = partnerPage?.dataset.partnerDescription ?? '';
      const heading = main.querySelector('.upload-workspace-heading, .page-heading, .pm-page-head, .inventory-heading, .research-test-head, .cm-page-head, .dashboard-page-head');
      const description = detailDescription || heading?.querySelector('.ant-typography-secondary, .dashboard-page-desc, .page-description, p')?.textContent?.trim() || '';
      setPageInfo(previous => previous.pathname === location.pathname && previous.title === name && previous.description === description
        ? previous : { pathname: location.pathname, title: name, description });
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(main, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-partner-name', 'data-partner-description'] });
    return () => observer.disconnect();
  }, [isPartnerDetail, location.pathname]);
  const isTemplateWorkspace = /^\/templates\/[^/]+\/workspace$/.test(location.pathname);
  const isExperimentPage = ['/experiments/new', '/experiments/upload', '/experiments/list'].includes(location.pathname);
  const isExperimentWorkspace = /^\/experiments\/template-imports\/[^/]+$/.test(location.pathname)
    || /^\/experiments\/(?!imports\/)[^/]+$/.test(location.pathname) && !isExperimentPage;
  const isDataWorkspace = /^\/data\/(?:import-jobs|assets)\/[^/]+$/.test(location.pathname);
  const isQuotationWorkspace = /^\/quotations\/[^/]+$/.test(location.pathname)
    && !['/quotations/list', '/quotations/upload'].includes(location.pathname);
  const isProjectDocumentWorkspace = /^\/projects\/[^/]+\/documents\/[^/]+$/.test(location.pathname);
  const isKnowledgeWorkbench = location.pathname.startsWith('/knowledge/review/') || location.pathname.startsWith('/knowledge/documents/');
  const isPermissionManagement = location.pathname.startsWith('/system/user-permissions')
    || location.pathname.startsWith('/system/roles');
  const isQualityWorkspace = /^\/quality\/records\/[^/]+$/.test(location.pathname);
  const isResearchTestWorkspace = /^\/research-test\/(?:reports|standards)\/[^/]+$/.test(location.pathname);
  const isProductionUploadWorkspace = /^\/production-orders\/uploads\/[^/]+\/workspace$/.test(location.pathname);
  const isRecognitionWorkspace = /^\/data\/recognition-jobs\/[^/]+$/.test(location.pathname);
  const isWorkspace = isTemplateWorkspace || isExperimentWorkspace || isDataWorkspace || isQuotationWorkspace
    || isQualityWorkspace || isResearchTestWorkspace || isProductionUploadWorkspace || isRecognitionWorkspace;
  const collapsed = useAppStore((state) => state.sidebarCollapsed);
  const setCollapsed = useAppStore((state) => state.setSidebarCollapsed);
  const isAssistant = location.pathname === '/assistant';
  const [assistantNavExpanded, setAssistantNavExpanded] = useState(false);
  const layoutCollapsed = isAssistant ? !assistantNavExpanded : collapsed;
  const changeNavigationCollapsed = useCallback((next: boolean) => {
    if (isAssistant) setAssistantNavExpanded(!next);
    else setCollapsed(next);
  }, [isAssistant, setCollapsed]);
  const user = useAuthStore((state) => state.user);
  const permissions = user?.permissions ?? [];
  const menuKeys = user?.menuKeys;
  const visibleRoute = useMemo(() => filterMenuRoute(route, permissions, menuKeys) ?? { path: '/', routes: [] }, [permissions, menuKeys]);
  const requiredPermission = requiredPermissionForPath(location.pathname);
  const framed = !isWorkspace && !isProjectDocumentWorkspace && !isKnowledgeWorkbench && !isAssistant;
  const section = isExperimentWorkspace ? route.routes.find(item => item.path === '/experiments-root') : route.routes.find(item => location.pathname === item.path || location.pathname.startsWith(`${item.path}/`)
    || ('routes' in item && item.routes?.some(child => location.pathname === child.path || location.pathname.startsWith(`${child.path}/`))));
  const currentPage = section && 'routes' in section ? section.routes?.find(item => item.path === location.pathname)?.name : undefined;
  const isStocktakeDetail = /^\/inventory\/stocktakes\/[^/]+$/.test(location.pathname);
  const isShipmentDetail = location.pathname === '/inventory/shipment-details';
  const pageTitle = isExperimentWorkspace ? '实验记事本' : isStocktakeDetail ? '盘点明细' : isShipmentDetail ? '出货明细' : isPartnerDetail && pageInfo.pathname === location.pathname && pageInfo.title ? pageInfo.title : location.pathname === '/partners' ? '客户列表' : currentPage || section?.name || '研发工作空间';
  const pageDescription = pageInfo.pathname === location.pathname && pageInfo.description
    ? pageInfo.description : isStocktakeDetail ? '查看和核对月度盘点明细。' : isShipmentDetail ? '查看和维护出货记录明细。' : sectionDescriptions[section?.path ?? ''] ?? '';
  const breadcrumbSectionName = isExperimentWorkspace ? '实验记事本' : isStocktakeDetail ? '月度盘点' : isShipmentDetail ? '出货记录表' : section?.name;

  return (
    <AuthGate>
      <div className={`app-shell${framed ? ' app-shell-framed' : ''}${layoutCollapsed ? ' app-shell-sidebar-collapsed' : ''}${isAssistant ? ' app-shell-assistant' : ''}${isPermissionManagement ? ' permission-management-shell' : ''}`}>
      <div className="app-topbar" aria-label="全局工具区">
        <div className="app-location" aria-label="当前位置">
          {location.pathname !== '/dashboard' && <button className="app-page-back" type="button" aria-label="返回上一页" onClick={() => {
            if (/^\/templates\/[^/]+\/workspace$/.test(location.pathname)) navigate('/templates/library');
            else navigate(-1);
          }}><ArrowLeftOutlined /></button>}
          <strong className="app-location-title">{pageTitle}</strong>
          {pageDescription && <span className="app-page-help"><button className="app-page-help-trigger" type="button" aria-label="页面说明" aria-describedby="app-page-help"><QuestionCircleOutlined /></button><span className="app-page-help-popover" id="app-page-help" role="tooltip">{pageDescription}</span></span>}
          {section && location.pathname !== '/dashboard' && <><span className="app-location-separator" aria-hidden="true" /><span className="app-breadcrumb"><span>{breadcrumbSectionName}</span>{pageTitle !== breadcrumbSectionName && <><span aria-hidden="true">/</span><span>{pageTitle}</span></>}</span></>}
        </div>
        <AppHeaderTools permissions={permissions} menuKeys={menuKeys ?? []} />
      </div>
      <ProLayout
        title={appEnv.title || 'AI 研发平台'}
        logo={<BrandMark />}
        menuHeaderRender={() => <div className="app-sidebar-brand"><img className="app-brand-wordmark" src="/brand-logo.png" alt="杰事达" /><span className="app-sidebar-brand-copy"><span className="app-brand-title">{appEnv.title || 'AI 研发平台'}</span>{appEnv.version && <span className="app-sidebar-brand-subtitle" title={`系统版本 ${appEnv.version}`} aria-label={`系统版本 ${appEnv.version}`}>{appEnv.version}</span>}</span></div>}
        menuFooterRender={() => <div className="app-sidebar-footer"><button className="app-sidebar-inner-toggle" type="button" aria-expanded={!layoutCollapsed} aria-label={layoutCollapsed ? '展开侧栏' : '收起侧栏'} onClick={() => changeNavigationCollapsed(!layoutCollapsed)}>{layoutCollapsed ? <DoubleRightOutlined className="app-sidebar-toggle-icon" /> : <DoubleLeftOutlined className="app-sidebar-toggle-icon" />}<span className="app-sidebar-toggle-label">{layoutCollapsed ? '展开侧栏' : '收起侧栏'}</span></button><div className="app-sidebar-profile"><UserMenu profile /></div></div>}
        route={visibleRoute}
        location={{ pathname: location.pathname }}
        selectedKeys={[location.pathname.startsWith('/assistant/model-center') ? '/assistant/model-center' : location.pathname]}
        collapsed={layoutCollapsed}
        onCollapse={changeNavigationCollapsed}
        collapsedButtonRender={false}
        layout="side"
        fixedHeader
        fixSiderbar
        siderWidth={256}
        avatarProps={false}
        actionsRender={false}
        rightContentRender={() => null}
        contentStyle={{ minHeight: 'calc(var(--app-viewport-height, 100vh) - 64px)', padding: 0 }}
        menuItemRender={(item: MenuDataItem & { isUrl: boolean; onClick: () => void }, dom: React.ReactNode, menuProps: { isMobile?: boolean }) => (item.path === '/assistant' ? (
          // Keep the business page mounted, including unsaved edits. The workbench
          // shares its login cookie and uses the same-origin referrer to return.
          <a href="/agent/" target="_blank" rel="noopener" title="在新标签页打开 AI工作台">{dom}</a>
        ) : item.path ? <PrefetchLink to={item.path} onClick={() => {
          if (menuProps.isMobile) item.onClick();
        }}>{dom}</PrefetchLink> : dom)}
      >
        <main
          className={`app-content${isAssistant ? ' app-content-assistant' : ''}${isWorkspace ? ' app-content-workspace' : ''}${isProjectDocumentWorkspace ? ' app-content-project-document-workspace' : ''}${isKnowledgeWorkbench ? ' app-content-knowledge-workbench' : ''}${isPermissionManagement ? ' app-content-permission-management' : ''}`}
          id="main-content"
        >
          {requiredPermission && !canViewPathWithMenus(location.pathname, permissions, menuKeys) ? <AccessDenied permissions={permissions} menuKeys={menuKeys} /> : <ContentBoundary><Outlet /><RouteScrollRestoration /></ContentBoundary>}
        </main>
      </ProLayout>
      </div>
    </AuthGate>
  );
}
