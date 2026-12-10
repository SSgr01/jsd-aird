export function applyWorkbookClears<T extends Record<string, unknown>>(
  snapshot: T,
  cleared: ReadonlySet<string>,
): T {
  if (!cleared.size) return snapshot;
  const next = structuredClone(snapshot);
  const sheets = next.sheets as Record<string, { cellData?: Record<string, Record<string, Record<string, unknown>>> }> | undefined;
  for (const key of cleared) {
    const separator = key.indexOf('|');
    if (separator < 0) continue;
    const sheetId = key.slice(0, separator);
    const match = /^([A-Z]+)([1-9]\d*)$/.exec(key.slice(separator + 1).toUpperCase());
    if (!match?.[1] || !match[2]) continue;
    const row = String(Number(match[2]) - 1);
    const column = String([...match[1]].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1);
    const cell = sheets?.[sheetId]?.cellData?.[row]?.[column];
    if (!cell) continue;
    delete cell.v;
    delete cell.f;
    delete cell.p;
  }
  return next;
}
