import shutil
import tempfile
import unittest
from pathlib import Path

from openpyxl import load_workbook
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
