import { describe, expect, it } from 'vitest';
import { resolveAnnotationLocation } from './annotation-location';

describe('experiment annotation location', () => {
  it('keeps a sheet annotation only while its sheet exists', () => {
    const anchor = { type: 'SHEET' as const, sheetId: 's1', sheetName: '实验', address: 'B2:C3' };
    expect(resolveAnnotationLocation(anchor, { sheets: { s1: {} } })).toEqual(anchor);
    expect(resolveAnnotationLocation(anchor, { sheets: { s2: {} } })).toBeUndefined();
  });

  it('relocates unique document text and rejects ambiguous or missing text', () => {
    const anchor = { type: 'DOC' as const, start: 0, end: 4, quote: '粘度偏高' };
    expect(resolveAnnotationLocation(anchor, { body: { dataStream: '前言粘度偏高结论' } }))
      .toEqual({ ...anchor, start: 2, end: 6 });
    expect(resolveAnnotationLocation(anchor, { body: { dataStream: '粘度偏高，粘度偏高' } }))
      .toEqual(anchor);
    expect(resolveAnnotationLocation(anchor, { body: { dataStream: '已修改' } })).toBeUndefined();
    expect(resolveAnnotationLocation(anchor, { body: { dataStream: '前言粘度偏高，粘度偏高' } })).toBeUndefined();
  });
});
