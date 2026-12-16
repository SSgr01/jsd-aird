"""Deterministic recipe feature definitions shared by training and prediction."""

import math

import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin

from jsd_aird_ai.errors import ErrorCode, FormulaModelError


NICKEL_RECIPE = "NICKEL_PASTE_V1"
NICKEL_INPUTS = (
    "C052", "BT001-T024", "BT002-T025", "B009a", "E30", "E29", "VZ1a", "VZ1b",
    "VZ2", "B009b", "B011", "A031", "A035", "B029", "B009c", "BT003", "E37",
    "V1", "V2", "V3", "B032", "B009", "E38", "STD10", "STD300", "STD200",
)


def _nickel_template():
    def add(*args):
        return ["sum", *args]

    def mul(a, b):
        return ["multiply", a, b]

    def ratio(a, b):
        return ["ratio", a, b]

    steps = {
        "总投料": add(*NICKEL_INPUTS),
        "浆料一": add("BT001-T024", "BT002-T025"),
        "钡钛固体": add(mul(.41, "浆料一"), mul(.60, "BT003")),
        "浆料载液": add(mul(.59, "浆料一"), mul(.40, "BT003")),
        "无机固体": add("C052", "钡钛固体"),
        "浆料合计": add("浆料一", "BT003"),
        "VZ合计": add("VZ1a", "VZ1b", "VZ2"),
        "V合计": add("V1", "V2", "V3"),
        "STD合计": add("STD10", "STD200", "STD300"),
        "胶液合计": add("VZ合计", "V合计", "STD合计"),
        "高固胶液": add("VZ1a", "VZ1b", "VZ2", "V1"),
        "低固胶液": add("V2", "V3", "STD10", "STD200", "STD300"),
        "胶液树脂": add(mul(.17, "高固胶液"), mul(.10, "低固胶液")),
        "胶液载液": add(mul(.83, "高固胶液"), mul(.90, "低固胶液")),
        "总树脂": add("胶液树脂", "A035"),
        "A033树脂": add(mul(.085, add("VZ1a", "VZ1b")), mul(.10, "V2")),
        "A032树脂": add(mul(.085, "VZ1a"), mul(.07, "V3")),
        "A013树脂": add(mul(.17, "V1"), mul(.03, "V3")),
        "A011树脂": add(mul(.14, "VZ2"), mul(.10, "STD10")),
        "A009树脂": mul(.03, "VZ2"),
        "200树脂": mul(.10, "STD200"),
        "300树脂": mul(.10, "STD300"),
        "共树脂": mul(.085, "VZ1b"),
        "游离溶剂": add("B009a", "B009b", "B009c", "B009"),
        "共溶剂": add("B011", "B029", "B032"),
        "分散剂": add("E29", "E30", "E37", "E38"),
        "真实液相": add("浆料载液", "胶液载液", "游离溶剂", "共溶剂"),
        "载体": add("真实液相", "总树脂", "A031", "分散剂"),
    }
    outputs = {
        "镍占比": ratio("C052", "总投料"),
        "钡钛固相占比": ratio("钡钛固体", "总投料"),
        "无机固含": ratio("无机固体", "总投料"),
        "钡钛占无机固体": ratio("钡钛固体", "无机固体"),
        "浆料一占比": ratio("浆料一", "浆料合计"),
        "BT001占比": ratio("BT001-T024", "浆料一"),
        "胶液树脂含量": ratio("胶液树脂", "总投料"),
        "树脂总含量": ratio("总树脂", "总投料"),
        "液相占比": ratio("真实液相", "总投料"),
        "聚合物浓度": ratio("总树脂", "载体"),
        "浓度平方": mul("聚合物浓度", "聚合物浓度"),
        "有效浓度": mul("聚合物浓度", "分子量指数"),
        "固相拥挤度": ["clip", ratio("无机固含", ["max", ["subtract", .75, "无机固含"], .12]), 0, 5],
        "固液耦合": mul("聚合物浓度", "无机固含"),
        "树脂占固体": ratio("总树脂", add("无机固体", "总树脂")),
        **{f"{key}份额": ratio(f"{key}树脂", "胶液树脂")
           for key in ("A033", "A032", "A013", "A011", "200", "300")},
        "混合树脂份额": ratio(add("A009树脂", "共树脂"), "胶液树脂"),
        "A035份额": ratio("A035", "总树脂"),
        "分子量指数": add(
            mul(math.log(10) / math.log(300), add("A011份额", mul(.5, ratio("A009树脂", "胶液树脂")))),
            mul(math.log(45) / math.log(300), "A013份额"),
            mul(math.log(100) / math.log(300), add("A033份额", "A032份额", ratio("共树脂", "胶液树脂"))),
            mul(math.log(200) / math.log(300), "200份额"), "300份额",
        ),
        "高分子占比": ratio(add("300树脂", "200树脂", "A033树脂", "A032树脂"), "总投料"),
        "低分子占比": ratio(add("A011树脂", "A013树脂", "A009树脂"), "总投料"),
        "分散剂包覆比": ratio("分散剂", add("无机固体", "分散剂")),
        "镍包覆比": ratio("E29", add("C052", "E29")),
        "钡钛包覆比": ["positive_ratio", add("E30", "E37", "E38"), add("钡钛固体", "E30", "E37", "E38"), "钡钛固体"],
        "A031载体占比": ratio("A031", "载体"),
        "A035载体占比": ratio("A035", "载体"),
        **{f"{key}液相占比": ratio(key, "真实液相") for key in ("游离溶剂", "B011", "B029", "B032")},
        "载液液相占比": ratio(add("浆料载液", "胶液载液"), "真实液相"),
        "A步占比": ratio(add("C052", "BT001-T024", "BT002-T025", "B009a", "E30", "E29", "VZ1a",
                           "BT003", "E38", "E37", "V1", "V2", "V3", "STD10", "STD300", "STD200"), "总投料"),
        "VZ胶液占比": ratio("VZ合计", "胶液合计"),
        "STD胶液占比": ratio("STD合计", "胶液合计"),
        "总投料对数": ["ln", "总投料"],
    }
    return {**steps, **outputs}, tuple(outputs)


def _divide(numerator, denominator, condition):
    return np.where(condition > 0, numerator / np.maximum(denominator, 1e-12), 0.)


OPERATIONS = {
    "sum": (1, 100, lambda *args: sum(args[1:], args[0])),
    "multiply": (2, 2, np.multiply),
    "subtract": (2, 2, np.subtract),
    "max": (2, 2, np.maximum),
    "clip": (3, 3, np.clip),
    "ln": (1, 1, np.log),
    "ratio": (2, 2, lambda a, b: _divide(a, b, b)),
    "positive_ratio": (3, 3, _divide),
}


class RecipeFeatures(TransformerMixin, BaseEstimator):
    def __init__(self, names, definitions, outputs, require_positive_total=False):
        self.names = names
        self.definitions = definitions
        self.outputs = outputs
        self.require_positive_total = require_positive_total

    def fit(self, x, y=None):
        return self

    def transform(self, x):
        if self.require_positive_total and ((x < 0).any() or (x.sum(axis=1) <= 0).any()):
            raise ValueError("镍浆投料需为非负数且总投料大于零")
        values = dict(zip(self.names, x.T))

        def evaluate(node):
            if isinstance(node, str):
                if node not in values:
                    values[node] = evaluate(self.definitions[node])
                return values[node]
            if isinstance(node, list):
                return OPERATIONS[node[0]][2](*(evaluate(arg) for arg in node[1:]))
            return node

        with np.errstate(divide="ignore", invalid="ignore", over="ignore"):
            derived = np.column_stack([np.broadcast_to(evaluate(key), (len(x),)) for key in self.outputs])
        if not np.isfinite(derived).all():
            raise ValueError("配方计算产生非有限值，请检查取对数的输入和公式范围")
        return np.column_stack([x, derived])


def recipe_transform(template, columns):
    names = tuple(column.get("name") for column in columns)
    if (any(column["kind"] != "NUMERIC" for column in columns)
            or any(not isinstance(name, str) or not name for name in names) or len(set(names)) != len(names)):
        raise FormulaModelError(ErrorCode.INVALID_SNAPSHOT, "配方模板需要名称唯一的数值 X")
    if template == NICKEL_RECIPE:
        if not set(NICKEL_INPUTS).issubset(names):
            raise FormulaModelError(ErrorCode.INVALID_SNAPSHOT, "镍浆模板需要全部 26 项原始投料列")
        definitions, outputs = _nickel_template()
    elif isinstance(template, dict) and template.get("version") == 1:
        definitions, outputs = template.get("definitions"), template.get("outputs")
    else:
        raise FormulaModelError(ErrorCode.INVALID_SNAPSHOT, "未知的配方模板版本")
    if (not isinstance(definitions, dict) or not 1 <= len(definitions) <= 100
            or not isinstance(outputs, (tuple, list)) or not 1 <= len(outputs) <= 66
            or any(not isinstance(key, str) or key not in definitions for key in outputs)
            or len(set(outputs)) != len(outputs) or set(definitions).intersection(names)):
        raise FormulaModelError(ErrorCode.INVALID_SNAPSHOT, "配方模板的定义或输出字段无效")
    checked = set(names)
    visiting = set()

    def visit(node, depth=0):
        if depth > 100:
            raise ValueError()
        if isinstance(node, str):
            if node in checked:
                return
            if node in visiting or node not in definitions:
                raise ValueError()
            visiting.add(node)
            visit(definitions[node], depth + 1)
            visiting.remove(node)
            checked.add(node)
        elif isinstance(node, list) and node and isinstance(node[0], str) and node[0] in OPERATIONS:
            minimum, maximum, _ = OPERATIONS[node[0]]
            if not minimum <= len(node) - 1 <= maximum:
                raise ValueError()
            for arg in node[1:]:
                visit(arg, depth + 1)
        elif type(node) not in (float, int) or not math.isfinite(node):
            raise ValueError()

    try:
        for key in definitions:
            visit(key)
    except (ValueError, OverflowError) as exc:
        raise FormulaModelError(ErrorCode.INVALID_SNAPSHOT, "配方公式含未知字段、循环依赖或无效运算") from exc
    return RecipeFeatures(names, definitions, outputs, template == NICKEL_RECIPE)
