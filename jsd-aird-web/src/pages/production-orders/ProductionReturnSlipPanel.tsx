import { DeleteOutlined, LoadingOutlined, PlusOutlined, ReloadOutlined, SaveOutlined, SendOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, AutoComplete, Button, Empty, Image, Input, InputNumber, Modal, Space, Table, Tag, Tooltip, Typography, message } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFilePreviewBlob, stageFile } from '@/services/files/file-api';
import { usePermission } from '@/components/auth/usePermission';
import { productionReturnSlipApi, type ProductionReturnSlip } from '@/services/production-orders/production-upload-api';
import { inventoryApi, type InventoryProductOption } from '@/services/inventory/inventory-api';
import './production-return-slip.css';

type SlipRows = ProductionReturnSlip['rows'];

function draftRows(rows: SlipRows) {
  return rows.map((row) => ({ key: row.key, recognizedBatch: row.recognizedBatch,
    actual: row.actual, productId: row.productId, name: row.name }));
}

function draftSnapshot(rows: SlipRows) {
  return JSON.stringify(draftRows(rows));
}

export function ProductionReturnSlipPanel({ uploadId, published, canEdit }: {
  uploadId: string;
  published: boolean;
  canEdit: boolean;
}) {
  const [slip, setSlip] = useState<ProductionReturnSlip>();
  const [rows, setRows] = useState<ProductionReturnSlip['rows']>([]);
  const [products, setProducts] = useState<InventoryProductOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'unsaved' | 'saving' | 'error'>('saved');
  const [uploadProgress, setUploadProgress] = useState<number>();
  const [reason, setReason] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [previewError, setPreviewError] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const input = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<SlipRows>([]);
  const savedSnapshotRef = useRef('');
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const [msg, holder] = message.useMessage();
  const canSubmit = usePermission('production.view.submit');
  const canApprove = usePermission('production.view.approve');
  const restore = useCallback((value: ProductionReturnSlip) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    savedSnapshotRef.current = draftSnapshot(value.rows);
    rowsRef.current = value.rows;
    setSlip(value);
    setRows(value.rows);
    setSaveState('saved');
  }, []);
  const queueSave = useCallback((snapshotRows: SlipRows) => {
    const snapshot = draftSnapshot(snapshotRows);
    setSaveState('saving');
    const operation = saveQueueRef.current.catch(() => undefined).then(async () => {
      if (snapshot === savedSnapshotRef.current) {
        setSaveState('saved');
        return;
      }
      const value = await productionReturnSlipApi.saveDraft(uploadId, draftRows(snapshotRows), []);
      savedSnapshotRef.current = snapshot;
      setSlip(value);
      setSaveState(draftSnapshot(rowsRef.current) === snapshot ? 'saved' : 'unsaved');
    }).catch((error: unknown) => {
      setSaveState('error');
      throw error;
    });
    saveQueueRef.current = operation;
    return operation;
  }, [uploadId]);
  useEffect(() => {
    rowsRef.current = rows;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    if (!canEdit || !slip?.fileId || !['REVIEW', 'CONFIRMED'].includes(slip.status)) return;
    if (draftSnapshot(rows) === savedSnapshotRef.current) {
      setSaveState('saved');
      return;
    }
    setSaveState('unsaved');
    saveTimerRef.current = setTimeout(() => {
      void queueSave(rowsRef.current).catch(() => {
        msg.error('回单自动保存失败');
      });
    }, 800);
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); };
  }, [rows, slip?.fileId, slip?.status, canEdit, queueSave, msg]);
  useEffect(() => {
    if (!canEdit || !published) return;
    void inventoryApi.productOptions('PRODUCTION').then(setProducts)
      .catch(() => msg.error('库存原料列表读取失败'));
  }, [canEdit, published, msg]);
  useEffect(() => {
    if (!slip?.fileId) { setPreviewUrl(undefined); return; }
    let active = true;
    let url: string | undefined;
    setPreviewUrl(undefined);
    setPreviewError(false);
    void fetchFilePreviewBlob(slip.fileId).then((blob) => {
      url = URL.createObjectURL(blob);
      if (active) setPreviewUrl(url);
      else URL.revokeObjectURL(url);
    }).catch(() => { if (active) setPreviewError(true); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [slip?.fileId]);
  useEffect(() => {
    if (!published) return;
    let active = true;
    void productionReturnSlipApi.get(uploadId).then((value) => {
      if (active) restore(value);
    }).catch((error) => msg.error(error instanceof Error ? error.message : '回单读取失败'));
    return () => { active = false; };
  }, [uploadId, published, msg, restore]);
  useEffect(() => {
    if (slip?.status !== 'RECOGNIZING') return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await productionReturnSlipApi.get(uploadId);
        if (!active) return;
        setSlip(value);
        if (value.status === 'RECOGNIZING') timer = setTimeout(() => void poll(), 2500);
        else restore(value);
      } catch {
        if (active) timer = setTimeout(() => void poll(), 5000);
      }
    };
    timer = setTimeout(() => void poll(), 2500);
    return () => { active = false; clearTimeout(timer); };
  }, [uploadId, slip?.status, restore]);
  useEffect(() => {
    if (slip?.status !== 'RECOGNIZING') return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [slip?.status]);

  const apply = (value: ProductionReturnSlip) => {
    restore(value);
  };
  const run = async (operation: () => Promise<ProductionReturnSlip>) => {
    setBusy(true);
    try { apply(await operation()); }
    catch (error) { msg.error(error instanceof Error ? error.message : '操作失败'); }
    finally { setBusy(false); }
  };
  const flushDraft = async () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    await saveQueueRef.current.catch(() => undefined);
    const latest = rowsRef.current;
    if (draftSnapshot(latest) !== savedSnapshotRef.current) await queueSave(latest);
  };
  const upload = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { msg.error('请上传回单照片'); return; }
    await run(async () => {
      try {
        if (slip?.fileId && ['REVIEW', 'CONFIRMED'].includes(slip.status)) await flushDraft();
        const staged = await stageFile(file, 'PRODUCTION_SOURCE', { onProgress: setUploadProgress });
        setUploadProgress(undefined);
        return await productionReturnSlipApi.recognize(uploadId, staged.fileId);
      } finally {
        setUploadProgress(undefined);
      }
    });
    if (input.current) input.current.value = '';
  };
  if (!published) return <Alert type="info" showIcon message="生产单发布后可上传填写过的实际投料回单" />;
  if (!slip) return <Typography.Text type="secondary">正在读取回单...</Typography.Text>;
  const editable = canEdit && !busy && ['REVIEW', 'CONFIRMED'].includes(slip.status);
  const canUpload = canEdit && !busy && ['EMPTY', 'REVIEW', 'CONFIRMED'].includes(slip.status);
  const documentIssue = typeof slip.recognition?.documentIssue === 'string' ? slip.recognition.documentIssue
    : slip.fileId && slip.status !== 'RECOGNIZING' ? '尚未核实照片所属生产单，请重新识别' : '';
  const actualQuantities = rows.map((row) => row.actual == null ? NaN : Number(row.actual));
  const outputTotal = actualQuantities.length > 0 && actualQuantities.every(Number.isFinite)
    ? Number(actualQuantities.reduce((sum, quantity) => sum + quantity, 0).toFixed(6)) : undefined;
  const recognizingSeconds = slip.status === 'RECOGNIZING' && slip.updatedAt
    ? Math.max(0, Math.floor((clock - new Date(slip.updatedAt).getTime()) / 1000)) : 0;
  const recognizingTime = `${Math.floor(recognizingSeconds / 60).toString().padStart(2, '0')}:${(recognizingSeconds % 60).toString().padStart(2, '0')}`;
  const statusText: Record<ProductionReturnSlip['status'], string> = {
    EMPTY: '待上传', RECOGNIZING: '正在识别', REVIEW: '待提交', CONFIRMED: '待提交', SUBMITTED: '待审核',
    REJECTED: '已驳回', APPROVED: '审核通过',
  };
  const columns = [
    { title: '序号', key: 'number', width: 62, render: (_: unknown, __: ProductionReturnSlip['rows'][number], index: number) => index + 1 },
    { title: '原料编号', dataIndex: 'name', key: 'name', width: 190, render: (_: string, row: ProductionReturnSlip['rows'][number]) =>
      <div>{row.key.startsWith('manual:') ? <AutoComplete placeholder="输入原料编号"
        aria-label="原料编号" style={{ width: 180 }} disabled={!editable} value={row.name}
        options={products.map((product) => ({ value: product.code, label: `${product.code} ${product.name}` }))}
        onChange={(name) => setRows((current) => current.map((item) => item.key === row.key
          ? { ...item, name, productId: products.find((product) => product.code === name)?.id } : item))} />
        : <Typography.Text>{row.name}</Typography.Text>}
        {row.issue && row.issue !== '待核对' && <Typography.Text type="danger" className="production-return-slip-row-issue">{row.issue}</Typography.Text>}
      </div> },
    { title: '配方比例', dataIndex: 'planned', key: 'planned', width: 120, render: (value: number, row: ProductionReturnSlip['rows'][number]) =>
      row.key.startsWith('manual:') ? '新增' : value },
    { title: '实际投料量', key: 'actual', width: 180, render: (_: unknown, row: ProductionReturnSlip['rows'][number]) =>
      <Space size={4}><InputNumber aria-label={`${row.name}实际量`} min={0} style={{ width: 130 }} disabled={!editable}
        value={row.actual} onChange={(actual) => setRows((current) => current.map((item) =>
          item.key === row.key ? { ...item, actual: actual ?? undefined } : item))} />
        {Boolean(row.source) && <Tooltip title="由回单照片 OCR 读取，请对照原图核对"><Tag>OCR</Tag></Tooltip>}</Space> },
    { title: '批号', key: 'recognizedBatch', width: 175, render: (_: unknown, row: ProductionReturnSlip['rows'][number]) =>
      <div><Input aria-label={`${row.name}批号`} style={{ width: 145 }} disabled={!editable}
        value={row.recognizedBatch || ''} onChange={(event) => setRows((current) => current.map((item) =>
          item.key === row.key ? { ...item, recognizedBatch: event.target.value } : item))} />
      </div> },
    { title: '差额', key: 'delta', width: 125, render: (_: unknown, row: ProductionReturnSlip['rows'][number]) =>
      row.actual == null || row.planned == null ? <Tag color="warning">待核对</Tag> :
        <Tag color={row.actual > row.planned ? 'red' : row.actual < row.planned ? 'green' : 'default'}>
          {row.actual > row.planned ? '+' : row.actual < row.planned ? '-' : ''}
          {Number(Math.abs(row.actual - row.planned).toFixed(6))}
        </Tag> },
    { title: '', key: 'remove', width: 48, render: (_: unknown, row: ProductionReturnSlip['rows'][number]) =>
      editable && row.key.startsWith('manual:') ? <Tooltip title="删除新增原料"><Button type="text" danger
        aria-label="删除新增原料" icon={<DeleteOutlined />}
        onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))} /></Tooltip> : null },
  ];
  return <div className="production-return-slip">
    {holder}
    <div className="production-return-slip-toolbar">
      <Space wrap>
        <Tag color={slip.status === 'APPROVED' ? 'success' : slip.status === 'REJECTED' ? 'error' : 'processing'}>{statusText[slip.status]}</Tag>
        <input ref={input} hidden type="file" accept="image/*" onChange={(event) => void upload(event.target.files?.[0])} />
        {canUpload && <Button icon={<UploadOutlined />} loading={busy} onClick={() => input.current?.click()}>
          {uploadProgress !== undefined ? `上传中 ${uploadProgress}%` : slip.fileId ? '更换照片' : '上传回单照片'}
        </Button>}
        {slip.revision > 0 && <Typography.Text type="secondary">修订 V{slip.revision}</Typography.Text>}
        {slip.fileId && ['REVIEW', 'CONFIRMED'].includes(slip.status) && <Typography.Text type="secondary">
          {saveState === 'saving' ? '保存中...' : saveState === 'unsaved' ? '待保存' : saveState === 'error' ? '保存失败' : '已保存'}
        </Typography.Text>}
      </Space>
      <Space wrap>
        {editable && slip.fileId && <Button icon={<ReloadOutlined />} loading={busy}
          onClick={() => void run(async () => {
            await flushDraft();
            return productionReturnSlipApi.recognize(uploadId, slip.fileId!);
          })}>重新识别</Button>}
        {slip.fileId && editable && <Button icon={<SaveOutlined />} loading={busy}
          onClick={() => void run(async () => {
            await flushDraft();
            msg.success('草稿已保存');
            return productionReturnSlipApi.get(uploadId);
          })}>保存草稿</Button>}
        {slip.fileId && editable && canSubmit && <Button type="primary" icon={<SendOutlined />} loading={busy}
          disabled={Boolean(documentIssue) || rows.some((row) => !['', '待核对', '批号不一致'].includes(row.issue)
            || row.actual == null || !row.recognizedBatch?.trim()
            || Boolean(row.key.startsWith('manual:') && !row.name.trim()))
            || outputTotal == null}
          onClick={() => void run(async () => {
            await flushDraft();
            const latest = rowsRef.current;
            return productionReturnSlipApi.submit(uploadId,
              latest.map((row) => ({ key: row.key, recognizedBatch: row.recognizedBatch,
                actual: row.actual!, productId: row.productId, name: row.name })),
              [{ quantity: Number(latest.reduce((sum, row) => sum + Number(row.actual), 0).toFixed(6)) }]);
          })}>提交审核</Button>}
        {slip.status === 'SUBMITTED' && canApprove && <Button type="primary" loading={busy}
          onClick={() => void run(() => productionReturnSlipApi.action(uploadId, 'approve'))}>审核通过</Button>}
        {slip.status === 'SUBMITTED' && canApprove && <Button danger disabled={busy}
          onClick={() => setRejectOpen(true)}>回退</Button>}
        {['APPROVED', 'REJECTED'].includes(slip.status) && canEdit && <Button loading={busy}
          onClick={() => void run(() => productionReturnSlipApi.action(uploadId, 'revise'))}>更正回单</Button>}
      </Space>
    </div>
    {slip.status === 'RECOGNIZING' && <div className="production-return-slip-recognizing" role="status" aria-label="正在识别回单数据">
      <LoadingOutlined spin aria-hidden="true" />
      <Typography.Text>正在识别回单数据</Typography.Text>
      <Typography.Text type="secondary" aria-hidden="true">{recognizingTime}</Typography.Text>
      <div className="production-return-slip-activity" aria-hidden="true"><span /></div>
    </div>}
    {documentIssue && <Alert type="error" showIcon
      message={documentIssue.includes('不一致') ? '回单与生产单未匹配' : '回单归属待核实'}
      description={documentIssue} style={{ marginBottom: 12 }} />}
    {typeof slip.recognition?.outputIssue === 'string' && <Alert type="warning" showIcon
      message={slip.recognition.outputIssue.includes('实际产量明显高于计划投料量')
        ? '识别的实际产量与计划投料量不一致，请对照照片核对'
        : slip.recognition.outputIssue} style={{ marginBottom: 12 }} />}
    {typeof slip.recognition?.error === 'string' && <Alert type="warning" showIcon
      message="照片识别失败，请对照原图录入实际数据"
      description={slip.recognition.error} style={{ marginBottom: 12 }} />}
    <Modal title="回退回单" open={rejectOpen} okText="确认回退" okButtonProps={{ danger: true, disabled: !reason.trim() }}
      confirmLoading={busy} onCancel={() => { if (!busy) setRejectOpen(false); }}
      onOk={async () => {
        setBusy(true);
        try {
          apply(await productionReturnSlipApi.action(uploadId, 'reject', reason.trim()));
          setRejectOpen(false);
          setReason('');
        } catch (error) {
          msg.error(error instanceof Error ? error.message : '回退失败');
        } finally {
          setBusy(false);
        }
      }}>
      <Input.TextArea aria-label="回退原因" placeholder="填写回退原因" value={reason}
        onChange={(event) => setReason(event.target.value)} rows={3} maxLength={500} />
    </Modal>
    <div className="production-return-slip-body">
      <div className={`production-return-slip-image${slip.status === 'RECOGNIZING' ? ' is-recognizing' : ''}`}>
        {slip.fileId ? previewUrl ? <Image src={previewUrl} alt="实际投料回单照片" />
          : previewError ? <Alert type="error" showIcon message="照片预览失败，请检查文件读取权限" />
            : <Typography.Text type="secondary">正在加载照片...</Typography.Text>
          : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无回单照片" />}
        {slip.status === 'RECOGNIZING' && previewUrl && <div className="production-return-slip-scan" aria-hidden="true" />}
      </div>
      <div className="production-return-slip-data">
        <Typography.Title level={5}>实际投料核对</Typography.Title>
        <Table size="small" rowKey="key" pagination={false} scroll={{ x: 850 }} dataSource={rows} columns={columns} />
        {editable && <Button icon={<PlusOutlined />} onClick={() => setRows((current) => [...current, {
          key: `manual:${crypto.randomUUID()}`, name: '', batch: '', recognizedBatch: '', planned: 0, posted: 0,
          issue: '',
        }])}>添加原料</Button>}
        <div className="production-return-slip-outputs">
          <Space wrap><Typography.Title level={5} style={{ margin: 0 }}>实际产量</Typography.Title>
            <Typography.Text strong aria-label="实际产量 KG">
              {outputTotal == null ? '待核对' : `${outputTotal} KG`}
            </Typography.Text>
          </Space>
        </div>
      </div>
    </div>
  </div>;
}
