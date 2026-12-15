import type { TemplateBinding } from '@/features/template-workspace/types';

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

export function labMassFormula(column: number, firstRow: number, lastRow: number, materialColumn = 1): string {
  if (firstRow > lastRow) return '=""';
  const values = `${labAddress(firstRow, column)}:${labAddress(lastRow, column)}`;
  const materialLetter = labAddress(0, materialColumn).slice(0, -1);
  // Scalar terms work in both the online sheet and Excel. Any invalid row blanks the total.
  const terms: string[] = [];
  for (let row = firstRow; row <= lastRow; row++) {
    const quantity = labAddress(row, column);
    const label = `$${materialLetter}$${row + 1}`;
    const trimmed = `TRIM(${quantity})`;
    const grams = `--IF(RIGHT(LOWER(${trimmed}),1)="g",LEFT(${trimmed},LEN(${trimmed})-1),${trimmed})`;
    terms.push(`IF(${trimmed}="/",0,IF(${label}="",IF(${trimmed}="",0,NA()),IF(OR(${trimmed}="",ISNUMBER(SEARCH("%",${quantity})),ISNUMBER(SEARCH("/",${quantity}))),NA(),IF(${grams}<0,NA(),${grams}))))`);
  }
  return `=IF(COUNTA(${values})=0,"",IFERROR(SUM(${terms.join(',')}),""))`;
}

/** Rebuild generated totals after range changes and upgrade the older generated formulas. */
export function compatibleLabTotalFormula(formula: string, column: number, sheet?: Pick<LabSheet, 'cellData'>): string {
  const range = /^=IF\(COUNTA\([A-Z]+(\d+):[A-Z]+(\d+)\)=0,/.exec(formula);
  const generated = formula.includes('IFERROR(--SUBSTITUTE(')
    || formula.includes('MIN(IFERROR(IF(') || formula.includes('IFERROR(SUM(IF(TRIM(');
  if (!range || !generated || !formula.includes('LOWER(TRIM(')) return formula;
  const letters = /\$([A-Z]+)\$\d+/.exec(formula)?.[1] ?? 'B';
  const materialColumn = [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  const firstRow = Number(range[1]) - 1;
  const hasHeader = materialColumn === 2 && sheet?.cellData?.[firstRow]?.[materialColumn]?.v === '物料名称';
  return labMassFormula(column, firstRow + (hasHeader ? 1 : 0), Number(range[2]) - 1, materialColumn);
}

export function compatibleLabTotals(snapshot: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(snapshot);
  for (const sheet of Object.values((next.sheets ?? {}) as Record<string, LabSheet>)) {
    if (!sheet.custom?.labTemplate) continue;
    for (const cells of Object.values(sheet.cellData ?? {})) for (const [column, cell] of Object.entries(cells)) {
      if (cell.custom?.lab?.fieldCode !== 'formula.total' || !cell.f) continue;
      cell.f = compatibleLabTotalFormula(cell.f, Number(column), sheet);
    }
  }
  return next;
}

export { copyWorkbookCells as copyLabCells } from '@/features/template-workspace/workbook-instance';
