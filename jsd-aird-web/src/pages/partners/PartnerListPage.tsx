import { DesktopListFilters } from '@/components/list-controls/DesktopListFilters';
import { ListEmptyState } from '@/components/list-controls/ListEmptyState';
import { ListFeedback } from '@/components/loading/ListQueryFeedback';
import { useRequestGuard } from '@/services/query/use-request-guard';
import { AppstoreOutlined, CopyOutlined, DownloadOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { App, Button, Checkbox, Input, Pagination, Popconfirm, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import * as XLSX from 'xlsx';
import { createPartner, deletePartner, getPartners } from '@/services/partners/partner-api';
import type { BusinessPartner } from '@/services/partners/partner-api';
import { errorMessage } from '@/services/http/errors';
import { useAuthStore } from '@/stores/auth-store';
import { PartnerPrototypeModal } from './PartnerPrototypeModals';
import './partner-pages.css';
import './partner-0730.css';
import './partner-prototype.css';
import './partner-list-table.css';
import '@/styles/management-list.css';

const customerLevels = ['未分类', '重点客户', '普通客户', '潜在客户'];
const cooperationStatuses = ['潜在客户', '需求沟通', '合作中', '暂停', '已结束'];
const levelColorMap: Record<string, string> = {
  重点客户: 'red',
  普通客户: 'blue',
  潜在客户: 'default',
};
const statusTagClassMap: Record<string, string> = {
  合作中: 'status-in_progress',
  需求沟通: 'status-pending',
  暂停: 'status-paused',
  已结束: 'status-completed',
  潜在客户: 'status-not_started',
};
const statusTagClass = (value?: string) => `pm-tag ${statusTagClassMap[value ?? ''] ?? 'status-not_started'}`;
const DEFAULT_PAGE_SIZE = 10;
const CUSTOMER_TABLE_MIN_WIDTH = 1180;
const CUSTOMER_TABLE_MIN_VIEWPORT_WIDTH = 1440;

type PartnerFilterOptions = {
  industries: string[];
  customerLevels: string[];
  cooperationStatuses: string[];
  owners: string[];
};

const uniqueText = (values: Array<string | undefined>) => [...new Set(
  values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)),
)];

export function PartnerListPage() {
  const permissions = useAuthStore((state) => state.user?.permissions ?? []);
  const can = (action: string) => permissions.includes(`customer.list.${action}`);
  const [rows, setRows] = useState<BusinessPartner[]>([]);
  const [keyword, setKeyword] = useState('');
  const [industry, setIndustry] = useState<string>();
  const [level, setLevel] = useState<string>();
  const [cooperation, setCooperation] = useState<string>();
  const [owner, setOwner] = useState<string>();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [copying, setCopying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const copyingRef = useRef(false);
  const [filterOptions, setFilterOptions] = useState<PartnerFilterOptions>({
    industries: [],
    customerLevels,
    cooperationStatuses,
    owners: [],
  });
  const [modal, setModal] = useState<{
    mode: 'customer' | 'followup';
    partner?: BusinessPartner;
  }>();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedPartnersById, setSelectedPartnersById] = useState<Record<string, BusinessPartner>>({});
  const [viewMode, setViewMode] = useState<'table' | 'card'>('table');
  const listRef = useRef<HTMLDivElement>(null);
  const [compactView, setCompactView] = useState(true);
  const effectiveViewMode = compactView ? 'card' : viewMode;
  useEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const updateView = () => setCompactView(
      element.clientWidth < CUSTOMER_TABLE_MIN_WIDTH || window.innerWidth < CUSTOMER_TABLE_MIN_VIEWPORT_WIDTH,
    );
    const observer = new ResizeObserver(updateView);
    observer.observe(element);
    window.addEventListener('resize', updateView);
    updateView();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateView);
    };
  }, []);
  const { message: msg } = App.useApp();
  const query = useMemo(() => ({
    keyword: keyword || undefined,
    industry: industry || undefined,
    customerLevel: level || undefined,
    cooperationStatus: cooperation || undefined,
    owner: owner || undefined,
  }), [keyword, industry, level, cooperation, owner]);
  const beginListRequest = useRequestGuard(JSON.stringify([query,page,pageSize]));
  const [listError, setListError] = useState<string>();
  const [listLoaded, setListLoaded] = useState(false);
  const load = useCallback(async () => {
    const request = beginListRequest();
    setLoading(true);
    try {
      const result = await getPartners({ ...query, page, size: pageSize }, request.signal);
      if (!request.current()) return;
      setRows(result.items);
      setListError(undefined);
      setListLoaded(true);
      setTotal(result.total);
      setSelectedPartnersById((prev) => {
        const next = { ...prev };
        result.items.forEach((item) => { next[item.id] = item; });
        return next;
      });
    } catch (listFailure) {
      if (request.current()) setListError(listFailure instanceof Error ? listFailure.message : '列表加载失败');
      // Keep the current list for failed or superseded reads.
    } finally {
      if (request.current()) setLoading(false);
    }
  }, [beginListRequest, page, pageSize, query]);
  useEffect(() => {
    void load();
  }, [load]);

  const currentPageIndustries = useMemo(() => uniqueText(rows.map((x) => x.industry)), [rows]);
  const currentPageOwners = useMemo(
    () => uniqueText(rows.flatMap((x) => x.ownerNames ?? [])),
    [rows],
  );
  const loadFilterOptions = useCallback(async () => {
    try {
      const result = await getPartners({ page: 1, size: 100 });
      setFilterOptions({
        industries: uniqueText(result.items.map((x) => x.industry)),
        customerLevels: uniqueText([
          ...customerLevels,
          ...result.items.map((x) => x.customerLevel),
        ]),
        cooperationStatuses: uniqueText([
          ...cooperationStatuses,
          ...result.items.map((x) => x.cooperationStatus),
        ]),
        owners: uniqueText(result.items.flatMap((x) => x.ownerNames ?? [])),
      });
    } catch {
      // Keep the built-in options available if the independent options request fails.
    }
  }, []);
  useEffect(() => {
    void loadFilterOptions();
  }, [loadFilterOptions]);
  const visible = rows;
  const visibleIds = visible.map((x) => x.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
  const someVisibleSelected =
    visibleIds.some((id) => selectedIds.includes(id)) && !allVisibleSelected;
  const toggleAllVisible = (checked: boolean) => {
    setSelectedIds((prev) => {
      const rest = prev.filter((id) => !visibleIds.includes(id));
      return checked ? [...rest, ...visibleIds] : rest;
    });
    setSelectedPartnersById((prev) => {
      const next = { ...prev };
      if (checked) visible.forEach((item) => { next[item.id] = item; });
      else visibleIds.forEach((id) => { delete next[id]; });
      return next;
    });
  };
  const toggleOne = (id: string, checked: boolean) => {
    setSelectedIds((prev) => checked
      ? prev.includes(id) ? prev : [...prev, id]
      : prev.filter((x) => x !== id));
    const partner = visible.find((item) => item.id === id);
    setSelectedPartnersById((prev) => {
      const next = { ...prev };
      if (checked && partner) next[id] = partner;
      else delete next[id];
      return next;
    });
  };
  const reset = () => {
    setKeyword('');
    setIndustry(undefined);
    setLevel(undefined);
    setCooperation(undefined);
    setOwner(undefined);
    setPage(1);
  };
  const removePartners = async (targets: BusinessPartner[]) => {
    try {
      await Promise.all(targets.map((x) => deletePartner(x.id, x.version)));
      msg.success('删除成功');
      setSelectedIds([]);
      setSelectedPartnersById({});
      await load();
    } catch (error) {
      msg.error(errorMessage(error, '删除失败'));
    }
  };
  const selectedPartners = selectedIds
    .map((id) => selectedPartnersById[id])
    .filter((partner): partner is BusinessPartner => Boolean(partner));
  const copySelected = async () => {
    if (copyingRef.current) return;
    if (!selectedPartners.length) {
      msg.warning('请先选择要复制的客户');
      return;
    }
    copyingRef.current = true;
    setCopying(true);
    try {
      const stamp = Date.now().toString(36).toUpperCase();
      await Promise.all(selectedPartners.map((partner, index) => {
        const suffix = '（副本）';
        return createPartner({
          partnerCode: `${partner.partnerCode}-COPY-${stamp}-${index}`.slice(0, 32),
          name: `${partner.name.slice(0, 16)}${suffix}`,
          industry: partner.industry,
          address: partner.address,
          remark: partner.remark,
          customerLevel: partner.customerLevel,
          cooperationStatus: partner.cooperationStatus,
          mainBusiness: partner.mainBusiness,
          customFields: partner.customFields,
        });
      }));
      msg.success(`已复制 ${selectedPartners.length} 个客户，复制结果未继承原客户的项目和沟通关系`);
      setSelectedIds([]);
      setSelectedPartnersById({});
      await load();
    } catch (error) {
      msg.error(errorMessage(error, '复制失败'));
    } finally {
      copyingRef.current = false;
      setCopying(false);
    }
  };
  const batchDeactivate = async () => {
    if (!selectedPartners.length) {
      msg.warning('没有可删除的客户');
      return;
    }
    await removePartners(selectedPartners);
  };
  const exportRows = async () => {
    setExporting(true);
    try {
      let exportPartners = selectedPartners;
      if (!exportPartners.length) {
        const pageSizeForExport = 200;
        const firstPage = await getPartners({ ...query, page: 1, size: pageSizeForExport });
        const pageCount = Math.ceil(firstPage.total / pageSizeForExport);
        const remainingPages = await Promise.all(
          Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) => getPartners({
            ...query,
            page: index + 2,
            size: pageSizeForExport,
          })),
        );
        exportPartners = [firstPage, ...remainingPages]
          .flatMap((result) => result.items)
          .slice(0, firstPage.total);
      }
      const data = exportPartners.map((x) => ({
        客户编号: x.partnerCode,
        客户名称: x.name,
        所属行业: x.industry || '',
        客户等级: x.customerLevel || '',
        负责人: (x.ownerNames ?? []).join('、'),
        合作状态: x.cooperationStatus || '',
        关联项目: x.projectCount ?? 0,
        最近沟通时间: x.latestFollowUpAt
          ? dayjs(x.latestFollowUpAt).format('YYYY-MM-DD HH:mm')
          : '',
      }));
      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '客户列表');
      XLSX.writeFile(wb, `客户列表_${selectedPartners.length ? '选中_' : ''}${dayjs().format('YYYYMMDD_HHmmss')}.xlsx`);
      msg.success(`已导出 ${exportPartners.length} 个客户`);
    } catch (error) {
      msg.error(errorMessage(error, '客户列表导出失败'));
    } finally {
      setExporting(false);
    }
  };

  const columns: ColumnsType<BusinessPartner> = [
    {
      key: 'selection', width: '3%',
      title: <Checkbox checked={allVisibleSelected} indeterminate={someVisibleSelected} onChange={(e) => toggleAllVisible(e.target.checked)} aria-label="全选当前页" />,
      render: (_, partner) => <Checkbox checked={selectedIds.includes(partner.id)} disabled={partner.status === 'INACTIVE'} onChange={(e) => toggleOne(partner.id, e.target.checked)} aria-label={`选择${partner.name}`} />,
    },
    {
      title: '客户', key: 'customer', width: '20%',
      render: (_, partner) => <>
        {can('view') ? <Link className="cm-customer-link" to={`/partners/${partner.id}`}>{partner.name}</Link> : partner.name}
        <small className="cm-customer-code">{partner.partnerCode}</small>
      </>,
    },
    { title: '所属行业', dataIndex: 'industry', width: '11%', render: (value?: string) => value || '—' },
    { title: '客户等级', dataIndex: 'customerLevel', width: '9%', render: (value?: string) => value ? <Tag color={levelColorMap[value] ?? 'default'}>{value}</Tag> : '—' },
    {
      title: '负责人', key: 'owners', width: '16%',
      render: (_, partner) => {
        const owners = partner.ownerNames?.length ? partner.ownerNames : [partner.contacts[0]?.name].filter(Boolean) as string[];
        return <span className="cm-owner-names" title={owners.join('、')}>{owners.length ? owners.join('、') : '—'}</span>;
      },
    },
    { title: '合作状态', dataIndex: 'cooperationStatus', width: '9%', render: (value?: string) => value ? <span className={statusTagClass(value)}>{value}</span> : '—' },
    { title: '关联项目', dataIndex: 'projectCount', width: '8%', render: (value?: number) => `${value ?? 0} 个` },
    { title: '最近沟通时间', dataIndex: 'latestFollowUpAt', width: '15%', render: (value?: string) => value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '—' },
    {
      title: '操作', key: 'actions', width: '9%', className: 'table-action-column',
      render: (_, partner) => <div className="cm-row-actions management-table-actions">
        {can('view') && <Link to={`/partners/${partner.id}`}>查看</Link>}
        {can('delete') && <Popconfirm title="删除该公司？" description="历史关联数据不会被删除。" onConfirm={() => void removePartners([partner])}>
          <Button danger type="link" size="small">删除</Button>
        </Popconfirm>}
      </div>,
    },
  ];

  return (
    <div className="cm-page pm-unified-list-page cm-customer-list-page">
      <div className="page-heading cm-customer-page-heading">
        <div>
          <Typography.Title level={2}>客户列表</Typography.Title>
          <Typography.Text type="secondary">统一管理公司档案、关联项目及沟通记录。</Typography.Text>
        </div>
        <div className="cm-customer-page-actions">
          {selectedIds.length > 0 && <span className="pm-selected" role="status">已选 {selectedIds.length} 项</span>}
          {can('view') && <Button icon={<DownloadOutlined />} onClick={() => void exportRows()} loading={exporting}>
            导出
          </Button>}
          {can('create') && permissions.includes('customer.copy') && <Button icon={<CopyOutlined />} onClick={() => void copySelected()} disabled={!selectedIds.length} loading={copying}>
            复制
          </Button>}
          {can('delete') && <Popconfirm
            title={`批量删除 ${selectedIds.length} 个客户？`}
            description="历史关联数据不会被删除。"
            disabled={selectedIds.length === 0}
            onConfirm={() => void batchDeactivate()}
          >
            <Button danger disabled={selectedIds.length === 0}>
              删除
            </Button>
          </Popconfirm>}
          {can('create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setModal({ mode: 'customer' })}>
            新建客户
          </Button>}
          <Space.Compact>
            <Tooltip title="卡片视图">
              <Button
                className={effectiveViewMode === 'card' ? 'cm-view-btn active' : 'cm-view-btn'}
                aria-label="卡片视图"
                aria-pressed={effectiveViewMode === 'card'}
                icon={<AppstoreOutlined />}
                onClick={() => setViewMode('card')}
              />
            </Tooltip>
            <Tooltip title="表格视图">
              <Button
                className={effectiveViewMode === 'table' ? 'cm-view-btn active' : 'cm-view-btn'}
                aria-label="表格视图"
                aria-pressed={effectiveViewMode === 'table'}
                disabled={compactView}
                icon={<UnorderedListOutlined />}
                onClick={() => setViewMode('table')}
              />
            </Tooltip>
          </Space.Compact>
        </div>
      </div>

      <DesktopListFilters responsive title="筛选客户" labels={['所属行业', '客户等级', '合作状态', '负责人']} advancedAfter={2}><div className="cm-filter cm-filter-row">
        <Input
          prefix={<SearchOutlined />}
          placeholder="搜索公司名称、简称、负责人"
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
          allowClear
        />
        <Select
          placeholder="全部行业"
          value={industry}
          onChange={(v) => {
            setIndustry(v);
            setPage(1);
          }}
          allowClear
          options={(filterOptions.industries.length ? filterOptions.industries : currentPageIndustries)
            .map((value) => ({ value }))}
        />
        <Select
          placeholder="全部等级"
          value={level}
          onChange={(v) => {
            setLevel(v);
            setPage(1);
          }}
          allowClear
          options={filterOptions.customerLevels.map((value) => ({ value }))}
        />
        <Select
          placeholder="合作状态"
          value={cooperation}
          onChange={(v) => {
            setCooperation(v);
            setPage(1);
          }}
          allowClear
          options={filterOptions.cooperationStatuses.map((value) => ({ value }))}
        />
        <Select
          placeholder="全部负责人"
          value={owner}
          onChange={(v) => {
            setOwner(v);
            setPage(1);
          }}
          allowClear
          options={(filterOptions.owners.length ? filterOptions.owners : currentPageOwners)
            .map((value) => ({ value }))}
        />
        <Button className="cm-filter-reset" icon={<ReloadOutlined />} onClick={reset}>
          重置
        </Button>
      </div></DesktopListFilters>

      <ListFeedback loading={loading} hasData={listLoaded} error={listError} onRetry={() => void load()} />
      <div className="cm-table-card" ref={listRef} aria-busy={loading}>
        {effectiveViewMode === 'table' ? (
          visible.length > 0 && <Table<BusinessPartner>
            className="cm-customer-ant-table"
            rowKey="id"
            tableLayout="fixed"
            columns={columns}
            dataSource={visible}
            pagination={false}
          />
        ) : (
          <div className="cm-customer-cards">
            {visible.length > 0 && (
              <div className="cm-customer-cards-head">
                <Checkbox
                  checked={allVisibleSelected}
                  indeterminate={someVisibleSelected}
                  onChange={(e) => toggleAllVisible(e.target.checked)}
                />
                <span className="cm-muted">全选当前页</span>
              </div>
            )}
            <div className="cm-customer-cards-grid">
              {visible.map((x) => {
                const owners = (x.ownerNames && x.ownerNames.length > 0)
                  ? x.ownerNames
                  : [x.contacts[0]?.name].filter(Boolean) as string[];
                const levelColor = levelColorMap[x.customerLevel ?? ''] ?? 'default';
                return (
                  <div className={`cm-customer-card ${selectedIds.includes(x.id) ? 'is-selected' : ''}`} key={x.id}>
                    <div className="cm-customer-card-check">
                      <Checkbox
                        checked={selectedIds.includes(x.id)}
                        onChange={(e) => toggleOne(x.id, e.target.checked)}
                        disabled={x.status === 'INACTIVE'}
                      />
                    </div>
                    <div className="cm-customer-card-head">
                      <div className="cm-customer-card-titleline">
                        {can('view') ? <Link className="cm-customer-card-name" to={`/partners/${x.id}`} title={x.name}>{x.name}</Link> : x.name}
                        <div className="cm-customer-card-tags">
                          {x.customerLevel && (
                            <Tag color={levelColor}>{x.customerLevel}</Tag>
                          )}
                          {x.cooperationStatus && (
                            <span className={statusTagClass(x.cooperationStatus)}>{x.cooperationStatus}</span>
                          )}
                        </div>
                      </div>
                      <div className="cm-customer-card-subline">
                        <span>{x.partnerCode}</span>
                        {x.industry && <><span className="cm-customer-card-dot">·</span><span>{x.industry}</span></>}
                      </div>
                    </div>
                    <div className="cm-customer-card-owner">
                      <span className="cm-muted">负责人</span>
                      <span className="cm-customer-card-owner-value" title={owners.length > 0 ? owners.join('、') : undefined}>
                        {owners.length > 0 ? owners.join('、') : '—'}
                      </span>
                    </div>
                    <div className="cm-customer-card-stats">
                      <span className="cm-customer-card-stat">关联项目 {x.projectCount ?? 0} 个</span>
                    </div>
                    <div className="cm-customer-card-foot">
                      <span className="cm-muted">
                        最近沟通时间：{x.latestFollowUpAt ? dayjs(x.latestFollowUpAt).format('YYYY-MM-DD HH:mm') : '—'}
                      </span>
                      <Space size={8}>
                        {can('view') && <Link className="cm-link-button" to={`/partners/${x.id}`}>查看</Link>}
                        {can('delete') && <Popconfirm
                          title="删除该公司？"
                          description="历史关联数据不会被删除。"
                          onConfirm={() => void removePartners([x])}
                        >
                          <Button danger type="link" size="small">
                            删除
                          </Button>
                        </Popconfirm>}
                      </Space>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {!loading && !listError && !visible.length && (
          <ListEmptyState filtered={Boolean(keyword || industry || level || cooperation || owner)} onReset={reset} className="cm-empty" description={keyword || industry || level || cooperation || owner ? '没有符合筛选条件的公司' : '暂无客户公司'} />
        )}
        <div className="cm-pagination">
          <div className="cm-pagination-right">
            <span>
              共 {total} 条记录
              {selectedIds.length > 0 && ` · 已选 ${selectedIds.length} 项`}
            </span>
            <Pagination
              current={page}
              pageSize={pageSize}
              total={total}
              showSizeChanger
              showQuickJumper={{ goButton: <Button size="small">跳转</Button> }}
              pageSizeOptions={[10, 20, 30, 50]}
              onChange={(p, s) => { setPage(p); setPageSize(s); }}
            />
          </div>
        </div>
      </div>
      {modal && (
        <PartnerPrototypeModal
          mode={modal.mode}
          partner={modal.partner}
          open
          onClose={() => setModal(undefined)}
          onSaved={() => void load()}
        />
      )}
    </div>
  );
}
