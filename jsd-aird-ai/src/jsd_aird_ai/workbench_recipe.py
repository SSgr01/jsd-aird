"""Deterministic recipe feature definitions shared by training and prediction."""

import math

import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin

from jsd_aird_ai.errors import ErrorCode, FormulaModelError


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
            raise ValueError("原料投料需为非负数且总投料大于零")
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
        raise FormulaModelError(ErrorCode.INVALID_SNAPSHOT, "配方特征需要名称唯一的数值 X")
    if isinstance(template, dict) and template.get("version") == 1:
        definitions, outputs = template.get("definitions"), template.get("outputs")
    else:
        raise FormulaModelError(ErrorCode.INVALID_SNAPSHOT, "未知的配方特征版本")
    if (not isinstance(definitions, dict) or not 1 <= len(definitions) <= 100
            or not isinstance(outputs, (tuple, list)) or not 1 <= len(outputs) <= 66
            or any(not isinstance(key, str) or key not in definitions for key in outputs)
            or len(set(outputs)) != len(outputs) or set(definitions).intersection(names)):
        raise FormulaModelError(ErrorCode.INVALID_SNAPSHOT, "配方特征的定义或输出字段无效")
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
    positive_total = template.get("requirePositiveTotal") is True
    return RecipeFeatures(names, definitions, outputs, positive_total)
