import shutil
import tempfile
import unittest
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.worksheet.datavalidation import DataValidation
from exact_template import prepare
from template_ops import layout
from workflow import digest, read_json, semantic_handoff, write_json


class ExactTemplateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / '标准模板').mkdir()
        self.source = self.root / '原始实验/测试实验/fixture.xlsx'
        self.source.parent.mkdir(parents=True)
        template = Path(__file__).parent.parent / 'templates/test.xlsx'
        shutil.copyfile(template, self.root / '标准模板/test.xlsx')
        shutil.copyfile(template, self.source)
        workbook=load_workbook(template)
        info=layout(workbook.active,'test')
        workbook.close()
        self.first, self.total, self.identity=info['first'],info['total'],info['recipe_id_row']
        self.edit({'B1': 'synthetic title', 'C7': 'sample-a', 'D7': 'sample-b',
            f'C{self.identity}': 'experiment-a', f'D{self.identity}': 'experiment-b', f'B{self.first}': 'material',
            f'C{self.first}': 2, f'D{self.first}': 3, f'C{self.total}': 2, f'D{self.total}': 3, 'C104': '80–82°', 'D104': '90–92°'})

    def tearDown(self):
        self.tmp.cleanup()

    def edit(self, cells):
        workbook = load_workbook(self.source)
        for coord, value in cells.items():
            workbook.worksheets[0][coord] = value
        workbook.save(self.source)
        workbook.close()

    def test_exact_layout_uses_executor_and_keeps_values_pending_review(self):
        result = prepare(self.root)
        self.assertTrue(result['eligible'])
        self.assertEqual(result['result']['stage'], 'validated')
        self.assertEqual(result['human_review'], 'pending')
        workbook = load_workbook(self.root / result['result']['output'], data_only=True)
        self.assertEqual(workbook.worksheets[0]['C104'].value, '80–82°')
        self.assertEqual(workbook.worksheets[0][f'C{self.total}'].value, 2)
        workbook.close()
        self.assertTrue(prepare(self.root)['result']['cache_hit'])

    def test_changed_label_or_unlabelled_data_falls_back_without_output(self):
        for change in ({'B104': 'different metric'}, {'C250': 99}):
            with self.subTest(change=change):
                original = self.source.read_bytes()
                self.edit(change)
                self.assertFalse(prepare(self.root)['eligible'])
                self.assertFalse((self.root / '转换结果').exists())
                self.source.write_bytes(original)

    def test_customer_subset_formula_survives_without_source_cache(self):
        self.edit({f'B{self.first+1}':'excluded',f'C{self.first+1}':8,
                   f'C{self.total}':f'=SUM(C{self.first})'})
        result=prepare(self.root)
        self.assertTrue(result['eligible'])
        self.assertEqual(result['result']['stage'],'validated')
        with_formula=load_workbook(self.root/result['result']['output'])
        with_values=load_workbook(self.root/result['result']['output'],data_only=True)
        try:
            self.assertEqual(with_formula.active[f'C{self.total}'].value,f'=SUM(C{self.first})')
            self.assertEqual(with_values.active[f'C{self.total}'].value,2)
        finally:with_formula.close();with_values.close()

    def test_semantic_fallback_exposes_reusable_inputs_and_fingerprint_bound_plans(self):
        self.edit({'B104': 'different metric'})
        first = semantic_handoff(self.root, prepare(self.root))['semantic']
        preview = read_json(self.root / first['source_preview'])
        self.assertEqual(preview['sheets'][0]['cells']['B104']['value'], 'different metric')
        labels = read_json(self.root / first['target_labels'])['labels']
        self.assertIn('B104', labels)
        self.assertNotEqual(labels['B104'], 'different metric')
        cache = self.root / '.dsh/cache/jsd-experiment-converter'
        plan = {key: first[key] for key in ('source', 'kind', 'source_sha256', 'template_sha256')}
        write_json(cache / 'plans/current.json', plan)
        write_json(cache / 'plans/stale.json', {**plan, 'source_sha256': 'stale'})
        second = semantic_handoff(self.root, prepare(self.root))['semantic']
        self.assertEqual(second['source_preview'], first['source_preview'])
        self.assertEqual(second['source_sha256'], digest(self.source))
        self.assertEqual(second['existing_plans'], ['.dsh/cache/jsd-experiment-converter/plans/current.json'])
        self.assertEqual(read_json(cache / 'semantic-handoff.json')['semantic'], second)

    def test_legacy_synthesis_uses_each_quantity_column_and_pinned_template(self):
        self.source.unlink()
        source = self.root / '原始实验/合成实验/fixture.xlsx'
        source.parent.mkdir()
        template = self.root / '标准模板/synthesis.xlsx'
        original, donor = Workbook(), Workbook()
        old, new = original.active, donor.active
        donor.properties.identifier = 'published-synthesis-version'
        old['A9'], old['C10'] = '实验编号', '物料名称'
        new['A8'], new['C9'] = '实验编号', '物料名称'
        for old_row, new_row, label in ((1,1,'实验题目'),(2,2,'实验人'),(3,3,'关联项目'),
                                        (5,4,'实验背景'),(6,5,'实验目的'),(7,6,'实验方案')):
            old.cell(old_row, 1, label)
            new.cell(new_row, 1, label)
        old['A13'], new['A12'] = '设计参数', '设计参数'
        old['B13'], new['B12'] = '质量合计（g）', '质量合计（g）'
        old['C11'], old['B11'], new['B10'] = 'material', '001', 1
        old['B14'], new['B13'] = '催化剂含量（PPM）', '催化剂含量（PPM）'
        old['A15'], old['B15'], new['A14'] = '小结', 'original note', '小结'
        for i, col in enumerate((4, 8, 12, 16, 20, 24)):
            old.cell(9, 4+i, f'experiment-{i}')
            old.cell(11, 4+i, 10+i)
            old.cell(13, 4+i, 10+i)
            old.cell(14, 4+i, 484.7)
            new.cell(13, col).number_format = '0.00%'
            for offset, header in enumerate(('数量','批号','纯度','含水率')):
                new.cell(9, col+offset, header)
            for row in (8,12,13):
                new.merge_cells(start_row=row, start_column=col, end_row=row, end_column=col+3)
            rule = DataValidation(type='custom', formula1='TRUE')
            new.add_data_validation(rule)
            rule.add(f'{new.cell(10,col).coordinate}:{new.cell(11,col).coordinate}')
        for name in ('_JSD_LAB_META', '_JSD_EXPORT_META'):
            tab = original.create_sheet(name)
            tab.sheet_state = 'veryHidden'
            tab['A1'] = 'system metadata'
        original.save(source)
        donor.save(template)
        original.close()
        donor.close()
        result = prepare(self.root)
        self.assertTrue(result['eligible'])
        self.assertEqual(result['result']['template_sha256'], digest(template))
        output = load_workbook(self.root / result['result']['output'])
        try:
            sheet = output.active
            self.assertEqual([sheet.cell(8,c).value for c in (4,8,12,16,20,24)],
                             [f'experiment-{i}' for i in range(6)])
            self.assertEqual([sheet.cell(10,c).value for c in (4,8,12,16,20,24)], list(range(10,16)))
            self.assertIsNone(sheet['E10'].value)
            self.assertEqual(sheet['B10'].value, '001')
            self.assertEqual(sheet['D13'].number_format, 'General')
            self.assertEqual(sheet['B14'].value, 'original note')
            self.assertEqual(output.properties.identifier, 'published-synthesis-version')
            self.assertEqual(len(sheet.merged_cells.ranges), 18)
            sheet.data_validations.dataValidation = sheet.data_validations.dataValidation[:1]
            with self.assertRaisesRegex(ValueError, '配方验证区域'):
                layout(sheet, 'synthesis')
        finally:
            output.close()

    def test_customer_total_does_not_need_to_match_all_materials(self):
        self.edit({f'C{self.total}':999})
        result=prepare(self.root)
        self.assertEqual(result['result']['stage'],'validated')
        workbook=load_workbook(self.root/result['result']['output'],data_only=True)
        try:self.assertEqual(workbook.active[f'C{self.total}'].value,999)
        finally:workbook.close()

    def test_invalid_text_is_preserved_for_review(self):
        self.edit({f'C{self.first}':'10g'})
        result=prepare(self.root)
        self.assertEqual(result['result']['stage'],'review_required')
        workbook=load_workbook(self.root/result['result']['output'])
        try:self.assertEqual(workbook.active[f'C{self.first}'].value,'10g')
        finally:workbook.close()


if __name__ == '__main__':
    unittest.main()
