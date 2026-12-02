"""Fold-local preprocessing and diagnostics for freely selected table columns."""
from __future__ import annotations

from collections import defaultdict
import re
from typing import Any

import numpy as np
from scipy.special import softmax
from sklearn.base import BaseEstimator, RegressorMixin, TransformerMixin
from sklearn.ensemble import ExtraTreesRegressor, RandomForestClassifier, RandomForestRegressor, VotingRegressor
from sklearn.feature_extraction import DictVectorizer
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
from sklearn.metrics import accuracy_score, f1_score, log_loss, mean_absolute_error, mean_squared_error, r2_score
from sklearn.metrics.pairwise import manhattan_distances
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler


def checked_value(value: Any, numeric: bool) -> tuple[Any, str | None]:
    if value is None or isinstance(value, str) and not value.strip():
        return None, "missing"
    if numeric:
        try:
            if isinstance(value, str) and not re.fullmatch(r"[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?", value.strip()):
                return None, "invalid"
            number = float(value)
            if isinstance(value, bool) or not np.isfinite(number):
                return None, "invalid"
            return number, None
        except (ValueError, TypeError, OverflowError):
            return None, "invalid"
    if isinstance(value, (dict, list, bool)):
        return None, "invalid"
    return str(value).strip(), None


def prepare_data(x_columns: list[dict], y_column: dict, rows: list[dict]) -> tuple[np.ndarray, np.ndarray, dict]:
    columns = x_columns + [y_column]
    fields = [dict(code=c["code"], name=c.get("name") or c["code"], role="Y" if i == len(x_columns) else "X",
                   missingCount=0, invalidCount=0, distinctCount=0)
              for i, c in enumerate(columns)]
    features, targets, source_experiments, synthesis_experiments = [], [], [], []
    groups: dict[tuple, list[dict]] = defaultdict(list)
    distinct = [set() for _ in columns]
    for index, row in enumerate(rows):
        values = row.get("values", {}) if isinstance(row, dict) else {}
        if not isinstance(values, dict):
            values = {}
        cleaned = []
        valid = True
        for column, field in zip(columns, fields):
            value, problem = checked_value(values.get(column["code"]), column.get("kind") == "NUMERIC")
            cleaned.append(value)
            if problem:
                field[f"{problem}Count"] += 1
                valid = False
        if not valid:
            continue
        record = dict(zip([c["code"] for c in x_columns], cleaned[:-1]))
        features.append(record)
        targets.append(cleaned[-1])
        source_experiments.append(str(row.get("sourceExperimentId") or ""))
        synthesis_experiments.append(str(row.get("synthesisExperimentId") or ""))
        for items, value in zip(distinct, cleaned):
            items.add(value)
        groups[tuple(cleaned[:-1])].append(dict(
            label=row.get("label") or row.get("title") or f"第 {index + 1} 条记录",
            source=row.get("sourceDatasetName") or "", result=cleaned[-1],
        ))
    for field, items in zip(fields, distinct):
        field["distinctCount"] = len(items)
    conflicts = [(key, items) for key, items in groups.items() if len({item["result"] for item in items}) > 1]
    checks = dict(
        selectedRowCount=len(rows), usableRowCount=len(targets), excludedRowCount=len(rows) - len(targets),
        sourceExperimentIds=source_experiments,
        synthesisExperimentIds=synthesis_experiments,
        fields=fields,
        constantXColumns=[dict(code=f["code"], name=f["name"]) for f in fields[:-1] if f["distinctCount"] == 1],
        duplicateInputGroupCount=sum(len(items) > 1 for items in groups.values()),
        conflictingInputGroupCount=len(conflicts),
        conflictingRowCount=sum(len(items) for _, items in conflicts),
        conflictingExamples=[dict(inputs=dict(zip([c["code"] for c in x_columns], key)),
                                  results=list(dict.fromkeys(item["result"] for item in items)),
                                  records=items[:5], rowCount=len(items)) for key, items in conflicts[:5]],
    )
    return np.asarray(features, dtype=object), np.asarray(targets, dtype=float if y_column["kind"] == "NUMERIC" else str), checks


def validation_groups(features: list[dict] | np.ndarray, experiment_ids: list[str],
                      synthesis_ids: list[str] | None = None) -> tuple[np.ndarray, str]:
    """Keep both replicates and all groups from one source experiment in one fold."""
    parent = list(range(len(features)))
    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index
    seen_x, seen_experiments = {}, {}
    for index, row in enumerate(features):
        key = tuple(sorted(row.items()))
        if key in seen_x:
            parent[find(index)] = find(seen_x[key])
        else:
            seen_x[key] = index
        for ids_for_source in (experiment_ids, synthesis_ids or []):
            experiment = ids_for_source[index] if index < len(ids_for_source) else ""
            if experiment:
                if experiment in seen_experiments:
                    parent[find(index)] = find(seen_experiments[experiment])
                else:
                    seen_experiments[experiment] = index
    roots = [find(index) for index in range(len(features))]
    ids = {root: index for index, root in enumerate(dict.fromkeys(roots))}
    grouping = "EXPERIMENT_AND_IDENTICAL_X" if seen_experiments else "IDENTICAL_X"
    return np.asarray([ids[root] for root in roots]), grouping


class NonConstantFeatures(TransformerMixin, BaseEstimator):
    """Remove constant encoded columns, keeping an intercept-only fold trainable."""

    def fit(self, x: np.ndarray, y: Any = None) -> NonConstantFeatures:
        self.support_ = np.ptp(x, axis=0) > 0
        if not self.support_.any():
            self.support_[:] = True
        return self

    def transform(self, x: np.ndarray) -> np.ndarray:
        return np.asarray(x)[:, self.support_]


class WorkbenchGaussianProcess(GaussianProcessRegressor):
    """Build an ARD kernel after this fold's category encoding determines its width."""

    def __init__(self, random_state: int = 17, noise_level: float = .01, n_restarts_optimizer: int = 2):
        self.noise_level = noise_level
        super().__init__(normalize_y=True, random_state=random_state, n_restarts_optimizer=n_restarts_optimizer)

    def fit(self, x: np.ndarray, y: np.ndarray) -> WorkbenchGaussianProcess:
        self.kernel = (ConstantKernel(1, (1e-3, 1e3)) * Matern(length_scale=np.ones(x.shape[1]), nu=2.5)
                       + WhiteKernel(self.noise_level, (1e-8, .5)))
        return super().fit(x, y)


class RecipeComposition(TransformerMixin, BaseEstimator):
    def __init__(self, families: tuple[tuple[int, ...], ...], family_weight: float = 1.0):
        self.families = families
        self.family_weight = family_weight

    def fit(self, x: np.ndarray, y: Any = None) -> RecipeComposition:
        return self

    def transform(self, x: np.ndarray) -> np.ndarray:
        masses = np.asarray(x, dtype=float) / 100
        family_masses = [masses[:, index].sum(axis=1) * self.family_weight for index in self.families]
        return np.column_stack((masses, *family_masses))


class RecipeSimilarityRegressor(RegressorMixin, BaseEstimator):
    def __init__(self, decay: float = 3.0):
        self.decay = decay

    def fit(self, x: np.ndarray, y: np.ndarray) -> RecipeSimilarityRegressor:
        self.recipes_ = np.asarray(x, dtype=float)
        self.targets_ = np.asarray(y, dtype=float)
        return self

    def predict(self, x: np.ndarray) -> np.ndarray:
        distances = manhattan_distances(x, self.recipes_)
        return softmax(-self.decay * distances, axis=1) @ self.targets_


def recipe_candidates(columns: list[dict], count: int, seed: int, threads: int) -> list[tuple[str, dict, Pipeline]]:
    if not columns or count > 1000 or not all(
        c.get("kind") == "NUMERIC" and c.get("compositionBasis") == "MASS_PERCENT" and c.get("unit") == "%"
        for c in columns
    ):
        return []
    # DictVectorizer puts numeric columns in code order. Prefix sums retain
    # some overlap when a batch uses a grade that was missing from training.
    groups: dict[str, list[int]] = defaultdict(list)
    for index, column in enumerate(sorted(columns, key=lambda c: c["code"])):
        name = str(column.get("materialCode") or column.get("name") or "").strip()
        prefix = re.match(r"^([A-Za-z]+)[-\uff0d]", name)
        groups[prefix[1].upper() if prefix else "OTHER"].append(index)
    families = tuple(tuple(indexes) for indexes in groups.values())

    def recipe(weight: float, estimator: Any) -> Pipeline:
        return Pipeline([("composition", RecipeComposition(families, weight)), ("estimator", estimator)])

    def pipeline(model: Pipeline) -> Pipeline:
        return Pipeline([("vectorizer", DictVectorizer(sparse=False)), ("recipe", model)])

    blend = VotingRegressor([
        ("similarity", recipe(2.0, RecipeSimilarityRegressor(8.0))),
        ("ridge", recipe(1.0, Ridge(alpha=.01))),
    ], weights=[.75, .25])

    return [
        ("RECIPE_SIMILARITY", {"familyWeight": 2.0, "decay": decay},
         pipeline(recipe(2.0, RecipeSimilarityRegressor(decay)))) for decay in (3.0, 8.0)
    ] + [
        ("EXTRA_TREES", {"minSamplesLeaf": 2, "familyWeight": 1.0},
         pipeline(recipe(1.0, ExtraTreesRegressor(n_estimators=128, min_samples_leaf=2, random_state=seed, n_jobs=threads)))),
        ("RECIPE_BLEND", {"decay": 8.0, "ridgeAlpha": .01, "ridgeWeight": .25}, pipeline(blend)),
    ]


def candidates(numeric: bool, count: int, minimum_train_count: int, seed: int, threads: int,
               feature_count: int = 1) -> list[tuple[str, dict, Pipeline]]:
    result = []

    def add(name: str, params: dict, estimator: Any) -> None:
        # Every learned transformation is cloned and fitted inside each training fold.
        pipeline = Pipeline([("vectorizer", DictVectorizer(sparse=False)), ("nonconstant", NonConstantFeatures()),
                             ("scaler", StandardScaler()), ("estimator", estimator)])
        result.append((name, params, pipeline))

    if numeric:
        add("LINEAR_REGRESSION", {}, LinearRegression())
        for alpha in (.01, 1., 10.):
            add("RIDGE", {"alpha": alpha}, Ridge(alpha=alpha))
        if count <= 200 and feature_count <= 60:
            for noise in (.01, .1):
                add("GAUSSIAN_PROCESS", {"noiseLevel": noise, "optimizerRestarts": 2},
                    WorkbenchGaussianProcess(random_state=seed, noise_level=noise))
    else:
        for c in (1., 10.):
            add("LOGISTIC_REGRESSION", {"C": c}, LogisticRegression(C=c, max_iter=2000, random_state=seed))

    forest = RandomForestRegressor if numeric else RandomForestClassifier
    leaves = sorted({1, max(2, min(8, minimum_train_count // 10))})
    for leaf in leaves:
        add("RANDOM_FOREST", {"minSamplesLeaf": leaf}, forest(
            n_estimators=160, min_samples_leaf=leaf, random_state=seed, n_jobs=threads))

    from lightgbm import LGBMClassifier, LGBMRegressor
    lightgbm = LGBMRegressor if numeric else LGBMClassifier
    minimum_leaf = max(1, min(20, minimum_train_count // 5))
    for leaf in sorted({minimum_leaf, max(2, minimum_leaf)}):
        num_leaves = max(3, min(15, minimum_train_count // max(2, leaf)))
        add("LIGHTGBM", {"minChildSamples": leaf, "numLeaves": num_leaves}, lightgbm(
            n_estimators=100, min_child_samples=leaf, min_data_in_bin=1, num_leaves=num_leaves,
            learning_rate=.05, reg_lambda=1, random_state=seed, n_jobs=threads, verbosity=-1))
    if not numeric:
        from catboost import CatBoostClassifier
        depth = max(2, min(6, int(np.log2(max(2, minimum_train_count)))))
        add("CATBOOST", {"depth": depth}, CatBoostClassifier(
            iterations=160, depth=depth, random_seed=seed, thread_count=threads, verbose=False))
    return result


def fitted_metrics(model: Any, x: np.ndarray, y: np.ndarray, numeric: bool, classes: list[str]) -> dict:
    predicted = model.predict(x)
    if numeric:
        return dict(mae=float(mean_absolute_error(y, predicted)), rmse=float(mean_squared_error(y, predicted) ** .5),
                    r2=float(r2_score(y, predicted)))
    local_classes = list(model.classes_)
    probabilities = model.predict_proba(x)[:, [local_classes.index(label) for label in classes]]
    return dict(accuracy=float(accuracy_score(y, predicted)), macroF1=float(f1_score(y, predicted, average="macro")),
                logLoss=float(log_loss(y, probabilities, labels=classes)))
