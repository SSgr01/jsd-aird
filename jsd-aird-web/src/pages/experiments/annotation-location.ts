import type { ExperimentAnnotationAnchor } from '@/services/experiments/experiment-api';

export function resolveAnnotationLocation(anchor: ExperimentAnnotationAnchor, snapshot: Record<string, unknown>) {
  if (anchor.type === 'SHEET') {
    const sheets = snapshot.sheets as Record<string, unknown> | undefined;
    return sheets?.[anchor.sheetId] ? anchor : undefined;
  }
  const body = snapshot.body as { dataStream?: string } | undefined;
  const stream = body?.dataStream ?? '';
  if (stream.slice(anchor.start, anchor.end) === anchor.quote) return anchor;
  const found = stream.indexOf(anchor.quote);
  if (found < 0 || stream.indexOf(anchor.quote, found + 1) >= 0) return undefined;
  return { ...anchor, start: found, end: found + anchor.quote.length };
}
