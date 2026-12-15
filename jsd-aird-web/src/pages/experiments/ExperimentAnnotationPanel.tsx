import { CheckOutlined, DeleteOutlined, EditOutlined, EnvironmentOutlined, PlusOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, Button, Drawer, Empty, Input, Space, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import type { ExperimentReviewAnnotation } from '@/services/experiments/experiment-api';

interface Props {
  open: boolean;
  onClose: () => void;
  annotations: ExperimentReviewAnnotation[];
  currentVersionId: string;
  canAdd: boolean;
  viewerId?: string;
  returned: boolean;
  canReopen: boolean;
  busy: boolean;
  loadError: boolean;
  onRetry: () => void;
  onAdd: (note: string) => Promise<boolean>;
  onUpdate: (annotation: ExperimentReviewAnnotation, note: string) => Promise<boolean>;
  onDelete: (annotation: ExperimentReviewAnnotation) => Promise<void>;
  onHandled: (annotation: ExperimentReviewAnnotation, handled: boolean) => Promise<void>;
  onFocus: (annotation: ExperimentReviewAnnotation) => boolean;
  onCaptureAnchor: () => string | undefined;
}

export function ExperimentAnnotationPanel(props: Props) {
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<string>();
  const [showHistory, setShowHistory] = useState(false);
  const [invalidLocations, setInvalidLocations] = useState<string[]>([]);
  const [target, setTarget] = useState<string>();
  const pending = props.annotations.filter(item => !item.handled && item.versionId === props.currentVersionId);
  const visible = showHistory ? props.annotations : pending;
  const formatTime = (value: string) => new Date(value).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const focus = (item: ExperimentReviewAnnotation) => {
    if (!props.onFocus(item)) setInvalidLocations(current => current.includes(item.id) ? current : [...current, item.id]);
    else setInvalidLocations(current => current.filter(id => id !== item.id));
  };
  const submit = async () => {
    if (!draft.trim()) return;
    const current = props.annotations.find(item => item.id === editing);
    const saved = current ? await props.onUpdate(current, draft.trim()) : await props.onAdd(draft.trim());
    if (saved) { setDraft(''); setEditing(undefined); setTarget(undefined); }
  };
  return <Drawer title="实验标注" open={props.open} onClose={props.onClose} width={400} mask={false}
    className="experiment-annotation-drawer" destroyOnHidden={false}>
    {props.loadError && <Alert type="error" showIcon message="标注加载失败"
      action={<Button size="small" onClick={props.onRetry}>重试</Button>} />}
    {props.canAdd && <div className="experiment-annotation-compose">
      {target && <div className="experiment-annotation-target"><EnvironmentOutlined /><span title={target}>{target}</span></div>}
      <Input.TextArea aria-label="标注内容" rows={3} maxLength={2000} showCount value={draft}
        onMouseDown={() => setTarget(props.onCaptureAnchor() ?? target)}
        onChange={event => setDraft(event.target.value)} placeholder="选中实验内容后添加标注" />
      <Space className="experiment-annotation-compose-actions">
        <Button type="primary" icon={editing ? <CheckOutlined /> : <PlusOutlined />} disabled={!draft.trim() || props.busy}
          onMouseDown={event => event.preventDefault()} onClick={() => void submit()}>
          {editing ? '保存标注' : '添加标注'}
        </Button>
        {editing && <Button onClick={() => { setEditing(undefined); setDraft(''); }}>取消</Button>}
      </Space>
    </div>}
    <div className="experiment-annotation-filter" role="group" aria-label="标注范围">
      <Button type={showHistory ? 'text' : 'primary'} onClick={() => setShowHistory(false)}>待处理 <span className="experiment-annotation-count">{pending.length}</span></Button>
      <Button type={showHistory ? 'primary' : 'text'} onClick={() => setShowHistory(true)}>全部标注</Button>
    </div>
    {visible.length ? <div className="experiment-annotation-list">{visible.map(item => {
      const location = item.anchor.type === 'SHEET' ? `${item.anchor.sheetName} ${item.anchor.address}` : '文档正文';
      return <div className="experiment-annotation-item" key={item.id} role="button" tabIndex={0}
        aria-label={`定位标注：${item.note}`}
        onClick={event => { if (!(event.target as HTMLElement).closest('button')) focus(item); }}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || !['Enter', ' '].includes(event.key)) return;
          event.preventDefault();
          focus(item);
        }}>
      <div className="experiment-annotation-item-top">
        <Tag color={item.handled ? 'success' : 'warning'}>{item.handled ? '已处理' : '待处理'}</Tag>
        <Tooltip title={location}><Button type="link" size="small" icon={<EnvironmentOutlined />}
          className="experiment-annotation-location" aria-label={`定位到${location}`}
          onClick={() => focus(item)}>
          <span>{location}</span>
        </Button></Tooltip>
      </div>
      {invalidLocations.includes(item.id) && <Typography.Text type="warning">无法定位到当前内容，请根据标注或历史版本查找</Typography.Text>}
      <p className="experiment-annotation-note">{item.note}</p>
      <div className="experiment-annotation-item-footer">
        <Typography.Text type="secondary">{item.authorName} · {formatTime(item.createdAt)}</Typography.Text>
        <Space size={2}>
        {props.canAdd && item.versionId === props.currentVersionId && !item.handled && <Button type="text" size="small" icon={<EditOutlined />} title="编辑标注" aria-label="编辑标注" disabled={props.busy}
          onClick={() => { setEditing(item.id); setDraft(item.note); }} />}
        {props.canAdd && item.versionId === props.currentVersionId && !item.handled && <Button type="text" size="small" danger icon={<DeleteOutlined />} title="删除标注" aria-label="删除标注" disabled={props.busy}
          onClick={() => void props.onDelete(item)} />}
        {props.returned && item.versionId === props.currentVersionId && props.viewerId === item.submitterId && !item.handled && <Button size="small" icon={<CheckOutlined />} disabled={props.busy}
          onClick={() => void props.onHandled(item, true)}>标记已处理</Button>}
        {props.canReopen && item.versionId === props.currentVersionId && item.handled && <Button size="small" icon={<UndoOutlined />} disabled={props.busy}
          onClick={() => void props.onHandled(item, false)}>重新待处理</Button>}
        </Space>
      </div>
    </div>})}</div> : !props.loadError && <Empty description={showHistory ? '暂无标注' : '暂无待处理标注'} />}
  </Drawer>;
}
