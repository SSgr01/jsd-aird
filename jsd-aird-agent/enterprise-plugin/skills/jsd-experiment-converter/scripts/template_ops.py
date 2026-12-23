"""Deterministic operations for the supplied JSD templates; no semantic mapping."""
from copy import copy, deepcopy
from decimal import Decimal
from math import fsum
from pathlib import Path
import os
import zipfile
from xml.etree import ElementTree as ET

from openpyxl.worksheet.cell_range import CellRange
from openpyxl.utils import get_column_letter
from openpyxl.utils.cell import coordinate_to_tuple


def norm(value):
    return "".join(str(value or "").split())


def find_label(ws, text, col=None):
    hits = [c for row in ws for c in row if (col is None or c.column == col) and norm(c.value) == norm(text)]
    if len(hits) != 1:
        raise ValueError(f"模板标签不唯一/不存在：{text}: {[c.coordinate for c in hits]}")
    return hits[0]


def layout(ws, kind):
    total_label = "用量合计（g）" if kind == "test" else "质量合计（g）"
    total = find_label(ws, total_label, 2).row
    spans = [r for dv in ws.data_validations.dataValidation if dv.type == "custom"
             for r in dv.ranges.ranges if r.max_row == total-1]
    # The published XLSX exporter omits validation rules. Recognize only the
    # exact current synthesis layout, then restore validation on its recipe.
    if not spans and kind == 'synthesis' and not ws.data_validations.dataValidation:
        landmarks = {'A9': '实验编号', 'A10': '配方', 'B24': '质量合计（g）',
                     'B36': '工艺简介', 'B47': '固含（%）', 'A52': '备注'}
        metadata = {s.title for s in ws.parent if s.sheet_state != 'visible'}
        if (metadata == {'_JSD_LAB_META', '_JSD_EXPORT_META'} and total == 24
            and ws.max_column == 8 and 'A10:A23' in ws.merged_cells
            and all(norm(ws[a].value) == norm(v) for a, v in landmarks.items())
            and all(ws.cell(r, c).value is None for r in range(10, 24) for c in range(2, 9))):
            from openpyxl.worksheet.datavalidation import DataValidation
            rule = DataValidation(type='custom',
                formula1='OR(C10="",C10="/",AND(ISNUMBER(C10),C10>=0))',
                allow_blank=True)
            rule.errorTitle, rule.error = '投料量无效', '请输入非负数值（g）或未投料记号/'
            rule.showErrorMessage = True
            ws.add_data_validation(rule)
            rule.add('C10:H23')
            spans = list(rule.ranges.ranges)
    id_row = find_label(ws, "样品/方案编号" if kind == "test" else "实验编号").row
    recipe_id_row = find_label(ws, "实验编号").row
    rows = {(r.min_row, r.max_row) for r in spans}
    four_column = kind == 'synthesis' and norm(ws.cell(recipe_id_row + 1, 4).value) == '数量'
    if (four_column and len(rows) == 1
            and norm(ws.cell(recipe_id_row + 1, 3).value) == '物料名称'
            and all(r.min_col == r.max_col for r in spans)):
        first, last = next(iter(rows))
        group_columns = sorted(r.min_col for r in spans)
        headers = ['数量','批号','纯度','含水率']
        if (first == recipe_id_row + 2 and group_columns == list(range(4, ws.max_column, 4))
                and len(group_columns) == len(spans) and ws.max_column == group_columns[-1] + 3
                and all([norm(ws.cell(first - 1, c + offset).value) for offset in range(4)] == headers
                        for c in group_columns)):
            return {"first": first, "last": last, "total": total, "first_col": group_columns[0],
                    "last_col": group_columns[-1], "group_columns": group_columns, "stride": 4,
                    "material_col": 3, "id_row": id_row, "recipe_id_row": recipe_id_row}
    if four_column or len(spans) != 1:
        raise ValueError("配方验证区域与合计行不匹配；模板已改变，需要一次适配")
    area = spans[0]
    material_col = 3 if kind == "synthesis" and norm(ws["C10"].value) == "物料名称" else 2
    return {"first": max(area.min_row, 11) if material_col == 3 else area.min_row, "last": area.max_row, "total": total,
            "first_col": area.min_col, "last_col": area.max_col,
            "material_col": material_col,
            "group_columns": list(range(area.min_col, area.max_col + 1)), "stride": 1,
            "id_row": id_row, "recipe_id_row": recipe_id_row}


def pristine_sheet(wb, blank, title):
    # The donor remains blank for the whole job; every output starts from it.
    ws = wb.copy_worksheet(blank)
    ws.title = title
    for attr in ("data_validations", "conditional_formatting", "sheet_properties", "sheet_format",
                 "page_setup", "page_margins", "print_options"):
        setattr(ws, attr, deepcopy(getattr(blank, attr)))
    ws.views = deepcopy(blank.views)
    ws.print_area = str(blank.print_area).split("!", 1)[-1] if blank.print_area else None
    ws.print_title_rows = blank.print_title_rows
    ws.print_title_cols = blank.print_title_cols
    return ws


def shift_view_rows(ws, at, count):
    """Move the scroll origin independently of the frozen row count."""
    for view in ws.views.sheetView:
        pane = view.pane
        if pane is None:
            continue
        if pane.topLeftCell:
            row, column = coordinate_to_tuple(pane.topLeftCell)
            if row >= at:
                pane.topLeftCell = f'{get_column_letter(column)}{row+count}'
        if pane.state in ('frozen', 'frozenSplit') and pane.ySplit and at <= pane.ySplit:
            pane.ySplit += count


def expand_recipe(ws, count, kind):
    info = layout(ws, kind)
    extra = max(0, count - (info["last"] - info["first"] + 1))
    at = info["total"]
    if not extra:
        return info, lambda row: row
    if info['stride'] == 4:
        raise ValueError('四列配方超出已发布模板的物料行数，请分表或选用容量足够的模板')
    if ws.tables or ws._charts or ws._images or len(ws.conditional_formatting):
        raise ValueError("模板含表格/图表/图片/条件格式，需要专门的扩容适配")
    merges = [CellRange(str(r)) for r in ws.merged_cells.ranges]
    for r in list(ws.merged_cells.ranges):
        ws.unmerge_cells(str(r))
    heights = {r: copy(dim) for r, dim in ws.row_dimensions.items()}
    ws.insert_rows(at, extra)
    for r in list(ws.row_dimensions):
        del ws.row_dimensions[r]
    for r, dim in heights.items():
        nr = r+extra if r >= at else r
        dim.index = nr
        ws.row_dimensions[nr] = dim
    for r in range(at, at+extra):
        ws.row_dimensions[r] = copy(ws.row_dimensions[at-1])
        ws.row_dimensions[r].index = r
        for c in range(1, ws.max_column+1):
            ws.cell(r, c)._style = copy(ws.cell(at-1, c)._style)
    for rg in merges:
        if rg.min_row >= at:
            rg.shift(row_shift=extra)
        elif rg.max_row >= at-1:
            # Includes synthesis's A10:A23 recipe block, ending just before total.
            rg.max_row += extra
        ws.merge_cells(str(rg))
    for dv in ws.data_validations.dataValidation:
        updated = []
        for rg in dv.ranges.ranges:
            rg = CellRange(str(rg))
            if rg.min_row >= at:
                rg.shift(row_shift=extra)
            elif rg.max_row >= at-1:
                rg.max_row += extra
            updated.append(str(rg))
        dv.sqref = " ".join(updated)
    # Only the recipe totals are formula-bearing in the supported templates.
    if any(c.data_type == "f" and c.row != at+extra for row in ws for c in row):
        raise ValueError("模板新增了配方合计以外的公式；拒绝猜测行引用")
    shift_view_rows(ws, at, extra)
    info.update(last=info["last"]+extra, total=at+extra)
    return info, lambda row: row+extra if row >= at else row


def effective_column_dimension(ws, column):
    """Resolve grouped dimensions without creating a misleading default entry."""
    from openpyxl.utils import column_index_from_string
    matches=[]
    for key,dim in ws.column_dimensions.items():
        start=dim.min or column_index_from_string(key)
        end=dim.max or start
        if start<=column<=end:matches.append((end-start,dim))
    return min(matches,key=lambda x:x[0])[1] if matches else None


def expand_groups(ws, info, count):
    if info.get('stride', 1) == 4:
        if count > len(info['group_columns']):
            raise ValueError('四列配方超出已发布模板的实验组数，请分表或选用容量足够的模板')
        info['output_last_col'] = ws.max_column
        return
    end = info["first_col"] + count - 1
    old = info["last_col"]
    if end > old:
        prototype=effective_column_dimension(ws,old)
        for c in range(old+1, end+1):
            letter = get_column_letter(c)
            if prototype is not None:
                dimension=copy(prototype)
                dimension.index=letter
                dimension.min=dimension.max=c
                ws.column_dimensions[letter]=dimension
            for r in range(1, ws.max_row+1):
                ws.cell(r, c)._style = copy(ws.cell(r, old)._style)
        merges = [CellRange(str(r)) for r in ws.merged_cells.ranges]
        for rg in merges:
            if rg.max_col == old and rg.min_col < old:
                ws.unmerge_cells(str(rg))
                rg.max_col = end
                ws.merge_cells(str(rg))
        for dv in ws.data_validations.dataValidation:
            updated = []
            for rg in dv.ranges.ranges:
                rg = CellRange(str(rg))
                if rg.max_col == old:
                    rg.max_col = end
                updated.append(str(rg))
            dv.sqref = " ".join(updated)
    info["output_last_col"] = max(end, old)
    info['group_columns'] = list(range(info['first_col'], info['output_last_col'] + 1))
    # Validation follows both the expanded recipe and its independently editable total.
    from openpyxl.worksheet.datavalidation import DataValidation
    ws.data_validations.dataValidation = [dv for dv in ws.data_validations.dataValidation
        if dv.type != 'custom' or not any(r.max_row in (info['last'], info['total']) for r in dv.ranges.ranges)]
    for first, last in [(info['first'], info['last']), (info['total'], info['total'])]:
        a = f"{get_column_letter(info['first_col'])}{first}"
        b = f"{get_column_letter(info['output_last_col'])}{last}"
        rule = DataValidation(type='custom', formula1=f'IFERROR(OR({a}="",{a}="/",AND(ISNUMBER({a}),{a}>=0)),TRUE)',
                              allow_blank=True, showErrorMessage=True, errorStyle='stop',
                              errorTitle='请核对用量', error='用量仅允许非负数字、空白或 /，请直接填写克数')
        ws.add_data_validation(rule)
        rule.add(f'{a}:{b}')
    ws.print_area = f"A1:{get_column_letter(info['output_last_col'])}{ws.max_row}"


def insert_client_test_rows(ws, info, base_map, items):
    """Insert explicitly reviewed client additions after pristine-template labels.

    Limited to rows below the recipe totals and formula-free following content.
    Semantic eligibility belongs to the reviewed plan, never label guessing.
    """
    if not items:
        return base_map, []
    if ws.tables or ws._charts or ws._images or len(ws.conditional_formatting):
        raise ValueError("客户测试项插行不支持含表格/图表/图片/条件格式的模板")
    anchors = []
    for item in items:
        row, col = coordinate_to_tuple(item['after_template'])
        if col != 2 or not item.get('reason') or not item.get('after_label'):
            raise ValueError("客户新增测试项需B列前驱坐标、原标签和明确理由")
        if base_map(row) < info['total'] or ws.cell(base_map(row), 2).value != item['after_label']:
            raise ValueError("客户新增项前驱必须是配方后已核对的模板标签")
        anchors.append(row)
    if len(set(anchors)) != len(anchors):
        raise ValueError("同一前驱追加多项暂需明确适配")
    placements = []
    for offset, (anchor, item) in enumerate(sorted(zip(anchors, items), key=lambda x: x[0])):
        at = base_map(anchor)+offset+1
        if any(c.data_type == 'f' and c.row >= at for row in ws for c in row):
            raise ValueError("客户测试项插行下方有公式，需要专门引用迁移")
        merges = [CellRange(str(r)) for r in ws.merged_cells.ranges]
        for rg in list(ws.merged_cells.ranges):
            ws.unmerge_cells(str(rg))
        heights = {r: copy(dim) for r, dim in ws.row_dimensions.items()}
        ws.insert_rows(at)
        for row in list(ws.row_dimensions):
            del ws.row_dimensions[row]
        for row, dim in heights.items():
            target = row+1 if row >= at else row
            dim.index = target
            ws.row_dimensions[target] = dim
        ws.row_dimensions[at] = copy(ws.row_dimensions[at-1])
        ws.row_dimensions[at].index = at
        for col in range(1, ws.max_column+1):
            ws.cell(at, col)._style = copy(ws.cell(at-1, col)._style)
        for rg in merges:
            if rg.min_row >= at:
                rg.shift(row_shift=1)
            elif rg.max_row >= at:
                rg.max_row += 1
            ws.merge_cells(str(rg))
        for dv in ws.data_validations.dataValidation:
            ranges = []
            for rg in dv.ranges.ranges:
                rg = CellRange(str(rg))
                if rg.min_row >= at:
                    rg.shift(row_shift=1)
                elif rg.max_row >= at:
                    rg.max_row += 1
                ranges.append(str(rg))
            dv.sqref = ' '.join(ranges)
        shift_view_rows(ws, at, 1)
        placements.append(dict(item, target_row=at))
    ws.print_area = f"A1:{get_column_letter(info['output_last_col'])}{ws.max_row}"
    return lambda row: base_map(row)+sum(anchor < row for anchor in anchors), placements


def append_single_group_test(ws, values):
    """Keep one group column of an otherwise untouched test template.

    For test records that have results but no formulation and no parallel
    samples (e.g. a single client sample).  The template spans six group
    columns; only the first one carries data.  Removing columns is not
    supported by openpyxl's merge tracking, so the other group columns are
    kept blank. Printing retains the full template, including merged headers.

    ``values`` maps pristine-template coordinates to values.  Labels live in
    column B and group values in the first group column; header item fields
    (D2/F2/H2) may be written too.  Formula cells are left alone.
    Returns {coordinate: value} actually written.
    """
    info = layout(ws, "test")
    first = info["first_col"]
    remap = {"C138": "B138"}  # merged remarks block anchored at B138
    headers = {"D2", "F2", "H2"}
    last_row, last_col = ws.max_row, ws.max_column
    destinations = set()
    written = {}
    for coord, value in values.items():
        row, col = coordinate_to_tuple(coord)
        coord = f"{get_column_letter(col)}{row}"
        if col not in {2, first} and coord not in headers:
            raise ValueError("单组测试记录只能写入标签列、首组列或指定表头，其他组列不允许写入：" + coord)
        if not 1 <= row <= last_row:
            raise ValueError("目标行超出模板：" + coord)
        coord = remap.get(coord, coord)
        if coord in destinations:
            raise ValueError("重复写目标（含合并单元格）：" + coord)
        destinations.add(coord)
        cell = ws[coord]
        if cell.data_type == "f":
            raise ValueError("拒绝覆盖模板公式：" + coord)
        if cell.value is not None:
            raise ValueError("拒绝覆盖模板标签：" + coord)
        if value is None:
            continue
        cell.value = value
        if isinstance(value, str) and value.startswith("="):
            cell.data_type = "s"
        written[coord] = value
    ws.print_area = f"A1:{get_column_letter(last_col)}{last_row}"
    return written


def allowed_recipe_amount(value):
    from math import isfinite
    return (value is None or isinstance(value, str) and value.strip() in ('', '/')
            or type(value) in (int, float) and isfinite(value) and value >= 0)


def total_formula_and_value(ws, col, first, last):
    cells = [ws.cell(r, col) for r in range(first, last+1)]
    values = [cell.value for cell in cells]
    span = f"{get_column_letter(col)}{first}:{get_column_letter(col)}{last}"
    formula = f'=SUM({span})'
    if any(cell.data_type == 'e' for cell in cells): return formula, None
    nums = [v for v in values if type(v) in (int, float)]
    # Separate Decimal and binary-float computations guard cache construction.
    value = float(sum((Decimal(str(v)) for v in nums), Decimal(0)))
    if abs(value-fsum(nums)) > 1e-8:
        raise ValueError("合计独立重算不一致")
    return formula, value


def cache_totals(path, caches):
    ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    path = Path(path)
    tmp = path.with_suffix(".cache-tmp.xlsx")
    try:
        with zipfile.ZipFile(path) as src, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as dst:
            for item in src.infolist():
                data = src.read(item.filename)
                if item.filename in caches:
                    xml = ET.fromstring(data)
                    for cell in xml.findall(f".//{{{ns}}}c"):
                        coord = cell.get("r")
                        if coord not in caches[item.filename]:
                            continue
                        if cell.find(f"{{{ns}}}f") is None:
                            raise ValueError("拒绝给非公式单元格注入缓存：" + coord)
                        value = caches[item.filename][coord]
                        node = cell.find(f"{{{ns}}}v")
                        if node is None:
                            node = ET.SubElement(cell, f"{{{ns}}}v")
                        node.text = None if value is None else str(value)
                    data = ET.tostring(xml, encoding="utf-8")
                dst.writestr(item, data)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
def fit_written_text(ws, coordinates):
    """Increase row space for written wrapped text without shrinking template type."""
    import math
    import unicodedata
    from copy import copy
    from openpyxl.utils import get_column_letter
    for coord in coordinates:
        cell = ws[coord]
        if not isinstance(cell.value, str) or not cell.value or cell.data_type == 'f':
            continue
        merged = next((a for a in ws.merged_cells.ranges if coord in a), None)
        min_col, max_col = (merged.min_col, merged.max_col) if merged else (cell.column, cell.column)
        min_row, max_row = (merged.min_row, merged.max_row) if merged else (cell.row, cell.row)
        width = sum((effective_column_dimension(ws,c).width if effective_column_dimension(ws,c) is not None else ws.sheet_format.defaultColWidth or 8.43) for c in range(min_col,max_col+1))
        capacity = max(1, width-2)
        lines = sum(max(1, math.ceil(sum(2 if unicodedata.east_asian_width(c) in ('W','F') else 1 for c in line)/capacity)) for line in cell.value.split('\n'))
        size = cell.font.sz or 11
        required = lines*(size*1.4)+5
        existing = sum(ws.row_dimensions[r].height or ws.sheet_format.defaultRowHeight or 15 for r in range(min_row,max_row+1))
        if required > existing:
            height=(ws.row_dimensions[min_row].height or ws.sheet_format.defaultRowHeight or 15)+required-existing
            if height>409:
                raise ValueError(f'原文过长，单行不能完整显示，需专门排版适配：{ws.title}!{coord}')
            ws.row_dimensions[min_row].height=height
        alignment=copy(cell.alignment);alignment.wrap_text=True;cell.alignment=alignment
