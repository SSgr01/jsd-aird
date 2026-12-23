import { RowActions } from '@/components/list-controls/RowActions';
import { StatusTag } from '@/components/status/StatusTag';
import { FormModal } from '@/components/form-dialog/FormModal';
import { CheckOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import {
  Alert,
  AutoComplete,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Descriptions,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Progress,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Upload,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import {
  inventoryApi,
  type AlertStatus,
  type InventoryBalance,
  type InventoryDirection,
  type InventoryScope,
  type InventoryTransaction,
  type InventoryLot,
  type InitialImport,
  type SampleDispatch,
  type Shipment,
  type ShipmentHeader,
} from '@/services/inventory/inventory-api';
import type { InventoryProductOption } from '@/services/inventory/inventory-api';
import { getPartnerContacts, getPartners, type BusinessPartner } from '@/services/partners/partner-api';
import { errorMessage } from '@/services/http/errors';
import { useAuthStore } from '@/stores/auth-store';
import { usePermission } from '@/components/auth/usePermission';
import { parseRecipient } from './sample-recipient-parse';
import { InventoryFilterPopover } from './InventoryFilterPopover';
import { isShipmentWorkbook, parseShipmentWorkbook, shipmentWorkbookTemplate } from './shipment-workbook';
import './inventory-pages.css';
import '@/styles/management-list.css';

const scopeLabels: Record<InventoryScope, string> = { RND: '研发库存', PRODUCTION: '生产库存' };
const alertLabels: Record<AlertStatus, string> = {
  NORMAL: '正常',
  LOW_STOCK: '低库存',
  OUT_OF_STOCK: '无库存',
  NEGATIVE_STOCK: '负库存',
};
const reasonOptions: Record<InventoryScope, string[]> = {
  RND: [
    'PURCHASE',
    'RND_SAMPLE_IN',
    'SUPPLIER_SAMPLE',
    'EXPERIMENT_PRODUCT',
    'EXPERIMENT',
    'SAMPLE_DISPATCH',
    'OPENING_BALANCE',
    'STOCKTAKE',
    'COMPENSATION',
  ],
  PRODUCTION: [
    'PURCHASE',
    'FINISHED_PRODUCT',
    'INTERMEDIATE_PRODUCT',
    'PRODUCTION_ORDER',
    'RND_SAMPLE',
    'OPENING_BALANCE',
    'STOCKTAKE',
    'SHIPMENT',
    'COMPENSATION',
  ],
};
const reasonLabels: Record<string, string> = {
  PURCHASE: '采购',
  RND_SAMPLE_IN: '研发取样',
  SUPPLIER_SAMPLE: '供应商送样',
  EXPERIMENT_PRODUCT: '实验成品小样入库',
  EXPERIMENT: '实验单',
  SAMPLE_DISPATCH: '发样',
  STOCKTAKE: '盘点',
  FINISHED_PRODUCT: '成品入库',
  INTERMEDIATE_PRODUCT: '中间体入库',
  PRODUCTION_ORDER: '生产单',
  RND_SAMPLE: '研发取样',
  SHIPMENT: '出货',
  OPENING_BALANCE: '期初盘点',
  REVERSAL: '冲销',
  COMPENSATION: '补偿',
};
function inventoryIsReadOnly() {
  return window.localStorage.getItem('inventory-role') === 'READ_ONLY';
}
const kgNumber = (v?: number) =>
  Number(v || 0).toLocaleString('zh-CN', { maximumFractionDigits: 6 });
const kg = (v?: number) => `${kgNumber(v)} KG`;
const stockNumber = (v?: number) => <span style={v != null && v < 0 ? { color: '#cf1322', fontWeight: 600 } : undefined}>{kgNumber(v)}</span>;
const displayLocation = (value?: string) => !value?.trim() || value === 'UNASSIGNED' ? '-' : value;

function SummaryCards({
  summary,
}: {
  summary?: {
    totalKg: number;
    productCount: number;
    lowStockCount: number;
    outOfStockCount: number;
  };
}) {
  return (
    <Row gutter={[12, 12]} className="inventory-summary list-summary-strip">
      <Col xs={12} md={6}>
        <Card>
          <Statistic title="库存总量" value={summary?.totalKg || 0} suffix="KG" />
        </Card>
      </Col>
      <Col xs={12} md={6}>
        <Card>
          <Statistic title="库存项" value={summary?.productCount || 0} />
        </Card>
      </Col>
      <Col xs={12} md={6}>
        <Card>
          <Statistic
            title="低库存"
            value={summary?.lowStockCount || 0}
            valueStyle={{ color: '#d97706' }}
          />
        </Card>
      </Col>
      <Col xs={12} md={6}>
        <Card>
          <Statistic
            title="无库存"
            value={summary?.outOfStockCount || 0}
            valueStyle={{ color: '#dc2626' }}
          />
        </Card>
      </Col>
    </Row>
  );
}

export function InventoryQueryPage() {
  const canUpdate = usePermission('inventory.query.update');
  const [view, setView] = useState<'products' | 'lots'>('products');
  const [data, setData] = useState<Awaited<ReturnType<typeof inventoryApi.balances>>>();
  const [lotData, setLotData] = useState<Awaited<ReturnType<typeof inventoryApi.lots>>>();
  const [lotFilters, setLotFilters] = useState<Record<string, unknown>>({ page: 1, size: 10 });
  const [initialImport, setInitialImport] = useState<InitialImport>();
  const [initialImportError, setInitialImportError] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const canImportRnd = usePermission('inventory.rnd.create');
  const canImportProduction = usePermission('inventory.production.create');
  const canImportStock = canImportRnd || canImportProduction;
  const [queryProducts, setQueryProducts] = useState<InventoryProductOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<Record<string, unknown>>({ page: 1, size: 10 });
  const [selected, setSelected] = useState<InventoryBalance>();
  const [policyForm] = Form.useForm();
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await inventoryApi.balances({ ...filters, view: 'QUERY' }));
    } catch (e) {
      message.error(e instanceof Error ? e.message : '库存加载失败');
    } finally {
      setLoading(false);
    }
  }, [filters]);
  useEffect(() => {
    void load();
  }, [load]);
  const loadLots = useCallback(async () => setLotData(await inventoryApi.lots(lotFilters)), [lotFilters]);
  useEffect(() => { void loadLots().catch(() => message.error('批次库存加载失败')); }, [loadLots]);
  useEffect(() => { void inventoryApi.productOptions().then(setQueryProducts).catch(() => undefined); }, []);
  const downloadInitialTemplate = () => {
    const sheet = XLSX.utils.aoa_to_sheet([['物料编码', '物料名称', '类别', '库存归属', '批号', '数量', '单位', '库位', '盘点日期']]);
    const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, '期初库存');
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
      ['字段', '填写要求'], ['物料编码', '选填；留空时按名称匹配或生成编码'], ['类别', '原材料、中间体或成品'],
      ['库存归属', 'RND/PRODUCTION 或 研发库存/生产库存'],
      ['批号', '必填，最多 64 位英文、数字或符号，不含空格'],
      ['数量和单位', '数量非负；单位为 KG、G 或 吨'], ['库位', '可留空'],
      ['盘点日期', '选填，格式 YYYY-MM-DD；不填使用确认导入日期'],
    ]), '填写说明');
    XLSX.writeFile(book, '期初库存导入模板.xlsx');
  };
  const checkInitialWorkbook = async (file: File) => {
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    } catch {
      throw new Error('无法读取文件，请选择有效的 .xlsx 文件');
    }
    const sheet = workbook.Sheets[workbook.SheetNames[0] ?? ''];
    if (!sheet) throw new Error('文件没有可读取的工作表，请使用期初库存导入模板');
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false });
    const headers = (rows[0] ?? []).map((value) => String(value ?? '').trim());
    if ((headers[1] === '库存域' || headers[1]?.toLowerCase() === 'scope') &&
      (headers[2] === '数量' || headers[2]?.toLowerCase() === 'quantity') &&
      (headers[3] === '日期' || headers[3] === '盘点日期' || headers[3]?.toLowerCase() === 'businessdate')) return;
    const required = [
      ['物料名称', '产品名称', 'productName'], ['类别', 'category'],
      ['库存归属', '库存类型', 'scope'], ['批号', '批次号', 'batchNo'],
      ['数量', 'quantity'], ['单位', 'unit'], ['库位', 'storageLocation'],
    ];
    if (required.some((aliases) => !aliases.some((alias) => headers.includes(alias))))
      throw new Error('文件格式不符合期初库存导入要求，请使用导入模板重新上传');
  };
  const columns: ColumnsType<InventoryBalance> = [
    {
      title: '产品/物料',
      dataIndex: 'productName',
      width: 240,
      className: 'inventory-product-column',
      render: (v: string) => <span className="inventory-cell-wrap">{v || '—'}</span>,
    },
    { title: '物料编码', dataIndex: 'productCode' },
    { title: '类别', dataIndex: 'category' },
    {
      title: '库存归属',
      dataIndex: 'scope',
      width: 112,
      className: 'inventory-scope-column',
      render: (v) => <Tag color="blue">{scopeLabels[v as InventoryScope]}</Tag>,
    },
    { title: '库存（KG）', dataIndex: 'quantityKg', width: 132, className: 'inventory-quantity-column', align: 'right', render: (v?: number) => stockNumber(v) },
    {
      title: '库存状态',
      dataIndex: 'alertStatus',
      className: 'inventory-status-column',
      render: (v) => (
        <Tag color={v === 'NORMAL' ? 'green' : v === 'LOW_STOCK' ? 'orange' : 'red'}>
          {alertLabels[v as AlertStatus]}
        </Tag>
      ),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      render: (v) => dayjs(v).format('YYYY-MM-DD HH:mm'),
    },
    {
      title: '操作',
      width: 160,
      render: (_, r) => (
        <Space size={0}>
          <Button type="link" onClick={() => {
            setLotFilters({ page: 1, size: 10, productId: r.productId });
            setView('lots');
          }}>查看批次</Button>
          <Tooltip title="预警设置">
            <Button type="text" icon={<EditOutlined />} aria-label="预警设置" onClick={() => setSelected(r)} />
          </Tooltip>
        </Space>
      ),
    }
  ];
  return (
    <InventoryShell title="库存查询" className="inventory-query-page">
      <div className="inventory-query-toolbar">
        <Segmented aria-label="库存视图" value={view} onChange={(value) => {
          if (value === 'lots') setLotFilters({ page: 1, size: 10 });
          setView(value as 'products' | 'lots');
        }}
          options={[{ value: 'products', label: '物料汇总' }, { value: 'lots', label: '批次明细' }]} />
        {view === 'lots' && Boolean(lotFilters.startDate && lotFilters.endDate) &&
          <span>{String(lotFilters.startDate)} 至 {String(lotFilters.endDate)} 有变动的批次，数量为期末结存</span>}
        {canImportStock && <Space className="inventory-query-toolbar-actions" wrap>
          <Button icon={<DownloadOutlined />} onClick={downloadInitialTemplate}>下载导入模板</Button>
          <Upload accept=".xlsx" showUploadList={false} beforeUpload={(file) => {
            setImportBusy(true);
            setInitialImportError('');
            void checkInitialWorkbook(file).then(() => inventoryApi.uploadInitial(file)).then(setInitialImport)
              .catch((error: unknown) => setInitialImportError(errorMessage(error, '文件无法读取，请使用期初库存导入模板')))
              .finally(() => setImportBusy(false));
            return false;
          }}><Button icon={<UploadOutlined />} loading={importBusy}>导入期初库存</Button></Upload>
        </Space>}
      </div>
      {view === 'products' && <><SummaryCards summary={data?.summary} />
      <Card className="inventory-table-card">
        <div className="inventory-filters">
          <Input.Search
            allowClear
            placeholder="搜索产品/物料、编码或类别"
            onSearch={(keyword) => setFilters((x) => ({ ...x, keyword, page: 1 }))}
          />
          <InventoryFilterPopover selections={[
            ...(filters.scope ? [{ label: '库存归属', value: scopeLabels[filters.scope as InventoryScope], onClear: () => setFilters(current => ({ ...current, scope: undefined, page: 1 })) }] : []),
            ...(filters.alert ? [{ label: '预警状态', value: alertLabels[filters.alert as AlertStatus], onClear: () => setFilters(current => ({ ...current, alert: undefined, page: 1 })) }] : []),
          ]} onClearAll={() => setFilters(current => ({ ...current, scope: undefined, alert: undefined, page: 1 }))}
          fields={[{ label: '库存归属', control: <Select
            allowClear
            placeholder="库存归属"
            value={filters.scope as InventoryScope | undefined}
            options={Object.entries(scopeLabels).map(([value, label]) => ({ value, label }))}
            onChange={(scope) => setFilters((x) => ({ ...x, scope, page: 1 }))}
          /> }, { label: '预警状态', control: <Select
            allowClear
            placeholder="预警状态"
            value={filters.alert as AlertStatus | undefined}
            options={Object.entries(alertLabels).map(([value, label]) => ({ value, label }))}
            onChange={(alert) => setFilters((x) => ({ ...x, alert, page: 1 }))}
          /> }]} />
        </div>
        <Table
          className="inventory-fit-table"
          tableLayout="fixed"
          rowKey={(r) => `${r.productId}-${r.scope}`}
          loading={loading}
          columns={columns}
          dataSource={data?.items}
          pagination={{
            current: data?.page,
            total: data?.total,
            pageSize: data?.size,
            showSizeChanger: true,
            showTotal: (total) => `共 ${total} 条记录`,
            onChange: (page, size) => setFilters((x) => ({ ...x, page, size })),
          }}
        />
      </Card></>}
      {view === 'lots' && <Card className="inventory-table-card">
        <div className="inventory-filters inventory-lot-filters">
          <Input.Search className="inventory-lot-batch" allowClear placeholder="批号"
            onSearch={(batchNo) => setLotFilters((current) => ({ ...current, batchNo, page: 1 }))} />
          <InventoryFilterPopover selections={[
            ...(lotFilters.productId ? [{ label: '产品/物料', value: queryProducts.find(item => item.id === lotFilters.productId)?.name || String(lotFilters.productId), onClear: () => setLotFilters(current => ({ ...current, productId: undefined, page: 1 })) }] : []),
            ...(lotFilters.scope ? [{ label: '库存归属', value: scopeLabels[lotFilters.scope as InventoryScope], onClear: () => setLotFilters(current => ({ ...current, scope: undefined, page: 1 })) }] : []),
            ...(lotFilters.category ? [{ label: '类别', value: String(lotFilters.category), onClear: () => setLotFilters(current => ({ ...current, category: undefined, page: 1 })) }] : []),
            ...(lotFilters.startDate || lotFilters.endDate ? [{ label: '变动日期', value: `${lotFilters.startDate || '不限'} - ${lotFilters.endDate || '不限'}`, onClear: () => setLotFilters(current => ({ ...current, startDate: undefined, endDate: undefined, page: 1 })) }] : []),
          ]} onClearAll={() => setLotFilters(current => ({ ...current, productId: undefined, scope: undefined, category: undefined, startDate: undefined, endDate: undefined, page: 1 }))}
          fields={[{ label: '产品/物料', control: <Select showSearch allowClear placeholder="产品/物料" optionFilterProp="label" value={lotFilters.productId as string | undefined}
            options={queryProducts.map((item) => ({ value: item.id, label: item.name }))}
            onChange={(productId) => setLotFilters((current) => ({ ...current, productId, page: 1 }))} /> },
          { label: '库存归属', control: <Select allowClear placeholder="库存归属" value={lotFilters.scope as InventoryScope | undefined}
            options={Object.entries(scopeLabels).map(([value, label]) => ({ value, label }))}
            onChange={(scope) => setLotFilters((current) => ({ ...current, scope, page: 1 }))} /> },
          { label: '类别', control: <Select allowClear placeholder="类别" value={lotFilters.category as string | undefined} options={['原材料', '中间体', '成品'].map((value) => ({ value, label: value }))}
            onChange={(category) => setLotFilters((current) => ({ ...current, category, page: 1 }))} /> },
          { label: '变动日期', control: <DatePicker.RangePicker className="inventory-lot-date" placeholder={['开始日期', '结束日期']}
            value={lotFilters.startDate && lotFilters.endDate ? [dayjs(String(lotFilters.startDate)), dayjs(String(lotFilters.endDate))] : null}
            onChange={(dates) => setLotFilters((current) => ({ ...current,
              startDate: dates?.[0]?.format('YYYY-MM-DD'), endDate: dates?.[1]?.format('YYYY-MM-DD'), page: 1 }))} /> }]} />
        </div>
        <Table<InventoryLot> className="inventory-fit-table inventory-lot-table" tableLayout="fixed" rowKey={(row) => `${row.productId}-${row.scope}-${row.batchNo}-${row.storageLocation}`}
          dataSource={lotData?.items}
          columns={[{ title: '产品/物料', dataIndex: 'productName' }, { title: '物料编码', dataIndex: 'productCode' },
            { title: '批号', dataIndex: 'batchNo' }, { title: '库位', dataIndex: 'storageLocation', render: displayLocation },
            { title: '最近变动日期', dataIndex: 'lastBusinessDate', render: (value?: string) => value || '—' },
            { title: lotFilters.endDate ? '期末数量' : '当前数量', dataIndex: 'quantity', align: 'right', render: (value: number) => stockNumber(value) },
            { title: '单位', dataIndex: 'unit', render: (value: string) => value === 'T' ? '吨' : value },
            { title: '类别', dataIndex: 'category' }, { title: '库存归属', dataIndex: 'scope', render: (scope: InventoryScope) => scopeLabels[scope] }]}
          pagination={{ current: lotData?.page, total: lotData?.total, pageSize: lotData?.size,
            onChange: (page, size) => setLotFilters((current) => ({ ...current, page, size })) }} />
      </Card>}
      <Modal title="期初库存文件无法导入" open={!!initialImportError} onCancel={() => setInitialImportError('')}
        footer={<Space><Button onClick={downloadInitialTemplate} icon={<DownloadOutlined />}>下载导入模板</Button>
          <Button type="primary" onClick={() => setInitialImportError('')}>关闭</Button></Space>}>
        <Alert type="error" showIcon message={initialImportError} />
        <p>请将库存数据填入模板的第一张工作表后重新选择文件。</p>
      </Modal>
      <Modal title="期初库存导入" open={!!initialImport} onCancel={() => setInitialImport(undefined)}
        width={900} okText="确认导入" cancelText={initialImport?.status === 'VALIDATED' ? '取消' : '关闭'}
        okButtonProps={{ disabled: initialImport?.status !== 'VALIDATED' || !initialImport.rows.some((row) => !row.duplicate), loading: importBusy,
          style: initialImport?.status === 'VALIDATED' ? undefined : { display: 'none' } }}
        onOk={() => { if (!initialImport) return; setImportBusy(true);
          void inventoryApi.commitInitial(initialImport.id).then(async () => {
            message.success('期初库存导入完成'); setInitialImport(undefined);
            await Promise.all([load(), loadLots(), inventoryApi.productOptions().then(setQueryProducts)]);
          }).catch((error: unknown) => message.error(errorMessage(error, '确认导入失败')))
            .finally(() => setImportBusy(false));
        }}>
        {initialImport?.status === 'COMMITTED' && <Alert type="warning" showIcon
          message="该文件已导入，不能重复提交"
          description={`这份文件的库存数据已经写入${initialImport.committedAt ? `（${dayjs(initialImport.committedAt).format('YYYY-MM-DD HH:mm')}）` : ''}。如需补录，请制作只包含新增记录的文件。`}
          className="inventory-error" />}
        {initialImport?.status === 'INVALID' && <Alert type="error" showIcon
          message={`文件校验未通过，共 ${initialImport.errors.length} 处错误`}
          description="请按下方错误提示修改文件后重新选择。"
          className="inventory-error" />}
        {initialImport?.errors.map((error, index) => <Alert key={index} type="error" message={`第 ${error.rowNumber} 行：${error.message}`} className="inventory-error" />)}
        {initialImport?.status === 'VALIDATED' && <Alert type="info" showIcon className="inventory-error"
          message={`可导入 ${initialImport.rows.filter((row) => !row.duplicate).length} 条，重复 ${initialImport.rows.filter((row) => row.duplicate).length} 条`}
          description="重复记录会跳过；全部重复时无需再次导入。" />}
        <Table rowKey="rowNumber" size="small" pagination={{ pageSize: 10 }} scroll={{ x: 'max-content' }}
          dataSource={initialImport?.rows}
          columns={[{ title: '行', dataIndex: 'rowNumber' }, { title: '校验结果', render: (_, row) => row.duplicate ? <Tag color="orange">重复：{row.duplicateReason}</Tag> : <Tag color="green">可导入</Tag> }, { title: '编码', dataIndex: 'productCode' },
            { title: '名称', dataIndex: 'productName' }, { title: '类别', dataIndex: 'category' },
            { title: '归属', dataIndex: 'scope' }, { title: '批号', dataIndex: 'batchNo' },
            { title: '数量', dataIndex: 'quantity' }, { title: '单位', dataIndex: 'unit' },
            { title: '库位', dataIndex: 'storageLocation', render: displayLocation }]} />
      </Modal>
      <FormModal form={policyForm} resetKey={selected?.policyRevision}
        open={!!selected}
        onCancel={() => setSelected(undefined)}
        title="低库存预警设置"
        width={560}
        okText="保存预警阈值"
        cancelText="关闭"
        okButtonProps={{ disabled: inventoryIsReadOnly(), style: canUpdate ? undefined : { display: 'none' } }}
        onOk={async () => {
          if (!selected) return;
          if (inventoryIsReadOnly()) {
            message.error('当前角色为只读用户，不能修改库存策略');
            return;
          }
          try {
            const values = await policyForm.validateFields();
            const updated = await inventoryApi.updatePolicy(
              selected.productId,
              selected.scope,
              { ...values, packageKg: selected.packageKg, revision: selected.policyRevision },
            );
            setSelected(updated);
            message.success('预警阈值已保存');
            await load();
          } catch (error) {
            message.error(errorMessage(error, '预警阈值保存失败，请稍后重试'));
          }
        }}
        destroyOnClose
      >
        <Descriptions
          column={1}
          bordered
          items={
            selected
              ? [
                  { label: '产品/物料', children: `${selected.productCode} · ${selected.productName}` },
                  { label: '库存归属', children: scopeLabels[selected.scope] },
                  { label: '当前库存', children: kg(selected.quantityKg) },
                ]
              : []
          }
        />
        {selected && (
          <Form
            form={policyForm}
            layout="vertical"
            disabled={!canUpdate || inventoryIsReadOnly()}
            initialValues={{ lowStockKg: selected.lowStockKg }}
            key={`${selected.productId}-${selected.scope}`}
          >
            <Form.Item name="lowStockKg" label="低库存预警阈值（KG）" rules={[{ required: true }]}>
              <InputNumber min={0} precision={6} className="inventory-full" />
            </Form.Item>
          </Form>
        )}
      </FormModal>
    </InventoryShell>
  );
}

type MovementFormValues = {
  businessDate: Dayjs;
  productId: { value: string; label: string };
  direction: InventoryDirection;
  reason: string;
  quantityKg: number;
  sourceUnit: 'KG' | 'G' | 'T';
  batchNo: string;
  storageLocation?: string;
  actorName: string;
  note?: string;
  category?: '原材料' | '中间体' | '成品';
};

export function InventoryLedgerPage({ scope }: { scope: InventoryScope }) {
  const pageKey = scope === 'RND' ? 'inventory.rnd' : 'inventory.production';
  const canCreate = usePermission(`${pageKey}.create`);
  const canUpdate = usePermission(`${pageKey}.update`);
  const pageReversePermission = usePermission(`${pageKey}.reverse`);
  const moduleReversePermission = usePermission('inventory.reverse');
  // 冲销与编辑同权：拥有库存表编辑权限即可看到冲销；单独授予冲销权限时同样可见。
  const canReverse = canUpdate || pageReversePermission || moduleReversePermission;
  const [data, setData] = useState<Awaited<ReturnType<typeof inventoryApi.transactions>>>();
  const [filters, setFilters] = useState<Record<string, unknown>>({ scope, page: 1, size: 10 });
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const selectedCategory = Form.useWatch('category', form) as MovementFormValues['category'] | undefined;
  const [products, setProducts] = useState<InventoryProductOption[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [searchedProducts, setSearchedProducts] = useState<InventoryProductOption[]>([]);
  const [productSearching, setProductSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readOnly] = useState(() => inventoryIsReadOnly());
  const [detail, setDetail] = useState<InventoryTransaction>();
  const [editing, setEditing] = useState<InventoryTransaction>();
  const [editForm] = Form.useForm();
  const [searchKeyword, setSearchKeyword] = useState('');
  const [searchDirection, setSearchDirection] = useState<InventoryDirection>();
  const currentUserName = useAuthStore((state) => state.user?.displayName ?? '');
  const [reasonSearch, setReasonSearch] = useState('');
  const [historyReasons, setHistoryReasons] = useState<string[]>([]);
  const load = useCallback(
    async () => setData(await inventoryApi.transactions({ ...filters, scope })),
    [filters, scope],
  );
  useEffect(() => {
    setFilters({ scope, page: 1, size: 10 });
    setSearchKeyword('');
    setSearchDirection(undefined);
    setOpen(false);
    setDetail(undefined);
    setEditing(undefined);
    form.resetFields();
  }, [form, scope]);
  useEffect(() => {
    void load().catch(() => message.error('流水加载失败'));
  }, [load]);
  const loadProducts = useCallback(async () => {
    setProducts(await inventoryApi.productOptions(scope));
  }, [scope]);
  useEffect(() => {
    void loadProducts().catch(() => message.error('库存产品加载失败'));
  }, [loadProducts]);
  useEffect(() => {
    const keyword = productSearch.trim();
    if (!keyword) { setSearchedProducts([]); setProductSearching(false); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setProductSearching(true);
      void inventoryApi.productOptions(scope, keyword)
        .then((matches) => {
          if (cancelled) return;
          setSearchedProducts(matches);
          setProducts((current) => {
            const merged = new Map(current.map((product) => [product.id, product]));
            matches.forEach((product) => merged.set(product.id, product));
            return [...merged.values()];
          });
        })
        .catch(() => { if (!cancelled) message.error('物料搜索失败'); })
        .finally(() => { if (!cancelled) setProductSearching(false); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [productSearch, scope]);
  useEffect(() => {
    let cancelled = false;
    inventoryApi
      .transactionReasons(scope)
      .then((reasons) => {
        if (!cancelled) setHistoryReasons(reasons ?? []);
      })
      .catch(() => {
        if (!cancelled) setHistoryReasons([]);
      });
    return () => {
      cancelled = true;
    };
  }, [scope]);
  const save = async () => {
    const v = (await form.validateFields()) as MovementFormValues;
    if (readOnly) {
      message.error('当前角色为只读用户，不能修改库存流水');
      return;
    }
    setSaving(true);
    try {
      const selectedProduct = String(v.productId.value);
      const existingProduct = products.find((product) => product.id === selectedProduct);
      const category = v.category as '原材料' | '中间体' | '成品';
      if (!existingProduct) {
        const sameName = products.find((product) => product.name.toLocaleLowerCase() === selectedProduct.toLocaleLowerCase());
        if (sameName && sameName.category !== category)
          throw new Error(`该产品/物料已归类为${sameName.category}，请先切换物料类别`);
      }
      const productId = existingProduct
        ? existingProduct.id
        : await inventoryApi.createCustomProduct(selectedProduct, scope, category);
      const sourceUnit = String(v.sourceUnit ?? 'KG');
      const sourceQuantity = Number(v.quantityKg);
      if (sourceUnit === 'G' && (String(sourceQuantity).split('.')[1]?.length ?? 0) > 3)
        throw new Error('G 单位最多保留 3 位小数');
      const quantityKg = Number((sourceQuantity * (sourceUnit === 'G' ? 0.001 : sourceUnit === 'T' ? 1000 : 1)).toFixed(6));
      if (quantityKg <= 0) throw new Error('换算后的数量须至少为 0.000001 KG');
      const movementValues = { ...v };
      delete movementValues.category;
      await inventoryApi.move({
        ...movementValues,
        reason: v.reason ?? '',
        actorName: v.actorName ?? '',
        batchNo: v.batchNo?.trim() || 'UNASSIGNED',
        documentNo: `${scope === 'RND' ? 'RD' : 'PD'}-${dayjs().format('YYYYMMDD-HHmmss')}-${crypto.randomUUID().slice(0, 8)}`,
        productId,
        scope,
        quantityKg,
        sourceQuantity,
        sourceUnit,
        businessDate: v.businessDate.format('YYYY-MM-DD'),
      });
      setHistoryReasons((prev) =>
        v.reason && !prev.includes(v.reason) ? [v.reason, ...prev] : prev,
      );
      message.success('库存变动已保存');
      setOpen(false);
      setProductSearch('');
      form.resetFields();
      await Promise.all([load(), loadProducts()]);
    } catch (error) {
      message.error(errorMessage(error, '库存变动保存失败，请稍后重试'));
    } finally {
      setSaving(false);
    }
  };
  const saveEdit = async () => {
    if (!editing || readOnly || !canUpdate) return;
    const values = await editForm.validateFields() as {
      businessDate: Dayjs; direction: InventoryDirection; reason?: string; actorName?: string;
      batchNo?: string; storageLocation?: string; quantityKg: number; sourceUnit: 'KG' | 'G' | 'T'; note?: string;
    };
    setSaving(true);
    try {
      await inventoryApi.updateTransaction(editing.id, {
        revision: editing.revision,
        businessDate: values.businessDate.format('YYYY-MM-DD'),
        documentNo: editing.documentNo,
        reason: values.reason ?? '',
        actorName: values.actorName ?? '',
        storageLocation: values.storageLocation ?? '',
        note: values.note ?? '',
        direction: values.direction,
        batchNo: values.batchNo?.trim() || 'UNASSIGNED',
        sourceQuantity: Number(values.quantityKg),
        sourceUnit: values.sourceUnit,
      });
      message.success('库存流水已更新');
      setEditing(undefined);
      await load();
    } catch (error) {
      message.error(errorMessage(error, '库存流水更新失败'));
    } finally {
      setSaving(false);
    }
  };
  const productOptions = useMemo(() => {
    const keyword = productSearch.trim();
    const matches = (keyword ? searchedProducts : products).filter((product) => product.category === selectedCategory);
    const options = matches.map((p) => ({
      value: p.id,
      label: p.name,
    }));
    if (
      keyword &&
      !productSearching && !matches.some(
        (p) => p.name.toLocaleLowerCase() === keyword.toLocaleLowerCase() || p.code.toLocaleLowerCase() === keyword.toLocaleLowerCase(),
      )
    ) {
      options.push({ value: keyword, label: keyword });
    }
    return options;
  }, [productSearch, productSearching, products, searchedProducts, selectedCategory]);
  const reasonSelectOptions = useMemo(() => {
    const source = historyReasons.length > 0 ? historyReasons : reasonOptions[scope];
    const values: string[] = [];
    for (const value of source) {
      const trimmed = (value ?? '').trim();
      if (trimmed && !values.includes(trimmed)) values.push(trimmed);
    }
    const base = values.map((value) => ({ value, label: reasonLabels[value] || value }));
    const keyword = reasonSearch.trim();
    if (
      keyword &&
      !base.some(
        (option) =>
          String(option.value).toLowerCase() === keyword.toLowerCase() ||
          option.label.toLowerCase() === keyword.toLowerCase(),
      )
    ) {
      base.unshift({ value: keyword, label: `${keyword}（自定义）` });
    }
    return base;
  }, [scope, reasonSearch, historyReasons]);
  const columns: ColumnsType<InventoryTransaction> = [
    { title: '日期', dataIndex: 'businessDate' },
    {
      title: '产品/物料',
      width: 240,
      className: 'inventory-product-column',
      render: (_, r) => (
        <span className="inventory-cell-wrap">{r.productName}</span>
      ),
    },
    { title: '类别', dataIndex: 'category' },
    { title: '批号', dataIndex: 'batchNo' },
    { title: '库位', dataIndex: 'storageLocation', render: displayLocation },
    {
      title: '变动方向',
      dataIndex: 'direction',
      render: (v) => (
        <Tag color={v === 'INBOUND' ? 'green' : 'orange'}>{v === 'INBOUND' ? '入库' : '扣减'}</Tag>
      ),
    },
    { title: '数量', align: 'right', render: (_, row) => `${kgNumber(row.sourceQuantity ?? row.quantityKg)} ${row.sourceUnit ?? 'KG'}` },
    { title: '业务原因', dataIndex: 'reason', render: (v) => reasonLabels[v] || v },
    { title: '变动后库存（KG）', dataIndex: 'afterKg', align: 'right', render: (v?: number) => stockNumber(v) },
    { title: '经办人', dataIndex: 'actorName' },
    {
      title: '操作',
      width: 100,
      render: (_, r) => (
        <RowActions disabled={!((canUpdate && r.businessType === 'MANUAL') || canReverse) || r.reversed || !!r.reversalOf}
          primary={<Button type="link" onClick={() => setDetail(r)}>
            查看
          </Button>}>
          {canUpdate && r.businessType === 'MANUAL' && !r.reversed && !r.reversalOf && <Button type="link" disabled={readOnly} onClick={() => {
            setEditing(r);
            editForm.setFieldsValue({
              businessDate: dayjs(r.businessDate), reason: r.reason, actorName: r.actorName,
              direction: r.direction, batchNo: r.batchNo === 'UNASSIGNED' ? '' : r.batchNo,
              quantityKg: r.sourceQuantity ?? r.quantityKg, sourceUnit: r.sourceUnit ?? 'KG',
              storageLocation: r.storageLocation === 'UNASSIGNED' ? '' : r.storageLocation,
              note: r.note ?? '',
            });
          }}>编辑</Button>}
          {canReverse && !r.reversed && !r.reversalOf && (
            <Popconfirm
              title="确认生成反向冲销流水？"
              onConfirm={async () => {
                await inventoryApi.reverse(r.id,r.revision);
                message.success('已冲销');
                await load();
              }}
            >
              <Button type="link" danger disabled={readOnly}>
                冲销
              </Button>
            </Popconfirm>
          )}
        </RowActions>
      ),
    },
  ];
  return (
    <InventoryShell
      className="inventory-page-scroll-y-free"
      title={scopeLabels[scope] + '表'}
      description={
        scope === 'RND'
          ? '记录实验、发样、盘点扣减及研发相关入库流水。'
          : '记录生产、研发取样、盘点、出货扣减及生产相关入库流水。'
      }
      extra={
        <Space>
          <LedgerImportExport scope={scope} products={products} onDone={async () => { await Promise.all([load(), loadProducts()]); }} disabled={readOnly} />
          {canCreate && <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={readOnly}
            onClick={() => {
              form.setFieldsValue({
                direction: 'INBOUND',
                sourceUnit: 'KG',
                businessDate: dayjs(),
                actorName: currentUserName,
              });
              setOpen(true);
            }}
          >
            新增库存变动
          </Button>}
        </Space>
      }
    >
      <Card className="inventory-table-card">
        <div className="inventory-filters inventory-ledger-filters">
          <Input.Search
            allowClear
            value={searchKeyword}
            placeholder="搜索产品/物料或备注"
            onChange={(event) => {
              const value = event.target.value;
              setSearchKeyword(value);
              if (!value) setFilters((current) => ({ ...current, keyword: '', page: 1 }));
            }}
            onSearch={(keyword) => setFilters((current) => ({ ...current, keyword, page: 1 }))}
          />
          <InventoryFilterPopover selections={[
            ...(filters.direction ? [{ label: '变动方向', value: filters.direction === 'INBOUND' ? '入库' : '扣减', onClear: () => { setSearchDirection(undefined); setFilters(current => ({ ...current, direction: undefined, page: 1 })); } }] : []),
            ...(filters.category ? [{ label: '类别', value: String(filters.category), onClear: () => setFilters(current => ({ ...current, category: undefined, page: 1 })) }] : []),
            ...(filters.startDate || filters.endDate ? [{ label: '变动日期', value: `${filters.startDate || '不限'} - ${filters.endDate || '不限'}`, onClear: () => setFilters(current => ({ ...current, startDate: undefined, endDate: undefined, page: 1 })) }] : []),
          ]} onClearAll={() => { setSearchDirection(undefined); setFilters(current => ({ ...current, direction: undefined, category: undefined, startDate: undefined, endDate: undefined, page: 1 })); }}
          fields={[{ label: '变动方向', control: <Select
            allowClear
            placeholder="变动方向"
            value={searchDirection}
            options={[
              { value: 'INBOUND', label: '入库' },
              { value: 'OUTBOUND', label: '扣减' },
            ]}
            onChange={(value) => {
              setSearchDirection(value);
              setFilters((current) => ({ ...current, direction: value, page: 1 }));
            }}
          /> }, { label: '类别', control: <Select allowClear placeholder="类别" value={filters.category as string | undefined} options={['原材料', '中间体', '成品'].map((value) => ({ value, label: value }))}
            onChange={(category) => setFilters((current) => ({ ...current, category, page: 1 }))} /> },
          { label: '变动日期', control: <DatePicker.RangePicker value={filters.startDate && filters.endDate ? [dayjs(String(filters.startDate)), dayjs(String(filters.endDate))] : null} onChange={(dates) => setFilters((current) => ({ ...current,
            startDate: dates?.[0]?.format('YYYY-MM-DD'), endDate: dates?.[1]?.format('YYYY-MM-DD'), page: 1 }))} /> }]}
          actions={<Button
            icon={<ReloadOutlined />}
            onClick={() => {
              setSearchKeyword('');
              setSearchDirection(undefined);
              setFilters({ scope, page: 1, size: 10 });
            }}
          >
            重置
          </Button>} />
        </div>
        <Table
          className="inventory-fit-table"
          tableLayout="fixed"
          rowKey="id"
          columns={columns}
          dataSource={data?.items}
          pagination={{
            current: data?.page,
            total: data?.total,
            pageSize: data?.size,
            showSizeChanger: true,
            showTotal: (total) => `共 ${total} 条记录`,
            onChange: (page, size) => setFilters((x) => ({ ...x, page, size })),
          }}
        />
      </Card>
      <FormModal form={form}
        title={`新增${scopeLabels[scope]}变动`}
        open={open}
        width={640}
        className="inventory-entry-modal"
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        okButtonProps={{ disabled: readOnly }}
        onCancel={() => {
          setOpen(false);
          setProductSearch('');
          form.resetFields();
        }}
        onOk={save}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="category" label="物料类别" rules={[{ required: true, message: '请选择物料类别' }]}>
                <Select placeholder="请选择物料类别" onChange={() => {
                  setProductSearch('');
                  form.setFieldsValue({ productId: undefined, batchNo: undefined, storageLocation: undefined });
                }} options={['原材料', '中间体', '成品'].map((value) => ({ value, label: value }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="productId" label="产品/物料" rules={[{ required: true }]}>
                <Select
                  disabled={!selectedCategory}
                  labelInValue
                  showSearch
                  filterOption={false}
                  optionFilterProp="label"
                  placeholder="选择或输入自定义产品名称"
                  searchValue={productSearch}
                  onSearch={(value) => {
                    setProductSearch(value);
                    setSearchedProducts([]);
                    setProductSearching(Boolean(value.trim()));
                  }}
                  onChange={() => {
                    setProductSearch('');
                    form.setFieldsValue({
                      batchNo: undefined,
                      storageLocation: undefined,
                    });
                  }}
                  options={productOptions}
                  notFoundContent={productSearching ? '正在搜索物料…' : '无匹配物料，可输入名称创建'}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="businessDate" label="日期" rules={[{ required: true }]}>
                <DatePicker format="YYYY/MM/DD" className="inventory-full" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="direction" label="变动方向" rules={[{ required: true }]}>
                <Select
                  onChange={() => form.setFieldsValue({ batchNo: undefined, storageLocation: undefined })}
                  options={[
                    { value: 'INBOUND', label: '入库' },
                    { value: 'OUTBOUND', label: '扣减' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="reason" label="业务原因">
                <Select
                  showSearch
                  allowClear
                  placeholder="选择或输入自定义原因"
                  filterOption={(input, option) =>
                    (option?.label ?? '').toLowerCase().includes(input.toLowerCase())
                  }
                  onSearch={setReasonSearch}
                  options={reasonSelectOptions}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="actorName" label="经办人">
                <Input placeholder="请输入经办人姓名" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="batchNo" label="批号" rules={[{ pattern: /^[!-~]{1,64}$/, message: '批号是英文+符号+数字，最长 64 个字符' }]}>
                <Input maxLength={64} placeholder="英文+符号+数字，最长 64 个字符" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="storageLocation" label="库位" rules={[{ max: 120, message: '库位不能超过 120 字符' }]}>
                <Input maxLength={120} placeholder="库位可留空" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="quantityKg" label="数量" rules={[{ required: true }]}>
                <InputNumber min={0.000001} precision={6} placeholder="请输入正数" className="inventory-full" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="sourceUnit" label="单位" rules={[{ required: true }]} initialValue="KG">
                <Select options={[{ value: 'KG', label: 'KG' }, { value: 'G', label: 'G' }, { value: 'T', label: '吨' }]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="note" label="备注">
            <Input.TextArea rows={3} placeholder="填写批次、用途等补充信息" />
          </Form.Item>
        </Form>
      </FormModal>
      <FormModal form={editForm} title={`编辑${scopeLabels[scope]}变动`} open={!!editing} width={640}
        className="inventory-entry-modal"
        okText="保存" confirmLoading={saving} onOk={saveEdit}
        onCancel={() => { setEditing(undefined); editForm.resetFields(); }} destroyOnClose>
        <Form form={editForm} layout="vertical">
          <Row gutter={16}>
            <Col span={12}><Form.Item label="物料类别"><Input value={editing?.category} disabled /></Form.Item></Col>
            <Col span={12}><Form.Item label="产品/物料"><Input value={editing?.productName} disabled /></Form.Item></Col>
            <Col span={12}>
              <Form.Item name="businessDate" label="日期" rules={[{ required: true, message: '请选择日期' }]}>
                <DatePicker format="YYYY/MM/DD" className="inventory-full" />
              </Form.Item>
            </Col>
            <Col span={12}><Form.Item name="direction" label="变动方向" rules={[{ required: true }]}>
              <Select options={[{ value: 'INBOUND', label: '入库' }, { value: 'OUTBOUND', label: '扣减' }]} />
            </Form.Item></Col>
            <Col span={12}>
              <Form.Item name="reason" label="业务原因">
                <Select showSearch allowClear placeholder="选择或输入自定义原因"
                  filterOption={(input, option) => (option?.label ?? '').toLowerCase().includes(input.toLowerCase())}
                  onSearch={setReasonSearch}
                  options={editing?.reason && !reasonSelectOptions.some((option) => option.value === editing.reason)
                    ? [{ value: editing.reason, label: reasonLabels[editing.reason] || editing.reason }, ...reasonSelectOptions]
                    : reasonSelectOptions} />
              </Form.Item>
            </Col>
            <Col span={12}><Form.Item name="actorName" label="经办人"><Input placeholder="请输入经办人姓名" /></Form.Item></Col>
            <Col span={12}><Form.Item name="batchNo" label="批号" rules={[{ pattern: /^[!-~]{1,64}$/, message: '批号是英文+符号+数字，最长 64 个字符' }]}>
              <Input maxLength={64} placeholder="英文+符号+数字，最长 64 个字符" />
            </Form.Item></Col>
            <Col span={12}>
              <Form.Item name="storageLocation" label="库位" rules={[{ max: 120, message: '库位不能超过 120 字符' }]}>
                <Input maxLength={120} placeholder="库位可留空" />
              </Form.Item>
            </Col>
            <Col span={12}><Form.Item name="quantityKg" label="数量" rules={[{ required: true }]}>
              <InputNumber min={0.000001} precision={6} placeholder="请输入正数" className="inventory-full" />
            </Form.Item></Col>
            <Col span={12}><Form.Item name="sourceUnit" label="单位" rules={[{ required: true }]}>
              <Select options={[{ value: 'KG', label: 'KG' }, { value: 'G', label: 'G' }, { value: 'T', label: '吨' }]} />
            </Form.Item></Col>
          </Row>
          <Form.Item name="note" label="备注"><Input.TextArea rows={3} placeholder="填写批次、用途等补充信息" /></Form.Item>
        </Form>
      </FormModal>
      <Modal
        open={!!detail}
        title="库存流水详情"
        width={720}
        footer={null}
        onCancel={() => setDetail(undefined)}
        destroyOnClose
      >
        <Descriptions
          className="inventory-ledger-detail"
          bordered
          column={2}
          items={
            detail
              ? Object.entries({
                  物料类别: detail.category || '—',
                  '产品/物料': detail.productName,
                  日期: detail.businessDate,
                  变动方向: detail.direction === 'INBOUND' ? '入库' : '扣减',
                  业务原因: reasonLabels[detail.reason] || detail.reason,
                  经办人: detail.actorName,
                  批号: detail.batchNo || '—',
                  库位: displayLocation(detail.storageLocation),
                  数量: `${kgNumber(detail.sourceQuantity ?? detail.quantityKg)} ${detail.sourceUnit ?? 'KG'}`,
                  变动后库存: detail.afterKg < 0 ? <span style={{ color: '#cf1322', fontWeight: 600 }}>{kg(detail.afterKg)}（负库存）</span> : kg(detail.afterKg),
                  备注: detail.note || '—',
                }).map(([label, children]) => ({ label, children }))
              : []
          }
        />
      </Modal>
    </InventoryShell>
  );
}

export function SampleRecordsPage() {
  return <BusinessRecords type="sample" />;
}
export function ShipmentRecordsPage() {
  return <ShipmentHeaders />;
}
export function ShipmentDetailsPage() {
  const [searchParams] = useSearchParams();
  const shipmentNo = searchParams.get('shipmentNo') ?? '';
  return <BusinessRecords type="shipment" shipmentNo={shipmentNo} />;
}
function ShipmentHeaders() {
  const navigate = useNavigate();
  const canUpdate = usePermission('inventory.shipment.update');
  const canDelete = usePermission('inventory.shipment.delete');
  const [productsByScope, setProductsByScope] = useState<Record<InventoryScope, InventoryProductOption[]>>({ RND: [], PRODUCTION: [] });
  const [customers, setCustomers] = useState<BusinessPartner[]>([]);
  const [data, setData] = useState<{ items: ShipmentHeader[]; page: number; size: number; total: number }>();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<'PENDING' | 'COMPLETED'>();
  const [dateRange, setDateRange] = useState<[string, string]>();
  const [query, setQuery] = useState<{
    keyword: string; status?: 'PENDING' | 'COMPLETED'; startDate?: string; endDate?: string;
  }>({ keyword: '' });
  const [open, setOpen] = useState(false);
  const [editingHeader, setEditingHeader] = useState<ShipmentHeader>();
  const [saving, setSaving] = useState(false);
  const [selectedHeaderNos, setSelectedHeaderNos] = useState<string[]>([]);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [deletingNo, setDeletingNo] = useState<string>();
  const [form] = Form.useForm();
  const load = useCallback(async () => setData(await inventoryApi.shipmentHeaders({
    page, size, ...query,
  })), [page, size, query]);
  const applyQuery = () => {
    setPage(1);
    setQuery({
      keyword: keyword.trim(), status,
      startDate: dateRange?.[0], endDate: dateRange?.[1],
    });
  };
  const resetQuery = () => {
    setKeyword('');
    setStatus(undefined);
    setDateRange(undefined);
    setPage(1);
    setQuery({ keyword: '' });
  };
  useEffect(() => { void load().catch((error: unknown) => message.error(errorMessage(error, '出货单加载失败'))); }, [load]);
  useEffect(() => {
    void Promise.all([inventoryApi.productOptions('RND'), inventoryApi.productOptions('PRODUCTION'),
      getPartners({ status: 'ACTIVE', page: 1, size: 100 })])
      .then(([rnd, production, partners]) => { setProductsByScope({ RND: rnd, PRODUCTION: production }); setCustomers(partners.items); })
      .catch((error: unknown) => message.error(errorMessage(error, '导入选项加载失败')));
  }, []);
  const saveHeader = async () => {
    try {
      const values = await form.validateFields() as { shipmentNo: string; businessDate: Dayjs; note?: string };
      setSaving(true);
      const businessDate = values.businessDate.format('YYYY-MM-DD');
      const note = values.note?.trim() ?? '';
      if (editingHeader) await inventoryApi.updateShipmentHeader(editingHeader.shipmentNo, { businessDate, note });
      else await inventoryApi.createShipmentHeader({ shipmentNo: values.shipmentNo.trim(), businessDate, note });
      setOpen(false); form.resetFields(); await load();
      if (!editingHeader) navigate(`/inventory/shipment-details?shipmentNo=${encodeURIComponent(values.shipmentNo.trim())}`);
      setEditingHeader(undefined);
    } catch (error) { message.error(errorMessage(error, '保存出货单失败')); }
    finally { setSaving(false); }
  };
  const completeSelectedHeaders = async () => {
    setBulkSaving(true);
    try {
      const result = await inventoryApi.completeShipmentHeaders(selectedHeaderNos);
      message.success(`已完成 ${result.headerCount} 张出货单、${result.detailCount} 条明细`);
      setSelectedHeaderNos([]);
      await load();
    } catch (error) { message.error(errorMessage(error, '批量完成出货单失败')); }
    finally { setBulkSaving(false); }
  };
  const deleteHeader = async (row: ShipmentHeader) => {
    setDeletingNo(row.shipmentNo);
    try {
      await inventoryApi.deleteShipmentHeader(row.shipmentNo);
      message.success(`已删除出货单 ${row.shipmentNo}`);
      setSelectedHeaderNos((current) => current.filter((item) => item !== row.shipmentNo));
      if (data?.items.length === 1 && page > 1) setPage(page - 1);
      else await load();
    } catch (error) { message.error(errorMessage(error, '删除出货单失败')); }
    finally { setDeletingNo(undefined); }
  };
  const deleteSelectedHeaders = async () => {
    if (!selectedHeaderNos.length) return;
    const completed = (data?.items ?? []).filter((row) =>
      selectedHeaderNos.includes(row.shipmentNo) && row.completedCount > 0);
    if (completed.length) {
      message.warning(`选中的出货单中有 ${completed.length} 张存在已完成明细，不可删除`);
      return;
    }
    setBulkDeleting(true);
    try {
      const deleted = await inventoryApi.deleteShipmentHeaders(selectedHeaderNos);
      message.success(`已删除 ${deleted} 张出货单`);
      const currentCount = data?.items.length ?? 0;
      setSelectedHeaderNos([]);
      if (deleted >= currentCount && page > 1) setPage(page - 1);
      else await load();
    } catch (error) { message.error(errorMessage(error, '批量删除出货单失败')); }
    finally { setBulkDeleting(false); }
  };
  const hasUndeletableHeader = selectedHeaderNos.some((number) =>
    (data?.items ?? []).some((row) => row.shipmentNo === number && row.completedCount > 0));
  return <InventoryShell title="出货记录表" className="inventory-page-scroll-y-free" description="按出货单号查看出货明细。"
    extra={<Space wrap><BusinessImportExport type="shipment" hideExport productsByScope={productsByScope} customers={customers} onDone={load} disabled={inventoryIsReadOnly()} />
      {canDelete && !inventoryIsReadOnly() && <Popconfirm title="确认删除出货单"
        description={`将删除选中的 ${selectedHeaderNos.length} 张未完成出货单及其明细，此操作不可撤销。`}
        onConfirm={() => { void deleteSelectedHeaders(); }} okButtonProps={{ loading: bulkDeleting }}>
        <Button danger icon={<DeleteOutlined />}
          disabled={selectedHeaderNos.length === 0 || bulkDeleting || hasUndeletableHeader}>删除</Button>
      </Popconfirm>}
      {canUpdate && !inventoryIsReadOnly() && <Popconfirm title="确认批量完成出货" description={`将选中的 ${selectedHeaderNos.length} 张出货单设为已完成并扣减库存？`}
        onConfirm={() => { void completeSelectedHeaders(); }} okButtonProps={{ loading: bulkSaving }}>
        <Button icon={<CheckOutlined />} disabled={selectedHeaderNos.length === 0 || bulkSaving}>
          确认所选出货单{selectedHeaderNos.length > 0 ? ` (${selectedHeaderNos.length})` : ''}
        </Button>
      </Popconfirm>}
      <Button type="primary" icon={<PlusOutlined />} disabled={inventoryIsReadOnly()} onClick={() => {
      setEditingHeader(undefined);
      form.resetFields();
      form.setFieldsValue({ shipmentNo: `CH-${dayjs().format('YYYYMMDD-HHmmss')}`, businessDate: dayjs() });
      setOpen(true);
    }}>新增出货单</Button></Space>}>
    <Card className="inventory-table-card">
    <div className="inventory-filters inventory-record-filters">
      <Input.Search allowClear placeholder="搜索出货单号" value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
        onSearch={() => { applyQuery(); }} />
      <InventoryFilterPopover selections={[
        ...(query.status ? [{ label: '状态', value: query.status === 'COMPLETED' ? '已完成' : '未完成', onClear: () => { setStatus(undefined); setPage(1); setQuery(current => ({ ...current, status: undefined })); } }] : []),
        ...(query.startDate || query.endDate ? [{ label: '日期范围', value: `${query.startDate || '不限'} - ${query.endDate || '不限'}`, onClear: () => { setDateRange(undefined); setPage(1); setQuery(current => ({ ...current, startDate: undefined, endDate: undefined })); } }] : []),
      ]} onClearAll={() => { setStatus(undefined); setDateRange(undefined); setPage(1); setQuery(current => ({ ...current, status: undefined, startDate: undefined, endDate: undefined })); }}
      fields={[{ label: '状态', control: <Select allowClear placeholder="全部状态" value={status}
        onChange={(value) => { setStatus(value); setPage(1); setQuery(current => ({ ...current, status: value })); }}
        options={[{ value: 'PENDING', label: '未完成' }, { value: 'COMPLETED', label: '已完成' }]} /> },
      { label: '日期范围', control: <DatePicker.RangePicker
        placeholder={['开始日期', '结束日期']}
        value={dateRange ? [dayjs(dateRange[0]), dayjs(dateRange[1])] : null}
        onChange={(values) => {
          const nextRange: [string, string] | undefined = values?.[0] && values?.[1]
            ? [values[0].format('YYYY-MM-DD'), values[1].format('YYYY-MM-DD')] : undefined;
          setDateRange(nextRange);
          setPage(1);
          setQuery(current => ({ ...current, startDate: nextRange?.[0], endDate: nextRange?.[1] }));
        }}
      /> }]}
      actions={<Button icon={<ReloadOutlined />} onClick={resetQuery}>重置</Button>} />
    </div>
    <Table className="inventory-fit-table" tableLayout="fixed" rowKey="shipmentNo" dataSource={data?.items} rowSelection={{
      selectedRowKeys: selectedHeaderNos,
      preserveSelectedRowKeys: true,
      getCheckboxProps: (row: ShipmentHeader) => ({ disabled: inventoryIsReadOnly() || row.detailCount === 0 || row.completedCount === row.detailCount }),
      onChange: (keys) => {
        if (keys.length > 100) { message.warning('最多选择 100 张出货单'); return; }
        setSelectedHeaderNos(keys.map(String));
      },
    }} columns={[
      { title: '日期', dataIndex: 'businessDate', width: 105 },
      { title: '出货单号', dataIndex: 'shipmentNo', width: 260, render: (value: string) =>
        <Button type="link" style={{ padding: 0 }} onClick={() => navigate(`/inventory/shipment-details?shipmentNo=${encodeURIComponent(value)}`)}>{value}</Button> },
      { title: '状态', key: 'status', width: 90, render: (_: unknown, row: ShipmentHeader) =>
        <Tag color={row.detailCount > 0 && row.completedCount === row.detailCount ? 'success' : 'processing'}>
          {row.detailCount > 0 && row.completedCount === row.detailCount ? '已完成' : '未完成'}
        </Tag> },
      { title: '明细条数', dataIndex: 'detailCount', width: 85 },
      { title: '总数量（KG）', dataIndex: 'totalQuantityKg', width: 120 },
      { title: '备注', dataIndex: 'note', width: 200, ellipsis: true },
      { title: '操作', width: 120, render: (_: unknown, row: ShipmentHeader) => <RowActions primary={<><Button type="link"
          onClick={() => navigate(`/inventory/shipment-details?shipmentNo=${encodeURIComponent(row.shipmentNo)}`)}>查看</Button></>}>
        {canUpdate && !inventoryIsReadOnly() && <Button type="link"
          onClick={() => { setEditingHeader(row); form.setFieldsValue({ shipmentNo: row.shipmentNo, businessDate: dayjs(row.businessDate), note: row.note ?? '' }); setOpen(true); }}>编辑</Button>}
        {canDelete && !inventoryIsReadOnly() && <Popconfirm title="确认删除出货单"
          description={`将删除出货单 ${row.shipmentNo} 及其全部未完成明细，此操作不可撤销。`}
          onConfirm={() => { void deleteHeader(row); }}
          okButtonProps={{ loading: deletingNo === row.shipmentNo }}>
          <Button type="link" danger
            title={row.completedCount > 0 ? '存在已完成明细的出货单不可删除' : undefined}
            disabled={row.completedCount > 0}>删除</Button>
        </Popconfirm>}
      </RowActions> },
    ]} pagination={{ current: page, pageSize: size, total: data?.total, showSizeChanger: true,
      onChange: (nextPage, nextSize) => { setPage(nextPage); setSize(nextSize); } }} />
    </Card>
    <FormModal form={form} title={editingHeader ? '编辑出货单' : '新增出货单'} open={open} confirmLoading={saving} onCancel={() => { setOpen(false); setEditingHeader(undefined); form.resetFields(); }}
      onOk={() => saveHeader()}>
      <Form form={form} layout="vertical">
        <Form.Item name="shipmentNo" label="出货单号" rules={[{ required: true, whitespace: true }]}><Input disabled={!!editingHeader} /></Form.Item>
        <Form.Item name="businessDate" label="日期" rules={[{ required: true }]}>
          <DatePicker className="inventory-full" disabled={!!editingHeader && editingHeader.completedCount > 0} />
        </Form.Item>
        <Form.Item name="note" label="备注"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} showCount /></Form.Item>
      </Form>
    </FormModal>
  </InventoryShell>;
}
type BusinessFormValues = {
  businessDate: Dayjs;
  dispatchNo: string;
  shipmentNo: string;
  productId: { value: string; label?: string };
  scope: InventoryScope;
  quantityKg: number;
  packageQuantity?: number;
  customerId: string;
  newCustomerName?: string;
  recipientName: string;
  recipientPhone: string;
  sampleAddress?: string;
  courierCompany?: string;
  trackingNo?: string;
  senderName?: string;
  clientContact?: string;
  clientContactPhone?: string;
  customerRequirement?: string;
  customerFeedback?: string;
  status?: 'PENDING' | 'COMPLETED';
  batchNo?: string;
  storageLocation?: string;
  specification?: string;
  totalQuantityKg?: number;
  shippingAddress?: string;
  coaNo?: string;
  note?: string;
};

function ShipmentSheet({ date, rows, total, page, pages, readOnly, canAdd, addDisabled, selectedIds, deleting, statusSaving,
  statusDisabled, extraActions, onEdit, onAdd, onPage, onSelect, onDelete, onSetStatus }: {
  date?: string;
  rows: Shipment[];
  total: number;
  page: number;
  pages: number;
  readOnly: boolean;
  canAdd: boolean;
  addDisabled: boolean;
  selectedIds: string[];
  deleting: boolean;
  statusSaving: boolean;
  statusDisabled: boolean;
  extraActions?: ReactNode;
  onEdit: (row: Shipment) => void;
  onAdd: () => void;
  onPage: (page: number) => void;
  onSelect: (ids: string[]) => void;
  onDelete: (ids: string[]) => void;
  onSetStatus: () => void;
}) {
  const pendingIds = rows.filter((row) => row.status === 'PENDING' && !row.transactionId).map((row) => row.id);
  const selectedOnPage = pendingIds.filter((id) => selectedIds.includes(id));
  // 已完成或已扣减库存的明细不可删除，出现这类选中项时删除按钮置灰。
  const hasUndeletableSelected = rows.some((row) =>
    selectedIds.includes(row.id) && (row.status !== 'PENDING' || !!row.transactionId));
  return <div className="shipment-sheet-layout">
    <div className="shipment-sheet-actions">
      {canAdd && <Button type="primary" icon={<PlusOutlined />} disabled={addDisabled} onClick={onAdd}>添加客户</Button>}
      {!readOnly && <Popconfirm title="确认批量删除明细" description={`将删除选中的 ${selectedIds.length} 条未完成明细，此操作不可撤销。`}
        onConfirm={() => onDelete(selectedIds)} okButtonProps={{ loading: deleting }}>
        <Button danger icon={<DeleteOutlined />}
          disabled={deleting || selectedIds.length === 0 || hasUndeletableSelected}>
          删除{selectedIds.length ? ` (${selectedIds.length})` : ''}
        </Button>
      </Popconfirm>}
      {extraActions}
      {!readOnly && <Popconfirm title="确认出货？" description="将该出货单状态设置为已完成并扣减库存？"
        onConfirm={onSetStatus} okButtonProps={{ loading: statusSaving }}>
        <Button icon={<CheckOutlined />} disabled={statusSaving || statusDisabled}>
          确认出货
        </Button>
      </Popconfirm>}
    </div>
    <div className="shipment-sheet-scroll">
      <div className="shipment-sheet-mobile-title">出货记录表</div>
      <table className="shipment-sheet" aria-label="出货记录表">
        <colgroup><col className="shipment-sheet-check" /><col className="shipment-sheet-customer" />
          <col className="shipment-sheet-product" />
          <col className="shipment-sheet-batch" /><col className="shipment-sheet-number" />
          <col className="shipment-sheet-number" /><col className="shipment-sheet-number" />
          <col className="shipment-sheet-courier" /><col className="shipment-sheet-note" />
          <col className="shipment-sheet-operation" /></colgroup>
        <thead>
          <tr className="shipment-sheet-title"><th colSpan={10}>出货记录表</th></tr>
          <tr className="shipment-sheet-date"><th /><th>日期</th><th>{date ?? ''}</th><th className="table-action-column" colSpan={7} /></tr>
          <tr><th>
            <Checkbox aria-label="选择本页未完成明细" disabled={readOnly || pendingIds.length === 0}
              checked={pendingIds.length > 0 && selectedOnPage.length === pendingIds.length}
              indeterminate={selectedOnPage.length > 0 && selectedOnPage.length < pendingIds.length}
              onChange={(event) => onSelect(event.target.checked
                ? [...new Set([...selectedIds, ...pendingIds])]
                : selectedIds.filter((id) => !pendingIds.includes(id)))} />
          </th><th>客户名</th><th>品名</th><th>批次号</th><th>规格（KG/桶）</th><th>数量（桶）</th>
            <th>总数量（KG）</th><th>快递公司</th><th>备注</th><th className="table-action-column">操作</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                {row.status === 'PENDING' && !row.transactionId && <Checkbox
                  aria-label={`选择 ${row.productName} 明细`} disabled={readOnly || deleting}
                  checked={selectedIds.includes(row.id)}
                  onChange={(event) => onSelect(event.target.checked
                    ? [...selectedIds, row.id] : selectedIds.filter((id) => id !== row.id))} />}
              </td>
              <td><span className="shipment-sheet-select"><span>{row.customerName || ''}</span>
                {row.status === 'COMPLETED' && <CheckOutlined title="已完成" />}</span></td>
              <td title={row.productName}>{row.productName}</td>
              <td>{row.batchNo || ''}</td>
              <td>{row.specification || ''}</td>
              <td>{row.packageQuantity ?? ''}</td>
              <td>{row.totalQuantityKg ?? row.quantityKg}</td>
              <td>{row.courierCompany || ''}</td>
              <td>{row.note || ''}</td>
              <td className="table-action-column">{!readOnly && <Tooltip title="编辑明细"><Button type="text" size="small" icon={<EditOutlined />}
                aria-label={`编辑 ${row.productName}`}
                disabled={row.status !== 'PENDING' || !!row.transactionId}
                onClick={() => onEdit(row)} /></Tooltip>}</td>
            </tr>
          ))}
          {Array.from({ length: Math.max(0, 12 - rows.length) }, (_, index) => (
            <tr key={`empty-${index}`} className="shipment-sheet-empty"><td /><td /><td /><td /><td /><td /><td /><td /><td /><td className="table-action-column" /></tr>
          ))}
        </tbody>
      </table>
    </div>
    <div className="shipment-sheet-pagination">
      <span>共 {total} 条明细</span>
      <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>上一页</Button>
      <span>{page} / {pages || 1}</span>
      <Button disabled={page >= pages} onClick={() => onPage(page + 1)}>下一页</Button>
    </div>
  </div>;
}

function BusinessRecords({ type, shipmentNo }: { type: 'sample' | 'shipment'; shipmentNo?: string }) {
  const pageKey = type === 'sample' ? 'inventory.sample' : 'inventory.shipment';
  const canCreate = usePermission(`${pageKey}.create`);
  const canUpdate = usePermission(`${pageKey}.update`);
  const canDelete = usePermission(`${pageKey}.delete`);
  const sample = type === 'sample';
  const [header, setHeader] = useState<ShipmentHeader>();
  const [data, setData] = useState<PageData>();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const selectedCustomerId = Form.useWatch('customerId', form) as string | undefined;
  const sampleTotalKg = Form.useWatch('quantityKg', form) as number | undefined;
  const recipientRequest = useRef(0);
  const [productsByScope, setProductsByScope] = useState<
    Record<InventoryScope, InventoryProductOption[]>
  >({ RND: [], PRODUCTION: [] });
  const [formScope, setFormScope] = useState<InventoryScope>(sample ? 'RND' : 'PRODUCTION');
  const [recordLots, setRecordLots] = useState<InventoryLot[]>([]);
  const [recordBatchSearch, setRecordBatchSearch] = useState('');
  const selectedRecordProduct = Form.useWatch('productId', form) as { value: string } | undefined;
  const selectedRecordBatch = Form.useWatch('batchNo', form) as string | undefined;
  useEffect(() => {
    const productId = selectedRecordProduct?.value;
    if (!productId) { setRecordLots([]); return; }
    void inventoryApi.lots({ productId, scope: formScope, batchNo: recordBatchSearch || selectedRecordBatch, page: 1, size: 100 })
      .then((result) => setRecordLots(result.items.filter((lot) => lot.quantityKg > 0)))
      .catch(() => setRecordLots([]));
  }, [selectedRecordProduct?.value, formScope, recordBatchSearch, selectedRecordBatch]);
  const [productSearch, setProductSearch] = useState('');
  const [customers, setCustomers] = useState<BusinessPartner[]>([]);
  const [recipientText, setRecipientText] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<SampleDispatch | Shipment>();
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [deletingDetails, setDeletingDetails] = useState(false);
  const [deletingSamples, setDeletingSamples] = useState(false);
  const [sheetStatusSaving, setSheetStatusSaving] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusSaving, setStatusSaving] = useState(false);
  const [readOnly] = useState(() => inventoryIsReadOnly());
  // 只有查看权限（或只读角色）时，单号仍可点开查看，但弹窗不提供保存。
  const canEdit = canUpdate && !readOnly;
  // 「查看」按钮打开的弹窗强制只读，与「编辑」区分。
  const [dialogReadOnly, setDialogReadOnly] = useState(false);
  const editable = canEdit && !dialogReadOnly;
  // 新增只需要新增权限，编辑才需要更新权限。
  const dialogEditable = editing ? editable : canCreate && !readOnly;
  const [searchKeyword, setSearchKeyword] = useState('');
  const [filters, setFilters] = useState<{
    keyword: string; page: number; size: number;
    status?: 'PENDING' | 'COMPLETED'; startDate?: string; endDate?: string;
  }>({ keyword: '', page: 1, size: 10 });
  const [filterStatus, setFilterStatus] = useState<'PENDING' | 'COMPLETED'>();
  const [filterDateRange, setFilterDateRange] = useState<[string, string]>();
  const applyFilters = () => {
    setFilters((current) => ({
      ...current,
      keyword: searchKeyword.trim(),
      status: filterStatus,
      startDate: filterDateRange?.[0],
      endDate: filterDateRange?.[1],
      page: 1,
    }));
  };
  const resetFilters = () => {
    setSearchKeyword('');
    setFilterStatus(undefined);
    setFilterDateRange(undefined);
    setFilters((current) => ({
      ...current, keyword: '', status: undefined, startDate: undefined, endDate: undefined, page: 1,
    }));
  };
  const currentUserName = useAuthStore((state) => state.user?.displayName ?? '');
  const canCreateCustomer = useAuthStore((state) => state.can('customer.create'));
  const recognizeRecipient = (text: string) => {
    recipientRequest.current += 1;
    setRecipientText(text);
    const parsed = parseRecipient(text);
    form.setFieldsValue({ recipientName: parsed.name,
      recipientPhone: parsed.phone, [sample ? 'sampleAddress' : 'shippingAddress']: parsed.address,
      clientContact: parsed.name, clientContactPhone: parsed.phone });
  };
  // 直接粘贴到收件人/电话/地址输入框时，同样按「收件信息」拆分回填（类似电商填写收件地址）。
  const fillRecipientFromPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text');
    if (!text || !/[\u4e00-\u9fa5]/.test(text)) return;
    const parsed = parseRecipient(text);
    if (!parsed.phone && !parsed.address) return;
    event.preventDefault();
    recipientRequest.current += 1;
    setRecipientText(text);
    const patch: Record<string, unknown> = {};
    if (parsed.name) {
      patch.recipientName = parsed.name;
      patch.clientContact = parsed.name;
    }
    if (parsed.phone) {
      patch.recipientPhone = parsed.phone;
      patch.clientContactPhone = parsed.phone;
    }
    if (parsed.address) patch[sample ? 'sampleAddress' : 'shippingAddress'] = parsed.address;
    form.setFieldsValue(patch);
  };
  const searchCustomers = async (keyword: string) => {
    if (!keyword.trim()) return;
    try { setCustomers((await getPartners({ keyword, status: 'ACTIVE', page: 1, size: 30 })).items); }
    catch { message.error('客户搜索失败'); }
  };
  const selectCustomer = async (id?: string) => {
    const request = ++recipientRequest.current;
    const customer = customers.find((item) => item.id === id);
    form.setFieldsValue({ recipientName: undefined, recipientPhone: undefined,
      [sample ? 'sampleAddress' : 'shippingAddress']: customer?.address,
      clientContact: undefined, clientContactPhone: undefined });
    if (!id) return;
    const [contactsResult, preferenceResult] = await Promise.allSettled([
      getPartnerContacts(id), inventoryApi.sampleRecipientPreference(id),
    ]);
    if (request !== recipientRequest.current || form.getFieldValue('customerId') !== id) return;
    const active = contactsResult.status === 'fulfilled'
      ? contactsResult.value.filter((contact) => contact.status === 'ACTIVE') : [];
    const contact = active.find((item) => item.primaryContact) ?? active[0];
    const preference = preferenceResult.status === 'fulfilled' ? preferenceResult.value : null;
    form.setFieldsValue({
      recipientName: preference?.recipientName ?? contact?.name,
      recipientPhone: preference?.recipientPhone ?? contact?.phone,
      [sample ? 'sampleAddress' : 'shippingAddress']: preference?.sampleAddress ?? customer?.address,
      clientContact: contact?.name, clientContactPhone: contact?.phone,
    });
    if (contactsResult.status === 'rejected' || preferenceResult.status === 'rejected')
      message.warning('部分收件信息加载失败，请核对填写');
  };
  const load = useCallback(
    async () =>
      setData(sample ? await inventoryApi.samples(filters) : shipmentNo
        ? await inventoryApi.shipmentDetails(shipmentNo, filters) : await inventoryApi.shipments(filters)),
    [filters, sample, shipmentNo],
  );
  const deleteDetails = async (ids: string[]) => {
    if (!shipmentNo || !ids.length) return;
    setDeletingDetails(true);
    try {
      const deleted = await inventoryApi.deleteShipmentDetails(shipmentNo, ids);
      setSelectedRecordIds((current) => current.filter((id) => !ids.includes(id)));
      const refreshed = await inventoryApi.shipmentDetails(shipmentNo, filters);
      if (refreshed.items.length === 0 && filters.page > 1)
        setFilters((current) => ({ ...current, page: current.page - 1 }));
      else setData(refreshed);
      message.success(`已删除 ${deleted} 条出货明细`);
    } catch (error) {
      message.error(errorMessage(error, '删除出货明细失败'));
    } finally {
      setDeletingDetails(false);
    }
  };
  const completeShipmentRecord = async () => {
    if (!shipmentNo) return;
    setSheetStatusSaving(true);
    try {
      await inventoryApi.completeShipmentHeader(shipmentNo);
      message.success('出货单状态已设置为已完成');
      setSelectedRecordIds([]);
      await load();
      setHeader(await inventoryApi.shipmentHeader(shipmentNo));
    } catch (error) {
      message.error(errorMessage(error, '设置出货单状态失败'));
    } finally {
      setSheetStatusSaving(false);
    }
  };
  const removeSamples = async (ids: string[]) => {
    if (!ids.length) return;
    setDeletingSamples(true);
    try {
      const deleted = await inventoryApi.deleteSamples(ids);
      setSelectedRecordIds([]);
      const refreshed = await inventoryApi.samples(filters);
      if (refreshed.items.length === 0 && filters.page > 1)
        setFilters((current) => ({ ...current, page: current.page - 1 }));
      else setData(refreshed);
      message.success(`已删除 ${deleted} 条发样记录`);
    } catch (error) {
      message.error(errorMessage(error, '删除发样记录失败'));
    } finally {
      setDeletingSamples(false);
    }
  };
  const hasUndeletableSample = (data?.items ?? []).some((row) =>
    selectedRecordIds.includes(row.id) && (row.status !== 'PENDING' || !!row.transactionId));
  const productScope: InventoryScope = formScope;
  const loadProducts = useCallback(async () => {
    const scopes: InventoryScope[] = ['RND', 'PRODUCTION'];
    const loaded = await Promise.all(
      scopes.map(async (scope) => [scope, await inventoryApi.productOptions(scope)] as const),
    );
    setProductsByScope((current) => {
      const next = { ...current };
      loaded.forEach(([scope, options]) => {
        next[scope] = options;
      });
      return next;
    });
  }, []);
  const products = productsByScope[productScope];
  useEffect(() => {
    void load();
    void loadProducts();
    void getPartners({ status: 'ACTIVE', page: 1, size: 100 })
      .then((result) => setCustomers(result.items))
      .catch(() => message.error('客户列表加载失败'));
  }, [load, loadProducts]);
  useEffect(() => {
    if (shipmentNo) void inventoryApi.shipmentHeader(shipmentNo).then(setHeader)
      .catch((error: unknown) => message.error(errorMessage(error, '出货单加载失败')));
  }, [shipmentNo]);
  const openEdit = (record: SampleDispatch | Shipment, readonly = false) => {
    if (!readonly && canEdit && !sample && (record.status === 'COMPLETED' || record.transactionId)) {
      message.warning('已完成的出货明细不可修改');
      return;
    }
    setDialogReadOnly(readonly);
    setRecipientText('');
    setEditing(record);
    const values: Record<string, unknown> = {
      businessDate: dayjs(record.businessDate),
      productId: { value: record.productId, label: record.productName },
      quantityKg: record.quantityKg,
      customerId: record.customerId,
    };
    if ('dispatchNo' in record) {
      setFormScope(record.scope ?? 'RND');
      Object.assign(values, {
        scope: record.scope ?? 'RND',
        dispatchNo: record.dispatchNo,
        batchNo: record.batchNo,
        storageLocation: record.storageLocation,
        newCustomerName: record.customerName,
        recipientName: record.recipientName,
        recipientPhone: record.recipientPhone,
        sampleAddress: record.sampleAddress,
        courierCompany: record.courierCompany,
        trackingNo: record.trackingNo,
        senderName: record.senderName || record.operator,
        clientContact: record.clientContact,
        clientContactPhone: record.clientContactPhone,
        customerRequirement: record.customerRequirement,
        customerFeedback: record.customerFeedback,
        status: record.status,
      });
    } else {
      setFormScope(record.scope ?? 'PRODUCTION');
      Object.assign(values, {
        scope: record.scope ?? 'PRODUCTION',
        shipmentNo: record.shipmentNo,
        newCustomerName: record.customerName,
        senderName: record.senderName || record.operator,
        batchNo: record.batchNo,
        storageLocation: record.storageLocation,
        specification: record.specification && Number.isFinite(Number(record.specification))
          ? Number(record.specification) : undefined,
        packageQuantity: record.packageQuantity,
        totalQuantityKg: record.totalQuantityKg ?? record.quantityKg,
        recipientName: record.recipientName,
        recipientPhone: record.recipientPhone,
        shippingAddress: record.shippingAddress,
        courierCompany: record.courierCompany,
        trackingNo: record.trackingNo,
        note: record.note,
        status: record.status,
      });
    }
    form.setFieldsValue(values);
    setOpen(true);
  };
  const save = async () => {
    if (!dialogEditable) {
      message.error(`当前用户没有修改${sample ? '发样' : '出货'}记录的权限`);
      return;
    }
    const v = (await form.validateFields()) as BusinessFormValues;
    if (sample && editing && 'dispatchNo' in editing && editing.status === 'COMPLETED' && sampleTotalKg !== editing.quantityKg) {
      message.error('已扣库存的总数量不能在编辑时修改');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        if (sample && 'dispatchNo' in editing) {
          const updateInput = {
            revision: editing.revision,
            dispatchNo: v.dispatchNo,
            businessDate: v.businessDate.format('YYYY-MM-DD'),
            specification: String(v.quantityKg),
            packageQuantity: 1,
            customerId: v.customerId,
            recipientName: v.recipientName,
            recipientPhone: v.recipientPhone,
            sampleAddress: v.sampleAddress,
            courierCompany: v.courierCompany,
            trackingNo: v.trackingNo,
            clientContact: v.clientContact,
            clientContactPhone: v.clientContactPhone,
            senderName: v.senderName,
            customerRequirement: v.customerRequirement,
            customerFeedback: v.customerFeedback,
            batchNo: v.batchNo,
            storageLocation: v.storageLocation,
          };
          if (v.customerId) await inventoryApi.updateSample(editing.id, updateInput);
          else await inventoryApi.updateSampleForNewCustomer(editing.id, updateInput, v.newCustomerName?.trim() ?? '');
        } else {
          const updateInput = {
            revision: editing.revision,
            shipmentNo: v.shipmentNo,
            businessDate: v.businessDate.format('YYYY-MM-DD'),
            customerId: v.customerId,
            specification: String(v.specification),
            packageQuantity: v.packageQuantity!,
            senderName: v.senderName,
            batchNo: v.batchNo,
            storageLocation: v.storageLocation,
            recipientName: v.recipientName,
            recipientPhone: v.recipientPhone,
            shippingAddress: v.shippingAddress,
            courierCompany: v.courierCompany,
            trackingNo: v.trackingNo,
            note: v.note,
            coaNo: 'coaNo' in editing ? editing.coaNo : undefined,
          };
          await inventoryApi.updateShipment(editing.id, updateInput);
        }
        message.success(sample ? '发样记录已更新' : '出货记录已更新');
        setOpen(false);
        setEditing(undefined);
        form.resetFields();
        await load();
        return;
      }
      const selectedProduct = String(v.productId.value);
      const existingProduct = products.find((product) => product.id === selectedProduct);
      const productId = existingProduct
        ? existingProduct.id
        : await inventoryApi.createCustomProduct(selectedProduct, productScope);
      if (sample) {
        const { newCustomerName, ...sampleValues } = v;
        const sampleInput = { ...sampleValues, specification: String(v.quantityKg), packageQuantity: 1,
          status: 'PENDING', quantityKg: sampleTotalKg, productId, businessDate: v.businessDate.format('YYYY-MM-DD') };
        if (!v.customerId) {
          await inventoryApi.createSampleForNewCustomer(sampleInput, newCustomerName?.trim() ?? '');
        } else {
          await inventoryApi.createSample(sampleInput);
        }
      } else {
        const { batchNo, note } = v;
        const shipmentInput = {
          shipmentNo: v.shipmentNo,
          scope: v.scope,
          packageQuantity: v.packageQuantity,
          customerId: v.customerId,
          senderName: v.senderName,
          recipientName: v.recipientName,
          recipientPhone: v.recipientPhone,
          shippingAddress: v.shippingAddress,
          courierCompany: v.courierCompany,
          trackingNo: v.trackingNo,
          specification: v.specification == null ? undefined : String(v.specification),
          productId,
          note,
          status: 'PENDING',
          batchNo,
          storageLocation: v.storageLocation,
          businessDate: v.businessDate.format('YYYY-MM-DD'),
        };
        if (v.customerId) await inventoryApi.createShipment(shipmentInput);
        else await inventoryApi.createShipmentForNewCustomer(shipmentInput, v.newCustomerName?.trim() ?? '');
      }
      message.success(sample ? '发样记录已保存' : '出货记录已保存');
      setOpen(false);
      setProductSearch('');
      form.resetFields();
      await Promise.all([load(), loadProducts()]);
    } catch (error) {
      message.error(errorMessage(error, `${sample ? '发样' : '出货'}记录保存失败，请稍后重试`));
    } finally {
      setSaving(false);
    }
  };
  const productOptions = useMemo(() => {
    const options = products.map((p) => ({
      value: p.id,
      label: sample ? p.name : `${p.code} · ${p.name} · ${p.category}`,
      searchText: `${p.code} ${p.name}`.toLocaleLowerCase(),
    }));
    const keyword = productSearch.trim();
    if (
      keyword &&
      !products.some(
        (p) => p.name.toLocaleLowerCase() === keyword.toLocaleLowerCase() || p.code === keyword,
      )
    ) {
      options.push({ value: keyword, label: keyword, searchText: keyword.toLocaleLowerCase() });
    }
    return options;
  }, [productSearch, products, sample]);
  const columns = useMemo<ColumnsType<SampleDispatch | Shipment>>(
    () =>
      sample
        ? [
            { title: '日期', dataIndex: 'businessDate' },
            { title: '发样单号', dataIndex: 'dispatchNo', render: (value: string, record: SampleDispatch | Shipment) => (
              <Button type="link" style={{ padding: 0 }} onClick={() => openEdit(record)}>
                {value}
              </Button>
            ) },
            { title: '状态', dataIndex: 'status', render: (status: string) =>
              <StatusTag status={status} label={status === 'COMPLETED' ? '已完成' : '未完成'} /> },
            { title: '产品名称', dataIndex: 'productName' },
            { title: '批号', dataIndex: 'batchNo', render: (value: string | undefined) => value || '—' },
            { title: '库位', dataIndex: 'storageLocation', render: displayLocation },
            { title: '数量（KG）', dataIndex: 'quantityKg', align: 'right', render: (v?: number) => kgNumber(v) },
            {
              title: '经办人',
              dataIndex: 'senderName',
              render: (value: string | undefined, record: SampleDispatch | Shipment) =>
                value || record.operator,
            },
            { title: '客户名称', dataIndex: 'customerName' },
            {
              title: '操作',
              width: 100,
              render: (_: unknown, record: SampleDispatch | Shipment) => (
                <RowActions primary={<Button type="link" onClick={() => openEdit(record, true)}>查看</Button>}>
                  {canEdit && <Button type="link" onClick={() => openEdit(record)}>编辑</Button>}
                  {canDelete && !readOnly && <Popconfirm title="确认删除发样记录" description="该操作不可撤销。"
                    onConfirm={() => { void removeSamples([record.id]); }}
                    okButtonProps={{ loading: deletingSamples }}>
                    <Button type="link" danger
                      title={record.status !== 'PENDING' || record.transactionId
                        ? '已完成或已扣减库存的记录不可删除' : undefined}
                      disabled={record.status !== 'PENDING' || !!record.transactionId}>
                      删除
                    </Button>
                  </Popconfirm>}
                </RowActions>
              ),
            },
          ]
        : [
            { title: '日期', dataIndex: 'businessDate' },
            { title: '出货单号', dataIndex: 'shipmentNo', render: (value: string, record: SampleDispatch | Shipment) => (
              <Button type="link" style={{ padding: 0 }} onClick={() => openEdit(record)}>
                {value}
              </Button>
            ) },
            { title: '状态', dataIndex: 'status', render: (v: string) =>
              <StatusTag status={v} label={v === 'COMPLETED' ? '已完成' : '未完成'} /> },
            {
              title: '库存类型',
              dataIndex: 'scope',
              render: (value: InventoryScope | undefined) => scopeLabels[value ?? 'PRODUCTION'],
            },
            { title: '产品名称', dataIndex: 'productName' },
            { title: '数量（桶）', dataIndex: 'packageQuantity', align: 'right', render: (v: number | undefined) => v == null ? '—' : v },
            { title: '客户名称', dataIndex: 'customerName' },
            { title: '批次号', dataIndex: 'batchNo', render: (v: string | undefined) => v || '—' },
            { title: '库位', dataIndex: 'storageLocation', render: displayLocation },
            { title: '规格（KG/桶）', dataIndex: 'specification', render: (v: string | undefined) => v || '—' },
            { title: '总数量（KG）', dataIndex: 'totalQuantityKg', align: 'right', render: (v: number | undefined, row: SampleDispatch | Shipment) => kgNumber(v ?? row.quantityKg) },
            { title: '收件人', dataIndex: 'recipientName', render: (v: string | undefined) => v || '—' },
            { title: '收件人电话', dataIndex: 'recipientPhone', render: (v: string | undefined) => v || '—' },
            { title: '收货地址', dataIndex: 'shippingAddress', render: (v: string | undefined) => v || '—' },
            { title: '快递公司', dataIndex: 'courierCompany', render: (v: string | undefined) => v || '—' },
            { title: '快递单号', dataIndex: 'trackingNo', render: (v: string | undefined) => v || '—' },
            {
              title: '出货人',
              dataIndex: 'senderName',
              render: (value: string | undefined, record: SampleDispatch | Shipment) =>
                value || record.operator,
            },
            {
              title: '备注',
              dataIndex: 'note',
              width: 280,
              render: (value: string | undefined) =>
                value ? <span className="inventory-cell-wrap">{value}</span> : '—',
            },
            {
              title: '操作', fixed: 'right' as const,
              width: 100,
              render: (_: unknown, record: SampleDispatch | Shipment) => (
                <Space className="management-table-actions">
                  {canUpdate && <Button
                    type="link"
                    disabled={inventoryIsReadOnly()}
                    onClick={() => openEdit(record)}
                  >
                    编辑
                  </Button>}
                </Space>
              ),
            },
          ],
    [canDelete, canEdit, openEdit, readOnly, sample],
  );
  const openCreate = () => {
    if (!sample && header && header.detailCount > 0 && header.completedCount === header.detailCount) {
      message.warning('已完成的出货单不可新增明细');
      return;
    }
    form.resetFields();
    setEditing(undefined);
    setDialogReadOnly(false);
    setRecipientText('');
    setFormScope(sample ? 'RND' : 'PRODUCTION');
    setProductSearch('');
    form.setFieldsValue({
      businessDate: header ? dayjs(header.businessDate) : dayjs(),
      status: 'PENDING',
      scope: sample ? 'RND' : 'PRODUCTION',
      senderName: currentUserName,
      [sample ? 'dispatchNo' : 'shipmentNo']: sample
        ? `FY-${dayjs().format('YYYYMMDD-HHmmss')}` : shipmentNo,
    });
    setOpen(true);
  };
  return (
    <InventoryShell
      className={sample ? 'inventory-page-scroll-y-free' : 'shipment-detail-page'}
      title={sample ? '发样记录表' : `出货明细 · ${shipmentNo ?? ''}`}
      description={
        sample
          ? '发样完成后按所选库存类型扣减研发或生产库存并生成对应库存流水。'
          : '出货记录完成后按所选库存类型扣减库存并生成对应库存流水。'
      }
      extra={sample ? (
        <div className="inventory-record-actions">
          <BusinessImportExport
            type={type}
            shipmentNo={shipmentNo}
            productsByScope={productsByScope}
            customers={customers}
            onDone={load}
            disabled={readOnly}
          />
          <Popconfirm title="确认删除发样记录"
            description={`将删除选中的 ${selectedRecordIds.length} 条未完成发样记录，此操作不可撤销。`}
            onConfirm={() => { void removeSamples(selectedRecordIds); }}
            okButtonProps={{ loading: deletingSamples }}>
            <Button danger icon={<DeleteOutlined />}
              disabled={readOnly || deletingSamples || selectedRecordIds.length === 0 || hasUndeletableSample}>删除</Button>
          </Popconfirm>
          <Button icon={<CheckOutlined />} disabled={readOnly || selectedRecordIds.length === 0}
            onClick={() => setStatusOpen(true)}>
            确认所选发样{selectedRecordIds.length > 0 ? ` (${selectedRecordIds.length})` : ''}
          </Button>
          {canCreate && <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={readOnly}
            onClick={openCreate}
          >
            新增发样
          </Button>}
        </div>
      ) : undefined}
    >
      {sample ? <Card className="inventory-table-card">
        <div className="inventory-filters inventory-record-filters">
          <Input.Search
            allowClear
            value={searchKeyword}
            placeholder={
              sample
                ? '搜索发样单号、产品、客户、收件人、电话、快递单号'
                : '搜索出货单号、产品、客户、批次号、收件人、快递公司'
            }
            onChange={(event) => setSearchKeyword(event.target.value)}
            onSearch={() => { applyFilters(); }}
          />
          <InventoryFilterPopover selections={[
            ...(filters.status ? [{ label: '状态', value: filters.status === 'COMPLETED' ? '已完成' : '未完成', onClear: () => { setFilterStatus(undefined); setFilters(current => ({ ...current, status: undefined, page: 1 })); } }] : []),
            ...(filters.startDate || filters.endDate ? [{ label: '日期范围', value: `${filters.startDate || '不限'} - ${filters.endDate || '不限'}`, onClear: () => { setFilterDateRange(undefined); setFilters(current => ({ ...current, startDate: undefined, endDate: undefined, page: 1 })); } }] : []),
          ]} onClearAll={() => { setFilterStatus(undefined); setFilterDateRange(undefined); setFilters(current => ({ ...current, status: undefined, startDate: undefined, endDate: undefined, page: 1 })); }}
          fields={[{ label: '状态', control: <Select allowClear placeholder="全部状态" value={filterStatus}
            onChange={(value) => { setFilterStatus(value); setFilters(current => ({ ...current, status: value, page: 1 })); }}
            options={[{ value: 'PENDING', label: '未完成' }, { value: 'COMPLETED', label: '已完成' }]} /> },
          { label: '日期范围', control: <DatePicker.RangePicker
            placeholder={['开始日期', '结束日期']}
            value={filterDateRange ? [dayjs(filterDateRange[0]), dayjs(filterDateRange[1])] : null}
            onChange={(values) => {
              const nextRange: [string, string] | undefined = values?.[0] && values?.[1]
                ? [values[0].format('YYYY-MM-DD'), values[1].format('YYYY-MM-DD')] : undefined;
              setFilterDateRange(nextRange);
              setFilters(current => ({ ...current, startDate: nextRange?.[0], endDate: nextRange?.[1], page: 1 }));
            }}
          /> }]}
          actions={<Button icon={<ReloadOutlined />} onClick={resetFilters}>重置</Button>} />
        </div>
        <Table
          className="inventory-fit-table"
          tableLayout="fixed"
          rowKey="id"
          rowSelection={{
            selectedRowKeys: selectedRecordIds,
            preserveSelectedRowKeys: true,
            getCheckboxProps: (record: SampleDispatch | Shipment) => ({
              disabled: readOnly || record.status !== 'PENDING' || !!record.transactionId,
            }),
            onChange: (keys) => {
              if (keys.length > 100) { message.warning(`最多选择 100 条${sample ? '发样' : '出货'}记录`); return; }
              setSelectedRecordIds(keys.map(String));
            },
          }}
          columns={columns}
          dataSource={data?.items}
          pagination={{
            current: data?.page,
            total: data?.total,
            pageSize: data?.size,
            showSizeChanger: true,
            showTotal: (total) => `共 ${total} 条记录`,
            onChange: (page, size) => setFilters((current) => ({ ...current, page, size })),
          }}
        />
      </Card> : <ShipmentSheet date={header?.businessDate}
        rows={data?.items.filter((row): row is Shipment => 'shipmentNo' in row) ?? []}
        total={data?.total ?? 0} page={data?.page ?? 1} pages={data?.totalPages ?? 0}
        readOnly={!canEdit}
        canAdd={canCreate && !readOnly}
        addDisabled={!canCreate || readOnly || !header || (header.detailCount > 0 && header.completedCount === header.detailCount)}
        selectedIds={selectedRecordIds} deleting={deletingDetails} statusSaving={sheetStatusSaving}
        statusDisabled={!header || header.detailCount === 0 || header.completedCount === header.detailCount}
        extraActions={<BusinessImportExport
          type={type}
          shipmentNo={shipmentNo}
          hideImport
          productsByScope={productsByScope}
          customers={customers}
          onDone={load}
          disabled={!(canCreate && !readOnly)}
        />}
        onEdit={openEdit} onAdd={openCreate}
        onSelect={setSelectedRecordIds} onDelete={(ids) => { void deleteDetails(ids); }}
        onSetStatus={() => { void completeShipmentRecord(); }}
        onPage={(page) => setFilters((current) => ({ ...current, page }))} />}
      {sample && <Modal title="确认发样完成" open={statusOpen} okText="设为已完成" cancelText="取消"
        confirmLoading={statusSaving} okButtonProps={{ disabled: !selectedRecordIds.length }}
        onCancel={() => setStatusOpen(false)}
        onOk={async () => {
          setStatusSaving(true);
          try {
            const changed = await inventoryApi.updateSampleStatuses(selectedRecordIds);
            message.success(`已完成 ${changed} 条发样记录`);
            setStatusOpen(false);
            setSelectedRecordIds([]);
            await load();
          } catch (error) {
            message.error(errorMessage(error, '修改状态失败'));
          } finally {
            setStatusSaving(false);
          }
        }}>
        确认将选中的 {selectedRecordIds.length} 条发样记录设为已完成？
      </Modal>}
      <FormModal form={form} draft={recipientText}
        width={650}
        className={sample ? 'inventory-entry-modal inventory-sample-entry-modal' : 'inventory-entry-modal'}
        title={`${editing ? (editable ? '编辑' : '查看') : '新增'}${sample ? '发样' : '出货明细'}`}
        open={open}
        okText="保存"
        cancelText={dialogEditable ? '取消' : '关闭'}
        confirmLoading={saving}
        okButtonProps={{
          disabled: readOnly || (!editing && !selectedCustomerId && !canCreateCustomer),
          style: dialogEditable ? undefined : { display: 'none' },
        }}
        onCancel={() => {
          setOpen(false);
          setEditing(undefined);
          setDialogReadOnly(false);
          setProductSearch('');
          setRecipientText('');
          form.resetFields();
        }}
        onOk={save}
      >
        <Form form={form} layout="vertical" disabled={!dialogEditable} onValuesChange={(changed) => {
          if (['recipientName', 'recipientPhone', 'sampleAddress', 'shippingAddress'].some((field) => field in changed))
            recipientRequest.current += 1;
          if (!sample && ('specification' in changed || 'packageQuantity' in changed)) {
            const specification = Number(form.getFieldValue('specification'));
            const quantity = Number(form.getFieldValue('packageQuantity'));
            form.setFieldValue('totalQuantityKg', specification > 0 && quantity > 0
              ? Number((specification * quantity).toFixed(6)) : undefined);
          }
        }}>
          <Form.Item name="customerId" hidden><Input /></Form.Item>
          {!sample && <>
            <Form.Item name="shipmentNo" hidden><Input /></Form.Item>
            <Form.Item name="scope" hidden><Input /></Form.Item>
          </>}
          <Row gutter={16}>
            <Col xs={24} sm={12}>
              <Form.Item name="businessDate" label="日期" rules={[{ required: true }]}>
                <DatePicker className="inventory-full" disabled={!dialogEditable || (sample ? !!editing : !!shipmentNo)} />
              </Form.Item>
            </Col>
            {sample && <Col span={12}>
              <Form.Item name="dispatchNo" label="发样单号" rules={[{ required: true }]}>
                <Input disabled={!dialogEditable} />
              </Form.Item>
            </Col>}
            {!sample && <Col xs={24} sm={12}>
              <Form.Item name="newCustomerName" label="客户名称" rules={[{ required: true }]}>
                <AutoComplete filterOption={false} maxLength={20} disabled={!!editing}
                  placeholder="搜索客户或输入新客户名称"
                  onSearch={(value) => void searchCustomers(value)}
                  onChange={(value) => {
                    const id = form.getFieldValue('customerId');
                    const selectedName = customers.find((item) => item.id === id)?.name
                      ?? (editing && editing.customerId === id ? editing.customerName : undefined);
                    if (value !== selectedName) form.setFieldValue('customerId', undefined);
                  }}
                  onSelect={(_name, option) => {
                    form.setFieldValue('customerId', option.customerId);
                    void selectCustomer(option.customerId);
                  }}
                  options={[
                    ...(editing?.customerId && !customers.some((customer) => customer.id === editing.customerId)
                      ? [{ value: editing.customerName, label: editing.customerName, customerId: editing.customerId }]
                      : []),
                    ...customers.map((customer) => ({
                      value: customer.name, label: customer.name,
                      customerId: customer.id,
                    })),
                  ]} />
              </Form.Item>
            </Col>}
          </Row>
          {sample && (
            <>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="senderName" label="经办人">
                    <Input />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="scope" label="库存类型" rules={[{ required: true }]}>
                    <Select
                      disabled={!dialogEditable || !!editing}
                      options={[
                        { value: 'RND', label: '研发库存' },
                        { value: 'PRODUCTION', label: '生产库存' },
                      ]}
                      onChange={(value: InventoryScope) => {
                        setFormScope(value);
                        setProductSearch('');
                        form.setFieldsValue({ productId: undefined, batchNo: undefined, storageLocation: undefined });
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="productId" label="产品名称" rules={[{ required: true }]}>
                    <Select
                      disabled={!dialogEditable || !!editing}
                      labelInValue
                      showSearch
                      filterOption={(input, option) => option?.searchText.includes(input.toLocaleLowerCase()) ?? false}
                      optionFilterProp="label"
                      placeholder="选择或输入产品名称"
                      searchValue={productSearch}
                      onSearch={setProductSearch}
                      onChange={() => { setProductSearch(''); form.setFieldsValue({ batchNo: undefined, storageLocation: undefined }); }}
                      options={productOptions}
                      notFoundContent={
                        productSearch ? null : '当前类型暂无库存产品，可输入名称创建'
                      }
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="batchNo" label="批号" rules={[{ required: true, message: '请选择批号' }]}>
                    <Select showSearch filterOption={false} onSearch={setRecordBatchSearch} disabled={!dialogEditable}
                      options={[...new Set(recordLots.map((lot) => lot.batchNo))].map((value) => ({ value, label: value }))}
                      onChange={() => { setRecordBatchSearch(''); form.setFieldValue('storageLocation', undefined); }} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="storageLocation" label="库位" rules={[{ required: true, message: '请选择库位' }]}>
                    <Select showSearch optionFilterProp="label" disabled={!dialogEditable}
                      options={recordLots.filter((lot) => lot.batchNo === selectedRecordBatch)
                        .map((lot) => ({ value: lot.storageLocation, label: `${lot.storageLocation} · ${kgNumber(lot.quantityKg)} KG` }))} />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="quantityKg" label="数量（KG）" rules={[{ required: true, type: 'number', min: 0.000001 }]}>
                    <InputNumber min={0.000001} precision={6} className="inventory-full" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="newCustomerName" label="客户名称" rules={[{ required: true }]}>
                    <AutoComplete filterOption={false} maxLength={20}
                      placeholder="搜索客户或输入新客户名称"
                      onSearch={(value) => void searchCustomers(value)}
                      onChange={(value) => {
                        const id = form.getFieldValue('customerId');
                        const selectedName = customers.find((item) => item.id === id)?.name
                          ?? (editing && editing.customerId === id ? editing.customerName : undefined);
                        if (value !== selectedName) form.setFieldValue('customerId', undefined);
                      }}
                      onSelect={(_name, option) => {
                        form.setFieldValue('customerId', option.customerId);
                        void selectCustomer(option.customerId);
                      }}
                      options={[
                        ...(editing?.customerId && !customers.some((customer) => customer.id === editing.customerId)
                          ? [{ value: editing.customerName, label: editing.customerName, customerId: editing.customerId }]
                          : []),
                        ...customers.map((customer) => ({
                          value: customer.name, label: customer.name,
                          customerId: customer.id,
                        })),
                      ]} />
                  </Form.Item>
                </Col>
              </Row>
              {!canCreateCustomer && !selectedCustomerId && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="自定义客户名称需要新建客户权限" />}
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="clientContact" label="客户联系人">
                    <Input />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="clientContactPhone" label="客户联系人电话">
                    <Input />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="customerRequirement" label="客户要求">
                    <Input.TextArea />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="customerFeedback" label="客户测试反馈">
                    <Input.TextArea />
                  </Form.Item>
                </Col>
              </Row>
              {dialogEditable && <Form.Item label="收件信息">
                <Input.TextArea rows={3} value={recipientText} onChange={(event) => setRecipientText(event.target.value)}
                  onPaste={(event) => {
                    const text = event.clipboardData.getData('text');
                    if (!text) return;
                    event.preventDefault();
                    const { value, selectionStart, selectionEnd } = event.currentTarget;
                    recognizeRecipient(value.slice(0, selectionStart) + text + value.slice(selectionEnd));
                  }}
                  placeholder="粘贴收件人、手机号和地址，自动识别并填入" />
              </Form.Item>}
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="recipientName" label="收件人" rules={[{ required: true }]}>
                    <Input onPaste={fillRecipientFromPaste} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="recipientPhone" label="收件人电话" rules={[{ required: true }]}>
                    <Input onPaste={fillRecipientFromPaste} />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="sampleAddress" label="发样地址" rules={[{ required: true, whitespace: true }]}>
                <Input onPaste={fillRecipientFromPaste} />
              </Form.Item>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="courierCompany" label="快递公司">
                    <Input />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="trackingNo" label="快递单号">
                    <Input />
                  </Form.Item>
                </Col>
              </Row>
            </>
          )}
          {!sample && (
            <>
              <Row gutter={16}>
                <Col xs={24} sm={12}>
                  <Form.Item name="productId" label="产品名称" rules={[{ required: true }]}>
                    <Select
                      disabled={!dialogEditable || !!editing}
                      labelInValue
                      showSearch
                      filterOption
                      optionFilterProp="label"
                      placeholder="选择或输入自定义产品名称"
                      searchValue={productSearch}
                      onSearch={setProductSearch}
                      onChange={() => { setProductSearch(''); form.setFieldsValue({ batchNo: undefined, storageLocation: undefined }); }}
                      options={productOptions}
                      notFoundContent={productSearch ? null : '当前类型暂无库存产品，可输入名称创建'}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="batchNo" label="批号" rules={[{ required: true, message: '请选择批号' }]}>
                    <Select showSearch filterOption={false} onSearch={setRecordBatchSearch} disabled={!dialogEditable}
                      options={[...new Set(recordLots.map((lot) => lot.batchNo))].map((value) => ({ value, label: value }))}
                      onChange={() => { setRecordBatchSearch(''); form.setFieldValue('storageLocation', undefined); }} />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={16}>
                <Col xs={24} sm={12}>
                  <Form.Item name="storageLocation" label="库位" rules={[{ required: true, message: '请选择库位' }]}>
                    <Select showSearch optionFilterProp="label" disabled={!dialogEditable}
                      options={recordLots.filter((lot) => lot.batchNo === selectedRecordBatch)
                        .map((lot) => ({ value: lot.storageLocation, label: `${lot.storageLocation} · ${kgNumber(lot.quantityKg)} KG` }))} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="specification" label="规格 KG" rules={[{ required: true }, { type: 'number', min: 0.000001 }]}>
                    <InputNumber min={0.000001} precision={6} className="inventory-full" disabled={!dialogEditable} />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={16}>
                <Col xs={24} sm={12}>
                  <Form.Item name="packageQuantity" label="数量" rules={[{ required: true }, { type: 'number', min: 0.000001 }]}>
                    <InputNumber
                      min={0.000001}
                      precision={6}
                      className="inventory-full"
                      disabled={!dialogEditable}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="totalQuantityKg" label="总数量 KG">
                    <InputNumber disabled precision={6} className="inventory-full" />
                  </Form.Item>
                </Col>
              </Row>
              {!editing && !canCreateCustomer && !selectedCustomerId && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="自定义客户名称需要新建客户权限" />}
              {dialogEditable && <Form.Item label="收件信息">
                <Input.TextArea rows={3} value={recipientText} onChange={(event) => setRecipientText(event.target.value)}
                  onPaste={(event) => {
                    const text = event.clipboardData.getData('text');
                    if (!text) return;
                    event.preventDefault();
                    const { value, selectionStart, selectionEnd } = event.currentTarget;
                    recognizeRecipient(value.slice(0, selectionStart) + text + value.slice(selectionEnd));
                  }}
                  placeholder="粘贴收件人、手机号和地址，自动识别并填入" />
              </Form.Item>}
              <Row gutter={16}>
                <Col span={12}><Form.Item name="recipientName" label="收件人"><Input onPaste={fillRecipientFromPaste} /></Form.Item></Col>
                <Col span={12}><Form.Item name="recipientPhone" label="收件人电话"><Input onPaste={fillRecipientFromPaste} /></Form.Item></Col>
              </Row>
              <Row gutter={16}>
                <Col span={24}><Form.Item name="shippingAddress" label="收货地址"><Input onPaste={fillRecipientFromPaste} /></Form.Item></Col>
              </Row>
              <Row gutter={16}>
                <Col span={12}><Form.Item name="courierCompany" label="快递公司"><Input /></Form.Item></Col>
                <Col span={12}><Form.Item name="trackingNo" label="快递单号"><Input /></Form.Item></Col>
              </Row>
              <Row gutter={16}>
                <Col span={12}>
                  <Form.Item name="senderName" label="出货人">
                    <Input />
                  </Form.Item>
                </Col>
              </Row>
            </>
          )}
          {!sample && (
            <>
              <Row gutter={16}>
                <Col span={24}>
                  <Form.Item name="note" label="备注">
                    <Input.TextArea />
                  </Form.Item>
                </Col>
              </Row>
            </>
          )}
        </Form>
      </FormModal>
    </InventoryShell>
  );
}
type PageData = {
  items: Array<SampleDispatch | Shipment>;
  page: number;
  size: number;
  total: number;
  totalPages: number;
};

function writeWorkbook(fileName: string, sheetName: string, rows: unknown[][]) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), sheetName);
  XLSX.writeFile(workbook, fileName);
}

async function exportTransactions(scope: InventoryScope) {
  const first = await inventoryApi.transactions({ scope, page: 1, size: 100 });
  const rows = [...first.items];
  for (let page = 2; page <= first.totalPages; page += 1) {
    rows.push(...(await inventoryApi.transactions({ scope, page, size: 100 })).items);
  }
  writeWorkbook(`${scopeLabels[scope]}流水.xlsx`, scopeLabels[scope], [
    [
      '日期',
      '产品/物料',
      '类别',
      '批号',
      '库位',
      '变动方向',
      '数量',
      '单位',
      '业务原因',
      '变动后库存（KG）',
      '经办人',
      '备注',
    ],
    ...rows.map((row) => [
      row.businessDate,
      row.productName,
      row.category,
      row.batchNo,
      row.storageLocation === 'UNASSIGNED' ? '' : row.storageLocation || '',
      row.direction === 'INBOUND' ? '入库' : '扣减',
      row.sourceQuantity ?? row.quantityKg,
      row.sourceUnit ?? 'KG',
      reasonLabels[row.reason] || row.reason,
      stockNumber(row.afterKg),
      row.actorName,
      row.note || '',
    ]),
  ]);
}

function BusinessImportExport({
  type,
  shipmentNo,
  hideImport = false,
  hideExport = false,
  productsByScope,
  customers,
  onDone,
  disabled = false,
}: {
  type: 'sample' | 'shipment';
  shipmentNo?: string;
  hideImport?: boolean;
  hideExport?: boolean;
  productsByScope: Record<InventoryScope, InventoryProductOption[]>;
  customers: BusinessPartner[];
  onDone: () => void | Promise<void>;
  disabled?: boolean;
}) {
  const sample = type === 'sample';
  const [importing, setImporting] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [sampleImport, setSampleImport] = useState<{ fileName: string; entries: Array<{
    customerName: string; customerId?: string; duplicateReason?: string;
    input: {
      businessDate: string; dispatchNo: string; status: string; scope: InventoryScope;
      productId: string; quantityKg: number; specification: string; packageQuantity: number;
      recipientName: string; recipientPhone: string; sampleAddress: string;
      batchNo: string; storageLocation: string; [key: string]: unknown;
    };
  }> }>();
  const [sampleCompletedCount, setSampleCompletedCount] = useState(0);
  const [sampleImportError, setSampleImportError] = useState('');
  const [sampleFileError, setSampleFileError] = useState('');
  const sampleCreatedCustomers = useRef(new Map<string, string>());
  const pageKey = sample ? 'inventory.sample' : 'inventory.shipment';
  const canImport = usePermission(`${pageKey}.import`);
  const canExport = usePermission(`${pageKey}.export`);
  const canDownload = usePermission(`${pageKey}.download`);
  const importQueue = useRef<Promise<void>>(Promise.resolve());
  const queuedImports = useRef(0);
  const template = () => {
    if (sample) {
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet([[
        '日期', '发样单号', '状态', '库存类型', '产品名称', '数量（KG）',
        '经办人', '客户名称', '收件人', '收件人电话', '发样地址',
        '快递公司', '快递单号', '客户联系人', '客户联系人电话', '客户要求', '客户测试反馈', '批号', '库位',
      ]]);
      sheet['!cols'] = Array.from({ length: 19 }, (_, index) => ({ wch: [14, 24, 12, 14, 24, 16, 18, 28, 16, 18, 42][index] ?? 22 }));
      XLSX.utils.book_append_sheet(workbook, sheet, '发样记录');
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['字段', '填写要求'],
        ['日期', '必填，格式 YYYY-MM-DD'],
        ['发样单号', '必填，不可与已有发样单号重复'],
        ['状态', '未完成或已完成；不填默认为未完成'],
        ['库存类型', '研发库存或生产库存；不填默认为研发库存'],
        ['产品名称', '必填，填写所选库存类型中已有的产品名称或编码'],
        ['数量（KG）', '必填，大于 0，最多保留 6 位小数'],
        ['批号、库位', '必填，按指定批次和库位扣减库存'],
        ['客户名称', '必填，填写客户管理中的名称或编码；新名称会创建客户'],
        ['收件人、收件人电话、发样地址', '必填'],
      ]), '填写说明');
      XLSX.writeFile(workbook, '发样记录导入模板.xlsx');
      return;
    }
    XLSX.writeFile(shipmentWorkbookTemplate(), '出货记录表导入模板.xlsx');
  };
  const exportRows = async () => {
    const first = sample
      ? await inventoryApi.samples({ page: 1, size: 100 })
      : shipmentNo ? await inventoryApi.shipmentDetails(shipmentNo, { page: 1, size: 100 })
        : await inventoryApi.shipments({ page: 1, size: 100 });
    const rows: Array<SampleDispatch | Shipment> = [...first.items];
    for (let page = 2; page <= first.totalPages; page += 1) {
      const next = sample
        ? await inventoryApi.samples({ page, size: 100 })
        : shipmentNo ? await inventoryApi.shipmentDetails(shipmentNo, { page, size: 100 })
          : await inventoryApi.shipments({ page, size: 100 });
      rows.push(...next.items);
    }
    if (sample) {
      writeWorkbook('发样记录.xlsx', '发样记录', [
        [
          '日期',
          '发样单号',
          '状态',
          '产品名称',
          '批号',
          '库位',
          '数量（KG）',
          '经办人',
          '客户名称',
        ],
        ...(rows as SampleDispatch[]).map((row) => [
          row.businessDate,
          row.dispatchNo,
          row.status === 'COMPLETED' ? '已完成' : '未完成',
          row.productName,
          row.batchNo || '—',
          displayLocation(row.storageLocation),
          row.quantityKg,
          row.senderName || row.operator,
          row.customerName,
        ]),
      ]);
    } else if (shipmentNo) {
      const header = await inventoryApi.shipmentHeader(shipmentNo);
      const { exportShipmentSheet } = await import('./shipment-sheet-export');
      await exportShipmentSheet(shipmentNo, header.businessDate, rows as Shipment[]);
    }
  };
  const importFile = async (file: File) => {
    const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) throw new Error('导入文件没有工作表');
    const sheet = workbook.Sheets[firstSheetName];
    if (!sheet) throw new Error('无法读取导入工作表');
    if (!sample && isShipmentWorkbook(sheet)) {
      const { shipmentNo: number, details } = parseShipmentWorkbook(
        sheet, shipmentNo,
      );
      if (shipmentNo && shipmentNo !== number) throw new Error(`文件包含其他出货单号：${number}`);
      await inventoryApi.importShipment(number, details);
      message.success(`成功导入出货单 ${number}，共 ${details.length} 条明细`);
      await onDone();
      return;
    }
    const records = XLSX.utils.sheet_to_json<Record<string, string | number>>(sheet, {
      defval: '',
    });
    if (!records.length) throw new Error('导入文件没有数据');
    if (sample) {
      const requiredColumns = ['日期', '发样单号', '产品名称', '客户名称', '收件人', '收件人电话', '发样地址', '批号', '库位'];
      const columns = Object.keys(records[0] ?? {});
      const missing = requiredColumns.filter((column) => !columns.includes(column));
      if (!columns.includes('数量（KG）') && !columns.includes('总数量 KG') && !(columns.includes('规格 KG') && columns.includes('数量')))
        missing.push('数量（KG）');
      if (missing.length) throw new Error(`缺少必填列：${missing.join('、')}`);
      const firstCustomers = await getPartners({ status: 'ACTIVE', page: 1, size: 100 });
      const availableCustomers = [...firstCustomers.items];
      for (let page = 2; page <= firstCustomers.totalPages; page += 1) {
        availableCustomers.push(...(await getPartners({ status: 'ACTIVE', page, size: 100 })).items);
      }
      const documentNumbers = new Set<string>();
      const entries = records.map((row, index) => {
        const rowNo = index + 2;
        const required = (column: string) => {
          const value = String(row[column] ?? '').trim();
          if (!value) throw new Error(`第 ${rowNo} 行：${column}不能为空`);
          return value;
        };
        const rawDate = row['日期'];
        const businessDate = typeof rawDate === 'number'
          ? dayjs('1899-12-30').add(Math.floor(rawDate), 'day').format('YYYY-MM-DD')
          : required('日期');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate) || dayjs(businessDate).format('YYYY-MM-DD') !== businessDate)
          throw new Error(`第 ${rowNo} 行：日期格式应为 YYYY-MM-DD`);
        const dispatchNo = required('发样单号');
        if (documentNumbers.has(dispatchNo)) throw new Error(`第 ${rowNo} 行：发样单号在文件中重复`);
        documentNumbers.add(dispatchNo);
        const rawScope = String(row['库存类型'] ?? '').trim();
        const normalizedScope = rawScope.toUpperCase();
        if (rawScope && !['研发库存', '生产库存'].includes(rawScope) && !['RND', 'PRODUCTION'].includes(normalizedScope))
          throw new Error(`第 ${rowNo} 行：库存类型只能填写研发库存或生产库存`);
        const scope: InventoryScope = rawScope === '生产库存' || normalizedScope === 'PRODUCTION' ? 'PRODUCTION' : 'RND';
        const rawProduct = required('产品名称');
        const product = productsByScope[scope].find((item) => item.name === rawProduct || item.code === rawProduct || item.id === rawProduct);
        if (!product) throw new Error(`第 ${rowNo} 行：${scopeLabels[scope]}中不存在产品“${rawProduct}”`);
        const batchNo = required('批号');
        if (!/^[!-~]{1,64}$/.test(batchNo)) throw new Error(`第 ${rowNo} 行：批号须为最多 64 位英文、数字或符号`);
        const storageLocation = required('库位');
        const legacySpecification = Number(row['规格 KG']);
        const legacyQuantity = Number(row['数量']);
        const legacyTotal = Math.round(legacySpecification * legacyQuantity * 1_000_000) / 1_000_000;
        const rawQuantity = columns.includes('数量（KG）') ? required('数量（KG）')
          : columns.includes('总数量 KG') ? required('总数量 KG') : '';
        const totalKg = rawQuantity ? Number(rawQuantity) : legacyTotal;
        if (!Number.isFinite(totalKg) || totalKg <= 0 || Math.round(totalKg * 1_000_000) / 1_000_000 !== totalKg)
          throw new Error(`第 ${rowNo} 行：数量（KG）必须大于 0，最多保留 6 位小数`);
        if (!rawQuantity && (!Number.isFinite(legacySpecification) || legacySpecification <= 0 || !Number.isFinite(legacyQuantity) || legacyQuantity <= 0))
          throw new Error(`第 ${rowNo} 行：规格 KG 和数量必须大于 0`);
        if (rawQuantity && row['规格 KG'] && row['数量'] && Math.abs(totalKg - legacyTotal) > 0.000001)
          throw new Error(`第 ${rowNo} 行：数量（KG）与规格 KG × 数量不一致`);
        const customerName = required('客户名称');
        const byCode = availableCustomers.find((item) => item.partnerCode === customerName || item.id === customerName);
        const byName = availableCustomers.filter((item) => item.name === customerName);
        if (!byCode && byName.length > 1) throw new Error(`第 ${rowNo} 行：客户名称重复，请填写客户编码`);
        const customer = byCode ?? byName[0];
        const rawStatus = String(row['状态'] ?? '').trim();
        if (rawStatus && !['未完成', '已完成'].includes(rawStatus)) throw new Error(`第 ${rowNo} 行：状态只能填写未完成或已完成`);
        return {
          customerName,
          customerId: customer?.id,
          input: {
            businessDate, dispatchNo, status: rawStatus === '已完成' ? 'COMPLETED' : 'PENDING',
            productId: product.id, scope, quantityKg: totalKg, packageQuantity: 1, specification: String(totalKg), batchNo, storageLocation,
            recipientName: required('收件人'), recipientPhone: required('收件人电话'),
            sampleAddress: required('发样地址'), customerId: customer?.id,
            courierCompany: String(row['快递公司'] ?? '').trim(),
            trackingNo: String(row['快递单号'] ?? '').trim(),
            senderName: String(row['经办人'] ?? row['本公司发样人'] ?? '').trim(),
            clientContact: String(row['客户联系人'] ?? row['客户端联系人'] ?? '').trim(),
            clientContactPhone: String(row['客户联系人电话'] ?? row['客户端联系人电话'] ?? '').trim(),
            customerRequirement: String(row['客户要求'] ?? '').trim(),
            customerFeedback: String(row['客户测试反馈'] ?? '').trim(),
          },
        };
      });
      const existing = new Set<string>();
      const firstPage = await inventoryApi.samples({ page: 1, size: 100 });
      firstPage.items.forEach((item) => existing.add(item.dispatchNo));
      for (let page = 2; page <= firstPage.totalPages; page += 1) {
        const next = await inventoryApi.samples({ page, size: 100 });
        next.items.forEach((item) => existing.add(item.dispatchNo));
      }
      setSampleImport({
        fileName: file.name,
        entries: entries.map((entry) => ({
          ...entry,
          duplicateReason: existing.has(entry.input.dispatchNo) ? '发样记录中已有该单号' : undefined,
        })),
      });
      sampleCreatedCustomers.current.clear();
      setSampleCompletedCount(0);
      setSampleImportError('');
      return;
    }
    const inputs = records.map((row, index) => {
      const rawProduct = String(row['产品名称'] ?? row['产品'] ?? row['产品编码'] ?? '').trim();
      const rawCustomer = String(row['客户名称'] ?? row['客户'] ?? row['客户编码'] ?? '').trim();
      const rawScope = String(row['库存类型'] ?? '').trim();
      const scope: InventoryScope =
        rawScope === '研发库存' || rawScope.toUpperCase() === 'RND'
          ? 'RND'
          : rawScope === '生产库存' || rawScope.toUpperCase() === 'PRODUCTION'
            ? 'PRODUCTION'
            : sample
              ? 'RND'
              : 'PRODUCTION';
      const productCandidates = productsByScope[scope];
      const product = productCandidates.find(
        (item) =>
          item.code === rawProduct ||
          item.name === rawProduct ||
          item.id === rawProduct ||
          rawProduct.startsWith(`${item.code} · `),
      );
      const customer = customers.find(
        (item) =>
          item.partnerCode === rawCustomer ||
          item.name === rawCustomer ||
          item.id === rawCustomer ||
          rawCustomer.startsWith(`${item.partnerCode} · `),
      );
      const quantityKg = Number(row[sample ? '数量 KG' : '数量'] ?? row['数量KG']);
      const rawDate = row['日期'];
      const parsedDate =
        typeof rawDate === 'number' ? XLSX.SSF.parse_date_code(rawDate) : undefined;
      const businessDate = parsedDate
        ? dayjs(`${parsedDate.y}-${parsedDate.m}-${parsedDate.d}`).format('YYYY-MM-DD')
        : String(rawDate ?? '').trim();
      const documentNo = String(row[sample ? '发样单号' : '出货单号'] ?? '').trim();
      if (!product) throw new Error(`第 ${index + 2} 行：产品不存在`);
      if (!customer) throw new Error(`第 ${index + 2} 行：客户不存在或未启用`);
      if (!businessDate) throw new Error(`第 ${index + 2} 行：日期不能为空`);
      if (!documentNo)
        throw new Error(`第 ${index + 2} 行：${sample ? '发样' : '出货'}单号不能为空`);
      if (!Number.isFinite(quantityKg) || quantityKg <= 0)
        throw new Error(`第 ${index + 2} 行：数量必须大于 0`);
      if (sample && !String(row['收件人'] ?? '').trim())
        throw new Error(`第 ${index + 2} 行：收件人不能为空`);
      if (sample && !String(row['收件人电话'] ?? '').trim())
        throw new Error(`第 ${index + 2} 行：收件人电话不能为空`);
      if (sample && !String(row['发样地址'] ?? '').trim())
        throw new Error(`第 ${index + 2} 行：发样地址不能为空`);
      if (!sample && !String(row['收件人'] ?? '').trim())
        throw new Error(`第 ${index + 2} 行：收件人不能为空`);
      if (!sample && !String(row['收件人电话'] ?? '').trim())
        throw new Error(`第 ${index + 2} 行：收件人电话不能为空`);
      if (!sample && !String(row['收货地址'] ?? '').trim())
        throw new Error(`第 ${index + 2} 行：收货地址不能为空`);
      const rawStatus = String(row['状态'] ?? '').trim();
      if (rawStatus && !['未完成', '已完成'].includes(rawStatus))
        throw new Error(`第 ${index + 2} 行：状态只能填写未完成或已完成`);
      const batchNo = String(row['批次号'] ?? row['批号'] ?? '').trim();
      const storageLocation = String(row['库位'] ?? '').trim();
      if (!/^[!-~]{1,64}$/.test(batchNo)) throw new Error(`第 ${index + 2} 行：批号须为最多 64 位英文、数字或符号`);
      if (!storageLocation) throw new Error(`第 ${index + 2} 行：库位不能为空`);
      const coaNo = String(row['已签发 COA 编号'] ?? '').trim();
      const specification = String(row['规格 KG'] ?? row['规格'] ?? '').trim();
      if (!sample && (!Number.isFinite(Number(specification)) || Number(specification) <= 0))
        throw new Error(`第 ${index + 2} 行：规格必须大于 0`);
      const rawTotalQuantity = row['总数量 KG'];
      if (!sample && rawTotalQuantity != null && rawTotalQuantity !== '' &&
          (!Number.isFinite(Number(rawTotalQuantity)) ||
          Math.abs(Number(rawTotalQuantity) - Number((Number(specification) * quantityKg).toFixed(6))) > 0.000001))
        throw new Error(`第 ${index + 2} 行：总数量 KG 与规格乘数量不一致`);
      return sample
        ? {
            businessDate,
            dispatchNo: documentNo,
            status: rawStatus === '已完成' ? 'COMPLETED' : 'PENDING',
            productId: product.id,
            scope,
            quantityKg,
            customerId: customer.id,
            recipientName: String(row['收件人'] ?? '').trim(),
            recipientPhone: String(row['收件人电话'] ?? '').trim(),
            sampleAddress: String(row['发样地址'] ?? '').trim(),
            courierCompany: String(row['快递公司'] ?? '').trim(),
            trackingNo: String(row['快递单号'] ?? '').trim(),
            senderName: String(row['经办人'] ?? row['本公司发样人'] ?? '').trim(),
            clientContact: String(row['客户联系人'] ?? row['客户端联系人'] ?? '').trim(),
            clientContactPhone: String(row['客户联系人电话'] ?? row['客户端联系人电话'] ?? '').trim(),
            customerRequirement: String(row['客户要求'] ?? '').trim(),
            customerFeedback: String(row['客户测试反馈'] ?? '').trim(),
            batchNo,
            storageLocation,
          }
        : {
            businessDate,
            shipmentNo: documentNo,
            status: rawStatus === '已完成' ? 'COMPLETED' : 'PENDING',
            productId: product.id,
            scope,
            packageQuantity: quantityKg,
            customerId: customer.id,
            senderName: String(row['出货人'] ?? '').trim(),
            specification,
            recipientName: String(row['收件人'] ?? '').trim(),
            recipientPhone: String(row['收件人电话'] ?? '').trim(),
            shippingAddress: String(row['收货地址'] ?? '').trim(),
            courierCompany: String(row['快递公司'] ?? '').trim(),
            trackingNo: String(row['快递单号'] ?? '').trim(),
            note: String(row['备注'] ?? '').trim(),
            batchNo: batchNo || undefined,
            storageLocation,
            coaNo: coaNo || undefined,
          };
    });
    if (sample) {
      for (const input of inputs) await inventoryApi.createSample(input);
    } else {
      const groups = new Map<string, typeof inputs>();
      for (const input of inputs) {
        const row = input as Record<string, unknown>;
        const number = String(row.shipmentNo);
        if (shipmentNo && number !== shipmentNo) throw new Error(`文件包含其他出货单号：${number}`);
        const group = groups.get(number) ?? [];
        if (group.length && (group[0] as Record<string, unknown>).businessDate !== row.businessDate)
          throw new Error(`出货单号 ${number} 的日期不一致`);
        group.push(input);
        groups.set(number, group);
      }
      for (const [number, group] of groups)
        await inventoryApi.createShipmentBatch(number, group);
    }
    message.success(`成功导入 ${inputs.length} 条${sample ? '发样' : '出货'}记录`);
    await onDone();
  };
  const confirmSampleImport = async () => {
    if (!sampleImport || importing) return;
    setImporting(true);
    setSampleImportError('');
    let failedIndex = sampleCompletedCount;
    try {
      for (let index = sampleCompletedCount; index < sampleImport.entries.length; index += 1) {
        failedIndex = index;
        const entry = sampleImport.entries[index];
        if (!entry) throw new Error('导入行不存在，请重新选择文件');
        if (entry.duplicateReason) {
          setSampleCompletedCount(index + 1);
          continue;
        }
        const customerId = entry.customerId ?? sampleCreatedCustomers.current.get(entry.customerName);
        const result = customerId
          ? await inventoryApi.createSample({ ...entry.input, customerId })
          : await inventoryApi.createSampleForNewCustomer(entry.input, entry.customerName);
        if (!customerId && result.customerId) sampleCreatedCustomers.current.set(entry.customerName, result.customerId);
        setSampleCompletedCount(index + 1);
      }
      message.success(`成功导入 ${sampleImport.entries.filter((entry) => !entry.duplicateReason).length} 条发样记录`);
      setSampleImport(undefined);
      setSampleCompletedCount(0);
      sampleCreatedCustomers.current.clear();
      try { await onDone(); } catch { message.warning('导入成功，列表刷新失败，请手动刷新页面'); }
    } catch (error) {
      setSampleImportError(`第 ${failedIndex + 2} 行导入失败：${errorMessage(error, '保存失败')}`);
      try { await onDone(); } catch { message.warning('列表刷新失败，请手动刷新页面'); }
    } finally {
      setImporting(false);
    }
  };
  return (
    <Space wrap>
      {!hideImport && (
        <>
          {canDownload && <Button icon={<DownloadOutlined />} onClick={template}>模板下载</Button>}
          {canImport && <Upload
            showUploadList={false}
            accept=".xlsx"
            multiple={!sample}
            beforeUpload={(file) => {
              if (sample) {
                setPreviewLoading(true);
                setSampleFileError('');
                void importFile(file)
                  .catch((error: unknown) => setSampleFileError(errorMessage(error, '导入文件校验失败')))
                  .finally(() => setPreviewLoading(false));
                return false;
              }
              queuedImports.current += 1;
              setImporting(true);
              importQueue.current = importQueue.current
                .then(() => importFile(file))
                .catch((error: unknown) => {
                  message.error(`${file.name}：${error instanceof Error ? error.message : '导入失败'}`);
                })
                .finally(() => {
                  queuedImports.current -= 1;
                  if (queuedImports.current === 0) setImporting(false);
                });
              return false;
            }}
          >
            <Button icon={<UploadOutlined />} disabled={disabled || importing || previewLoading} loading={sample ? previewLoading : importing}>导入</Button>
          </Upload>}
        </>
      )}
      {!hideExport && canExport && <Button icon={<DownloadOutlined />} onClick={() => {
        void exportRows().catch((error: unknown) => message.error(errorMessage(error, '导出失败')));
      }}>
        导出
      </Button>}
      {sample && <Modal title="发样记录文件无法导入" open={!!sampleFileError} onCancel={() => setSampleFileError('')}
        footer={<Space>{canDownload && <Button icon={<DownloadOutlined />} onClick={template}>下载导入模板</Button>}
          <Button type="primary" onClick={() => setSampleFileError('')}>关闭</Button></Space>}>
        <Alert type="error" showIcon message={sampleFileError} />
        <p>请核对文件内容后重新选择。</p>
      </Modal>}
      {sample && <Modal title="确认发样记录导入" open={!!sampleImport} width={1100}
        okText={sampleImportError ? '继续导入' : '确认导入'}
        okButtonProps={{ disabled: importing || sampleCompletedCount === sampleImport?.entries.length || !sampleImport?.entries.some((entry) => !entry.duplicateReason) }}
        cancelButtonProps={{ disabled: importing }} closable={!importing} maskClosable={!importing}
        confirmLoading={importing}
        onCancel={() => { if (!importing) { setSampleImport(undefined); setSampleCompletedCount(0); setSampleImportError(''); sampleCreatedCustomers.current.clear(); } }}
        onOk={() => void confirmSampleImport()}>
        <div>{sampleImport?.fileName} · 共 {sampleImport?.entries.length ?? 0} 条 · 可导入 {sampleImport?.entries.filter((entry) => !entry.duplicateReason).length ?? 0} 条 · 重复 {sampleImport?.entries.filter((entry) => entry.duplicateReason).length ?? 0} 条</div>
        {(importing || sampleCompletedCount > 0) && <Progress percent={Math.round(sampleCompletedCount / (sampleImport?.entries.length || 1) * 100)} format={() => `${sampleCompletedCount}/${sampleImport?.entries.length ?? 0}`} />}
        {sampleImportError && <Alert type="error" showIcon message={sampleImportError} className="inventory-error" />}
        {sampleImportError && sampleCompletedCount > 0 && <Alert type="warning" showIcon message={`前 ${sampleCompletedCount} 行已处理；关闭窗口不会撤销已保存的记录。`} className="inventory-error" />}
        <Table size="small" rowKey={(_, index) => String(index)} dataSource={sampleImport?.entries}
          scroll={{ x: 'max-content', y: 360 }} pagination={{ pageSize: 10, showSizeChanger: false }}
          columns={[
            { title: '校验结果', render: (_, entry) => entry.duplicateReason ? <Tag color="orange">重复：{entry.duplicateReason}</Tag> : <Tag color="green">可导入</Tag> },
            { title: '日期', render: (_, entry) => entry.input.businessDate },
            { title: '发样单号', render: (_, entry) => entry.input.dispatchNo },
            { title: '状态', render: (_, entry) => entry.input.status === 'COMPLETED' ? '已完成' : '未完成' },
            { title: '库存类型', render: (_, entry) => scopeLabels[entry.input.scope as InventoryScope] },
            { title: '产品', render: (_, entry) => productsByScope[entry.input.scope as InventoryScope].find((item) => item.id === entry.input.productId)?.name ?? '' },
            { title: '数量（KG）', render: (_, entry) => entry.input.quantityKg },
            { title: '客户', dataIndex: 'customerName' },
            { title: '收件人', render: (_, entry) => entry.input.recipientName },
            { title: '收件人电话', render: (_, entry) => entry.input.recipientPhone },
            { title: '发样地址', render: (_, entry) => entry.input.sampleAddress },
            { title: '批号', render: (_, entry) => entry.input.batchNo },
            { title: '库位', render: (_, entry) => entry.input.storageLocation },
          ]} />
      </Modal>}
    </Space>
  );
}

type LedgerImportInput = {
  businessDate: string;
  documentNo: string;
  rawProduct: string;
  productId?: string;
  direction: string;
  reason: string;
  quantityKg: number;
  sourceQuantity: number;
  sourceUnit: string;
  actorName: string;
  category: string;
  batchNo: string;
  storageLocation: string;
  note: string;
  duplicateReason?: string;
};

const ledgerImportKey = (row: LedgerImportInput) => JSON.stringify([
  row.businessDate, row.productId ?? row.rawProduct.trim().toLocaleLowerCase(), row.batchNo,
  row.quantityKg,
]);

const existingLedgerKey = (row: InventoryTransaction) => JSON.stringify([
  row.businessDate, row.productId, row.batchNo === 'UNASSIGNED' ? '' : row.batchNo,
  Number(row.quantityKg),
]);

function LedgerImportExport({
  scope,
  products,
  onDone,
  disabled = false,
}: {
  scope: InventoryScope;
  products: InventoryProductOption[];
  onDone: () => void | Promise<void>;
  disabled?: boolean;
}) {
  const pageKey = scope === 'RND' ? 'inventory.rnd' : 'inventory.production';
  const canImport = usePermission(`${pageKey}.create`);
  const canExport = usePermission(`${pageKey}.export`);
  const canDownload = usePermission(`${pageKey}.download`) || canImport;
  const [pendingImport, setPendingImport] = useState<{ fileName: string; inputs: LedgerImportInput[] }>();
  const [previewLoading, setPreviewLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [completedCount, setCompletedCount] = useState(0);
  const [importError, setImportError] = useState('');
  const [fileError, setFileError] = useState('');
  const download = () => {
    const direction = '入库';
    const reasonCode = reasonOptions[scope][0] ?? '';
    const reason = reasonLabels[reasonCode] ?? reasonCode;
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['物料类别', '产品/物料', '日期', '变动方向', '业务原因', '经办人', '批号', '库位', '数量', '单位', '备注'],
      [
        '成品',
        '',
        dayjs().format('YYYY-MM-DD'),
        direction,
        reason,
        '',
        `LOT-${dayjs().format('YYYYMMDD')}-01`,
        '',
        '',
        'KG',
        '',
      ],
    ]), scopeLabels[scope]);
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['字段', '填写要求'],
      ['物料类别', '必填，原材料、中间体或成品；已有物料须与其类别一致'],
      ['产品/物料', '填写当前库存归属下的物料名称或编码；不存在时自动创建'],
      ['日期', '必填，格式 YYYY-MM-DD'],
      ['变动方向', '入库或扣减'],
      ['业务原因、经办人', '可留空'],
      ['批号', '可留空；填写时限英文、数字或符号，最长 64 个字符'],
      ['库位', '可留空'],
      ['数量和单位', '数量须大于 0；单位支持 KG、G、吨'],
    ]), '填写说明');
    XLSX.writeFile(workbook, `${scopeLabels[scope]}流水导入模板.xlsx`);
  };
  const exportRows = async () => exportTransactions(scope);
  const parseImportFile = async (file: File): Promise<LedgerImportInput[]> => {
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    } catch {
      throw new Error('文件无法读取，请使用库存流水导入模板重新上传');
    }
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) throw new Error('文件格式不符合库存流水导入要求，请使用导入模板重新上传');
    const sheet = workbook.Sheets[firstSheetName];
    if (!sheet) throw new Error('文件格式不符合库存流水导入要求，请使用导入模板重新上传');
    const headerRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false });
    const headers = (headerRows[0] ?? []).map((value) => String(value ?? '').trim());
    const required = [
      ['日期'], ['物料类别', '类别'], ['产品/物料', '产品名称', '产品', '产品编码'], ['变动方向'],
      ['数量', '数量 KG', '数量KG'],
    ];
    if (required.some((aliases) => !aliases.some((alias) => headers.includes(alias))))
      throw new Error('文件格式不符合库存流水导入要求，请使用导入模板重新上传');
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    if (!records.length) throw new Error('导入文件没有数据');
    const availableProducts = [...products];
    const rawProducts = [...new Set(records.map((row) => String(row['产品/物料'] ?? row['产品名称'] ?? row['产品'] ?? row['产品编码'] ?? '').trim()))]
      .filter(Boolean);
    for (let start = 0; start < rawProducts.length; start += 8) {
      await Promise.all(rawProducts.slice(start, start + 8).map(async (rawProduct) => {
        if (availableProducts.some((item) => item.code === rawProduct || item.name === rawProduct || rawProduct.startsWith(`${item.code} · `))) return;
        const matches = await inventoryApi.productOptions(scope, rawProduct.split(' · ')[0]);
        for (const match of matches) {
          if (!availableProducts.some((item) => item.id === match.id)) availableProducts.push(match);
        }
      }));
    }
    const newProductCategories = new Map<string, string>();
    const inputs = records.map((row, index) => {
      const rawProduct = String(row['产品/物料'] ?? row['产品名称'] ?? row['产品'] ?? row['产品编码'] ?? '').trim();
      const product = availableProducts.find(
        (item) =>
          item.code === rawProduct ||
          item.name === rawProduct ||
          rawProduct.startsWith(`${item.code} · `),
      );
      const directionValue = String(row['变动方向']).trim();
      const direction =
        directionValue === '入库'
          ? 'INBOUND'
          : directionValue === '扣减'
            ? 'OUTBOUND'
            : directionValue;
      const reasonValue = String(row['业务原因']).trim();
      const reason = reasonOptions[scope].find(
        (value) => value === reasonValue || reasonLabels[value] === reasonValue,
      ) ?? reasonValue;
      const rawQuantity = String(row['数量'] ?? row['数量 KG'] ?? row['数量KG'] ?? '').trim();
      const displayedQuantity = /^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(KG|G|T|吨)$/i.exec(rawQuantity);
      const sourceQuantity = Number((displayedQuantity?.[1] ?? rawQuantity).replaceAll(',', ''));
      const sourceUnit = String(row['单位'] || displayedQuantity?.[2] || 'KG').trim().toUpperCase();
      if (sourceUnit === 'G' && (String(sourceQuantity).split('.')[1]?.length ?? 0) > 3)
        throw new Error(`第 ${index + 2} 行：G 单位最多保留 3 位小数`);
      const quantityKg = Number((sourceQuantity * (sourceUnit === 'G' ? 0.001 : sourceUnit === 'T' || sourceUnit === '吨' ? 1000 : 1)).toFixed(6));
      const dateValue = row['日期'];
      const parsedDate =
        typeof dateValue === 'number' ? XLSX.SSF.parse_date_code(dateValue) : undefined;
      const businessDate = parsedDate
        ? dayjs(`${parsedDate.y}-${parsedDate.m}-${parsedDate.d}`).format('YYYY-MM-DD')
        : String(dateValue ?? '').trim();
      const documentNo = `${scope === 'RND' ? 'RD' : 'PD'}-IMP-${dayjs().format('YYYYMMDDHHmmss')}-${crypto.randomUUID().slice(0, 8)}`;
      const actorName = String(row['经办人'] ?? '').trim();
      const category = String(row['物料类别'] ?? row['类别'] ?? '').trim();
      const batchNo = String(row['批号'] ?? '').trim();
      const rawLocation = String(row['库位'] ?? '').trim();
      const storageLocation = rawLocation === '-' ? '' : rawLocation;
      if (!rawProduct) throw new Error(`第 ${index + 2} 行：产品/物料不能为空`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate) || dayjs(businessDate).format('YYYY-MM-DD') !== businessDate)
        throw new Error(`第 ${index + 2} 行：日期格式须为 YYYY-MM-DD`);
      if (!['INBOUND', 'OUTBOUND'].includes(direction))
        throw new Error(`第 ${index + 2} 行：变动方向必须为入库或扣减`);
      if (product && product.category !== category) throw new Error(`第 ${index + 2} 行：该产品/物料的类别为${product.category}，与文件中的${category}不一致`);
      if (!product) {
        if (!['原材料', '中间体', '成品'].includes(category)) throw new Error(`第 ${index + 2} 行：新物料类别须为原材料、中间体或成品`);
        const productKey = rawProduct.toLocaleLowerCase();
        const previousCategory = newProductCategories.get(productKey);
        if (previousCategory && previousCategory !== category)
          throw new Error(`第 ${index + 2} 行：同一产品/物料在文件中的类别不一致`);
        newProductCategories.set(productKey, category);
      }
      if (batchNo && !/^[!-~]{1,64}$/.test(batchNo)) throw new Error(`第 ${index + 2} 行：批号是英文+符号+数字，最长 64 个字符`);
      if (storageLocation.length > 120) throw new Error(`第 ${index + 2} 行：库位不能超过 120 字符`);
      if (!['KG', 'G', 'T', '吨'].includes(sourceUnit)) throw new Error(`第 ${index + 2} 行：单位只支持 KG、G、吨`);
      if (!Number.isFinite(quantityKg) || quantityKg <= 0)
        throw new Error(`第 ${index + 2} 行：数量必须大于 0`);
      return {
        businessDate,
        documentNo,
        rawProduct,
        productId: product?.id,
        direction,
        reason,
        quantityKg,
        sourceQuantity,
        sourceUnit: sourceUnit === '吨' ? 'T' : sourceUnit,
        actorName,
        category,
        batchNo,
        storageLocation,
        note: String(row['备注'] ?? '').trim(),
      };
    });
    const dates = inputs.map((input) => input.businessDate).sort();
    const existing = new Set<string>();
    let page = 1;
    while (true) {
      const result = await inventoryApi.transactions({ scope, startDate: dates[0], endDate: dates[dates.length - 1], page, size: 100 });
      result.items.forEach((row) => existing.add(existingLedgerKey(row)));
      if (page >= result.totalPages) break;
      page += 1;
    }
    const seen = new Set<string>();
    return inputs.map((input) => {
      const key = ledgerImportKey(input);
      if (seen.has(key)) return { ...input, duplicateReason: '文件内同日期同批号同数量的数据已存在' };
      seen.add(key);
      return existing.has(key) ? { ...input, duplicateReason: '同日期同批号同数量的数据已存在' } : input;
    });
  };
  const confirmImport = async () => {
    if (!pendingImport || importing) return;
    setImporting(true);
    setImportError('');
    const createdProducts = new Map<string, string>();
    let failedIndex = completedCount;
    try {
      for (let index = completedCount; index < pendingImport.inputs.length; index += 1) {
        failedIndex = index;
        const input = pendingImport.inputs[index];
        if (!input) throw new Error('导入行不存在，请重新选择文件');
        if (input.duplicateReason) {
          setCompletedCount(index + 1);
          continue;
        }
        const productKey = input.rawProduct.toLocaleLowerCase();
        const productId = input.productId ?? createdProducts.get(productKey) ??
          await inventoryApi.createCustomProduct(input.rawProduct, scope, input.category as '原材料' | '中间体' | '成品');
        if (!input.productId) createdProducts.set(productKey, productId);
        const movement = { ...input, productId, scope, batchNo: input.batchNo || 'UNASSIGNED' };
        delete (movement as Record<string, unknown>).rawProduct;
        delete (movement as Record<string, unknown>).category;
        await inventoryApi.move(movement);
        setCompletedCount(index + 1);
      }
      message.success(`成功导入 ${pendingImport.inputs.filter((input) => !input.duplicateReason).length} 条库存变动`);
      setPendingImport(undefined);
      setCompletedCount(0);
      try { await onDone(); } catch { message.warning('导入成功，列表刷新失败，请手动刷新页面'); }
    } catch (error) {
      setImportError(`第 ${failedIndex + 1} 条导入失败：${errorMessage(error, '请稍后重试')}`);
      try { await onDone(); } catch { message.warning('列表刷新失败，请手动刷新页面'); }
    } finally {
      setImporting(false);
    }
  };
  return (
    <Space>
      {canDownload && <Button icon={<DownloadOutlined />} onClick={download}>
        模板下载
      </Button>}
      {canImport && <Upload
        showUploadList={false}
        accept=".xlsx"
        beforeUpload={(file) => {
          setPreviewLoading(true);
          setFileError('');
          void parseImportFile(file).then((inputs) => {
            setPendingImport({ fileName: file.name, inputs });
            setCompletedCount(0);
            setImportError('');
          }).catch((error: unknown) => setFileError(error instanceof Error ? error.message : '导入文件校验失败'))
            .finally(() => setPreviewLoading(false));
          return false;
        }}
      >
        <Button icon={<UploadOutlined />} disabled={disabled || previewLoading} loading={previewLoading}>
          导入
        </Button>
      </Upload>}
      {canExport && <Button icon={<DownloadOutlined />} onClick={() => void exportRows()}>
        导出
      </Button>}
      <Modal title={`${scopeLabels[scope]}文件无法导入`} open={!!fileError} onCancel={() => setFileError('')}
        footer={<Space>{canDownload && <Button icon={<DownloadOutlined />} onClick={download}>下载导入模板</Button>}
          <Button type="primary" onClick={() => setFileError('')}>关闭</Button></Space>}>
        <Alert type="error" showIcon message={fileError} />
        <p>请核对文件内容后重新选择。</p>
      </Modal>
      <Modal
        title="确认库存导入"
        open={!!pendingImport}
        width={1000}
        okText={importError ? '继续导入' : '确认导入'}
        okButtonProps={{ disabled: importing || completedCount === pendingImport?.inputs.length || !pendingImport?.inputs.some((input) => !input.duplicateReason) }}
        cancelButtonProps={{ disabled: importing }}
        closable={!importing}
        maskClosable={!importing}
        confirmLoading={importing}
        onCancel={() => { if (!importing) { setPendingImport(undefined); setCompletedCount(0); setImportError(''); } }}
        onOk={() => void confirmImport()}
      >
        <div>{pendingImport?.fileName} · 共 {pendingImport?.inputs.length ?? 0} 条 · 可导入 {pendingImport?.inputs.filter((input) => !input.duplicateReason).length ?? 0} 条 · 重复 {pendingImport?.inputs.filter((input) => input.duplicateReason).length ?? 0} 条 · {scopeLabels[scope]}</div>
        {(importing || completedCount > 0) && <Progress percent={Math.round(completedCount / (pendingImport?.inputs.length || 1) * 100)} format={() => `${completedCount}/${pendingImport?.inputs.length ?? 0}`} />}
        {importError && <Alert type="error" showIcon message={importError} className="inventory-error" />}
        {importError && completedCount > 0 && <Alert type="warning" showIcon
          message={`已有 ${pendingImport?.inputs.slice(0, completedCount).filter((input) => !input.duplicateReason).length ?? 0} 条写入库存；关闭窗口不会撤销这些记录。`}
          className="inventory-error" />}
        <Table
          size="small"
          rowKey={(_, index) => String(index)}
          dataSource={pendingImport?.inputs}
          scroll={{ x: 'max-content', y: 360 }}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          columns={[
            { title: '校验结果', render: (_, row: LedgerImportInput) => row.duplicateReason ? <Tag color="orange">重复：{row.duplicateReason}</Tag> : <Tag color="green">可导入</Tag> },
            { title: '物料类别', dataIndex: 'category' },
            { title: '产品/物料', dataIndex: 'rawProduct' },
            { title: '日期', dataIndex: 'businessDate' },
            { title: '方向', dataIndex: 'direction', render: (value: string) => value === 'INBOUND' ? '入库' : '扣减' },
            { title: '业务原因', dataIndex: 'reason', render: (value: string) => reasonLabels[value] || value },
            { title: '经办人', dataIndex: 'actorName' },
            { title: '批号', dataIndex: 'batchNo' },
            { title: '库位', dataIndex: 'storageLocation', render: displayLocation },
            { title: '数量', render: (_, row: LedgerImportInput) => `${kgNumber(row.sourceQuantity)} ${row.sourceUnit === 'T' ? '吨' : row.sourceUnit}` },
          ]}
        />
      </Modal>
    </Space>
  );
}
function InventoryShell({
  title,
  className,
  description = '库存流水为唯一事实，所有修正均通过冲销或补偿记录完成。',
  leading,
  extra,
  children,
}: {
  title: string;
  className?: string;
  description?: string;
  leading?: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className={`inventory-page pm-unified-list-page${className ? ` ${className}` : ''}`}>
      <div className="page-heading inventory-heading">
        <div className="inventory-heading-copy">
          {leading}
          <div className="inventory-heading-text">
            <h1>{title}</h1>
            <p>{description}</p>
          </div>
        </div>
        <div className="pm-page-actions">{extra}</div>
      </div>
      {children}
    </div>
  );
}
