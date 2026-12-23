import { ArrowLeftOutlined, CheckSquareOutlined, DownloadOutlined, EyeOutlined, ImportOutlined, LoadingOutlined, PlusOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, DatePicker, Empty, InputNumber, message, Modal, Popconfirm, Select, Space, Table, Tag, Upload } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useEffect, useState, type Key } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { fetchFilePreviewBlob, stageFile } from '@/services/files/file-api';
import { errorMessage } from '@/services/http/errors';
import { usePermission } from '@/components/auth/usePermission';
import { stocktakeApi, type InventoryScope, type StocktakeDetail, type StocktakeHeader, type StocktakeLine } from '@/services/inventory/inventory-api';
import './monthly-stocktake.css';

const scopeName = (scope: InventoryScope) => scope === 'RND' ? '研发' : '生产';
const isChecked = (header: StocktakeHeader) => header.total > 0 && header.confirmed === header.total
  && (header.reviewStatus === 'DRAFT' || header.reviewStatus === 'REJECTED');
const reviewName = (header: StocktakeHeader) => header.status === 'CLOSED' ? '已关单' : isChecked(header) ? '已核对' : ({ DRAFT: '待核对', SUBMITTED: '待审核', REJECTED: '已驳回', APPROVED: '审核通过' })[header.reviewStatus];
const reviewColor = (header: StocktakeHeader) => header.status === 'CLOSED' || header.reviewStatus === 'APPROVED' || isChecked(header)
  ? 'success' : header.reviewStatus === 'REJECTED' ? 'error' : header.reviewStatus === 'SUBMITTED' ? 'processing' : 'default';

function downloadSheet(detail: StocktakeDetail) {
  const h = detail.header;
  const data = [
    ['月度库存盘点表', `${h.month} ${scopeName(h.scope)}`],
    ['行号', '物料编码', '物料名称', '批号', '库位', '账面数量 KG', '实盘数量 KG', '备注'],
    ...detail.lines.map(line => [line.lineNo, line.productCode, line.productName, line.batchNo,
      line.storageLocation, line.snapshotKg, '', '']),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(data);
  sheet['!cols'] = [{ wch: 8 }, { wch: 20 }, { wch: 32 }, { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 20 }, { wch: 24 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, '盘点表');
  XLSX.writeFile(workbook, `${h.month}-${scopeName(h.scope)}库存盘点表.xlsx`);
}

export function MonthlyStocktakePage() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const canCreate = usePermission('inventory.create');
  const canConfirm = usePermission('inventory.stocktake.confirm');
  const [headers, setHeaders] = useState<StocktakeHeader[]>([]);
  const [detail, setDetail] = useState<StocktakeDetail>();
  const [month, setMonth] = useState<Dayjs>();
  const [scope, setScope] = useState<InventoryScope>();
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState<Record<string, number | null>>({});
  const [selectedLineIds, setSelectedLineIds] = useState<Key[]>([]);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [recognitionNotice, setRecognitionNotice] = useState<{ fileId: string; phase: 'submitting' | 'processing' | 'done' | 'failed' }>();
  useEffect(() => {
    if (recognitionNotice?.phase !== 'done' && recognitionNotice?.phase !== 'failed') return;
    const timer = window.setTimeout(() => setRecognitionNotice(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [recognitionNotice]);
  const [loadError, setLoadError] = useState(false);
  const refresh = useCallback(async () => {
    if (id) setDetail(await stocktakeApi.get(id));
    else setHeaders(await stocktakeApi.list());
    setLoadError(false);
  }, [id]);
  useEffect(() => {
    setDetail(undefined);
    setRecognitionNotice(undefined);
    void refresh().catch((error: unknown) => { setLoadError(true); message.error(errorMessage(error, '盘点单加载失败')); });
  }, [refresh]);
  const hasPendingPhoto = detail?.photos.some(photo => photo.status === 'PENDING') ?? false;
  useEffect(() => {
    if (detail) setSelectedLineIds(previous => previous.filter(key => detail.lines.some(line => line.id === key && !line.confirmedAt)));
  }, [detail]);
  useEffect(() => {
    if (!recognitionNotice || recognitionNotice.phase !== 'processing') return;
    const photo = detail?.photos.find(item => item.fileId === recognitionNotice.fileId);
    if (photo?.status === 'DONE') setRecognitionNotice({ fileId: photo.fileId, phase: 'done' });
    if (photo?.status === 'FAILED') setRecognitionNotice({ fileId: photo.fileId, phase: 'failed' });
  }, [detail, recognitionNotice]);
  useEffect(() => {
    if (!detail?.header.id || !hasPendingPhoto) return;
    const timer = window.setInterval(() => {
      void stocktakeApi.get(detail.header.id).then(next => {
        setValues(previous => {
          const updated = { ...previous };
          next.lines.forEach(line => {
            const before = detail.lines.find(item => item.id === line.id);
            if (before?.recognizedKg !== line.recognizedKg || before?.confirmedAt !== line.confirmedAt) delete updated[line.id];
          });
          return updated;
        });
        setDetail(next);
      }).catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [detail?.header.id, hasPendingPhoto]);
  useEffect(() => {
    let cancelled = false;
    let created: string[] = [];
    const ids = detail?.photos.map(photo => photo.fileId) ?? [];
    Promise.all(ids.map(async id => [id, URL.createObjectURL(await fetchFilePreviewBlob(id))] as const))
      .then(entries => { created = entries.map(([, url]) => url); if (cancelled) created.forEach(url => URL.revokeObjectURL(url)); else setPhotoUrls(Object.fromEntries(entries)); })
      .catch(() => message.error('盘点照片加载失败'));
    return () => { cancelled = true; created.forEach(url => URL.revokeObjectURL(url)); };
  }, [detail?.photos.map(photo => photo.fileId).join(',')]);
  const run = async (action: () => Promise<StocktakeDetail>, success: string) => {
    setBusy(true);
    try {
      const next = await action();
      setDetail(next);
      message.success(success);
      if (!id) navigate(`/inventory/stocktakes/${next.header.id}`);
      return true;
    }
    catch (error) { message.error(errorMessage(error, '操作失败，请刷新后重试')); return false; }
    finally { setBusy(false); }
  };
  const current = detail?.header.id === id ? detail?.header : undefined;
  const editable = current?.status === 'OPEN' && (current.reviewStatus === 'DRAFT' || current.reviewStatus === 'REJECTED');
  const canRecognize = Boolean(current && editable && current.confirmed < current.total);
  const firstPhoto = detail?.photos[0];
  const previewPhoto = detail?.photos[previewIndex];
  const noticePhoto = detail?.photos.find(photo => photo.fileId === recognitionNotice?.fileId);
  const retryPhoto = (fileId: string) => {
    if (!current || !canRecognize) return;
    setRecognitionNotice({ fileId, phase: 'submitting' });
    setBusy(true);
    void stocktakeApi.recognize(current.id, fileId)
      .then(next => { setDetail(next); setRecognitionNotice({ fileId, phase: 'processing' }); })
      .catch(error => { setRecognitionNotice({ fileId, phase: 'failed' }); message.error(errorMessage(error, '重新识别提交失败')); })
      .finally(() => setBusy(false));
  };
  const canRetryPhoto = (photo: StocktakeDetail['photos'][number]) => photo.status !== 'PENDING'
    || Date.now() - new Date(photo.uploadedAt).getTime() > 120000;
  const selectedLines = detail?.lines.filter(line => selectedLineIds.includes(line.id) && !line.confirmedAt) ?? [];
  const confirmableLines = selectedLines.flatMap(line => {
    const actualKg = values[line.id] === undefined ? line.recognizedKg : values[line.id];
    return actualKg != null && Number.isFinite(actualKg) && actualKg >= 0
      ? [{ lineNo: line.lineNo, actualKg }] : [];
  });
  const importExcel = async (file: File) => {
    if (!current) return;
    setBusy(true);
    try {
      const result = await stocktakeApi.importExcel(current.id, file);
      setDetail(result.detail);
      setValues(previous => {
        const next = { ...previous };
        result.detail.lines.filter(line => line.recognizedKg !== detail?.lines.find(previousLine => previousLine.id === line.id)?.recognizedKg).forEach(line => { delete next[line.id]; });
        return next;
      });
      message.success(`已导入 ${result.imported} 行实盘数量，请核对后逐行确认`);
      if (result.skippedInvalid.length > 0) message.warning(`数量无效的行已跳过：${result.skippedInvalid.join('、')}`);
    } catch (error) { message.error(errorMessage(error, 'Excel 导入失败')); }
    finally { setBusy(false); }
  };
  return <main className={`inventory-page pm-unified-list-page stocktake-page${id ? ' stocktake-detail-page' : ''}`}>
    <div className="page-heading inventory-heading">
      <div className="inventory-heading-copy">
        {id && <Button type="text" icon={<ArrowLeftOutlined />} title="返回盘点单列表" onClick={() => navigate('/inventory/stocktakes')} />}
        <div className="inventory-heading-text"><h1>{id && current ? `${current.month} ${scopeName(current.scope)}库存盘点` : '月度盘点'}</h1>
          <p>{id && current ? `盘点时点：${dayjs(current.countedAt).format('YYYY-MM-DD HH:mm')} · ${current.confirmed}/${current.total} 行已确认` : '研发与生产库存按批号、库位核对'}</p></div>
        {current && <Tag color={reviewColor(current)}>{reviewName(current)}</Tag>}
      </div>
      <div className="pm-page-actions"><Space wrap>
        {!id && <>
          {canCreate && <Button className="stocktake-create-button" type="primary" icon={<PlusOutlined />} loading={busy} onClick={() => void run(() => stocktakeApi.create((month ?? dayjs()).format('YYYY-MM'), scope ?? 'PRODUCTION'), '盘点单已创建')}>新建盘点单</Button>}</>}
        {id && current && detail && <><Button icon={<DownloadOutlined />} onClick={() => downloadSheet(detail)}>导出盘点表</Button>
          {canCreate && editable && <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={file => {
            void importExcel(file);
            return false;
          }}><Button icon={<ImportOutlined />} loading={busy}>导入 Excel</Button></Upload>}
          {canCreate && canRecognize && <Upload accept="image/*" multiple showUploadList={false} beforeUpload={file => { void (async () => { setBusy(true); try { const staged = await stageFile(file, 'STOCKTAKE_PHOTO'); setRecognitionNotice({ fileId: staged.fileId, phase: 'submitting' }); const next = await stocktakeApi.recognize(current.id, staged.fileId); setDetail(next); setRecognitionNotice({ fileId: staged.fileId, phase: 'processing' }); } catch (error) { setRecognitionNotice(undefined); message.error(errorMessage(error, '照片上传或识别失败')); } finally { setBusy(false); } })(); return false; }}><Button icon={<UploadOutlined />} loading={busy}>上传照片</Button></Upload>}
          {detail.photos.length > 0 && <Button icon={<EyeOutlined />} onClick={() => { setPreviewIndex(0); setPreviewOpen(true); }}>预览源文件{detail.photos.length > 1 ? ` (${detail.photos.length})` : ''}</Button>}
          {canCreate && canRecognize && firstPhoto && <Button icon={<ReloadOutlined />} loading={busy}
            disabled={detail.photos.length === 1 && !canRetryPhoto(firstPhoto)}
            onClick={() => { if (detail.photos.length === 1) retryPhoto(firstPhoto.fileId); else { setPreviewIndex(0); setPreviewOpen(true); } }}>重新识别</Button>}
          {canConfirm && editable && <Popconfirm
            title={`确认已选库存的 ${confirmableLines.length} 行并调整库存？`}
            description="所选行的盘点差额将立即计入库存。"
            onConfirm={() => void run(() => stocktakeApi.confirmAll(current.id, confirmableLines), `已确认 ${confirmableLines.length} 行并调整库存`).then(success => { if (success) setSelectedLineIds([]); })}>
            <Button icon={<CheckSquareOutlined />} loading={busy} disabled={busy || selectedLines.length === 0 || confirmableLines.length !== selectedLines.length}>确认已选库存{selectedLines.length > 0 ? ` (${selectedLines.length})` : ''}</Button>
          </Popconfirm>}
          </>}
      </Space></div>
    </div>
    {!id && <Card className="inventory-table-card stocktake-list-card">
      <div className="inventory-filters stocktake-list-filters">
        <DatePicker picker="month" placeholder="盘点月份" value={month} onChange={setMonth} />
        <Select allowClear placeholder="全部库存类型" value={scope} onChange={setScope} options={[{ value: 'PRODUCTION', label: '生产库存' }, { value: 'RND', label: '研发库存' }]} />
        <Button icon={<ReloadOutlined />} onClick={() => { setMonth(undefined); setScope(undefined); }}>重置</Button>
      </div>
      <Table className="inventory-fit-table" tableLayout="fixed" rowKey="id" dataSource={headers.filter(header => (!month || header.month === month.format('YYYY-MM')) && (!scope || header.scope === scope))} locale={{ emptyText: loadError ? '盘点单加载失败' : month || scope ? '没有符合条件的盘点单' : '暂无月度盘点单' }} pagination={{ pageSize: 20 }} columns={[
      { title: '盘点月份', dataIndex: 'month', width: 130 },
      { title: '库存类型', dataIndex: 'scope', width: 130, render: (value: InventoryScope) => `${scopeName(value)}库存` },
      { title: '盘点时点', dataIndex: 'countedAt', width: 190, render: (value: string) => dayjs(value).format('YYYY-MM-DD HH:mm') },
      { title: '核对进度', width: 130, render: (_: unknown, row: StocktakeHeader) => `${row.confirmed}/${row.total} 行` },
      { title: '状态', width: 120, render: (_: unknown, row: StocktakeHeader) => <Tag color={reviewColor(row)}>{reviewName(row)}</Tag> },
      { title: '操作', width: 100, render: (_: unknown, row: StocktakeHeader) => <Button type="link" onClick={() => navigate(`/inventory/stocktakes/${row.id}`)}>查看</Button> },
    ]} onRow={row => ({ onClick: () => navigate(`/inventory/stocktakes/${row.id}`), style: { cursor: 'pointer' } })} />
    </Card>}
    {id && !current && <div className="stocktake-empty"><Empty description={loadError ? '盘点单加载失败，请检查登录状态和后端服务' : '正在加载盘点单'} /></div>}
    {id && current && detail && <>
      {(recognitionNotice || hasPendingPhoto) && <Alert className="stocktake-recognition-status" showIcon
        icon={recognitionNotice?.phase === 'submitting' || recognitionNotice?.phase === 'processing' || hasPendingPhoto && !recognitionNotice ? <LoadingOutlined spin /> : undefined}
        type={recognitionNotice?.phase === 'failed' ? 'error' : recognitionNotice?.phase === 'done' ? noticePhoto?.issue ? 'warning' : 'success' : 'info'}
        message={recognitionNotice?.phase === 'submitting' ? '正在提交识别任务'
          : recognitionNotice?.phase === 'processing' || hasPendingPhoto && !recognitionNotice ? '正在识别实盘数量，完成后将自动更新表格'
            : recognitionNotice?.phase === 'failed' ? `识别失败：${noticePhoto?.issue ?? '请检查源文件后重试'}`
              : noticePhoto?.issue ? `识别已完成：${noticePhoto.issue}` : '识别已完成，请核对实盘数量和逐行提示'}
        closable={recognitionNotice?.phase === 'done' || recognitionNotice?.phase === 'failed'}
        onClose={() => setRecognitionNotice(undefined)} />}
      <div className="stocktake-review inventory-table-card">
      <Table className="inventory-fit-table" tableLayout="fixed" rowKey="id" dataSource={detail.lines} pagination={{ pageSize: 20 }} size="small"
        rowSelection={canConfirm && editable ? { selectedRowKeys: selectedLineIds, onChange: setSelectedLineIds,
          getCheckboxProps: (line: StocktakeLine) => ({ disabled: Boolean(line.confirmedAt) || busy }) } : undefined}
        columns={[
        { title: '行号', dataIndex: 'lineNo', width: 58 },
        { title: '物料', width: 125, render: (_, line: StocktakeLine) => <div className="stocktake-material"><strong>{line.productName}</strong><small>{line.productCode}</small></div> },
        { title: '批号', dataIndex: 'batchNo', width: 105 }, { title: '库位', dataIndex: 'storageLocation', width: 95 },
        { title: '账面 KG', dataIndex: 'snapshotKg', width: 90 },
        { title: '实盘 KG', width: 145, render: (_, line: StocktakeLine) => <div className="stocktake-actual-cell">
          {line.confirmedAt || !canConfirm || !editable ? line.actualKg ?? line.recognizedKg ?? '—' : <InputNumber min={0} precision={6} style={{ width: '100%' }} placeholder="请输入" value={values[line.id] === undefined ? line.recognizedKg : values[line.id]} onChange={value => setValues(previous => ({ ...previous, [line.id]: value }))} />}
          {!line.confirmedAt && line.recognitionIssue && <small title={line.recognitionIssue}>{line.recognitionIssue}</small>}
        </div> },
        { title: '差额 KG', width: 90, render: (_, line: StocktakeLine) => line.confirmedAt ? line.adjustmentKg ?? (line.actualKg == null ? '—' : line.actualKg - line.snapshotKg) : values[line.id] != null ? Number(values[line.id]) - line.snapshotKg : line.recognizedKg != null ? line.recognizedKg - line.snapshotKg : '—' },
        { title: '状态', width: 80, render: (_, line: StocktakeLine) => line.confirmedAt ? <Tag color="success">已确认</Tag> : <Tag>未确认</Tag> },
        { title: '操作', width: 110, render: (_, line: StocktakeLine) => {
          const actual = values[line.id] === undefined ? line.recognizedKg : values[line.id];
          return canConfirm && editable && !line.confirmedAt && <Popconfirm title="确认此行并调整库存？"
            onConfirm={() => { if (actual != null) void run(() => stocktakeApi.confirm(current.id, line.lineNo, actual), '盘点行已确认并调整库存'); }}>
            <Button type="link" size="small" disabled={busy || actual == null}>确认库存</Button>
          </Popconfirm>;
        } },
      ]} /></div>
      <Modal title="预览源文件" open={previewOpen} onCancel={() => setPreviewOpen(false)} footer={null} width="min(90vw, 1100px)" destroyOnHidden>
        {previewPhoto && <div className="stocktake-preview">
          <div className="stocktake-preview-toolbar">
            <Space><Select value={previewIndex} onChange={setPreviewIndex} options={detail.photos.map((_, index) => ({ value: index, label: `第 ${index + 1} 张` }))} style={{ width: 120 }} />
              <span>{previewPhoto.status === 'DONE' ? previewPhoto.issue ? '需人工核对' : '已识别' : previewPhoto.status === 'FAILED' ? '识别失败' : '识别中'}</span></Space>
            {canCreate && canRecognize && <Button loading={busy} disabled={!canRetryPhoto(previewPhoto)}
              onClick={() => retryPhoto(previewPhoto.fileId)}>重新识别此照片</Button>}
          </div>
          {previewPhoto.issue && <p className="stocktake-preview-issue">{previewPhoto.issue}</p>}
          {photoUrls[previewPhoto.fileId] ? <img src={photoUrls[previewPhoto.fileId]} alt={`盘点表源文件第 ${previewIndex + 1} 张`} /> : <Empty description="源文件加载中" />}
        </div>}
      </Modal>
    </>}
  </main>;
}
