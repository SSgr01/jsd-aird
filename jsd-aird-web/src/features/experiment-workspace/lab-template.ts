import type { ExperimentListProjection, TemplateBinding } from '@/features/template-workspace/types';
import { parseRange } from '@/features/template-workspace/structure-migration';

export interface LabField {
  fieldCode: string;
  label: string;
  groupId: string;
  scope: 'EXPERIMENT' | 'SAMPLE';
  domain: string;
  semantic: string;
  resultKind: string;
  valueType?: string;
  unit: string;
  valueSource?: string;
  local?: boolean;
  confirmed?: boolean;
  trainingEligible?: boolean;
}
export function labValueType(field: Pick<LabField, 'valueType' | 'resultKind'>) {
  if (field.valueType) return field.valueType;
  if (['HARDNESS', 'ADHESION'].includes(field.resultKind)) return 'grade';
  return ['NUMBER', 'MIXED'].includes(field.resultKind) ? 'number' : 'string';
}
export interface LabDefinition {
  version: number;
  templateCode: string;
  kind: string;
  firstSampleColumn: number;
  lastSampleColumn?: number;
  initialLastSampleColumn: number;
  formulaStartRow?: number;
  formulaMaterialColumn?: number;
  formulaMaterialCodeColumn?: number;
  sampleColumnStride?: number;
  materialQuantityOffset?: number;
  fields: Record<string, LabField>;
  regions: Array<{ id: string; label: string; startRow: number; endRow: number }>;
}
export type Cell = {
  v?: unknown;
  f?: string;
  custom?: {
    lab?: { role?: string; fieldCode?: string; lineId?: string; groupId?: string };
    [key: string]: unknown;
  };
  [key: string]: unknown;
};
export type LabSheet = {
  id: string;
  name: string;
  custom?: { labTemplate?: LabDefinition; [key: string]: unknown };
  cellData?: Record<string, Record<string, Cell>>;
  columnData?: Record<
    string,
    { custom?: { lab?: { sampleKey?: string }; [key: string]: unknown }; [key: string]: unknown }
  >;
  mergeData?: Array<{ startRow: number; endRow: number; startColumn: number; endColumn: number }>;
  [key: string]: unknown;
};
export function labSheet(snapshot?: Record<string, unknown>): LabSheet | undefined {
  return Object.values((snapshot?.sheets ?? {}) as Record<string, LabSheet>).find((sheet) => {
    const version = sheet.custom?.labTemplate?.version;
    return version === 1 || version === 2;
  });
}
export function labDefinition(snapshot?: Record<string, unknown>): LabDefinition | undefined {
  return labSheet(snapshot)?.custom?.labTemplate;
}
export function labAddress(row: number, column: number): string {
  let letters = '';
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26))
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return `${letters}${row + 1}`;
}
export function labFieldPosition(
  sheet: LabSheet,
  code: string,
): { row: number; column: number } | undefined {
  for (const [row, cells] of Object.entries(sheet.cellData ?? {}))
    for (const [column, cell] of Object.entries(cells)) {
      if (cell.custom?.lab?.fieldCode === code) return { row: Number(row), column: Number(column) };
    }
  return undefined;
}
export function labLastColumn(sheet: LabSheet): number {
  return Math.max(
    sheet.custom?.labTemplate?.initialLastSampleColumn ?? 7,
    ...Object.entries(sheet.columnData ?? {})
      .filter(([, col]) => col.custom?.lab?.sampleKey)
      .map(([col]) => Number(col)),
  );
}

export function labRecipeColumns(definition: LabDefinition) {
  const stride = definition.sampleColumnStride ?? 1;
  const quantity = stride === 4 ? definition.materialQuantityOffset ?? 1 : 0;
  if (stride === 4) return { quantity, batch: 1 - quantity, purity: 2, water: 3 };
  return stride === 2 ? { quantity, batch: 1 } : { quantity };
}

export function withLabRecipeRanges(snapshot: Record<string, unknown>, projection: ExperimentListProjection) {
  if (projection.listProjectionId !== 'formula-materials') return projection;
  const sheet = labSheet(snapshot);
  const definition = sheet?.custom?.labTemplate;
  const range = parseRange(projection.valueRange);
  if (!sheet || !definition || !range) return projection;
  const stride = definition.sampleColumnStride ?? 1;
  const material = definition.formulaMaterialColumn ?? 1;
  const materialCode = definition.formulaMaterialCodeColumn ?? material;
  const materialNameRange = projection.materialNameRange ?? (material !== materialCode
    ? `${labAddress(range.startRow - 1, material)}:${labAddress(range.endRow - 1, material)}` : undefined);
  if (stride === 1 || projection.materialColumnRanges?.quantity?.length
      && projection.materialColumnRanges.batch?.length
      && (stride !== 4 || projection.materialColumnRanges.purity?.length && projection.materialColumnRanges.water?.length)) {
    return materialNameRange === projection.materialNameRange ? projection : { ...projection, materialNameRange };
  }
  const materialColumnRanges: NonNullable<ExperimentListProjection['materialColumnRanges']> = {};
  for (const [key, offset] of Object.entries(labRecipeColumns(definition))) {
    const columns = [];
    for (let column = definition.firstSampleColumn; column <= labLastColumn(sheet); column += stride)
      columns.push(`${labAddress(range.startRow - 1, column + offset)}:${labAddress(range.endRow - 1, column + offset)}`);
    materialColumnRanges[key as keyof typeof materialColumnRanges] = columns;
  }
  return { ...projection, materialNameRange, materialColumnRanges };
}

/** Keep the authored cell styles while correcting the legacy recipe formats. */
export function withLabRecipeStyles(snapshot: Record<string, unknown>) {
  const sheets = snapshot.sheets as Record<string, LabSheet> | undefined;
  const styles = snapshot.styles as Record<string, Record<string, unknown>> | undefined;
  let updated = sheets;
  for (const [id, sheet] of Object.entries(sheets ?? {})) {
    const def = sheet.custom?.labTemplate;
    const total = labFieldPosition(sheet, 'formula.total')?.row;
    if (!def || def.formulaStartRow === undefined || total === undefined) continue;
    const offsets = labRecipeColumns(def);
    const stride = def.sampleColumnStride ?? 1;
    const resolve = (cell?: Cell) => (typeof cell?.s === 'string' ? styles?.[cell.s] : cell?.s) as
      { n?: { pattern?: string }; bd?: Record<string, unknown> } | undefined;
    const cells = { ...sheet.cellData };
    for (let row = def.formulaStartRow; row <= total; row++) {
      const line = cells[row];
      if (!line) continue;
      const next = { ...line };
      for (let first = def.firstSampleColumn; first <= labLastColumn(sheet); first += stride) {
        const quantity = line[first + (row === total ? 0 : offsets.quantity)];
        const border = resolve(quantity)?.bd;
        for (const [kind, offset] of row === total ? [['quantity', 0] as const] : Object.entries(offsets)) {
          const column = first + offset;
          const current = line[column];
          if (!current) continue;
          const style = resolve(current);
          const pattern = style?.n?.pattern;
          const numeric = /^0\.#+$/.test(pattern ?? '');
          const nextPattern = kind === 'batch' ? '@'
            : kind === 'quantity' && numeric ? 'General'
            : numeric && (current.v == null || current.v === '') ? '0.00%' : pattern;
          const restoreBorder = (kind === 'purity' || kind === 'water') && !Object.keys(style?.bd ?? {}).length && border;
          const textBatch = kind === 'batch' && !current.f && current.v != null && current.v !== '';
          if (nextPattern === pattern && !restoreBorder && !textBatch) continue;
          next[column] = { ...current, s: { ...style,
            ...(nextPattern ? { n: { ...style?.n, pattern: nextPattern } } : {}),
            ...(restoreBorder ? { bd: border } : {}),
          }, ...(textBatch ? { v: String(current.v), t: 1 } : {}) };
        }
      }
      cells[row] = next;
    }
    updated = { ...updated, [id]: { ...sheet, cellData: cells } };
  }
  return updated === sheets ? snapshot : { ...snapshot, sheets: updated };
}
export function labBindings(snapshot?: Record<string, unknown>): TemplateBinding[] {
  const sheet = labSheet(snapshot),
    def = sheet?.custom?.labTemplate;
  if (!sheet || !def) return [];
  const bindings: TemplateBinding[] = [];
  for (const [row, cells] of Object.entries(sheet.cellData ?? {}))
    for (const [column, cell] of Object.entries(cells)) {
      const meta = cell.custom?.lab;
      if (meta?.role !== 'VALUE' || !meta.fieldCode) continue;
      const field = def.fields[meta.fieldCode];
      if (!field) continue;
      const address = labAddress(Number(row), Number(column));
      bindings.push({
        bindingId: `${meta.fieldCode}:${column}`,
        fieldCode: meta.fieldCode,
        dataPath: `/fields/${meta.fieldCode}${field.scope === 'SAMPLE' ? `/${Number(column) - def.firstSampleColumn}` : ''}`,
        role: 'FIELD',
        mappingKind: 'SCALAR',
        locatorType: 'CELL_RANGE',
        locator: {
          sheetId: sheet.id,
          sheetName: sheet.name,
          address,
          valueRange: address,
          valueSource: field.valueSource,
        },
        // Native range protection also blocks inserting material rows before the total.
        // The server always rebuilds calculated fields from the full recipe on save.
        syncDirection: 'TWO_WAY',
        primaryBinding: true,
        bindingStatus: 'VALID',
      });
    }
  return bindings;
}

export function labMassFormula(column: number, firstRow: number, lastRow: number): string {
  if (firstRow > lastRow) return '=SUM(0)';
  return `=SUM(${labAddress(firstRow, column)}:${labAddress(lastRow, column)})`;
}

export function isDefaultLabTotalFormula(formula: string, column: number, changes: Array<{before:string;after:string;axis:'ROW'|'COLUMN'}>) {
  return changes.some(change => change.axis === 'ROW' && [change.before, change.after].some(address => {
    const range = parseRange(address);
    return !!range && column + 1 >= range.startColumn && column + 1 <= range.endColumn
      && formula.toUpperCase() === labMassFormula(column, range.startRow - 1, range.endRow - 1);
  }));
}

export function invalidRecipeMutation(snapshot: Record<string, unknown>, params?: object): string | undefined {
  const input = params as { subUnitId?: string; cellValue?: Record<string, Record<string, Cell | null>> } | undefined;
  if (!input?.subUnitId || !input.cellValue) return;
  const sheet = (snapshot.sheets as Record<string, LabSheet> | undefined)?.[input.subUnitId];
  const definition = sheet?.custom?.labTemplate;
  if (!sheet || !definition) return;
  const total = labFieldPosition(sheet, 'formula.total');
  const identity = labFieldPosition(sheet, 'sample.experimentNo');
  const firstSample = definition.firstSampleColumn;
  const stride = definition.sampleColumnStride ?? 1;
  const quantityOffset = stride === 4 && definition.materialQuantityOffset !== 0 ? 1 : 0;
  let start = identity ? identity.row + 1 : definition.formulaStartRow;
  if (start !== undefined && (definition.formulaMaterialColumn ?? 1) > 1
      && sheet.cellData?.[start]?.[definition.formulaMaterialColumn!]?.v === '物料名称') start++;
  for (const [row, cells] of Object.entries(input.cellValue)) for (const [column, next] of Object.entries(cells ?? {})) {
    if (!next || typeof next !== 'object' || !('v' in next || 'p' in next || 'f' in next)) continue;
    const previous = sheet.cellData?.[row]?.[column];
    const meta = previous?.custom?.lab;
    const offset = total !== undefined && +row === total.row ? 0 : quantityOffset;
    const sampleColumn = +column - offset;
    const recipe = meta?.role === 'MATERIAL_QTY' || meta?.fieldCode === 'formula.total'
      || (start !== undefined && total !== undefined && +row >= start && +row <= total.row
        && sampleColumn >= firstSample && sampleColumn <= labLastColumn(sheet)
        && (sampleColumn - firstSample) % stride === 0);
    if (!recipe || next.f) continue;
    const document = next.p as { body?: { dataStream?: string } } | undefined;
    const value = next.v ?? document?.body?.dataStream?.trim();
    if (value === null || value === undefined || value === '' || typeof value === 'string' && ['','/'].includes(value.trim())) continue;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) continue;
    return `${labAddress(+row,+column)}：用量仅允许非负数字、空白或 /，请直接填写克数`;
  }
}

export { copyWorkbookCells as copyLabCells } from '@/features/template-workspace/workbook-instance';
