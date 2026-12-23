"""Strict identity-layout fast path; unfamiliar layouts remain semantic tasks."""
import re

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from openpyxl.cell.cell import MergedCell

from workflow import digest, state_dir, relposix, write_json
from template_ops import layout, norm


def legacy_synthesis_plan(source, template, original, blank, root):
    """Map the older system-exported single-column groups to the published four-column form."""
    metadata = {'_JSD_LAB_META', '_JSD_EXPORT_META'}
    if (len(original.worksheets) != 3 or set(original.sheetnames[1:]) != metadata
            or any(original[name].sheet_state != 'veryHidden' for name in metadata)
            or not blank.properties.identifier):
        return None
    src, target = original.worksheets[0], blank.worksheets[0]
    if (src['A9'].value != '实验编号' or src['C10'].value != '物料名称'
            or target['D9'].value != '数量' or src._images or src._charts):
        return None
    info = layout(target, 'synthesis')
    if info['stride'] != 4 or src.max_column != 3 + len(info['group_columns']):
        return None
    original_cols = list(range(4, src.max_column + 1))
    groups = [src.cell(9, col).coordinate for col in original_cols]
    if (any(not isinstance(src[c].value, str) or not src[c].value.strip() for c in groups)
            or len({src[c].value.strip() for c in groups}) != len(groups)):
        return None
    total_rows = [row for row in range(11, src.max_row + 1) if norm(src.cell(row, 2).value) == '质量合计（g）']
    if len(total_rows) != 1:
        return None
    total = total_rows[0]
    rows = [row for row in range(11, total) if src.cell(row, 3).value is not None]
    if (not rows or rows != list(range(11, 11 + len(rows)))
            or len(rows) > info['last'] - info['first'] + 1):
        return None

    def labels(ws, first):
        section = ''
        for row in range(first, ws.max_row + 1):
            heading = norm(ws.cell(row, 1).value)
            if heading:
                section = heading
            name = norm(ws.cell(row, 2).value)
            yield (section, name), row

    target_rows = {}
    for key, row in labels(target, info['total']):
        if key[1]:
            target_rows[key] = row if key not in target_rows else None
    extra = iter(row for key, row in labels(target, info['total'])
                 if key == ('设计参数', '') and target.cell(row, 1).value is None)
    extra_labels = {'极性萃取溶剂占比（%）', '非极性萃取溶剂占比（%）'}
    recipe = {'names': [f'C{row}' for row in rows], 'codes': [f'B{row}' for row in rows],
              'amounts': [[src.cell(row, col).coordinate for col in original_cols] for row in rows],
              'totals': [src.cell(total, col).coordinate for col in original_cols],
              'preserve_repeated_lines': True}
    writes = []
    used = set(groups + recipe['names'] + recipe['codes'] + recipe['totals'])
    used.update(ref for line in recipe['amounts'] for ref in line)

    def write(cell, dest, **options):
        if cell.value is not None:
            writes.append({'src': cell.coordinate, 'dst': dest, **options})
            used.add(cell.coordinate)

    for a, b in ((1,1),(2,2),(3,3),(5,4),(6,5),(7,6)):
        if norm(src.cell(a, 1).value) != norm(target.cell(b, 1).value):
            return None
        write(src.cell(a, 2), f'B{b}')
    for ref in ('E2', 'G2', 'I2'):
        write(src[ref], ref)
    for old, new in zip(original_cols, info['group_columns']):
        write(src.cell(8, old), target.cell(7, new).coordinate)
    for key, row in labels(src, total):
        if row == total:
            continue
        section, name = key
        cells = [src.cell(row, col) for col in original_cols]
        if norm(src.cell(row, 1).value) in ('最优方案', '备注', '小结'):
            match = next((c.row for c in target['A'] if norm(c.value) == section), None)
            if match is None:
                return None
            write(src.cell(row, 2), f'B{match}')
            for cell, col in zip(cells, info['group_columns']):
                write(cell, target.cell(match, col).coordinate)
            continue
        if not any(cell.value is not None for cell in cells):
            continue
        destination = target_rows.get(key)
        extra_row = section == '设计参数' and name in extra_labels
        if extra_row:
            destination = next(extra, None)
            if destination is not None:
                write(src.cell(row, 2), f'B{destination}')
        if destination is None:
            return None
        for cell, col in zip(cells, info['group_columns']):
            if cell.value is None:
                continue
            out = target.cell(destination, col)
            options = {}
            if extra_row:
                if type(cell.value) not in (int, float):
                    return None
                options['number_format'] = '0.00%'
                if '%' not in cell.number_format:
                    options['transform'] = 'percent_points_to_fraction'
            elif cell.number_format in ('0.00%', '0.000%'):
                options['number_format'] = cell.number_format
            elif type(cell.value) in (int, float) and '%' in out.number_format and '%' not in name:
                options['number_format'] = 'General'
            if cell.data_type == 'f':
                if not re.fullmatch(r'=[A-Z0-9 .+*/()-]+', cell.value):
                    return None
                options['preserve_formula'] = True
            write(cell, out.coordinate, **options)

    destinations = [item['dst'] for item in writes]
    if (len(set(destinations)) != len(destinations)
            or any(isinstance(target[dest], MergedCell) for dest in destinations)):
        return None
    formula_sources = {item['src'] for item in writes}
    formula_sources.update(ref for line in recipe['amounts'] for ref in line)
    for item in writes:
        if item.get('preserve_formula'):
            formula = src[item['src']].value
            if set(re.findall(r'[A-Z]+[1-9][0-9]*', formula)) - formula_sources:
                return None

    structural = []
    for row in src.iter_rows():
        for cell in row:
            if cell.value is None or cell.coordinate in used:
                continue
            if (cell.column > 2 and cell.coordinate not in ('D2', 'F2', 'H2', 'C10')) or not isinstance(cell.value, str):
                return None
            if cell.column == 2 and not (cell.row == 10 or cell.row >= total):
                return None
            structural.append({'src': cell.coordinate, 'reason': '旧版系统合成表标签'})
    return {'version': 1, 'source': relposix(source, root), 'kind': 'synthesis',
            'strategy': 'legacy-synthesis-four-columns', 'source_sha256': digest(source),
            'template_sha256': digest(template), 'sheets': [{'source_sheet': src.title, 'groups': groups,
                'recipe': recipe, 'writes': writes, 'structural': structural, 'unplaced': []}],
            'skipped': [{'source_sheet': name, 'reason': '原件的系统隐藏元数据'} for name in original.sheetnames[1:]]}


def prepare(root):
    candidates = [(kind, path) for kind, category in [('test', '测试实验'), ('synthesis', '合成实验')]
                  for path in (root / '原始实验' / category).glob('*.xlsx')]
    if len(candidates) != 1:
        return {'eligible': False, 'reason': '精确模板模式仅接受当前任务的一份 XLSX'}
    kind, source = candidates[0]
    template = root / '标准模板' / (kind + '.xlsx')
    original, blank = load_workbook(source), load_workbook(template)
    try:
        legacy = legacy_synthesis_plan(source, template, original, blank, root) if kind == 'synthesis' else None
        if legacy is not None:
            plan_path = state_dir(root) / 'plans' / ('legacy-four-columns-' + legacy['source_sha256'][:16] + '.json')
            write_json(plan_path, legacy)
            from execute_plan import execute
            return {'eligible': True, 'strategy': legacy['strategy'], 'plan': relposix(plan_path, root),
                    'result': execute(root, plan_path), 'human_review': 'pending'}
        if len(original.worksheets) != 1 or len(blank.worksheets) != 1:
            return {'eligible': False, 'reason': '多工作表或隐藏元数据需要独立核对'}
        src, target = original.worksheets[0], blank.worksheets[0]
        if kind == 'synthesis' and (target['C10'].value != '物料名称' or not blank.properties.identifier):
            return {'eligible': False, 'reason': '通用合成模板需单独核对'}
        if (src.max_row, src.max_column) != (target.max_row, target.max_column):
            return {'eligible': False, 'reason': '源表尺寸与模板不一致'}
        if src._images or src._charts:
            return {'eligible': False, 'reason': '源表含图片或图表，需要独立核对'}
        if set(map(str, src.merged_cells)) != set(map(str, target.merged_cells)):
            return {'eligible': False, 'reason': '合并区域不一致'}
        protected = {c.coordinate for row in target for c in row
                     if c.value is not None and c.data_type != 'f'}
        if any(src[coord].value != target[coord].value for coord in protected):
            return {'eligible': False, 'reason': '模板标签位置或内容不一致'}
        populated = {c.coordinate for row in src for c in row if c.value is not None}
        if kind == 'synthesis':
            # Unused printed row numbers do not represent ingredients.
            protected.update(f'B{r}' for r in range(11,17) if src.cell(r,2).value == r-10
                             and all(src.cell(r,c).value is None for c in range(3,src.max_column+1)))
        if any(src[coord].number_format != target[coord].number_format for coord in populated - protected):
            return {'eligible': False, 'reason': '源值格式与模板不一致，不能自动解释单位'}
        info = layout(target, kind)
        columns = [col for col in range(info['first_col'], info['last_col'] + 1)
                   if src.cell(info['recipe_id_row'], col).value is not None]
        if not columns or columns != list(range(info['first_col'], max(columns) + 1)):
            return {'eligible': False, 'reason': '实验编号缺失或分组列不连续'}
        if any(c.value is not None and target[c.coordinate].data_type != 'f' and c.column > max(columns) and c.column >= info['first_col']
               and c.row >= min(info['id_row'], info['recipe_id_row']) for row in src for c in row):
            return {'eligible': False, 'reason': '编号组外还有数据，不能自动分组'}
        material = info['material_col']
        rows = [row for row in range(info['first'], info['last'] + 1) if src.cell(row, material).value is not None]
        if material == 3 and rows != list(range(info['first'], info['first']+len(rows))):
            return {'eligible': False, 'reason': '物料行不连续，需核对物料编号'}
        if any(src.cell(row, col).value is not None for row in range(info['first'], info['last'] + 1)
               if row not in rows for col in columns):
            return {'eligible': False, 'reason': '存在无物料名称的投料数据'}
        def coords(row):
            return [f'{get_column_letter(col)}{row}' for col in columns]
        groups, samples = coords(info['recipe_id_row']), coords(info['id_row'])
        if any(src[coord].value is None for coord in samples):
            return {'eligible': False, 'reason': '样品编号缺失，不能自动补写'}
        names = [src.cell(row, material).coordinate for row in rows]
        amounts = [coords(row) for row in rows]
        totals = coords(info['total'])
        consumed = protected | set(groups + samples + names + totals) | {coord for line in amounts for coord in line}
        blank_anchors = {target.cell(area.min_row, area.min_col).coordinate for area in target.merged_cells
                         if target.cell(area.min_row, area.min_col).value is None}
        if any(not (coord in blank_anchors or material == 3 and src[coord].column == 2 and src[coord].row in rows
                    or material == 3 and src[coord].column in columns and target.cell(src[coord].row,1).value in ('实验内容','最优方案')
                    or src[coord].column >= 3 and target.cell(src[coord].row, 2).value is not None
                    or src[coord].row < info['id_row'] and src[coord].column > 1
                    and target.cell(src[coord].row, src[coord].column - 1).value is not None)
               for coord in populated - consumed if target[coord].data_type != 'f'):
            return {'eligible': False, 'reason': '标准输入区外存在数据，需独立映射'}
        # Unused group total formulas belong to the blank form, not observations.
        inherited_formulas = {c.coordinate for row in target for c in row if c.data_type == 'f'
                              and c.column not in columns and src[c.coordinate].value == c.value}
        inherited_formulas |= {src.cell(info['total'], col).coordinate for col in range(info['first_col'], info['last_col'] + 1)
            if col not in columns and src.cell(info['total'], col).value ==
            f'=IF(COUNTA({get_column_letter(col)}{info["first"]}:{get_column_letter(col)}{info["last"]})=0,"",SUM({get_column_letter(col)}{info["first"]}:{get_column_letter(col)}{info["last"]}))'}
        consumed |= inherited_formulas
        writes = [{'src': coord, 'dst': coord} for coord in sorted(populated - consumed)]
        plan = {'version': 1, 'strategy': 'exact-template-layout-v1', 'source': relposix(source, root),
                'kind': kind, 'source_sha256': digest(source), 'template_sha256': digest(template),
                'sheets': [{'source_sheet': src.title, 'groups': groups, 'sample_groups': samples,
                    'recipe': {'names': names, 'amounts': amounts, 'totals': totals, 'preserve_repeated_lines': True},
                    'writes': writes, 'structural': [{'src': coord, 'reason': '与空模板同坐标标签完全一致'}
                        for coord in sorted(protected)] + [{'src': coord, 'reason': '未使用分组的空表合计公式，执行器核对空组证据'}
                        for coord in sorted(inherited_formulas)], 'unplaced': []}], 'skipped': []}
        plan_path = state_dir(root) / 'plans' / ('exact-' + plan['source_sha256'][:16] + '.json')
        write_json(plan_path, plan)
    finally:
        original.close()
        blank.close()
    # Reuse the existing fingerprint, source coverage, arithmetic, style and
    # export validation. Matching a layout never grants human approval.
    from execute_plan import execute
    return {'eligible': True, 'strategy': plan['strategy'], 'plan': relposix(plan_path, root),
            'result': execute(root, plan_path), 'human_review': 'pending'}
