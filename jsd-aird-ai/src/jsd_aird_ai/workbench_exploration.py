"""Descriptive analysis on the development rows of a workbench run."""

import re
import numpy as np

from jsd_aird_ai.workbench_selection import rank_features

from jsd_aird_ai.workbench_training import CorrelationFilteredVectorizer, LongTailVectorizer


def _strength(x, y, numeric_x, numeric_y):
    """Univariate association, without using Y to change the feature pipeline."""
    if numeric_x and numeric_y:
        return "Pearson", float(np.corrcoef(x.astype(float), y.astype(float))[0, 1])
    if numeric_x or numeric_y:
        values, labels = (x, y) if numeric_x else (y, x)
        _, groups, sizes = np.unique(labels, return_inverse=True, return_counts=True)
        values = values.astype(float)
        centered = values - values.mean()
        between = np.sum(np.bincount(groups, weights=centered) ** 2 / sizes)
        return "η", float(np.sqrt(between / np.sum(centered ** 2)))
    _, a, n = np.unique(x, return_inverse=True, return_counts=True)
    _, b, m = np.unique(y, return_inverse=True, return_counts=True)
    cells, counts = np.unique(a * len(m) + b, return_counts=True)
    # Sum only observed cells, avoiding a dense contingency matrix for unique IDs.
    phi2 = np.sum(counts ** 2 / (n[cells // len(m)] * m[cells % len(m)])) - 1
    return "Cramér V", float(np.sqrt(max(0., phi2) / (min(len(n), len(m)) - 1)))


def _semantic(name, values, continuous, distinct):
    if re.search(r"编号|批号|序号|流水号|样品号|编码|(^|[ _-])id$|条码", name, re.I):
        return "标识符"
    if re.search(r"日期|时间戳|生产时间|采样时间|(^|[ _-])date$", name, re.I) or (
        not continuous and all(re.match(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}", str(v)) for v in values[:20])
    ):
        return "日期时间"
    if not continuous:
        if np.mean([len(str(v)) for v in values]) > 40 or re.search(r"备注|描述|说明", name):
            return "自由文本"
        return "高基数类别" if distinct > .85 * len(values) else "类别变量"
    if distinct == 1:
        return "常量"
    if distinct <= 2 and np.all(values == np.floor(values)):
        return "二值变量"
    return "离散变量" if distinct < 10 else "连续变量"


def explore_features(rows, target, columns, numeric_y, refs, folds, fold_sizes, split_only, seed=17):
    result = dict(rowIds=[ref["rowId"] for ref in refs], foldSizes=fold_sizes)
    numeric = tuple(c["code"] for c in columns if c["kind"] == "NUMERIC")
    if split_only:
        return result
    # Use the actual fitted filters for suggestions. Never reuse these fitted objects for CV.
    redundant = {}
    if 1 < len(numeric) <= 200:
        filtered = CorrelationFilteredVectorizer(numeric).fit(rows)
        redundant = filtered.redundant_with_
    tails = LongTailVectorizer(numeric).fit(rows).transformed_features_ if numeric else {}
    fields, matrix, discrete, ranked = [], [], [], []
    for column in columns:
        code = column["code"]
        values = np.asarray([row[code] for row in rows])
        distinct = len(np.unique(values))
        number = code in numeric
        semantic = _semantic(column.get("name") or code, values, number, distinct)
        field = dict(code=code, distinct=distinct, semantic=semantic,
                     dataType=("整数" if np.all(values == np.floor(values)) else "浮点数") if number else "类别")
        if semantic not in ("标识符", "日期时间", "自由文本", "高基数类别"):
            ranked.append(field)
            matrix.append(values.astype(float) if number else np.unique(values, return_inverse=True)[1])
            discrete.append(not number or distinct <= 2)
        if number and distinct > 1:
            centered = values - values.mean()
            spread = float(np.std(values, ddof=1))
            if spread > 0:
                field["profileSkew"] = float(np.mean((centered / spread) ** 3))
            q1, q3 = np.percentile(values, [25, 75])
            margin = 1.5 * (q3 - q1)
            low, high = float(q1 - margin), float(q3 + margin)
            indices = np.flatnonzero((values < low) | (values > high))
            field["iqr"] = dict(lower=low, upper=high, count=len(indices),
                                rows=[dict(label=refs[i]["label"], rowId=refs[i]["rowId"], value=float(values[i]))
                                      for i in indices[:100]])
        if distinct > 1:
            measure, strength = _strength(values, target, code in numeric, numeric_y)
            if np.isfinite(strength):
                field.update(measure=measure, strength=strength)
        if code in redundant:
            field.update(redundantWith=redundant[code])
        if code in tails:
            field.update(skew=tails[code])
        fields.append(field)
    if matrix and len(matrix) <= 80:
        mi, order, scores = rank_features(np.column_stack(matrix), target, not numeric_y, seed, len(matrix), discrete)
        for item, value in zip(ranked, mi):
            item["mi"] = float(value)
        for rank, (index, score) in enumerate(zip(order, scores), 1):
            ranked[index].update(mrmrRank=rank, mrmr=score)
    elif len(matrix) > 80:
        result["rankingNotice"] = "互信息和 mRMR 排名最多支持 80 项分析特征。"
    result.update(fields=sorted(fields, key=lambda f: -abs(f.get("strength", 0))),
                  correlationAvailable=len(numeric) <= 200)
    return result
