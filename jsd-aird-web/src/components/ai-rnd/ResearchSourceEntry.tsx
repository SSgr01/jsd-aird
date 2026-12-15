import { ArrowRightOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons'
import { Alert, Button, Empty, Input, Segmented, Space, Table, Typography, Upload } from 'antd'
import { useEffect, useState, type ReactNode } from 'react'
import { researchSourceTableApi, type HistoryDataset, type HistoryDatasetRow } from '@/services/ai-rnd/optimization-api'
import { aiActionFeedback } from '@/services/ai-rnd/action-feedback'
import './research-source-entry.css'

const blankRow = (columns: number) => Array.from({ length: columns }, () => '')

const sourceModes = ['已有记录', '上传表格', '手填数据'] as const
type SourceMode = typeof sourceModes[number]

export function ResearchSourceEntry({ area, existing, dataset, selectedCount, preview, disabled, nextDisabled, notice, onSelect, onNext, onPreviewBlockedChange }: {
  area: 'optimization' | 'modeling'
  existing: ReactNode
  dataset?: HistoryDataset
  selectedCount?: number
  preview?: ReactNode
  disabled?: boolean
  nextDisabled?: boolean
  notice?: ReactNode
  onSelect: (dataset: HistoryDataset) => void
  onNext: () => void
  onPreviewBlockedChange?: (blocked: boolean) => void
}) {
  const [mode, setMode] = useState<SourceMode>('已有记录')
  const [name, setName] = useState('')
  const [headers, setHeaders] = useState(() => blankRow(3))
  const [rows, setRows] = useState(() => Array.from({ length: 6 }, () => blankRow(3)))
  const [manualDirty, setManualDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function parse(load: () => Promise<HistoryDataset>) {
    setError('')
    setBusy(true)
    try {
      onSelect(await load())
      setManualDirty(false)
    }
    catch (reason) { setError(aiActionFeedback(reason, '来源表无法读取')) }
    finally { setBusy(false) }
  }

  const blocked = disabled || busy
  const needsManualPreview = mode === '手填数据' && manualDirty
  const previewBlocked = busy || needsManualPreview || Boolean(error)
  useEffect(() => { onPreviewBlockedChange?.(previewBlocked) }, [onPreviewBlockedChange, previewBlocked])

  return <section className="research-source-entry" aria-label="选择数据">
      <Segmented block aria-label="数据来源" options={[...sourceModes]} value={mode} disabled={blocked}
        onChange={value => { setMode(value); setError('') }} />
      <div className="research-source-input">
        {error && <Alert type="error" showIcon message={error} />}
        {mode === '已有记录' ? existing : mode === '上传表格' ?
          <Upload.Dragger accept=".csv,.xls,.xlsx" multiple={false} showUploadList={false} disabled={blocked}
            beforeUpload={file => { void parse(() => researchSourceTableApi.upload(area, file)); return Upload.LIST_IGNORE }}>
            <Space direction="vertical" size={4}>
              <Typography.Text strong><UploadOutlined /> {busy ? '正在读取表格' : '选择或拖入表格'}</Typography.Text>
              <Typography.Text type="secondary">CSV、XLS、XLSX · 最大 10 MB</Typography.Text>
            </Space>
          </Upload.Dragger> : <>
          <Input aria-label="表格名称" placeholder="表格名称" value={name} maxLength={240}
            disabled={blocked} onChange={event => { setName(event.target.value); setManualDirty(true) }} />
          <div className="research-source-manual-grid">
            <table className="ant-table" style={{ minWidth: headers.length * 125 }}>
              <thead><tr>{headers.map((field, column) => <th key={column}>
                <Input aria-label={`第 ${column + 1} 列表头`} placeholder="字段名（单位）" value={field} disabled={blocked}
                  onChange={event => {
                    setHeaders(current => current.map((value, index) => index === column ? event.target.value : value))
                    setManualDirty(true)
                  }} />
              </th>)}</tr></thead>
              <tbody>{rows.map((cells, row) => <tr key={row}>{cells.map((value, column) => <td key={column}>
                <Input aria-label={`第 ${row + 1} 行第 ${column + 1} 列`} value={value} disabled={blocked}
                  onChange={event => {
                    setRows(current => current.map((record, index) => index === row
                      ? record.map((cell, index) => index === column ? event.target.value : cell) : record))
                    setManualDirty(true)
                  }} />
              </td>)}</tr>)}</tbody>
            </table>
          </div>
          <Space wrap>
            <Button icon={<PlusOutlined />} disabled={blocked || rows.length >= 2000} onClick={() => setRows(current => [...current, blankRow(headers.length)])}>添加行</Button>
            <Button icon={<PlusOutlined />} disabled={blocked || headers.length >= 100} onClick={() => {
              setHeaders(current => [...current, '']); setRows(current => current.map(record => [...record, '']))
            }}>添加列</Button>
            <Button loading={busy} disabled={blocked || !name.trim()} onClick={() => void parse(() => researchSourceTableApi.manual(area, { name, headers, rows }))}>
              预览手填数据
            </Button>
          </Space>
        </>}
      </div>
      <div className="research-source-preview">
        <div className="research-source-summary">
          <Typography.Text strong>{dataset?.pairedSamples ? '样品配对预览' : '原表预览'}</Typography.Text>
          {dataset && <>
            <Typography.Text>{dataset.name}{dataset.sheetName && ` · ${dataset.sheetName}`}</Typography.Text>
            <Typography.Text type="secondary">{dataset.rows.length} 行 × {dataset.columns.length} 列</Typography.Text>
            <Typography.Text type="secondary">已选 {selectedCount ?? dataset.rows.length} 条</Typography.Text>
            {Boolean(dataset.sourceDatasetIds && dataset.sourceDatasetIds.length > 1) &&
              <Typography.Text type="secondary">已选 {dataset.sourceDatasetIds?.length} 张</Typography.Text>}
            {dataset.sourceVersion && <Typography.Text type="secondary">版本 {dataset.sourceVersion.slice(0, 8)}</Typography.Text>}
          </>}
        </div>
        {preview ?? (dataset ?
          <Table<HistoryDatasetRow> size="small" rowKey="id" dataSource={dataset.rows} scroll={{ x: 'max-content' }}
            pagination={{ pageSize: 5, showSizeChanger: false }}
            columns={dataset.columns.map(column => ({
              title: column.unit ? `${column.name}（${column.unit}）` : column.name,
              render: (_, row) => row.values[column.code] ?? '—',
            }))} />
          : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选好数据后在这里预览" />)}
      </div>
      <div className="research-source-footer">
        <Typography.Text type="secondary">{needsManualPreview ? '手填数据已修改，请更新预览。' : notice}</Typography.Text>
        <Button type="primary" disabled={disabled || nextDisabled || previewBlocked || !dataset || !dataset.columns.length}
          onClick={onNext}>下一步：选择字段 <ArrowRightOutlined /></Button>
      </div>
  </section>
}
