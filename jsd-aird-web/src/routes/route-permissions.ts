export const permissionLabels: Record<string, string> = {
  'system.user.view': '查看用户管理',
  'system.role.view': '查看角色权限',
  'system.permission.manage': '配置权限',
  'system.audit.view': '查看操作日志',
  'customer.view': '查看客户管理',
  'customer.create': '新建客户（customer.create）',
  'customer.update': '编辑客户（customer.update）',
  'customer.delete': '删除客户资料（customer.delete）',
  'project.view': '查看项目管理',
  'project.create': '新建项目（project.create）',
  'project.update': '编辑项目（project.update）',
  'project.copy': '复制项目（project.copy）',
  'project.delete': '删除项目（project.delete）',
  'project.assign': '关联项目资料/分配项目成员（project.assign）',
  'experiment.view': '查看实验记录本',
  'experiment.create': '新建实验记录（experiment.create）',
  'experiment.update': '编辑实验记录（experiment.update）',
  'experiment.delete': '删除实验记录（experiment.delete）',
  'experiment.submit': '提交实验审核（experiment.submit）',
  'experiment.approve': '通过实验审核（experiment.approve）',
  'experiment.review': '退回/作废实验记录（experiment.review）',
  'research-test.report.view': '查看综合测试报告',
  'research-test.report.create': '新建综合测试报告',
  'research-test.report.update': '编辑综合测试报告',
  'research-test.report.delete': '删除综合测试报告',
  'research-test.report.submit': '提交综合测试报告审核',
  'research-test.report.approve': '审核综合测试报告',
  'research-test.report.publish': '发布综合测试报告',
  'research-test.report.export': '导出综合测试报告',
  'research-test.standard.view': '查看测试标准',
  'research-test.standard.create': '新建测试标准',
  'research-test.standard.update': '编辑测试标准',
  'research-test.standard.delete': '删除测试标准',
  'research-test.standard.submit': '提交测试标准审核',
  'research-test.standard.approve': '审核测试标准',
  'research-test.standard.publish': '发布测试标准',
  'research-test.standard.export': '导出测试标准',
  'knowledge.view': '查看研发知识库',
  'knowledge.upload': '上传知识文档（knowledge.upload）',
  'knowledge.create': '新建知识文档（knowledge.create）',
  'knowledge.update': '编辑/移动知识文档（knowledge.update）',
  'knowledge.delete': '删除知识文档（knowledge.delete）',
  'knowledge.submit': '提交知识文档审核（knowledge.submit）',
  'knowledge.review': '查看知识审核',
  'knowledge.approve': '通过知识文档审核（knowledge.approve）',
  'knowledge.publish': '发布知识文档（knowledge.publish）',
  'knowledge.export': '导出知识文档（knowledge.export）',
  'knowledge.download': '下载知识文档（knowledge.download）',
  'template.view': '查看模板中心（template.view）',
  'template.create': '新建模板（template.create）',
  'template.update': '编辑模板/移动分类/新建修订（template.update）',
  'template.upload': '上传模板文件（template.upload）',
  'template.copy': '复制模板（template.copy）',
  'template.recognition': '识别与复核模板字段（template.recognition）',
  'template.review': '提交/通过/驳回模板审核（template.review）',
  'template.publish': '发布模板（template.publish）',
  'template.rollback': '回退历史模板版本（template.rollback）',
  'template.delete': '删除/停用模板（template.delete）',
  'template.export': '导出模板（template.export）',
  'category.create': '新建模板分类（category.create）',
  'category.update': '编辑模板分类（category.update）',
  'category.delete': '删除模板分类（category.delete）',
  'production.view': '查看生产单',
  'production.create': '新建生产单（production.create）',
  'production.update': '编辑生产单草稿（production.update）',
  'production.delete': '删除生产单（production.delete）',
  'production.submit': '提交生产单（production.submit）',
  'production.cancel': '取消生产单（production.cancel）',
  'production.export': '导出生产单（production.export）',
  'quotation.view': '查看报价记录',
  'quotation.create': '上传报价记录（quotation.create）',
  'quotation.edit': '编辑报价记录（quotation.edit）',
  'quotation.submit': '提交报价审核（quotation.submit）',
  'quotation.review': '审核报价记录（quotation.review）',
  'quotation.delete': '删除报价记录（quotation.delete）',
  'inventory.view': '查看库存（inventory.view）',
  'inventory.create': '新增库存业务（inventory.create）',
  'inventory.update': '维护库存策略（inventory.update）',
  'inventory.reverse': '冲销库存流水（inventory.reverse）',
  'data.view': '查看数据中心',
  'data.create': '新建/导入数据任务（data.create）',
  'data.update': '编辑数据任务（data.update）',
  'data.delete': '删除数据（data.delete）',
  'data.submit': '提交数据导入（data.submit）',
  'data.approve': '审核训练数据（data.approve）',
  'data.export': '导出数据（data.export）',
  'data.download': '下载数据（data.download）',
  'quality.view': '查看品管数据（quality.view）',
  'quality.upload': '上传品管源文件（quality.upload）',
  'quality.create': '新增品管数据（quality.create）',
  'quality.update': '编辑/移动品管数据（quality.update）',
  'quality.delete': '删除品管数据（quality.delete）',
  'quality.publish': '发布品管版本（quality.publish）',
  'quality.export': '导出品管数据（quality.export）',
  'spectrum.view': '查看图谱中心',
  'spectrum.create': '新建图谱（spectrum.create）',
  'spectrum.update': '编辑图谱（spectrum.update）',
  'spectrum.delete': '删除图谱（spectrum.delete）',
  'spectrum.export': '导出图谱（spectrum.export）',
  'spectrum.download': '下载谱图数据（spectrum.download）',
  'ai.use': '使用 AI 研发助手',
  'ai.modeling.read': '使用建模工具',
  'ai.modeling.manage': '管理指标清单',
  'ai.config.manage': '管理 AI 配置',
  'ai.model.read': '查看模型',
  'ai.model.publish': '发布与回退模型',
  'ai.training.operate': '操作训练任务',
  'ai.data.review': '审查训练数据',
  'ai.performance.predict': '性能预测',
  'ai.formula.predict': '配方预测',
  'ai.experiment.optimize': '实验优化',
  'ops.file.upload': '上传文件（ops.file.upload）',
  'ops.file.download': '下载文件（ops.file.download）',
};

const moduleLabels: Record<string, string> = {
  system: '系统设置',
  customer: '客户管理',
  project: '项目管理',
  template: '模板中心',
  experiment: '实验记录本',
  'research-test': '研发测试中心',
  production: '生产管理',
  inventory: '库存管理',
  knowledge: '研发知识库',
  data: '数据中心',
  quality: '品管部数据',
  spectrum: 'AI图谱中心',
  ai: 'AI研发助手',
  ops: '文件管理',
};

export function moduleDisplayLabel(module: string): string {
  return moduleLabels[module.trim().toLowerCase()] || module;
}

export function riskDisplayLabel(risk: string): string {
  return { LOW: '低风险', MEDIUM: '中风险', HIGH: '高风险', CRITICAL: '极高风险' }[risk] || risk;
}

/**
 * Upload workspaces double as their module's record list, so a module view
 * grant must be enough to open the page. The page itself hides the drop zone
 * and the submit button unless the matching upload operation was granted.
 */
export const uploadWorkspaceViewPermissions: Record<string, string> = {
  '/templates/upload': 'template.view',
  '/experiments/new': 'experiment.view',
  '/experiments/upload': 'experiment.view',
  '/research-test/upload': 'research-test.report.view',
  '/research-test/standard-upload': 'research-test.standard.view',
  '/quality/upload': 'quality.view',
  '/spectrum/upload': 'spectrum.view',
  '/production-orders/upload': 'production.view',
  '/knowledge/library': 'knowledge.view',
  '/data/upload': 'data.view',
};

/** Permission that grants read-only entry to an upload workspace. */
export function uploadWorkspaceViewPermission(pathname: string): string | undefined {
  const path = pathname.split('?')[0]?.replace(/\/$/, '') || '/';
  if (path.startsWith('/knowledge/upload-tasks/')) return 'knowledge.view';
  return uploadWorkspaceViewPermissions[path];
}

export function requiredPermissionForPath(pathname: string): string | undefined {
  // Pure menu group: its visibility is determined by accessible children.
  if (pathname === '/research-test-root') return undefined;
  const path = pathname.replace(/\/$/, '') || '/';
  if (path === '/assistant/model-center') return undefined;
  if (path === '/assistant/performance-prediction') return 'ai.performance.predict';
  if (path === '/assistant/formula-prediction') return 'ai.formula.predict';
  if (path === '/assistant/experiment-optimization') return 'ai.experiment.optimize';
  if (path === '/assistant' || path.startsWith('/assistant/') || path === '/knowledge/search') return 'ai.use';
  if (path === '/knowledge/library' || path.startsWith('/knowledge/upload-tasks/')) return 'knowledge.upload';
  if (path === '/data/upload') return 'data.view';
  if (path === '/quality/upload') return 'quality.upload.create';
  if (path === '/quality/view' || path.startsWith('/quality/records/')) return 'quality.view';
  if (path.startsWith('/system/users')) return 'system.user.view';
  if (path.startsWith('/system/departments')) return 'system.user.view';
  if (path.startsWith('/system/roles') || path.startsWith('/system/user-permissions')) return 'system.permissions.view';
  if (path.startsWith('/system/dictionary')) return 'system.dictionary.view';
  if (path.startsWith('/system/parameters')) return 'system.parameters.view';
  if (path.startsWith('/system/audit-logs')) return 'system.audit.view';
  if (path.startsWith('/system/dictionary')) return 'system.dictionary.manage';
  if (path.startsWith('/system/parameters')) return 'system.parameter.manage';
  if (path.startsWith('/partners')) return 'customer.view';
  if (path.startsWith('/projects')) return 'project.view';
  if (path === '/experiments/upload') return 'eln.upload.create';
  if (path === '/experiments/new') return 'experiment.view';
  if (path.startsWith('/experiments')) return 'experiment.view';
  if (path === '/research-test/upload') return 'research-test.report.upload.create';
  if (path === '/research-test/standard-upload') return 'research-test.standard.upload.create';
  if (path.startsWith('/research-test/standards')) return 'research-test.standard.view';
  if (path.startsWith('/research-test')) return 'research-test.report.view';
  if (path.startsWith('/knowledge/review')) return 'knowledge.review';
  if (path.startsWith('/knowledge')) return 'knowledge.view';
  if (path === '/templates/upload') return 'template.upload.create';
  if (path.startsWith('/templates') || path.startsWith('/render/import')) return 'template.view';
  if (path === '/production-orders/upload') return 'production.upload.create';
  if (path.startsWith('/production-orders')) return 'production.view';
  if (path === '/quotations/upload') return 'quotation.create';
  if (path.startsWith('/quotations')) return 'quotation.view';
  if (path.startsWith('/inventory')) return 'inventory.view';
  if (path.startsWith('/data')) return 'data.view';
  if (path === '/spectrum/chat') return 'ai.use';
  if (path === '/spectrum/upload') return 'spectrum.upload.create';
  if (path.startsWith('/spectrum')) return 'spectrum.view';
  return undefined;
}

export function canViewPath(pathname: string, permissions: string[]): boolean {
  return canViewPathWithMenus(pathname, permissions);
}

export function requiredMenuForPath(pathname: string): string | undefined {
  const path = pathname.replace(/\/$/, '') || '/';
  if (path === '/dashboard') return 'workbench';
  if (path.startsWith('/partners')) return 'customer.list';
  if (path === '/projects/phases') return 'project.stage';
  if (path === '/projects/tasks') return 'project.task';
  if (path.startsWith('/projects')) return 'project.list';
  if (path === '/experiments/new') return 'eln.create';
  if (path === '/experiments/upload') return 'eln.upload';
  if (path.startsWith('/experiments')) return 'eln.view';
  if (path.startsWith('/knowledge/search')) return 'ai.search';
  if (path === '/assistant/model-center') return 'ai.model';
  if (path === '/assistant/performance-prediction') return 'ai.performance';
  if (path === '/assistant/formula-prediction') return 'ai.formula';
  if (path === '/assistant/experiment-optimization') return 'ai.optimization';
  if (path.startsWith('/assistant')) return 'ai.qa';
  if (path === '/research-test/upload') return 'research-test.report.upload';
  if (path.startsWith('/research-test/reports')) return 'research-test.report.view';
  if (path === '/research-test/standard-upload') return 'research-test.standard.upload';
  if (path.startsWith('/research-test/standards')) return 'research-test.standard';
  if (path.startsWith('/knowledge/review')) return 'knowledge.review';
  if (path.startsWith('/knowledge/library') || path.startsWith('/knowledge/upload-tasks/')) return 'knowledge.upload';
  if (path.startsWith('/knowledge')) return 'knowledge.view';
  if (path.startsWith('/templates/upload')) return 'template.upload';
  if (path.startsWith('/templates') || path.startsWith('/render/import')) return 'template.view';
  if (path.startsWith('/quality/upload')) return 'quality.upload';
  if (path.startsWith('/quality')) return 'quality.view';
  if (path.startsWith('/production-orders/upload')) return 'production.upload';
  if (path.startsWith('/production-orders')) return 'production.view';
  if (path.startsWith('/quotations/upload')) return 'quotation.upload';
  if (path.startsWith('/quotations')) return 'quotation.view';
  if (path.startsWith('/inventory/query')) return 'inventory.query';
  if (path.startsWith('/inventory/rnd')) return 'inventory.rnd';
  if (path.startsWith('/inventory/production')) return 'inventory.production';
  if (path.startsWith('/inventory/samples')) return 'inventory.sample';
  if (path.startsWith('/inventory/shipments')) return 'inventory.shipment';
  if (path.startsWith('/data/upload')) return 'data.upload';
  if (path.startsWith('/data')) return 'data.view';
  if (path.startsWith('/spectrum/upload')) return 'spectrum.upload';
  if (path === '/spectrum/chat') return 'ai.qa';
  if (path.startsWith('/spectrum')) return 'spectrum.view';
  if (path.startsWith('/system/users')) return 'system.users';
  if (path.startsWith('/system/departments')) return 'system.users';
  if (path.startsWith('/system/user-permissions') || path.startsWith('/system/roles')) return 'system.permissions';
  if (path.startsWith('/system/dictionary')) return 'system.dictionary';
  if (path.startsWith('/system/audit-logs')) return 'system.audit';
  if (path.startsWith('/system/parameters')) return 'system.parameters';
  return undefined;
}

export function hasMenu(required: string, menuKeys: string[]): boolean {
  return menuKeys.includes(required);
}

function hasPageOperation(menu: string, permissions: string[]): boolean {
  return permissions.some((permission) =>
    (permission.startsWith(`${menu}.`) && !permission.endsWith('.view'))
    || (menu === 'template.upload' && permission === 'template.create'));
}

export function canViewPathWithMenus(pathname: string, permissions: string[], menuKeys?: string[]): boolean {
  const path = pathname.split('?')[0]?.replace(/\/$/, '') || '/';
  if (path === '/knowledge/view') {
    if (menuKeys !== undefined) return menuKeys.includes('knowledge.view') || menuKeys.includes('knowledge.review');
    return hasPermission('knowledge.view', permissions) || hasPermission('knowledge.review', permissions);
  }
  // Upload workspaces stay reachable for read-only roles: the page renders the
  // upload history, while the upload controls require their own operation grant.
  const menu = requiredMenuForPath(pathname);
  // In the v2 model only an explicitly resolved menu opens a page. Atomic
  // operations do not restore a menu removed by an administrator.
  if (menuKeys !== undefined && menu) return hasMenu(menu, menuKeys);
  const uploadView = uploadWorkspaceViewPermission(path);
  if (uploadView && hasPermission(uploadView, permissions)) return true;
  if (menu && hasPageOperation(menu, permissions)) return true;
  if (path === '/assistant/model-center') {
    return hasPermission('ai.model.read', permissions) || hasPermission('ai.modeling.read', permissions);
  }
  const required = requiredPermissionForPath(pathname);
  return required === undefined || hasPermission(required, permissions);
}

/**
 * Experiment actions are intentionally hierarchical in the UI: a user who
 * can create, edit, submit, review, approve, or delete an experiment must be
 * able to open the experiment workspace and its list. This keeps the menu,
 * route guard, and the backend role policy aligned for IAM role overrides.
 */
export function hasPermission(required: string, permissions: string[]): boolean {
  if (permissions.includes(required)) return true;
  if (required.startsWith('research-test.report.view.')) {
    return permissions.includes(required.replace('research-test.report.view.', 'research-test.report.'));
  }
  if (required === 'ai.use' && permissions.some((permission) => permission.startsWith('ai.qa.'))) return true;
  if ((required === 'knowledge.review' || required === 'knowledge.upload')
    && permissions.some((permission) => permission.startsWith(`${required}.`))) return true;
  if (required.endsWith('.view') && permissions.some((permission) => permission.startsWith(`${required}.`))) return true;
  if (required === 'experiment.view') {
    return permissions.some((permission) => [
      'experiment.create', 'experiment.update', 'experiment.submit',
      'experiment.approve', 'experiment.review', 'experiment.delete',
    ].includes(permission) || permission.startsWith('eln.view.') || permission.startsWith('eln.create.') || permission.startsWith('eln.upload.'));
  }
  if (required === 'production.view') {
    return permissions.some((permission) => [
      'production.create', 'production.update', 'production.delete',
      'production.submit', 'production.cancel', 'production.export',
    ].includes(permission) || permission.startsWith('production.upload.'));
  }
  if (required === 'quotation.view') {
    return permissions.some((permission) => ['quotation.create', 'quotation.edit', 'quotation.delete'].includes(permission));
  }
  if (required === 'research-test.report.view') return permissions.some((permission) => permission.startsWith('research-test.report.'));
  if (required === 'research-test.standard.view') return permissions.some((permission) => permission.startsWith('research-test.standard.'));
  return false;
}

export function firstAccessiblePath(permissions: string[], menuKeys?: string[]): string | null {
  if (
    (hasPermission('ai.model.read', permissions) || hasPermission('ai.modeling.read', permissions))
    && canViewPathWithMenus('/assistant/model-center', permissions, menuKeys)
  ) return '/assistant/model-center';
  const candidates = [
    ['/assistant', 'ai.use'],
    ['/assistant/model-center', 'ai.model.read'],
    ['/assistant/performance-prediction', 'ai.performance.predict'],
    ['/projects/list', 'project.view'],
    ['/templates/library', 'template.view'],
    ['/knowledge/view', 'knowledge.view'],
    ['/knowledge/view', 'knowledge.review'],
    ['/experiments/list', 'experiment.view'],
    ['/research-test/reports', 'research-test.report.view'],
    ['/production-orders/list', 'production.view'],
    ['/quotations/list', 'quotation.view'],
    ['/data/view', 'data.view'],
    ['/quality/view', 'quality.view'],
    ['/spectrum/view', 'spectrum.view'],
    ['/partners', 'customer.view'],
    ['/system/users', 'system.user.view'],
  ] as const;
  return candidates.find(([path, permission]) => canViewPathWithMenus(path, permissions, menuKeys) && hasPermission(permission, permissions))?.[0] ?? null;
}

const systemMenuPaths = [
  '/system/users',
  '/system/departments',
  '/system/user-permissions',
  '/system/dictionary',
  '/system/audit-logs',
  '/system/parameters',
];

/** Returns the first system-settings page the user may open, or undefined to hide the entry. */
export function firstAccessibleSystemPath(permissions: string[], menuKeys: string[] = []): string | undefined {
  return systemMenuPaths.find((path) => canViewPathWithMenus(path, permissions, menuKeys));
}

type MenuRoute = {
  path?: string;
  name?: string;
  icon?: unknown;
  routes?: MenuRoute[];
  [key: string]: unknown;
};

export function filterMenuRoute(route: MenuRoute, permissions: string[], menuKeys?: string[]): MenuRoute | null {
  const children = route.routes?.map((child) => filterMenuRoute(child, permissions, menuKeys)).filter((child): child is MenuRoute => child !== null);
  // A group route is only a container. Its visibility follows its surviving
  // children; requiring one specific child key here would hide sibling-only roles.
  if (route.path && !route.routes) {
    if (route.path === '/knowledge/view') {
      if (!canViewPathWithMenus(route.path, permissions, menuKeys)) return null;
      return { ...route };
    }
    const menu = menuKeys !== undefined ? requiredMenuForPath(route.path) : undefined;
    if (menu && !hasMenu(menu, menuKeys!)) return null;
    if (!menu && !canViewPath(route.path, permissions)) return null;
  }
  if (route.routes && (!children || children.length === 0)) return null;
  return { ...route, ...(route.routes ? { routes: children } : {}) };
}
