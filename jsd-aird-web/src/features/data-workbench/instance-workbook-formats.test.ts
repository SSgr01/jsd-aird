import { describe, expect, it } from 'vitest';
import { instanceWorkbookView } from './instance-workbook-view';
import { workbookCellInput, workbookCellValue } from './cell-format';
import { createWorkbookInstance } from '@/features/template-workspace/workbook-instance';
import { prepareImportWorkbook } from './import-workbook-preparation';
import type { BusinessField, ExperimentImportConfiguration, FieldModel, TemplateBinding } from '@/features/template-workspace/types';

function shown(type: string, raw: unknown, pattern = 'General') {
  const field: BusinessField = { id: 'f', bindingId: 'f', fieldCode: 'LOCAL.f', name: '验收字段', groupId: 'g', kind: 'SCALAR', valueType: type, required: false, reviewStatus: 'CONFIRMED' };
  const model: FieldModel = { modelVersion: 4, groups: [{ id: 'g', name: '检测', order: 0 }], fields: [field], blocks: [], semanticAnnotations: [] };
  const binding: TemplateBinding = { bindingId: 'f', fieldCode: 'LOCAL.f', dataPath: '/f', role: 'FIELD', locatorType: 'CELL_RANGE', syncDirection: 'TWO_WAY', primaryBinding: true, bindingStatus: 'VALID', locator: { sheetId: 's', address: 'B2', valueRange: 'B2' } };
  return instanceWorkbookView({ styles: { style: { n: { pattern } } }, sheets: { s: { id: 's', name: '表', cellData: { 1: { 1: { v: raw, s: 'style' } } } } } }, createWorkbookInstance(model, [binding]), true).fields[0]!.effectiveValue;
}
describe('workbench field format matrix', () => {
  it.each([false, true])('uses the material identifier when the recipe has no populated separate name column (%s)', (separateNames) => {
    const model: FieldModel = { modelVersion: 4, groups: [{ id: 'formula', name: '配方', order: 0 }], fields: [], blocks: [], semanticAnnotations: [] };
    const mapping: TemplateBinding[] = [{ bindingId: 'comparison', componentId: 'comparison', dataPath: '/samples', role: 'REPEAT_REGION', mappingKind: 'REPEAT_REGION', repeatAxis: 'COLUMN', locatorType: 'TABLE_REGION', syncDirection: 'TWO_WAY', primaryBinding: true, bindingStatus: 'VALID', locator: { sheetId: 's', dataRange: 'D8:D10' } }];
    const execution: ExperimentImportConfiguration = { templateUsage: 'EXPERIMENT_DATA', identities: [], listProjections: [{ listProjectionId: 'materials', domain: 'FORMULA', componentId: 'comparison', parentBindingId: 'comparison', itemAxis: 'ROW', recordAxis: 'COLUMN', labelRange: 'B8:B10', valueRange: 'D8:D10', labelSemantic: 'MATERIAL_CODE', valueSemantic: 'ACTUAL_QTY', ...(separateNames ? { materialNameRange: 'C8:C10' } : {}) }] };
    const snapshot = { sheets: { s: { id: 's', name: '实验', cellData: {
      7: { 1: { v: 'JS-137' }, 2: { v: '树脂' }, 3: { v: 2 } },
      8: { 1: { v: 1173 }, 2: { v: '   ' }, 3: { v: 0.3 } },
      9: { 3: { v: 8 } },
    } } } };
    const result = instanceWorkbookView(snapshot, createWorkbookInstance(model, mapping, execution), true);
    expect(result.fields.map(f => f.fieldName)).toEqual([separateNames ? '树脂' : 'JS-137', '1173', '未填写物料名称']);
  });
  it('prepares snapshot fields without staged copies and keeps other sheets and formulas intact', () => {
    const model: FieldModel = { modelVersion: 4, groups: [{ id: 'g', name: '检测', order: 0 }],
      fields: [{ id: 'f', bindingId: 'f', fieldCode: 'LOCAL.f', name: '比例', groupId: 'g', kind: 'SCALAR', valueType: 'number', required: false, reviewStatus: 'CONFIRMED' }],
      blocks: [], semanticAnnotations: [] };
    const binding: TemplateBinding = { bindingId: 'f', fieldCode: 'LOCAL.f', dataPath: '/f', role: 'FIELD', locatorType: 'CELL_RANGE', syncDirection: 'TWO_WAY', primaryBinding: true, bindingStatus: 'VALID', locator: { sheetId: 's', address: 'B2', valueRange: 'B2' } };
    const instance = createWorkbookInstance(model, [binding]);
    const snapshot = { sheets: {
      s: { id: 's', name: '表', custom: { templateInstance: instance }, cellData: { 1: { 1: { v: 0.09, s: { n: { pattern: '0.00%' } } } } } },
      other: { id: 'other', name: 'Other', cellData: { 0: { 0: { f: '=表!B2' } } } },
    } };
    const result = prepareImportWorkbook(JSON.stringify({ data: { fieldResultsSource: 'SNAPSHOT', fileName: '完整.xlsx', format: 'XLSX', snapshot,
      sheets: [], editable: true, regions: [], records: [], fields: [], fieldDefinitions: [] } }));
    expect(result.fields).toHaveLength(1);
    expect(result.fields[0]?.effectiveValue).toBe(9);
    expect(result.fileName).toBe('完整.xlsx');
    const sheets = result.snapshot.sheets as typeof snapshot.sheets;
    expect(Object.keys(sheets)).toEqual(Object.keys(snapshot.sheets));
    expect(sheets.s.cellData).toEqual(snapshot.sheets.s.cellData);
    expect(sheets.other).toEqual(snapshot.sheets.other);
    expect(result.fieldDefinitions).toHaveLength(1);
  });
  it.each([['number', 0], ['integer', 0], ['boolean', false], ['string', '00123'], ['string', '8 s / 2#杯'], ['string', '轻微发白'], ['string', '>600 s']])('retains %s values including zero, false and mixed text', (type, value) => {
    expect(shown(String(type), value)).toBe(value);
  });
  it('scales actual percentage formats and keeps quoted or escaped percent literals', () => {
    expect(shown('number', 0.09, '0.00%')).toBe(9);
    expect(shown('number', 9, '0.00"%"')).toBe(9);
    expect(shown('number', 9, '0.00\\%')).toBe(9);
  });
  it('round trips entered percentage points without scaling quoted or escaped literals', () => {
    for (const input of [43, '43', '43%', '43％']) {
      const stored = workbookCellInput(input, '0.00%');
      expect(stored).toBe(0.43);
      expect(workbookCellValue(stored, 'number', '0.00%')).toBe(43);
    }
    expect(workbookCellInput(0, '0%')).toBe(0);
    expect(workbookCellInput('43', '0.00"%"')).toBe(43);
    expect(workbookCellInput('43', '0.00\\%')).toBe(43);
    expect(workbookCellInput('43%', '0.00')).toBe('43%');
    expect(workbookCellInput('未测', '0.00%')).toBe('未测');
    expect(workbookCellInput(0.43, '0.00%', true)).toBe(0.43);
  });
  it('preserves date and datetime components without timezone drift', () => {
    const day = (Date.UTC(2026, 9, 26) - Date.UTC(1899, 11, 30)) / 86400000;
    expect(shown('date', day, 'yyyy-mm-dd')).toBe('2026-10-26');
    expect(shown('datetime', day + 0.5, 'yyyy-mm-dd hh:mm:ss')).toBe('2026-10-26 12:00:00');
    expect(shown('time', 0.5, 'hh:mm:ss')).toBe('12:00:00');
  });
  it('keeps elapsed durations beyond twenty-four hours', () => {
    expect(shown('duration', 1.5, '[h]:mm:ss')).toBe('36:00:00');
  });
});
