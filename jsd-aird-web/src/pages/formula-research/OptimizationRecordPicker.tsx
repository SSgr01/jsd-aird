import { SearchOutlined } from '@ant-design/icons'
import { formatAnalysisNumber } from '@/utils/format-analysis-number'
import { Button, Checkbox, Input, Space, Table, Tag, Typography } from 'antd'
import { useState } from 'react'
import type { HistoryDataset, HistoryDatasetRow } from '@/services/ai-rnd/optimization-api'

type RowIds = Record<string, string[]>

export function OptimizationRecordPicker({ dataset, selection, onChange, disabled, xColumns, yColumn }: {
  dataset: HistoryDataset
  selection: RowIds
  onChange: (ids: RowIds) => void
  disabled: boolean
  xColumns: string[]
  yColumn?: string
}) {
  const [query, setQuery] = useState('')
  const keyword = query.trim().toLowerCase()
  const rows = keyword ? dataset.rows.filter(row =>
    [row.label, row.title, row.sampleNo, row.sourceDatasetName].some(value => value?.toLowerCase().includes(keyword))) : dataset.rows
  const sourceId = (row: HistoryDatasetRow) => row.sourceDatasetId ?? dataset.id
  const selected = new Map(Object.entries(selection).map(([id, ids]) => [id, new Set(ids)]))
  const checked = (row: HistoryDatasetRow) => selected.get(sourceId(row))?.has(row.id) ?? false
  const count = rows.filter(checked).length
  const multi = (dataset.sourceDatasetIds?.length ?? 1) > 1

  function toggle(records: HistoryDatasetRow[], select: boolean) {
    const next = new Map(Object.entries(selection).map(([id, ids]) => [id, new Set(ids)]))
    for (const row of records) {
      const ids = next.get(sourceId(row))!
      if (select) ids.add(row.id)
      else ids.delete(row.id)
    }
    onChange(Object.fromEntries([...next].map(([id, ids]) => [id, [...ids]])))
  }

  return <>
    <Space wrap>
      <Input allowClear prefix={<SearchOutlined />} aria-label="搜索实验或样品" placeholder="搜索实验名称或样品编号"
        value={query} onChange={event => setQuery(event.target.value)} />
      {keyword && <Typography.Text type="secondary">匹配 {rows.length} 条，已选 {count} 条</Typography.Text>}
      <Button type="link" disabled={disabled || !dataset.rows.some(checked)} onClick={() => toggle(dataset.rows, false)}>清空选择</Button>
    </Space>
    <Table<HistoryDatasetRow> size="small" rowKey={row => `${sourceId(row)}:${row.id}`} dataSource={rows}
      pagination={{ pageSize: 8, showSizeChanger: false }} scroll={{ x: 'max-content' }}
      rowSelection={{
        fixed: true, hideSelectAll: true,
        selectedRowKeys: rows.filter(checked).map(row => `${sourceId(row)}:${row.id}`),
        columnTitle: <Checkbox aria-label={keyword ? '全选匹配记录' : '全选实验记录'} checked={count > 0 && count === rows.length}
          indeterminate={count > 0 && count < rows.length} disabled={disabled || !rows.length}
          onChange={event => toggle(rows, event.target.checked)} />,
        renderCell: (_, row) => <Checkbox aria-label={`选择实验记录 ${row.label || row.title || row.id}`}
          checked={checked(row)} disabled={disabled} onChange={event => toggle([row], event.target.checked)} />,
      }}
      columns={[
        ...(multi ? [{ title: '来源表', dataIndex: 'sourceDatasetName', width: 150, ellipsis: true }] : []),
        { title: '实验记录', key: 'record', fixed: 'left', width: 160, ellipsis: true,
          render: (_, row) => row.label || row.sampleNo || row.title || row.id },
        ...(dataset.rows.some(row => row.title && row.title !== row.label)
          ? [{ title: '实验名称', dataIndex: 'title', width: 180, ellipsis: true }] : []),
        ...dataset.columns.map(column => ({
          key: column.code, width: 150,
          title: <span>{column.name}{column.code === yColumn ? <Tag color="blue" className="history-role-tag">Y</Tag>
            : xColumns.includes(column.code) ? <Tag color="green" className="history-role-tag">X</Tag> : null}</span>,
          render: (_: unknown, row: HistoryDatasetRow) => {
            const value = row.values[column.code]
            return <span>{typeof value === 'number' ? formatAnalysisNumber(value) : value ?? '—'}{value != null && column.unit ? ` ${column.unit}` : ''}</span>
          },
        })),
      ]} />
  </>
}
