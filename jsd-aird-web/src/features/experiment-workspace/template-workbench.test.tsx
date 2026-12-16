import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ExperimentTemplateDataPanel } from '@/pages/experiments/ExperimentTemplateDataPanel';
import { projectionFieldViews } from '@/features/template-workspace/list-projection';
import { labWorkbookInstance } from './lab-structure-adapter';
import { labSheet, type LabDefinition } from './lab-template';
import { experimentTemplateWorkbook } from './template-workbench';

const definition: LabDefinition = {
  version: 1,
  templateCode: 'EXP_TEST_UNIFIED',
  kind: 'TEST',
  firstSampleColumn: 2,
  initialLastSampleColumn: 7,
  regions: [{ id: 'film', label: '涂层性能', startRow: 0, endRow: 5 }],
  fields: {
    'sample.number': {
      fieldCode: 'sample.number',
      label: '样品编号',
      scope: 'SAMPLE',
      groupId: 'film',
      domain: 'BASIC',
      semantic: 'SOURCE_IDENTITY',
      resultKind: 'TEXT',
      unit: '',
    },
    adhesion: {
      fieldCode: 'adhesion',
      label: '附着力',
      scope: 'SAMPLE',
      groupId: 'film',
      domain: 'TEST',
      semantic: 'VALUE',
      resultKind: 'ADHESION',
      unit: '',
    },
  },
};
function snapshot(count = 8) {
  return {
    sheets: {
      sheet: {
        id: 'sheet',
        name: '测试实验',
        custom: { labTemplate: definition },
        columnData: Object.fromEntries(
          Array.from({ length: count }, (_, index) => [
            index + 2,
            { custom: { lab: { sampleKey: `group-${index}` } } },
          ]),
        ),
        cellData: {
          2: {
            1: { custom: { lab: { role: 'LABEL', fieldCode: 'sample.number' } } },
            ...Object.fromEntries(
              Array.from({ length: count }, (_, index) => [index + 2, { v: `T00${index + 1}` }]),
            ),
          },
          3: {
            1: { custom: { lab: { role: 'LABEL', fieldCode: 'adhesion' } } },
            2: { v: 0 },
            3: { v: '5B' },
          },
          4: {
            1: { v: 'MAT-001', custom: { lab: { role: 'MATERIAL_CODE', lineId: 'feed-1' } } },
            2: { v: '90g' },
          },
        },
      },
    },
  };
}
describe('existing data workbench contract for experiment templates', () => {
  it('shows V2 QUV values at their workbook coordinates', () => {
    const source = snapshot(1);
    const sheet = labSheet(source)!;
    const code = 'quv.10.deltaE';
    sheet.custom!.labTemplate = {
      ...definition,
      version: 2,
      fields: {
        ...definition.fields,
        [code]: { ...definition.fields.adhesion!, fieldCode: code, label: 'QUV10次后：ΔE' },
      },
    };
    sheet.cellData!['96'] = {
      '1': { custom: { lab: { role: 'LABEL', fieldCode: code } } },
      '2': { v: 1.8 },
    };
    expect(experimentTemplateWorkbook(source, true).fields).toContainEqual(expect.objectContaining({
      fieldCode: code, fieldName: 'QUV10次后：ΔE', address: 'C97', effectiveValue: 1.8,
    }));
  });

  it('locates the synthesis material number, name and amount in distinct columns', () => {
    const source = snapshot(1);
    const sheet = labSheet(source)!;
    sheet.custom!.labTemplate = {
      ...definition,
      version: 2,
      templateCode: 'EXP_SYNTHESIS_UNIFIED',
      kind: 'SYNTHESIS',
      firstSampleColumn: 3,
      initialLastSampleColumn: 8,
      formulaStartRow: 10,
      formulaMaterialColumn: 2,
      formulaMaterialCodeColumn: 1,
    };
    sheet.columnData = {};
    sheet.cellData = {
      '8': { '1': { custom: { lab: { role: 'LABEL', fieldCode: 'sample.experimentNo' } } } },
      '23': { '1': { custom: { lab: { role: 'LABEL', fieldCode: 'formula.total' } } } },
    };
    const instance = labWorkbookInstance(source)!;
    const fields = projectionFieldViews(instance.execution!.listProjections, instance.model, instance.mapping);
    expect(fields.map(({ field, binding }) => [field.name, binding.locator.valueRange])).toEqual([
      ['物料编号', 'B11:B23'], ['物料名称', 'C11:C23'], ['用量', 'D11:I23'],
    ]);
    expect(fields[1]?.field).toMatchObject({ fieldCode: 'FORMULA.MATERIAL_NAME', valueType: 'string' });
  });

  it('uses the displayed labels for A and B column fields in old synthesis snapshots', () => {
    const source = snapshot(1);
    const sheet = labSheet(source)!;
    const entries = [
      { code: 'plan.content', label: '实验内容', row: 7, labelColumn: 0, address: 'A8' },
      { code: 'sample.experimentNo', label: '实验编号', row: 8, labelColumn: 0, address: 'A9' },
      { code: 'formula.total', label: '质量合计（g）', row: 23, labelColumn: 1, address: 'B24' },
      { code: 'best.choice', label: '最优方案', row: 51, labelColumn: 0, address: 'A52' },
    ];
    sheet.custom!.labTemplate = {
      ...definition,
      version: 2,
      templateCode: 'EXP_SYNTHESIS_UNIFIED',
      kind: 'SYNTHESIS',
      firstSampleColumn: 3,
      initialLastSampleColumn: 8,
      fields: Object.fromEntries(entries.map(({ code, label }) => [
        code, { ...definition.fields.adhesion!, fieldCode: code, label },
      ])),
    };
    sheet.cellData = Object.fromEntries(entries.map(({ code, label, row, labelColumn }) => [
      row, {
        '1': { custom: { lab: { role: 'LABEL', fieldCode: code } } },
        [labelColumn]: {
          ...(labelColumn === 1 ? { custom: { lab: { role: 'LABEL', fieldCode: code } } } : {}),
          p: { body: { dataStream: label + '\r\n' } },
        },
      },
    ]));
    sheet.mergeData = [{ startRow: 8, endRow: 8, startColumn: 0, endColumn: 2 }];

    const bindings = labWorkbookInstance(source)!.mapping;
    for (const { code, row, address } of entries) {
      expect(bindings.find((binding) => binding.fieldCode === code)?.locator).toMatchObject({
        labelRange: address,
        valueRange: `D${row + 1}:I${row + 1}`,
      });
    }
  });

  it('keeps confirmation blocked for unmatched instance issues', () => {
    render(
      <ExperimentTemplateDataPanel
        embedded
        workbook={experimentTemplateWorkbook(snapshot(), true)}
        values={{}}
        editable
        confirmed={false}
        confirmationBlocked
        busy={false}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onFocus={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '完成数据核对' })).toBeDisabled();
  });
  it('exposes eight records, one indicator definition, original g input and valid zero grades', () => {
    const workbook = experimentTemplateWorkbook(snapshot(), true);
    expect(workbook.records).toHaveLength(8);
    expect(
      workbook.fieldDefinitions?.filter((field) => field.fieldCode === 'adhesion'),
    ).toHaveLength(1);
    expect(workbook.fields.find((field) => field.address === 'C4')).toMatchObject({
      effectiveValue: 0,
      valueStatus: 'VALID',
    });
    expect(workbook.fields.find((field) => field.address === 'C5')).toMatchObject({
      effectiveValue: '90g',
      unit: undefined,
    });
  });
  it('keeps compact result groups at their actual count', () => {
    const workbook = experimentTemplateWorkbook(snapshot(1), false);
    expect(workbook.records).toHaveLength(1);
    expect(workbook.fields.every((field) => !field.editable)).toBe(true);
  });
  it('uses spreadsheet dates and percentage formats in the shared field display', () => {
    const source: Record<string, unknown> = snapshot(1),
      sheet = labSheet(source)!;
    sheet.custom!.labTemplate = {
      ...definition,
      fields: {
        ...definition.fields,
        'basic.date': {
          ...definition.fields.adhesion!,
          fieldCode: 'basic.date',
          label: '日期',
          scope: 'EXPERIMENT',
        },
        solids: { ...definition.fields.adhesion!, fieldCode: 'solids', label: '固含', unit: '%' },
      },
    };
    sheet.cellData!['1'] = { 3: { v: 46319, custom: { lab: { fieldCode: 'basic.date' } } } };
    sheet.cellData!['5'] = {
      1: { custom: { lab: { fieldCode: 'solids' } } },
      2: { v: 0.6, s: 'percent' },
    };
    source.styles = { percent: { n: { pattern: '0.0%' } } };
    const workbook = experimentTemplateWorkbook(source, true);
    expect(workbook.fields.find((field) => field.fieldCode === 'basic.date')?.effectiveValue).toBe(
      '2026-10-24',
    );
    expect(workbook.fields.find((field) => field.fieldCode === 'solids')).toMatchObject({
      effectiveValue: 60,
      unit: '%',
    });
  });
  it('uses the shared data and structure browsers and writes only the selected comparison cell', async () => {
    const write = vi.fn().mockResolvedValue(undefined),
      focus = vi.fn();
    const { container } = render(
      <ExperimentTemplateDataPanel
        embedded
        workbook={experimentTemplateWorkbook(snapshot(), true)}
        values={{}}
        editable
        confirmed={false}
        busy={false}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onFocus={vi.fn()}
        onWriteValue={write}
        onSelectField={focus}
        selectedCell={{ sheetId: 'sheet', sheetName: '测试实验', address: 'D4' }}
      />,
    );
    expect(container.querySelector('.data-field-data-browser')).toBeInTheDocument();
    const field = await screen.findByRole('button', { name: /附着力.*5B/ });
    fireEvent.click(field);
    const input = screen.getByRole('textbox', { name: '修正附着力' });
    fireEvent.change(input, {
      target: { value: '4B' },
    });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ address: 'D4', recordId: 'group-1' }),
        '4B',
      ),
    );
    expect(focus).toHaveBeenCalledWith(expect.objectContaining({ address: 'D4' }));
    fireEvent.click(screen.getByRole('tab', { name: '字段结构' }));
    expect(container.querySelector('.data-field-structure-browser')).toBeInTheDocument();
    expect(screen.getAllByText('附着力')).toHaveLength(1);
    expect(screen.queryByText('实验项目与对照组')).not.toBeInTheDocument();
  });
});
