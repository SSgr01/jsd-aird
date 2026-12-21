import { describe, expect, it } from 'vitest';
import { copyLabCells, invalidRecipeMutation, isDefaultLabTotalFormula, labAddress, labMassFormula, labValueType } from './lab-template';

describe('unified laboratory workbook', () => {
  it('prefers declared business types and retains legacy numeric and grade parsers', () => {
    for (const valueType of ['string', 'integer', 'date', 'duration', 'number', 'grade']) {
      expect(labValueType({ valueType, resultKind: 'MIXED' })).toBe(valueType);
    }
    expect(labValueType({ resultKind: 'TEXT' })).toBe('string');
    expect(labValueType({ resultKind: 'MIXED' })).toBe('number');
    expect(labValueType({ resultKind: 'HARDNESS' })).toBe('grade');
    expect(labValueType({ resultKind: 'ADHESION' })).toBe('grade');
  });
  it('copies relative formula coordinates without changing absolute coordinates or quoted descriptions', () => {
    const source = {
      f: '=IF(A1="A1",SUM($B$52:$B$59,H52:H59),$C1+D$2)',
      custom: { lab: { fieldCode: 'formula.total' } },
    };
    const copied = copyLabCells([[source, { v: '旧样品', s: 'style-1' }]], 1, 2);
    expect(copied[0]![0]!.f).toBe('=IF(C2="A1",SUM($B$52:$B$59,J53:J60),$C2+F$2)');
    expect(copied[0]![1]).toEqual({ v: null, t: null, s: 'style-1' });
    expect(source.f).toContain('H52:H59');
  });
  it('generates an ordinary SUM over the actual material range', () => {
    expect(labMassFormula(8, 51, 60)).toBe('=SUM(I52:I61)');
    expect(labAddress(0, 26)).toBe('AA1');
  });
  it('only extends the generated full-range SUM after material rows expand', () => {
    const changes=[{before:'C57:H64',after:'C57:H65',axis:'ROW' as const}];
    expect(isDefaultLabTotalFormula('=SUM(C57:C64)',2,changes)).toBe(true);
    expect(isDefaultLabTotalFormula('=SUM(C57:C65)',2,changes)).toBe(true);
    expect(isDefaultLabTotalFormula('=SUM(C57:C61)',2,changes)).toBe(false);
    expect(isDefaultLabTotalFormula('=SUM(C57:C64)+C66',2,changes)).toBe(false);
  });
  it('rejects text and negative recipe values, including pastes, without restricting other observations', () => {
    const snapshot = {sheets:{s:{custom:{labTemplate:{firstSampleColumn:2, initialLastSampleColumn:7, formulaStartRow:56}},cellData:{
      56:{2:{custom:{lab:{role:'MATERIAL_QTY'}}}},64:{2:{custom:{lab:{fieldCode:'formula.total'}}}},
    }}}};
    const edit = (row:number, value:unknown) => invalidRecipeMutation(snapshot,{subUnitId:'s',cellValue:{[row]:{2:{v:value}}}});
    for (const value of ['10g', '10', '适量', -1, true]) expect(edit(56,value)).toContain('C57');
    for (const value of [0, 2.5, '/', '', null]) expect(edit(56,value)).toBeUndefined();
    expect(edit(64,'少许')).toContain('C65');
    expect(edit(66,'少许')).toBeUndefined();
    expect(invalidRecipeMutation(snapshot,{subUnitId:'s',cellValue:{64:{2:{f:'=SUM(C57:C58)'}}}})).toBeUndefined();
    expect(invalidRecipeMutation(snapshot,{subUnitId:'s',cellValue:{56:{2:{v:1},3:{v:'10g'}}}})).toContain('D57');
  });
});
