import { generateUUID } from '@/utils/uuid';
import {
  createWorkbookInstance,
  readWorkbookInstance,
  type WorkbookTemplateInstance,
} from '@/features/template-workspace/workbook-instance';
import type {
  BusinessField,
  FieldModel,
  TemplateBinding,
  ExperimentImportConfiguration,
  ExperimentDomain,
} from '@/features/template-workspace/types';
import { labSheet, labFieldPosition, labAddress, labLastColumn, labValueType, withLabRecipeRanges, type LabSheet } from './lab-template';

function sampleLabelAddress(sheet: LabSheet, row: number, firstSampleColumn: number, label: string) {
  const expected = label.trim();
  const match = Object.entries(sheet.cellData?.[row] ?? {}).find(([column, cell]) => {
    if (Number(column) >= firstSampleColumn || !expected) return false;
    const richText = cell.p as { body?: { dataStream?: string } } | undefined;
    const text = cell.v ?? richText?.body?.dataStream;
    return typeof text === 'string' && text.trim() === expected;
  });
  const column = match ? Number(match[0]) : 1;
  const merge = sheet.mergeData?.find((range) =>
    range.startRow <= row && row <= range.endRow
    && range.startColumn <= column && column <= range.endColumn,
  );
  return merge ? labAddress(merge.startRow, merge.startColumn) : labAddress(row, column);
}

/** Compatibility boundary for the previously published packages; editor knows only generic geometry. */
export function labWorkbookInstance(
  snapshot: Record<string, unknown>,
  saved = readWorkbookInstance(snapshot),
): WorkbookTemplateInstance | undefined {
  const sheet = labSheet(snapshot),
    def = sheet?.custom?.labTemplate;
  if (!sheet || !def) return saved;
  const material = def.formulaMaterialColumn ?? 1;
  const materialCode = def.formulaMaterialCodeColumn ?? material;
  if (saved) {
    const execution = saved.execution;
    if (!execution) return saved;
    const listProjections = execution.listProjections.map(projection => withLabRecipeRanges(snapshot, projection));
    return { ...saved, execution: { ...execution, listProjections } };
  }
  const last = labLastColumn(sheet),
    fields: BusinessField[] = [],
    mapping: TemplateBinding[] = [];
  const experimentIdentity = labFieldPosition(sheet, 'sample.experimentNo');
  const firstIdentity = experimentIdentity ?? labFieldPosition(sheet, 'sample.number');
  const total = labFieldPosition(sheet, 'formula.total');
  const lastRow = Math.max(...Object.keys(sheet.cellData ?? {}).map(Number));
  if (!firstIdentity) return undefined;
  const first = def.firstSampleColumn;
  const stride = def.sampleColumnStride ?? 1;
  const recordEnd = last + stride - 1;
  const firstDataRow = (def.regions.find(region => region.id === 'basic')?.endRow ?? 5) + 1;
  const formulaStart = def.formulaStartRow ?? firstIdentity.row + 1;
  const parent: TemplateBinding = {
    bindingId: 'comparison',
    componentId: 'comparison',
    fieldCode: 'comparison',
    dataPath: '/sourceGroups',
    role: 'REPEAT_REGION',
    mappingKind: 'REPEAT_REGION',
    repeatAxis: 'COLUMN',
    recordHeight: 1,
    recordWidth: stride,
    recordStride: stride,
    locatorType: 'TABLE_REGION',
    locator: {
      sheetId: sheet.id,
      sheetName: sheet.name,
      range: `${labAddress(firstDataRow, 1)}:${labAddress(lastRow, recordEnd)}`,
      dataRange: `${labAddress(firstDataRow, first)}:${labAddress(lastRow, recordEnd)}`,
      structureType: 'COLUMN_TABLE',
      componentId: 'comparison',
    },
    syncDirection: 'TWO_WAY',
    primaryBinding: true,
    bindingStatus: 'VALID',
  };
  mapping.push(parent);
  fields.push({
    id: 'comparison',
    bindingId: 'comparison',
    groupId: 'comparison',
    name: '实验对照组',
    displayRole: 'REGION',
    fieldType: 'REGION',
    kind: 'COLUMN_TABLE',
    mappingKind: 'REPEAT_REGION',
    repeatAxis: 'COLUMN',
    recordWidth: stride,
    recordHeight: 1,
    recordStride: stride,
    dataPath: '/sourceGroups',
    valueType: 'array',
    required: false,
    reviewStatus: 'CONFIRMED',
    locator: parent.locator,
  });
  for (const field of Object.values(def.fields)) {
    const at = labFieldPosition(sheet, field.fieldCode);
    if (!at) continue;
    const sample = field.scope === 'SAMPLE';
    const range = sample
      ? `${labAddress(at.row, first)}:${labAddress(at.row, last)}`
      : labAddress(at.row, at.column);
    const locator = {
      sheetId: sheet.id,
      sheetName: sheet.name,
      componentId: sample ? 'comparison' : 'common',
      address: range,
      valueRange: range,
      labelRange: sample
        ? sampleLabelAddress(sheet, at.row, first, field.label)
        : labAddress(at.row, Math.max(0, at.column - 1)),
      valueMode: sample ? 'ARRAY_ROW' : 'SCALAR',
      valueSource: field.valueSource,
      unit: field.unit,
      resultKind: field.resultKind,
    };
    const binding: TemplateBinding = {
      bindingId: field.fieldCode,
      componentId: sample ? 'comparison' : 'common',
      parentBindingId: sample ? 'comparison' : undefined,
      fieldCode: field.fieldCode,
      dataPath: `/fields/${field.fieldCode}`,
      role: 'FIELD',
      mappingKind: sample ? 'REPEAT_FIELD' : 'SCALAR',
      repeatAxis: sample ? 'COLUMN' : undefined,
      locatorType: 'CELL_RANGE',
      locator,
      syncDirection: 'TWO_WAY',
      primaryBinding: true,
      bindingStatus: 'VALID',
      experimentField: { domain: field.domain as ExperimentDomain, field: field.semantic },
    };
    mapping.push(binding);
    fields.push({
      id: field.fieldCode,
      bindingId: binding.bindingId,
      fieldCode: field.fieldCode,
      dataPath: binding.dataPath,
      groupId: field.groupId,
      name: field.label,
      parentFieldId: sample ? 'comparison' : undefined,
      kind: 'SCALAR',
      mappingKind: binding.mappingKind,
      repeatAxis: binding.repeatAxis,
      valueType: labValueType(field),
      unit: field.unit,
      required: false,
      reviewStatus: field.local && !field.confirmed ? 'NEEDS_CONFIRMATION' : 'CONFIRMED',
      valueSource: field.valueSource as BusinessField['valueSource'],
      locator,
      experimentField: binding.experimentField,
      fieldOrigin: field.local ? 'INSTANCE_LOCAL' : 'TEMPLATE_LOCAL',
    });
  }
  const model: FieldModel = {
    modelVersion: 4,
    groups: [
      { id: 'comparison', name: '实验对照组', order: -1 },
      ...def.regions.map((r, n) => ({ id: r.id, name: r.label, order: n })),
    ],
    fields,
    blocks: [],
    semanticAnnotations: [],
    ...(stride === 4 && formulaStart > 0 && sheet.cellData?.[formulaStart - 1]?.[material]?.v === '物料名称'
      ? { staticRegions: [{ sheetId: sheet.id, sheetName: sheet.name, address: `${labAddress(formulaStart - 1, first)}:${labAddress(formulaStart - 1, recordEnd)}`, regionType: 'STATIC_REFERENCE' as const, displayName: '配方物料表头' }] }
      : {}),
  };
  const execution: ExperimentImportConfiguration = {
    templateUsage: 'EXPERIMENT_DATA',
    recordMode: 'SINGLE_FILE',
    identities: [
      {
        identityType: experimentIdentity ? 'EXPERIMENT_NO' : 'SAMPLE_NO',
        sourceKind: 'BINDING',
        componentId: 'comparison',
        bindingId: experimentIdentity ? 'sample.experimentNo' : 'sample.number',
      },
    ],
    listProjections: total ? [
      {
        listProjectionId: 'formula-materials',
        displayName: '实验配方',
        unit: 'g',
        domain: 'FORMULA',
        componentId: 'comparison',
        parentBindingId: 'comparison',
        recordAxis: 'COLUMN',
        itemAxis: 'ROW',
        labelRange: `${labAddress(formulaStart, materialCode)}:${labAddress(total.row - 1, materialCode)}`,
        ...(materialCode !== material
          ? { materialNameRange: `${labAddress(formulaStart, material)}:${labAddress(total.row - 1, material)}` }
          : {}),
        valueRange: `${labAddress(formulaStart, first)}:${labAddress(total.row - 1, recordEnd)}`,
        totalRange: `${labAddress(total.row, first)}:${labAddress(total.row, last)}`,
        labelSemantic: 'MATERIAL_CODE',
        ...(def.formulaMaterialCodeColumn !== undefined ? { labelField: { name: '物料编号' } } : {}),
        valueSemantic: 'ACTUAL_QTY',
      },
    ] : [],
  };
  execution.listProjections = execution.listProjections.map(projection => withLabRecipeRanges(snapshot, projection));
  const instance = createWorkbookInstance(model, mapping, execution);
  for (const record of instance.records)
    record.id =
      sheet.columnData?.[String(record.index - 1)]?.custom?.lab?.sampleKey ?? generateUUID();
  for (const item of instance.items)
    item.id =
      sheet.cellData?.[String(item.index - 1)]?.[String(material)]?.custom?.lab?.lineId ?? generateUUID();
  return instance;
}
