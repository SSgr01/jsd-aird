import { useMemo } from 'react'
import type { HistoryDataset } from '@/services/ai-rnd/optimization-api'

export function useSelectedDataset(dataset: HistoryDataset | undefined, selection: Record<string, string[]>) {
  return useMemo(() => {
    if (!dataset) return undefined
    const ids = new Map(Object.entries(selection).map(([key, values]) => [key, new Set(values)]))
    const rows = dataset.rows.filter(row => ids.get(row.sourceDatasetId ?? dataset.id)?.has(row.id))
    return {
      ...dataset, rows, rowCount: rows.length,
      columns: dataset.columns.map(column => ({
        ...column, filledCount: rows.filter(row => row.values[column.code] != null && row.values[column.code] !== '').length,
      })),
    }
  }, [dataset, selection])
}
