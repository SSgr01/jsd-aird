import { describe, expect, it } from 'vitest';
import { withUnambiguousManufactureDate } from './production-date-display';

describe('production manufacture date display', () => {
  it('changes only the recognized date cell format', () => {
    const snapshot = {
      sheets: { 'sheet-1': { cellData: { '4': { '8': { v: 46206, s: 'style-17' }, '9': { s: 'style-17' } } } } },
      styles: { 'style-17': { n: { pattern: 'm/d/yy' }, fs: 12 } },
    };
    const result = withUnambiguousManufactureDate(snapshot, {
      items: [{ fieldCode: 'PRODUCTION.MANUFACTURE_DATE', sourceLocator: { sheetId: 'sheet-1', anchorAddress: 'I5' } }],
    });

    expect((result.styles as Record<string, { n: { pattern: string } }>)['style-17-production-date']?.n.pattern)
      .toBe('yyyy-mm-dd');
    expect((result.sheets as typeof snapshot.sheets)['sheet-1'].cellData['4']['8'].s)
      .toBe('style-17-production-date');
    expect(snapshot.styles['style-17'].n.pattern).toBe('m/d/yy');
    expect(snapshot.sheets['sheet-1'].cellData['4']['9'].s).toBe('style-17');
  });
});
