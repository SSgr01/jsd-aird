import { describe, expect, it } from 'vitest';
import { mutationCells } from '@/features/template-workspace/live-field-discovery';
import { applyWorkbookClears } from './production-workbook-clears';

describe('production workbook clears', () => {
  it('recognizes a multi-cell clear mutation and removes saved values', () => {
    expect(mutationCells({ subUnitId: 'sheet', cellValue: { 7: { 3: {}, 4: {} } } }))
      .toEqual([{ sheetId: 'sheet', address: 'D8' }, { sheetId: 'sheet', address: 'E8' }]);
    const original = { sheets: { sheet: { cellData: { 7: { 3: { v: 8.661, s: 'style' }, 4: { v: '20261113' } } } } } };
    const saved = applyWorkbookClears(original, new Set(['sheet|D8', 'sheet|E8']));
    expect(saved.sheets.sheet.cellData[7][3]).toEqual({ s: 'style' });
    expect(saved.sheets.sheet.cellData[7][4]).toEqual({});
    expect(original.sheets.sheet.cellData[7][3].v).toBe(8.661);
  });
});
