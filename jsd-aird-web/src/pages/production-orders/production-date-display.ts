type DateItem = {
  fieldCode?: string;
  sourceLocator?: { sheetId?: string; anchorAddress?: string };
};

export function withUnambiguousManufactureDate(
  snapshot: Record<string, unknown>,
  recognitionResult?: { items?: DateItem[] },
): Record<string, unknown> {
  const dates = recognitionResult?.items?.filter((item) =>
    item.fieldCode === 'PRODUCTION.MANUFACTURE_DATE') ?? [];
  if (!dates.length) return snapshot;

  const next = structuredClone(snapshot);
  const sheets = next.sheets as Record<string, {
    cellData?: Record<string, Record<string, { s?: string; v?: unknown }>>;
  }> | undefined;
  const styles = next.styles as Record<string, Record<string, unknown>> | undefined;
  if (!sheets || !styles) return snapshot;

  for (const item of dates) {
    const { sheetId, anchorAddress } = item.sourceLocator ?? {};
    const match = /^([A-Z]+)([1-9]\d*)$/.exec(anchorAddress ?? '');
    if (!sheetId || !match) continue;
    const column = [...(match[1] ?? '')].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
    const row = Number(match[2]) - 1;
    const cell = sheets[sheetId]?.cellData?.[String(row)]?.[String(column)];
    if (!cell || typeof cell.v !== 'number' || !cell.s || !styles[cell.s]) continue;
    const styleId = `${cell.s}-production-date`;
    styles[styleId] = { ...styles[cell.s], n: { pattern: 'yyyy-mm-dd' } };
    cell.s = styleId;
  }
  return next;
}
