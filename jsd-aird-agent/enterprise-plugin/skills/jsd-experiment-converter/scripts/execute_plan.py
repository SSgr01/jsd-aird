"""Execute a reviewed cell mapping, verify it, and save a restart checkpoint.

Coordinates in writes refer to the pristine template; row expansion is automatic.
All populated source cells must be mapped, explicitly structural, or unplaced.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
import time
from pathlib import Path

from workflow import (digest, read_json, write_json, source_path, state_dir, workspace, record_failure,
                      clear_failure, extract_docx, relposix, is_within)

VERSION = 1


def same(a, b):
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return math.isclose(a, b, rel_tol=1e-10, abs_tol=1e-9)
    return a == b


def relocate_total_formula(formula, references):
    """Relocate only explicit SUM ranges with a complete source-to-target mapping."""
    from openpyxl.utils.cell import range_boundaries, get_column_letter
    matched = re.fullmatch(r'=SUM\(([^()]*)\)', formula, re.I)
    if not matched: return None
    arguments = []
    for argument in matched.group(1).split(','):
        address = argument.strip().replace('$', '').upper()
        if not re.fullmatch(r'[A-Z]+[1-9]\d*(?::[A-Z]+[1-9]\d*)?', address): return None
        c1, r1, c2, r2 = range_boundaries(address)
        if c1 != c2 or r2 - r1 + 1 > len(references): return None
        mapped = [references.get(f'{get_column_letter(c1)}{row}') for row in range(r1, r2 + 1)]
        if any(value is None for value in mapped): return None
        from openpyxl.utils.cell import coordinate_to_tuple
        points = [coordinate_to_tuple(value) for value in mapped]
        contiguous = all(col == points[0][1] and row == points[0][0] + i for i, (row, col) in enumerate(points))
        arguments.extend([mapped[0]+':'+mapped[-1]] if len(mapped)>1 and contiguous else mapped)
    return '=SUM('+','.join(arguments)+')'


def evaluate_sum_total(ws, formula):
    """Calculate only the SUM expressions whose target references are known."""
    from openpyxl.utils.cell import range_boundaries
    from decimal import Decimal
    matched = re.fullmatch(r'=SUM\(([^()]*)\)', formula, re.I)
    if not matched: return None
    values = []
    for argument in matched.group(1).split(','):
        ref = argument.strip().replace('$','').upper()
        if not re.fullmatch(r'[A-Z]+[1-9]\d*(?::[A-Z]+[1-9]\d*)?',ref): return None
        c1,r1,c2,r2 = range_boundaries(ref)
        if (r2-r1+1)*(c2-c1+1)>10000:return None
        for row in ws.iter_rows(min_row=r1,max_row=r2,min_col=c1,max_col=c2):
            for cell in row:
                if cell.data_type in ('f','e'):return None
                if type(cell.value) in (int,float):values.append(Decimal(str(cell.value)))
    return float(sum(values,Decimal(0)))


def check_inline_lists(ws):
    for dv in ws.data_validations.dataValidation:
        if dv.type != "list":
            continue
        text = str(dv.formula1 or "")
        if len(text) < 2 or not (text.startswith('"') and text.endswith('"')):
            raise ValueError("下拉来源不是内联列表，需要适配校验：" + str(dv.sqref))
        allowed = text[1:-1].replace('""', '"').split(",")
        for area in dv.ranges.ranges:
            for row in range(area.min_row, area.max_row+1):
                for col in range(area.min_col, area.max_col+1):
                    cell = ws.cell(row, col)
                    if cell.value not in (None, "") and str(cell.value) not in allowed:
                        raise ValueError(f"下拉值不在模板选项中：{ws.title}!{cell.coordinate}={cell.value!r}；允许 {allowed}")


def convert_value(value, transform):
    if not transform:
        return value
    if isinstance(transform, dict):
        if not isinstance(value, str):
            raise ValueError("正则提取需要源文本")
        matches = list(re.finditer(transform["pattern"], value))
        if len(matches) != 1:
            raise ValueError("源文本提取不唯一/未命中：" + transform["pattern"])
        result = matches[0].group(transform.get("group", 1))
        if "value_map" in transform:
            result = transform["value_map"][result]
        return float(result) if transform.get("numeric") else result
    if transform == "remove_remark_prefix":
        return re.sub(r"^备注[：:]\s*", "", value) if isinstance(value, str) else value
    if transform == "percent_to_points":
        if not isinstance(value, (int, float)):
            raise ValueError("percent_to_points 只接受源数值")
        return value * 100
    if transform == 'percent_points_to_fraction':
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError('百分数点转比例只接受有限源数值')
        return value / 100
    if transform == 'percent_to_text':
        from decimal import Decimal
        if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value):
            raise ValueError('百分比文本转换只接受有限源数值')
        text=format(Decimal(str(value))*100,'f')
        if '.' in text:text=text.rstrip('0').rstrip('.')
        return text+'%'
    if transform == "numeric_text":
        if value is None or value == "/":
            return value
        if isinstance(value, str) and not value.strip():
            return None
        if isinstance(value, bool) or not re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", str(value).strip()):
            raise ValueError("配方数字文本不明确，不能推断单位或修正原值：" + repr(value))
        number = float(value)
        if not math.isfinite(number):
            raise ValueError("配方数字必须为有限值")
        return number
    if transform == "customer_charge_g":
        # Explicit opt-in to this customer's confirmed no-charge notation.
        if value is None or str(value).strip() in ('', '/', '-', '－'):
            return 0
        number = convert_value(value, 'numeric_text')
        if number < 0:
            raise ValueError('投料量不能为负数')
        return number
    raise ValueError("不支持的显式转换：" + transform)


def docx_display_addresses(ns, table_element, rows):
    """Rebuild visible A1 addresses of one docx table from its real row grid.

    ``rows`` is workflow.extract_docx's per-row list of cell texts (one entry per
    ``w:tc``).  A physical row may start with a gridSpan-merged cell, may contain
    vertical-merge continuations, and may hold inner tables, so the n-th cell of a
    row is not column n.  Every cell of one table shares the same grid, so the
    widest row defines the stride and merged cells count their span.
    """
    from openpyxl.utils import get_column_letter

    W = "{%s}" % ns["w"]
    trs = table_element.findall("w:tr", ns)
    if len(trs) != len(rows):
        raise ValueError("docx 行数不一致，无法确定单元格地址")
    grid = []
    for tr, cells in zip(trs, rows):
        tcs = tr.findall("w:tc", ns)
        if len(tcs) != len(cells):
            raise ValueError("docx 单元格数不一致，无法确定单元格地址")
        row = []
        for tc, text in zip(tcs, cells):
            span = tc.find("w:tcPr/w:gridSpan", ns)
            n = 1 if tc.findall(".//w:tbl", ns) else (int(span.get(W + "val")) if span is not None else 1)
            vm = tc.find("w:tcPr/w:vMerge", ns)
            continued = vm is not None and vm.get(W + "val") != "restart"
            row.append((n, continued, text))
        grid.append(row)
    stride = max(sum(n for n, _, _ in row) for row in grid)
    addresses = {}
    for r, row in enumerate(grid, 1):
        g = 0
        for n, continued, text in row:
            for offset in range(n):
                addresses[f"{get_column_letter(g+offset+1)}{r}"] = None if continued else text
            g += n
        if g > stride:
            raise ValueError("docx 网格宽度不一致")
    return addresses




def docx_sheet_view(table, addresses):
    """Read-only cell view of one docx table for plans to reference by address."""
    from openpyxl.utils.cell import coordinate_from_string, column_index_from_string, get_column_letter

    class Cell:
        data_type = "s"

        def __init__(self, value, column, row):
            self.value, self.column, self.row = value, column, row
            self.coordinate = f"{get_column_letter(column)}{row}"

    class Sheet:
        title = "table-" + str(table["table"])

        def __init__(self):
            by_row = {}
            for coord, value in addresses.items():
                col, row = coordinate_from_string(coord)
                by_row.setdefault(row, {})[column_index_from_string(col)] = value
            height = max(by_row, default=0)
            width = max((max(v) for v in by_row.values()), default=0)
            self._rows = [[Cell(by_row.get(r, {}).get(c), c, r) for c in range(1, width+1)]
                          for r in range(1, height+1)]

        def __getitem__(self, coord):
            col, row = coordinate_from_string(coord)
            if row < 1 or column_index_from_string(col) < 1:
                raise ValueError("坐标无效：" + coord)
            row_cells = self._rows[row-1] if row <= len(self._rows) else []
            idx = column_index_from_string(col)-1
            if idx < len(row_cells):
                return row_cells[idx]
            return Cell(None, idx+1, row)

        def __iter__(self):
            return iter(self._rows)

    return Sheet()


def _docx_table_views(path):
    """Addressed read-only views of every docx table (nested included) + paragraphs."""
    import zipfile
    from xml.etree import ElementTree as ET

    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    with zipfile.ZipFile(path) as z:
        document = ET.fromstring(z.read("word/document.xml"))
    extracted = extract_docx(path)
    elements = document.findall(".//w:tbl", ns)
    if len(elements) != len(extracted["tables"]):
        raise ValueError("docx 表格数与提取结果不一致，需要一次适配")
    views = {}
    for element, table in zip(elements, extracted["tables"]):
        key = "table-" + str(table["table"])
        views[key] = docx_sheet_view(table, docx_display_addresses(ns, element, table["rows"]))
    return views, extracted["paragraphs"]


def execute(root, plan_path, output=None):
    plan = read_json(plan_path)
    required = ('version', 'source', 'kind', 'source_sha256', 'template_sha256', 'sheets')
    if not isinstance(plan, dict) or any(key not in plan for key in required):
        missing = ', '.join(key for key in required if not isinstance(plan, dict) or key not in plan)
        raise ValueError('INVALID_MAPPING_PLAN: 缺少字段 ' + missing
                         + '；先读取 .conversion-tools/jsd-experiment-converter/references/execution.md，'
                         + '使用源坐标映射结构，不使用 meta/formula/test_results 抄值结构')
    if plan.get("version") != VERSION:
        raise ValueError("不支持的映射计划版本")
    source = source_path(root, plan["source"])
    kind = plan["kind"]
    if kind not in ("test", "synthesis"):
        raise ValueError("kind 只能是 test/synthesis")
    category = "测试实验" if kind == "test" else "合成实验"
    if relposix(source, root / "原始实验").split("/")[0] != category:
        raise ValueError("计划分类与源目录不一致")
    docx = source.suffix.lower() == ".docx"
    if source.suffix.lower() not in (".xlsx", ".docx"):
        raise ValueError("执行器接受 xlsx 或 docx；.doc 等旧格式先转换并验证副本，不能只改扩展名")
    template = root / "标准模板" / (kind + ".xlsx")
    sha, template_sha = digest(source), digest(template)
    if sha != plan["source_sha256"] or template_sha != plan["template_sha256"]:
        raise ValueError("源文件/模板指纹已变，旧映射不能直接重放；重新提取并核对计划")
    output = Path(output).resolve() if output else root / "转换结果" / category / (source.stem + "-标准化.xlsx")
    # Testing may use _work; production uses the prescribed output category.
    if not any(is_within(output, p) for p in (root / "转换结果" / category, root / "_work")):
        raise ValueError("输出必须位于对应 转换结果/分类/ 或 _work/ 试跑目录")
    job = state_dir(root) / sha
    status_path = job / "status.json"
    plan_sha = digest(plan_path)
    engine_sha = digest(__file__) + digest(Path(__file__).with_name("template_ops.py"))
    status = read_json(status_path) if status_path.exists() else {}
    if (status.get("stage") in ("validated", "review_required") and status.get("plan_sha256") == plan_sha
        and status.get("engine_sha256") == engine_sha and status.get("template_sha256") == template_sha
        and output.is_file() and status.get("output") == relposix(output, root)
        and status.get("output_sha256") == digest(output)
        and status.get("verification")
        and (root / status["verification"]).is_file()
        and read_json(root / status["verification"]).get("output_sha256") == status["output_sha256"]
        and read_json(root / status["verification"]).get("plan_sha256") == plan_sha):
        return {"cache_hit": True, **status}
    if output.exists():
        raise ValueError("目标已存在且不是可验证的本计划产物；指定新的 --output，不自动覆盖")
    # A resumed job should not pay the spreadsheet dependency import cost again.
    from openpyxl import load_workbook
    from openpyxl.utils.cell import coordinate_to_tuple, get_column_letter
    from openpyxl.workbook.properties import CalcProperties
    from template_ops import (pristine_sheet, expand_recipe, expand_groups, insert_client_test_rows,
                              append_single_group_test, total_formula_and_value, allowed_recipe_amount, cache_totals, layout, fit_written_text)
    wf = None if docx else load_workbook(source, data_only=False)
    wv = None if docx else load_workbook(source, data_only=True)
    wb = load_workbook(template)
    try:
        blank = wb.active
        metadata_sheets = [s for s in wb if s is not blank]
        if blank.sheet_state != 'visible' or any(
            s.title not in ('_JSD_LAB_META', '_JSD_EXPORT_META') or s.sheet_state == 'visible'
            for s in metadata_sheets
        ):
            raise ValueError("模板包含未适配的业务表；仅支持一张业务表及系统隐藏元数据表")
        metadata_values = {s.title: [(c.coordinate, c.value, c.data_type)
                           for row in s for c in row if c.value is not None]
                           for s in metadata_sheets}
        prefix = category
        blank.title = "_pristine"
        selected = [p["source_sheet"] for p in plan["sheets"]]
        contexts = plan.get('context_sheets', [])
        context_names = [p['source_sheet'] for p in contexts]
        if len(context_names) != len(set(context_names)) or metadata_sheets and contexts:
            raise ValueError('上下文表须唯一且仅用于本地无绑定模板')
        if metadata_sheets and len(selected) != 1:
            raise ValueError("系统发布模板的隐藏绑定仅支持一张业务表；多实验请分别输出文件")
        skipped = {s["source_sheet"]: s["reason"] for s in plan.get("skipped", [])}
        if any(not reason for reason in skipped.values()):
            raise ValueError("跳过的源表必须说明原因")
        if docx:
            tables, paragraphs = _docx_table_views(source)
            if 'paragraphs' in selected:
                # Explicit paragraph mode retains Word text and its original order;
                # no synthetic workbook or model-supplied values are introduced.
                tables['paragraphs'] = docx_sheet_view({'table': 'paragraphs'},
                    {'A'+str(i): text if text.strip() else None for i, text in enumerate(paragraphs, 1)})
            meaningful = [k for k, s in tables.items() if any(c.value is not None for row in s for c in row)]
        else:
            meaningful = [s.title for s in wf if any(c.value is not None for row in s for c in row)]
        partitions = {}
        partition_keys = set()
        for spec in plan['sheets']:
            name = spec['source_sheet']
            part = spec.get('source_partition')
            if part is not None:
                if docx or metadata_sheets or kind != 'synthesis':
                    raise ValueError('源表分区仅支持本地无绑定合成XLSX模板')
                if (not isinstance(part, dict) or set(part) not in ({'id', 'cells'}, {'id', 'cells', 'mode'})
                    or part.get('mode', 'SINGLE_EXPERIMENT') not in ('SINGLE_EXPERIMENT','EXPERIMENT_BLOCK')
                    or not isinstance(part['id'], str) or not part['id'].strip()
                    or not isinstance(part['cells'], list) or not part['cells']
                    or any(not isinstance(c, str) or not re.fullmatch(r'[A-Z]+[1-9][0-9]*', c) for c in part['cells'])
                    or len(set(part['cells'])) != len(part['cells']) or not spec.get('groups')
                    or part.get('mode','SINGLE_EXPERIMENT')=='SINGLE_EXPERIMENT' and len(spec['groups']) != 1):
                    raise ValueError('源表分区须有唯一id、显式单元格集合；多组实验区块须声明EXPERIMENT_BLOCK')
            key = (name, part['id'] if part else None)
            if key in partition_keys:
                raise ValueError('源工作表/分区标识重复')
            partition_keys.add(key)
            partitions.setdefault(name, []).append(part)
        if (any(len(parts) > 1 and any(p is None for p in parts) for parts in partitions.values())
            or set(selected) & set(skipped)):
            raise ValueError("工作表重复时必须逐组显式分区，且不能同时转换/跳过")
        if set(context_names) & (set(selected) | set(skipped)):
            raise ValueError('上下文表不能同时转换或跳过')
        if set(selected) | set(skipped) | set(context_names) != set(meaningful):
            raise ValueError("每张非空源表必须在 sheets 或 skipped 中明确处置")
        if not selected:
            raise ValueError("没有选择任何待转换工作表")
        if docx:
            declared = plan.get("docx_paragraphs")
            if not isinstance(declared, list) or len(declared) != len(paragraphs):
                raise ValueError("docx 附件段落必须在计划 docx_paragraphs 中逐段交代（含空白段）")
            for item, text in zip(declared, paragraphs):
                if item.get("text") != text or not item.get("handling"):
                    raise ValueError("docx 段落处置与原文不一致：" + text[:30])
        expected, protected, caches, details, unplaced, coverage = {}, {}, {}, [], [], []
        source_accounted = {name: set() for name in set(selected) | set(context_names)}
        source_conflicts, recipe_conversions, recipe_name_conversions, derived_fields, reported_totals = [], [], [], [], []
        for index, spec in enumerate(plan["sheets"]):
            name = spec["source_sheet"]
            src = tables[name] if docx else wf[name]
            cached = None if docx else wv[name]
            title = prefix if index == 0 else prefix + "-" + str(index+1)
            invalid_targets = [item['dst'] for item in (spec.get('writes') or [])
                if isinstance(item, dict) and isinstance(item.get('dst'), str)
                and re.fullmatch(r'[A-Z]+[1-9][0-9]*', item['dst'])
                and blank[item['dst']].value is not None and blank[item['dst']].data_type != 'f']
            if invalid_targets:
                raise ValueError('拒绝覆盖模板标签：' + ', '.join(title + '!' + coord for coord in invalid_targets)
                    + '；writes.dst 必须指向空模板可填写格，源标签归 structural。请一次修正全部冲突，不逐个重试')
            ws = pristine_sheet(wb, blank, title)
            used, destinations = set(), set()
            part = spec.get('source_partition')
            scope = set(part['cells']) if part else None
            populated = {c.coordinate for row in src for c in row if c.value is not None}

            def get(coord):
                if coord == '@source.parent':
                    derived_fields.append({'source': '@source.parent', 'rawValue': source.parent.name,
                        'sourcePath': relposix(source, root), 'status': 'PATH_DERIVED_NOT_SOURCE_SIGNATURE'})
                    return source.parent.name
                if '!' in coord:
                    context_name, context_coord = coord.rsplit('!',1)
                    if context_name not in context_names or scope is not None:
                        raise ValueError('跨表引用须来自显式context_sheets，且不能跨出源分区')
                    if not re.fullmatch(r'[A-Z]+[1-9][0-9]*', context_coord):
                        raise ValueError('无效上下文来源坐标：'+coord)
                    context_sheet = tables[context_name] if docx else wf[context_name]
                    context_cell = context_sheet[context_coord]
                    if context_cell.value is None:
                        raise ValueError('上下文引用没有原始非空值：'+coord)
                    source_accounted[context_name].add(context_coord)
                    if context_cell.data_type == 'f':
                        context_value = wv[context_name][context_coord].value
                        if context_value is None:raise ValueError('上下文公式缺缓存：'+coord)
                        return context_value
                    return context_cell.value
                if scope is not None and coord not in scope:
                    raise ValueError(f'引用超出显式源分区：{name}!{coord}')
                used.add(coord)
                cell = src[coord]
                if cell.data_type == "f" and cached[coord].value is None:
                    col = get_column_letter(cell.column)
                    area = f"{col}{info['first']}:{col}{info['last']}"
                    # Known total formulas return blank with no charges. A
                    # sample-only group may have an identity but no recipe.
                    recipe_less_sample = (
                        not metadata_sheets
                        and spec.get('group_identity_role') in ('SAMPLE', 'PLAN')
                        and not spec.get('recipe', {}).get('names')
                        and all(src.cell(row, 2).value is None for row in range(info['first'], info['last'] + 1))
                    )
                    empty_total = (cell.row == info['total']
                        and cell.column in info['group_columns']
                        and (cell.value == f'=SUM({area})' or cell.value == f'=IF(COUNTA({area})=0,"",SUM({area}))'
                             or cell.value == blank[coord].value and cell.value.startswith(f'=IF(COUNTA({area})=0,"",'))
                        and src.cell(info['total'], 2).value == ('用量合计（g）' if kind == 'test' else '质量合计（g）')
                        and all(src.cell(row, cell.column).value is None for row in range(info['first'], info['last'] + 1))
                        and (src.cell(info['id_row'], cell.column).value is None or recipe_less_sample)
                        and src.cell(info['recipe_id_row'], cell.column).value is None)
                    if not empty_total:
                        raise ValueError(f"源公式缺缓存：{name}!{coord}，需要一次重算")
                    derived_fields.append({'source': name + '!' + coord, 'sourceFormula': cell.value,
                        'value': '', 'status': 'PROVEN_EMPTY_GROUP_TOTAL'})
                    return ''
                return cached[coord].value if cell.data_type == "f" else cell.value

            def converted(coord,transform):
                value=get(coord)
                if transform=='percent_to_text':
                    if docx or coord.startswith('@'):
                        raise ValueError('百分比文本转换须有Excel源百分比格式证明')
                    sn,cc=coord.rsplit('!',1) if '!' in coord else (name,coord)
                    if '%' not in wf[sn][cc].number_format:
                        raise ValueError('百分比文本转换须有Excel源百分比格式证明：'+coord)
                return convert_value(value,transform)

            single = spec.get("single_group_test")
            recipe = spec["recipe"]
            if single is not None:
                # No formulation and no parallel samples: keep one group column
                # of the pristine test template; nothing is expanded.
                if kind != "test" or not isinstance(single, dict):
                    raise ValueError("single_group_test 只用于测试模板，使用空对象声明")
                if single or spec.get("groups") or spec.get("sample_groups"):
                    raise ValueError("single_group_test 不接受直接填写的 values 或分组；请使用 writes 的 src/dst 引用原件")
                if recipe.get("names") or recipe.get("amounts") or recipe.get("totals") or recipe.get('entries'):
                    raise ValueError("single_group_test 与配方不能同时使用")
                writes = spec.get("writes")
                if not isinstance(writes, list) or not writes:
                    raise ValueError("单组检测必须通过 writes 的 src/dst 引用原件")
                values = {}
                for item in writes:
                    if (not isinstance(item, dict) or not {"src", "dst"} <= item.keys()
                            or item.keys() - {"src", "dst", "transform"}):
                        raise ValueError("单组 writes 只接受 src、dst 和可选 transform，不接受直接填写的值")
                    row, col = coordinate_to_tuple(item["dst"])
                    coord = f"{get_column_letter(col)}{row}"
                    if coord in values:
                        raise ValueError("重复写目标：" + coord)
                    values[coord] = converted(item['src'],item.get('transform'))
                placed = append_single_group_test(ws, values)
                expected[title] = dict(placed)
                protected[title] = {c.coordinate: c.value for row in blank for c in row
                                    if c.value is not None and c.data_type != "f"}
                for item in spec.get("structural", []):
                    if not item.get("reason"):
                        raise ValueError("结构性字段需要 reason")
                    get(item["src"])
                for item in spec.get("unplaced", []):
                    if not item.get("reason"):
                        raise ValueError("未落位字段需要 reason")
                    unplaced.append({"sheet": name, **item, "value": get(item["src"])})
                missing = sorted(populated-used)
                if missing:
                    raise ValueError(f"{name} 尚有 {len(missing)} 个非空源单元格未处置：{missing[:20]}")
                coverage.append({"sheet": name, "nonempty": len(populated), "accounted": len(populated & used)})
                source_accounted[name].update(populated & used)
                details.append({**layout(ws, kind), "sheet": title, "source_sheet": name, "groups": 1,
                                "materials": 0, "added_test_items": [], "mode": "single_group_test",
                                "output_last_col": ws.max_column})
                continue
            groups = spec["groups"]
            identity_role=spec.get('group_identity_role','EXPERIMENT')
            if (identity_role not in ('EXPERIMENT','SAMPLE','PLAN')
                or identity_role=='SAMPLE' and kind!='test'
                or metadata_sheets and identity_role!='EXPERIMENT'):
                raise ValueError('分组身份须为对应本地模板的EXPERIMENT、SAMPLE或PLAN；不改变系统隐藏绑定')
            # Entries explicitly describe each group's material/value pairs. A
            # missing material stays blank; it is never read from a fake cell.
            name_transforms = recipe.get('name_transforms', {})
            name_refs = ({entry['name'] for entries in recipe.get('entries', []) for entry in entries}
                         if 'entries' in recipe else set(recipe.get('names', [])))
            if not isinstance(name_transforms, dict) or set(name_transforms) - name_refs:
                raise ValueError('物料名提取只能引用本配方的真实物料来源坐标')
            converted_names = {}
            def get_name(ref, transform=None):
                transform = name_transforms.get(ref) if transform is None else transform
                key = (ref, json.dumps(transform, sort_keys=True, ensure_ascii=False))
                if key not in converted_names:
                    raw = get(ref)
                    value = convert_value(raw, transform)
                    converted_names[key] = value
                    if value != raw or type(value) is not type(raw):
                        recipe_name_conversions.append({'sheet':name,'src':ref,'raw_value':raw,
                            'value':value,'transform':transform})
                return converted_names[key]
            entry_amount_transforms = {}
            if 'entries' in recipe:
                if recipe.get('names') or recipe.get('amounts') or len(recipe['entries']) != len(groups):
                    raise ValueError('逐组entries须对应全部组，不能与names/amounts混用')
                names, labels, amount_maps, transform_maps = [], [], [], []
                for entries in recipe['entries']:
                    mapping, transforms = {}, {}
                    for entry in entries:
                        if (not isinstance(entry, dict) or not {'name','amount'} <= entry.keys()
                            or entry.keys() - {'name','amount','name_transform','amount_transform'}
                            or not isinstance(entry['name'],str) or not isinstance(entry['amount'],str)):
                            raise ValueError('逐组配方只接受真实name/amount来源及显式名称/用量提取，不接受直接填值')
                        label = get_name(entry['name'], entry.get('name_transform'))
                        if (isinstance(label, bool) or not isinstance(label, (str, int, float))
                            or not str(label).strip() or label in mapping
                            or isinstance(label, float) and not math.isfinite(label)):
                            raise ValueError('逐组物料名缺失、无效或重复；须保留原始物料编码和逐次投料来源')
                        mapping[label] = entry['amount']
                        if 'amount_transform' in entry:
                            transforms[label] = entry['amount_transform']
                        if label not in labels:
                            labels.append(label)
                            names.append(entry['name'])
                    amount_maps.append(mapping)
                    transform_maps.append(transforms)
                amount_refs = [[mapping.get(label) for mapping in amount_maps] for label in labels]
                entry_amount_transforms = {(i,j): transforms[label]
                    for i,label in enumerate(labels) for j,transforms in enumerate(transform_maps)
                    if label in transforms}
            else:
                names, amount_refs = recipe['names'], recipe['amounts']
                if any(ref is None for row in amount_refs for ref in row) and (
                    recipe.get("sparse_source_rows") is not True or kind != "synthesis" or metadata_sheets
                ):
                    raise ValueError('固定矩阵用量须有真实来源；结构缺项仅由逐组entries表示')
            if not groups or len(amount_refs) != len(names) or any(len(row) != len(groups) for row in amount_refs):
                raise ValueError("配方二维矩阵与组数/物料数不匹配")
            sparse_names = recipe.get('sparse_name_refs')
            if sparse_names is not None and (
                recipe.get('sparse_source_rows') is not True or kind != 'synthesis' or metadata_sheets
                or 'entries' in recipe or len(sparse_names) != len(names)
                or any(len(row) != len(groups) for row in sparse_names)
            ):
                raise ValueError('各组原料坐标仅用于本地无绑定合成表的稀疏配方矩阵')
            if metadata_sheets:
                published_layout = layout(ws, kind)
                if (len(names) > published_layout['last']-published_layout['first']+1
                    or len(groups) > len(published_layout['group_columns'])):
                    raise ValueError("系统发布模板超出固定绑定区域；不能扩容后沿用旧隐藏映射")
            info, map_row = expand_recipe(ws, len(names), kind)
            expand_groups(ws, info, len(groups))
            group_columns = info['group_columns'][:len(groups)]
            if 'group_column_width' in spec:
                width = spec['group_column_width']
                if (metadata_sheets or not isinstance(width, (int, float)) or isinstance(width, bool)
                    or not 20 <= width <= 60):
                    raise ValueError('长文列宽仅支持本地无绑定模板，须明确20至60的宽度')
                from openpyxl.worksheet.dimensions import ColumnDimension
                for col in group_columns:
                    letter = get_column_letter(col)
                    ws.column_dimensions[letter] = ColumnDimension(ws,index=letter,min=col,max=col,width=width)
            additions = spec.get('client_template_additions', [])
            if additions and kind != 'test':
                raise ValueError('客户新增测试项仅支持测试模板')
            map_row, added_rows = insert_client_test_rows(ws, info, map_row, additions)
            expected[title] = {}
            protected[title] = {f"{get_column_letter(c.column)}{map_row(c.row)}": c.value
                                for row in blank for c in row if c.value is not None and c.data_type != "f"}

            def put(coord, value, allow_label=False):
                if coord in destinations:
                    raise ValueError(f"重复写目标：{title}!{coord}")
                destinations.add(coord)
                if ws[coord].value is not None and ws[coord].data_type != "f" and not allow_label:
                    raise ValueError(f"拒绝覆盖模板标签：{title}!{coord}")
                # A string starting with '=' in a source text cell stays text.
                ws[coord] = value
                if isinstance(value, str) and value.startswith("="):
                    ws[coord].data_type = "s"
                expected[title][coord] = value

            group_values = [converted(c,spec.get('group_transform')) for c in groups]
            repeated_ids = len(set(map(str, group_values))) != len(group_values)
            condition_refs = spec.get('group_condition_refs')
            if repeated_ids and identity_role in ('SAMPLE','PLAN') and not metadata_sheets and condition_refs is not None:
                if (not isinstance(condition_refs, list) or len(condition_refs) != len(groups)
                    or any(not isinstance(refs, list) or not refs or any(not isinstance(r, str) for r in refs) for refs in condition_refs)):
                    raise ValueError('同一样品不同条件须逐组给出真实条件来源')
                identities = [(str(value), tuple(str(get(ref)) for ref in refs)) for value, refs in zip(group_values, condition_refs)]
                observation_refs = spec.get('group_observation_refs')
                if observation_refs is not None:
                    if (kind != 'test' or not isinstance(observation_refs, list)
                        or len(observation_refs) != len(groups)
                        or any(not isinstance(refs, list) or not refs for refs in observation_refs)):
                        raise ValueError('重复观测须逐组声明真实检测来源，仅支持本地测试模板')
                    excluded = set(groups) | {r for refs in condition_refs for r in refs}
                    seen_observations = set()
                    for i, refs in enumerate(observation_refs):
                        column = group_columns[i]
                        for ref in refs:
                            if (not isinstance(ref, str) or not re.fullmatch(r'[A-Z]+[1-9][0-9]*', ref)
                                or ref in excluded or ref in seen_observations or get(ref) is None):
                                raise ValueError('重复观测检测来源须非空、彼此独立，不能复用身份或条件来源')
                            if not any(write.get('src') == ref
                                and coordinate_to_tuple(write['dst'])[1] == column
                                and 62 <= coordinate_to_tuple(write['dst'])[0] <= 135
                                for write in spec.get('writes', [])):
                                raise ValueError('重复观测来源必须分别写入本组标准检测结果，不能仅用于去重')
                            seen_observations.add(ref)
                    # The original observation coordinates distinguish occurrences;
                    # neither measured values nor invented IDs distinguish samples.
                elif len(set(identities)) != len(groups):
                    raise ValueError('相同样品和条件仍重复，须核对是否逐次观测')
                if any(ref not in [r for write in spec.get('writes',[]) for r in write.get('srcs',[write.get('src')])] for refs in condition_refs for ref in refs):
                    raise ValueError('区分重复样品的条件必须同时写入标准页，不能只用于内部去重')
                repeated_ids = False
            elif spec.get('group_observation_refs') is not None:
                raise ValueError('重复观测声明须配合本地SAMPLE/PLAN的逐组条件来源')
            if any(v is None for v in group_values) or repeated_ids:
                raise ValueError("组编号缺失或重复；需要一次人工判断")
            sample_refs = spec.get('sample_groups', groups)
            if len(sample_refs) != len(groups):
                raise ValueError('样品/方案编号数量与实验分组数量不一致')
            sample_values = [get(c) for c in sample_refs]
            if any(v is None for v in sample_values):
                raise ValueError('样品/方案编号缺失，需要明确分组')
            for i, value in enumerate(group_values):
                col = get_column_letter(group_columns[i])
                if identity_role=='PLAN':
                    put(f'{col}{map_row(8) if kind=="synthesis" else info["id_row"]}',value)
                    continue
                put(f"{col}{info['id_row']}", sample_values[i])
                if identity_role=='SAMPLE':
                    resin_id_row = next(r for r in range(1, blank.max_row + 1)
                                        if str(blank.cell(r, 2).value or '').strip() == '原料 / 树脂样品编号')
                    put(f'{col}{map_row(resin_id_row)}',value)
                elif info["recipe_id_row"] != info["id_row"]:
                    put(f"{col}{info['recipe_id_row']}", value)
                elif sample_values[i] != value:
                    raise ValueError('此模板只有一个编号区，无法表示不同的样品与实验编号')
            for item in added_rows:
                if len(item['values']) != len(groups):
                    raise ValueError('客户追加项的值数与组数不一致')
                label = get(item['label_src'])
                if not isinstance(label, str) or not label.strip():
                    raise ValueError('客户追加项原标签为空或不是文本')
                put(f"B{item['target_row']}", label)
                for i, ref in enumerate(item['values']):
                    put(f"{get_column_letter(group_columns[i])}{item['target_row']}", get(ref))
            material_names = labels if 'entries' in recipe else [get_name(c) for c in names]
            if any(v is None for v in material_names):
                raise ValueError("物料名称缺失，需要明确来源")
            if sparse_names is not None:
                for label, line, refs in zip(material_names, amount_refs, sparse_names):
                    for amount_ref, name_ref in zip(line, refs):
                        if amount_ref is None and name_ref is None:
                            continue
                        if not isinstance(name_ref,str) or not isinstance(amount_ref,str) or get_name(name_ref) != label:
                            raise ValueError('逐组稀疏配方的原料名称必须与该行实际名称相同')
                        nr,nc = coordinate_to_tuple(name_ref)
                        ar,ac = coordinate_to_tuple(amount_ref)
                        if nr != ar or nc >= ac:
                            raise ValueError('逐组物料与用量须来自同一源行，且物料在用量之前')
            if len(set(map(str, material_names))) != len(material_names):
                if not recipe.get('preserve_repeated_lines') or 'entries' in recipe:
                    raise ValueError("物料名称重复，需显式preserve_repeated_lines的源行矩阵保留逐次投料，不能自动合并")
                amount_columns = []
                for j in range(len(groups)):
                    group_names = [row[j] for row in sparse_names] if sparse_names is not None else names
                    pairs = [(coordinate_to_tuple(n), coordinate_to_tuple(a[j]))
                             for n, a in zip(group_names, amount_refs) if a[j] is not None]
                    if not pairs and recipe.get('sparse_source_rows') is True:
                        continue
                    if (not pairs or any(nr != ar or nc >= ac for (nr, nc), (ar, ac) in pairs)
                        or len({a[1] for _, a in pairs}) != 1
                        or [n[0] for n, _ in pairs] != sorted({n[0] for n, _ in pairs})):
                        raise ValueError('重复投料必须来自同一源列、同一行名称/用量，并保持严格源行顺序')
                    amount_columns.append(pairs[0][1][1])
                if len(groups)>1 and ((sparse_names is None
                                      and not (kind=='test' and not metadata_sheets and recipe.get('variable_name_column') is True)
                                      and len({coordinate_to_tuple(n)[1] for n in names})!=1)
                                      or len(set(amount_columns))!=len(amount_columns)):
                    raise ValueError('多组重复投料矩阵须共享原物料列，各组用量列须彼此独立')
            amount_transforms = recipe.get('amount_transforms', {})
            if (not isinstance(amount_transforms, dict)
                or set(amount_transforms) - {ref for row in amount_refs for ref in row if ref is not None}):
                raise ValueError('逐格用量转换只能引用本配方矩阵的真实来源坐标')
            codes = recipe.get('codes')
            if codes is not None and (info['stride'] != 4 or not isinstance(codes, list) or len(codes) != len(names)):
                raise ValueError('物料编号须按四列配方的每条物料行提供原件坐标')
            total_cache = {}
            cell_map = {}
            if plan.get('strategy') == 'legacy-synthesis-four-columns':
                cell_map.update((item['src'], item['dst']) for item in spec['writes'] if 'src' in item)
            for i, label in enumerate(material_names):
                row = info["first"]+i
                if codes is not None:
                    coord = f'B{row}'
                    if ws[coord].value is not None and type(ws[coord].value) not in (int, float):
                        raise ValueError('物料编号不能覆盖模板固定标签：'+coord)
                    protected[title].pop(coord, None)
                    put(coord, get(codes[i]) if codes[i] is not None else None, allow_label=True)
                put(f"{get_column_letter(info['material_col'])}{row}", label)
                for j, coord in enumerate(amount_refs[i]):
                    if coord is not None and not docx and src[coord].data_type == 'f' and cached[coord].value is None:
                        used.add(coord)
                        raw_value = src[coord].value
                    else:
                        raw_value = get(coord) if coord is not None else None
                    transform = entry_amount_transforms.get((i,j), amount_transforms.get(coord, recipe.get('amount_transform')))
                    value = raw_value
                    if coord is not None and (allowed_recipe_amount(raw_value) or transform):
                        try: value = convert_value(raw_value, transform)
                        except ValueError:
                            if allowed_recipe_amount(raw_value): raise
                    target = f"{get_column_letter(group_columns[j])}{row}"
                    put(target, value)
                    if cell_map and coord is not None:
                        cell_map[coord] = target
                    if not allowed_recipe_amount(value):
                        source_conflicts.append({'sheet':name,'src':coord,'raw_value':raw_value,'output_cell':target,
                            'reason':'用量仅允许非负数字、空白或 /，保留原值待校对'})
                    if value != raw_value or type(value) is not type(raw_value):
                        recipe_conversions.append({'sheet':name,'src':coord,'raw_value':raw_value,
                            'value':value,'target':target,'transform':transform})
            for item in spec.get("writes", []):
                r, c = coordinate_to_tuple(item["dst"])
                dst = f"{get_column_letter(c)}{map_row(r)}"
                if info['stride'] == 4 and c >= info['first_col'] and r > info['total'] and c not in group_columns:
                    raise ValueError('按组指标只能写入已用组的合并锚点：'+item['dst'])
                if 'process_conditions' in item:
                    allowed_row = 49 if kind == 'test' else next(
                        (cell.row for row in blank.iter_rows(min_col=2, max_col=2) for cell in row
                         if cell.value in ('工艺简介', '合成工艺简介')), 36)
                    if (set(item) - {'dst','process_conditions','source_texts'} or r != allowed_row
                        or c not in group_columns
                        or not isinstance(item['process_conditions'],list) or not item['process_conditions']):
                        raise ValueError('分阶段工艺条件只能逐项引用来源并写本组方案/工艺简介')
                    parts=[];evidence=[]
                    for stage in item['process_conditions']:
                        if (not isinstance(stage,dict) or set(stage) not in ({'operation','parameters'},{'operation','value'})
                            or not isinstance(stage['operation'],str)):
                            raise ValueError('工艺阶段必须有真实操作标签及参数来源')
                        operation=get(stage['operation'])
                        if not isinstance(operation,str) or not operation.strip():
                            raise ValueError('工艺阶段原标签必须是非空文字')
                        parameters=stage.get('parameters',[{'value':stage.get('value')}])
                        if not isinstance(parameters,list) or not parameters:
                            raise ValueError('工艺阶段参数为空')
                        rendered=[];sources=[]
                        for binding in parameters:
                            allowed={'label','value'} if 'parameters' in stage else {'value'}
                            if not isinstance(binding,dict) or set(binding)!=allowed or any(not isinstance(v,str) for v in binding.values()):
                                raise ValueError('工艺参数只接受原标签和值的来源坐标')
                            raw=get(binding['value'])
                            label=get(binding['label']) if 'label' in binding else ''
                            if ('label' in binding and (not isinstance(label,str) or not label.strip())
                                or isinstance(raw,bool) or not isinstance(raw,(str,int,float)) or raw==''
                                or isinstance(raw,float) and not math.isfinite(raw)):
                                raise ValueError('工艺参数必须有非空原值和明确原标签')
                            rendered.append((label+'：' if label else '')+str(raw))
                            sources.append({**binding,'raw_label':label,'raw_value':raw})
                        parts.append(operation+'；'+'；'.join(rendered))
                        evidence.append({'operation':stage['operation'],'raw_operation':operation,'parameters':sources})
                    for ref in item.get('source_texts',[]):
                        raw=get(ref)
                        if not isinstance(raw,str):raise ValueError('工艺附加原文须为文字，不能折叠数值观测')
                        parts.append(raw)
                    value='\n'.join(parts)
                    derived_fields.append({'source':'process_conditions','target':dst,
                        'domain':'SOURCE_PROCESS_CONDITIONS','stages':evidence,'source_texts':item.get('source_texts',[])})
                elif 'composition_parts' in item:
                    if (set(item) != {'dst','composition_parts'} or kind!='test' or r!=20
                        or c not in group_columns
                        or not isinstance(item['composition_parts'],list) or not item['composition_parts']):
                        raise ValueError('组成描述须逐项引用原物料和原数值，只能写本组组成说明，不能折叠检测结果或写入g配方')
                    parts=[];evidence=[]
                    for binding in item['composition_parts']:
                        if (not isinstance(binding,dict) or set(binding)!={'name','amount'}
                            or any(not isinstance(binding[key],str) for key in ('name','amount'))):
                            raise ValueError('组成描述只能接受真实name/amount来源，不接受直接填值或单位')
                        label,amount=get(binding['name']),get(binding['amount'])
                        if any(isinstance(v,bool) or not isinstance(v,(str,int,float))
                               or isinstance(v,float) and not math.isfinite(v) for v in (label,amount)):
                            raise ValueError('组成描述的名称及加入数须有原始非空值')
                        display=amount
                        if not docx:
                            sn,cc=binding['amount'].rsplit('!',1) if '!' in binding['amount'] else (name,binding['amount'])
                            if '%' in wf[sn][cc].number_format:display=converted(binding['amount'],'percent_to_text')
                        parts.append(str(label).strip()+'：'+str(display))
                        evidence.append({**binding,'raw_name':label,'raw_amount':amount,'display_amount':display})
                    value='\n'.join(parts)
                    derived_fields.append({'source':'composition_parts','target':dst,
                        'domain':'COMPOSITION_AS_REPORTED_NOT_GRAM_CHARGES','parts':evidence})
                elif 'srcs' in item:
                    if ('src' in item or 'transform' in item or not isinstance(item['srcs'],list)
                        or not item['srcs'] or not isinstance(item.get('join'),str)):
                        raise ValueError('多源文字须明确srcs列表及join分隔符，不与src或transform混用')
                    values=[get(ref) for ref in item['srcs']]
                    if any(not isinstance(v,str) for v in values):raise ValueError('多源合并仅用于原文文字，不能折叠数值或检测观测')
                    value=item['join'].join(values)
                else:value = converted(item['src'],item.get('transform'))
                put(dst, value)
                if info['stride'] == 4 and 'number_format' in item:
                    fmt = item['number_format']
                    if fmt not in ('General', '0.00%', '0.000%') or type(value) not in (int, float):
                        raise ValueError('四列模板只支持普通数值和标准百分比格式：'+dst)
                    ws[dst].number_format = fmt
                if item.get('preserve_formula'):
                    formula = src[item['src']].value
                    if (not cell_map or not isinstance(formula, str)
                            or re.fullmatch(r'=[A-Z0-9 .+*/()-]+', formula) is None
                            or type(value) not in (int, float)):
                        raise ValueError('仅迁移能与原单元格对应的简单计算公式：'+dst)
                    try:
                        relocated = re.sub(r'[A-Z]+[1-9][0-9]*', lambda ref: cell_map[ref.group()], formula)
                    except KeyError as e:
                        raise ValueError('公式存在未映射引用：'+str(e)) from e
                    ws[dst] = relocated
                    expected[title][dst] = relocated
                    total_cache[dst] = value
            if 'unlabelled_numeric_series' in spec:
                raise ValueError('指标或单位含义未确认的数列只能放客户核对附件，不能生成实验指标；请按具体来源列为未落位项')
            for item in spec.get("structural", []):
                if not item.get("reason"):
                    raise ValueError("结构性字段需要 reason")
                get(item["src"])
            for item in spec.get("unplaced", []):
                if not item.get("reason"):
                    raise ValueError("未落位字段需要 reason")
                unplaced.append({"sheet": name, **item, "value": get(item["src"])})
            for offset, col in enumerate(info['group_columns']):
                if identity_role in ('SAMPLE','PLAN') and not names:
                    coord=f"{get_column_letter(col)}{info['total']}";ws[coord]=None;expected[title][coord]=None
                    continue
                formula, value = total_formula_and_value(ws, col, info["first"], info["last"])
                coord = f"{get_column_letter(col)}{info['total']}"
                output_value = formula
                output_formula = True
                if offset < len(groups) and recipe.get("totals"):
                    ref = recipe['totals'][offset]
                    source_cell = src[ref]
                    source_formula = source_cell.value if source_cell.data_type == 'f' else None
                    if source_formula:
                        used.add(ref)
                        raw_source_total = cached[ref].value if cached is not None else None
                        references = {line[offset]: f"{get_column_letter(col)}{info['first']+i}"
                                      for i,line in enumerate(amount_refs) if line[offset] is not None}
                        if plan.get('strategy') == 'exact-template-layout-v1' and ref == coord and '!' not in source_formula and all(k == v for k,v in references.items()):
                            output_value = source_formula
                        else:
                            output_value = relocate_total_formula(source_formula, references)
                        if output_value is None:
                            output_value = None if cached is not None and cached[ref].data_type=='e' else raw_source_total
                            output_formula = False
                            source_conflicts.append({'sheet':name,'src':ref,'source_formula':source_formula,
                                'raw_source_total':raw_source_total,'output_cell':coord,'reason':'公式引用无法完整迁移，保留原报告合计待核对'})
                        else:
                            value = evaluate_sum_total(ws,output_value)
                            if value is None:
                                value = raw_source_total if type(raw_source_total) in (int,float) else None
                                source_conflicts.append({'sheet':name,'src':ref,'source_formula':source_formula,
                                    'raw_source_total':raw_source_total,'output_cell':coord,'reason':'合计公式结果待核对'})
                    else:
                        raw_source_total=get(ref)
                        output_value=raw_source_total
                        output_formula=False
                    if not allowed_recipe_amount(raw_source_total) and not source_formula:
                        source_conflicts.append({'sheet':name,'src':ref,'raw_source_total':raw_source_total,
                            'output_cell':coord,'reason':'合计仅允许非负数字、空白或 /，保留原值待校对'})
                    reported_totals.append({'sheet':name,'src':ref,'source_formula':source_formula,
                        'raw_source_total':raw_source_total,'output_cell':coord,'output_value':output_value})
                ws[coord] = output_value
                if output_formula:
                    total_cache[coord] = value
                elif isinstance(output_value,str) and output_value.startswith('='):
                    ws[coord].data_type='s'
                expected[title][coord] = output_value
            relevant = populated & scope if scope is not None else populated
            missing = sorted(relevant-used)
            if missing:
                raise ValueError(f"{name} 尚有 {len(missing)} 个非空源单元格未处置：{missing[:20]}")
            caches[f"xl/worksheets/sheet{index+1}.xml"] = total_cache
            source_accounted[name].update(populated & used)
            coverage.append({"sheet": name, "source_partition": part['id'] if part else None,
                             "nonempty": len(relevant), "accounted": len(relevant & used)})
            details.append({"sheet": title, "source_sheet": name, "groups": len(groups), "materials": len(names),
                            'source_partition': part['id'] if part else None, 'added_test_items': added_rows, **info})
        for context in contexts:
            name=context['source_sheet'];src=tables[name] if docx else wf[name]
            for role in ('structural','unplaced'):
                for item in context.get(role,[]):
                    if not item.get('reason') or not re.fullmatch(r'[A-Z]+[1-9][0-9]*',item['src']):
                        raise ValueError('上下文处置须有真实坐标及原因')
                    value=src[item['src']].value
                    if value is None:raise ValueError('上下文处置引用空白：'+name+'!'+item['src'])
                    if role=='structural' and not isinstance(value,str):
                        raise ValueError('上下文数值不能当作结构标签')
                    source_accounted[name].add(item['src'])
                    if role=='unplaced':unplaced.append({'sheet':name,**item,'value':value})
            populated={c.coordinate for row in src for c in row if c.value is not None}
            coverage.append({'sheet':name,'mode':'context','nonempty':len(populated),'accounted':len(populated & source_accounted[name])})
        for name, accounted in source_accounted.items():
            src = tables[name] if docx else wf[name]
            populated = {c.coordinate for row in src for c in row if c.value is not None}
            missing = sorted(populated-accounted)
            if missing:
                raise ValueError(f'{name} 所有分区合并后仍有 {len(missing)} 个非空单元格未处置：{missing[:20]}')
        wb.remove(blank)
        # Keep business sheets first: total-cache XML addresses are positional.
        # Published template identity sheets remain unchanged and hidden.
        for metadata_sheet in metadata_sheets:
            wb.move_sheet(metadata_sheet, offset=len(wb.worksheets)-1-wb.index(metadata_sheet))
        wb.active = 0
        for title, cells in expected.items():
            if next(d for d in details if d['sheet'] == title)['stride'] != 4:
                fit_written_text(wb[title], cells)
        wb.calculation = CalcProperties(calcId=0, fullCalcOnLoad=True)
        output.parent.mkdir(parents=True, exist_ok=True)
        candidate = job / "candidate.xlsx"
        candidate.parent.mkdir(parents=True, exist_ok=True)
        wb.save(candidate)
        cache_totals(candidate, caches)
        check = load_workbook(candidate, data_only=False)
        check_values = load_workbook(candidate, data_only=True)
        try:
            for title, cells in metadata_values.items():
                if check[title].sheet_state == 'visible' or cells != [
                    (c.coordinate, c.value, c.data_type)
                    for row in check[title] for c in row if c.value is not None
                ]:
                    raise ValueError("系统隐藏元数据保存后不一致：" + title)
            for title, cells in expected.items():
                for coord, value in cells.items():
                    if not same(check[title][coord].value, value):
                        raise ValueError(f"保存后逐格比对失败：{title}!{coord}")
            for title, cells in protected.items():
                for coord, value in cells.items():
                    if check[title][coord].value != value:
                        raise ValueError(f"静态模板标签改变：{title}!{coord}")
            for i, detail in enumerate(details):
                for coord, value in caches.get(f"xl/worksheets/sheet{i+1}.xml", {}).items():
                    if not same(check_values[detail["sheet"]][coord].value, value):
                        raise ValueError("合计缓存保存后比对失败")
                ws = check[detail["sheet"]]
                check_inline_lists(ws)
                if detail.get("mode") == "single_group_test":
                    from openpyxl.worksheet.cell_range import CellRange
                    from openpyxl.worksheet.print_settings import PrintArea
                    areas = list(PrintArea.from_string(str(ws.print_area)).ranges)
                    if not areas or any(not any(coord in area for area in areas)
                                        for coord in expected[detail["sheet"]]):
                        raise ValueError("单组检测打印范围未覆盖全部写入内容")
                    if any(not any(CellRange(str(merged)).issubset(area) for area in areas)
                           for merged in ws.merged_cells.ranges):
                        raise ValueError("单组检测打印范围截断模板合并区域")
                    continue
                for col in detail['group_columns'][:detail['groups']]:
                    for row in range(detail["first"], detail["last"]+1):
                        addr = f"{get_column_letter(col)}{row}"
                        if not any(addr in dv.sqref and dv.type == "custom" for dv in ws.data_validations.dataValidation):
                            raise ValueError("配方验证范围缺失：" + addr)
        finally:
            check.close()
            check_values.close()
        report = {"coverage": coverage, "sheets": details, "unplaced": unplaced,
                  "status": "review_required" if source_conflicts else "validated",
                  "source_sha256": sha, "template_sha256": template_sha,
                  "plan_sha256": plan_sha, "output_sha256": digest(candidate),
                  "human_review": "pending",
                  'source_conflicts': source_conflicts, 'reported_totals': reported_totals, 'recipe_conversions': recipe_conversions,
                  'recipe_name_conversions': recipe_name_conversions,
                  'derived_fields': derived_fields,
                  "limitations": "逐格核对验证计划的执行，不证明人工语义映射正确；仅对生成的数字 SUM 合计构建缓存，不是通用公式引擎。"}
        # Each receipt must retain its own report when the same source is mapped again.
        receipt_key = hashlib.sha256((plan_sha + ":" + report["output_sha256"]).encode('ascii')).hexdigest()
        verification_path = job / "verifications" / (receipt_key + ".json")
        if verification_path.exists():
            if read_json(verification_path) != report:
                raise ValueError("相同产物指纹的既有核验报告不一致，停止覆盖")
        else:
            write_json(verification_path, report)
        write_json(job / "verification.json", report)
        os.replace(candidate, output)
        result = {"stage": "review_required" if source_conflicts else "validated", "source": relposix(source, root),
                  "source_sha256": sha, "template_sha256": template_sha, "plan_sha256": plan_sha,
                  "engine_sha256": engine_sha, "output": relposix(output, root),
                  "output_sha256": digest(output), "sheets": len(details), "unplaced_cells": len(unplaced),
                  'source_conflicts': len(source_conflicts),
                  "verification": relposix(verification_path, root)}
        write_json(status_path, result)
        clear_failure(root, plan["source"], "execute")
        return {"cache_hit": False, **result}
    finally:
        if wf is not None:
            wf.close()
        if wv is not None:
            wv.close()
        wb.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root")
    parser.add_argument("--plan", required=True)
    parser.add_argument("--output")
    args = parser.parse_args()
    started = time.perf_counter()
    try:
        result = execute(workspace(args.root), args.plan, args.output)
        result["elapsed_seconds"] = round(time.perf_counter()-started, 3)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as e:
        try:
            record_failure(workspace(args.root), read_json(args.plan)["source"], "execute", e)
        except Exception:
            pass
        print(json.dumps({"ok": False, "error": str(e), "action": "修正计划或记录阻塞；不要反复重建转换器"}, ensure_ascii=False))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
