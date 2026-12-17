"""Fold-local preprocessing and diagnostics for freely selected table columns."""
from __future__ import annotations

from collections import defaultdict
import math
import re
from typing import Any

import numpy as np
from scipy.special import softmax
from sklearn.base import BaseEstimator, RegressorMixin, TransformerMixin, clone
from sklearn.cross_decomposition import PLSRegression
from sklearn.dummy import DummyClassifier, DummyRegressor
from sklearn.ensemble import ExtraTreesRegressor, HistGradientBoostingRegressor, RandomForestClassifier, RandomForestRegressor, VotingRegressor
from sklearn.feature_selection import VarianceThreshold
from sklearn.feature_extraction import DictVectorizer
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
from sklearn.linear_model import ElasticNet, Lasso, LinearRegression, LogisticRegression, Ridge
from sklearn.metrics import accuracy_score, f1_score, log_loss, mean_absolute_error, mean_squared_error, r2_score
from sklearn.metrics.pairwise import manhattan_distances
from sklearn.model_selection import GroupShuffleSplit
from sklearn.neighbors import KNeighborsRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVR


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
    features, targets, source_experiments, synthesis_experiments, sample_refs = [], [], [], [], []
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
        sample_refs.append(dict(rowId=str(row.get("id") or ""), rowNumber=index + 1,
                                label=row.get("label") or row.get("title") or f"第 {index + 1} 条记录"))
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
        sampleRefs=sample_refs,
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
                      synthesis_ids: list[str] | None = None,
                      explicit_groups: list[str] | None = None) -> tuple[np.ndarray, str]:
    """Keep both replicates and all groups from one source experiment in one fold."""
    parent = list(range(len(features)))
    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index
    seen_x, seen_experiments, seen_groups = {}, {}, {}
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
        if explicit_groups is not None:
            identifier = explicit_groups[index]
            if identifier in seen_groups:
                parent[find(index)] = find(seen_groups[identifier])
            else:
                seen_groups[identifier] = index
    roots = [find(index) for index in range(len(features))]
    ids = {root: index for index, root in enumerate(dict.fromkeys(roots))}
    grouping = "FIELD_AND_EXPERIMENT" if explicit_groups is not None else (
        "EXPERIMENT_AND_IDENTICAL_X" if seen_experiments else "IDENTICAL_X")
    return np.asarray([ids[root] for root in roots]), grouping


def independent_split(groups: np.ndarray, seed: int, test_fraction: float = .2) -> tuple[np.ndarray, np.ndarray]:
    """Choose one deterministic group split without consulting measured targets."""
    return next(GroupShuffleSplit(n_splits=1, test_size=test_fraction, random_state=seed).split(groups, groups=groups))


def independent_evaluation(model: Any, features: np.ndarray, target: np.ndarray, groups: np.ndarray,
                           test: np.ndarray, refs: list[dict], development_target: np.ndarray,
                           numeric: bool, classes: list[str], categorical_codes: list[str]) -> dict:
    # The registered prediction entry point rejects unseen input categories.
    # Report them explicitly instead of silently predicting with an all-zero encoding.
    names = set(model.named_steps["vectorizer"].get_feature_names_out())
    scorable = np.asarray([index for index in test if all(
        f"{code}={features[index][code]}" in names for code in categorical_codes
    )], dtype=int)
    predictions, metrics, baseline_metrics = {}, {}, {}
    if len(scorable):
        x_test, actual = features[scorable], target[scorable]
        predicted = model.predict(x_test)
        predictions = dict(zip(scorable, predicted.tolist()))
        baseline = DummyRegressor(strategy="mean") if numeric else DummyClassifier(strategy="prior")
        baseline.fit(np.zeros((len(development_target), 1)), development_target)
        metrics = fitted_metrics(model, x_test, actual, numeric, classes, independent=True, predicted=predicted)
        baseline_metrics = fitted_metrics(baseline, np.zeros((len(scorable), 1)), actual, numeric, classes, independent=True)
    rows = []
    for index in test:
        observed, estimate = target[index].item(), predictions.get(index)
        detail = {"status": "UNKNOWN_CATEGORY"} if estimate is None else {"status": "SCORED"}
        if numeric and estimate is not None:
            detail["residual"] = observed - estimate
        rows.append(dict(refs[index], group=int(groups[index]) + 1, actual=observed, predicted=estimate, **detail))
    return dict(metrics=metrics, baselineMetrics=baseline_metrics, rows=rows,
                rowCount=len(test), scoredCount=len(scorable), groupCount=len(np.unique(groups[test])))


class NonConstantFeatures(TransformerMixin, BaseEstimator):
    """Remove constant encoded columns, keeping an intercept-only fold trainable."""

    def fit(self, x: np.ndarray, y: Any = None) -> NonConstantFeatures:
        self.support_ = np.ptp(x, axis=0) > 0
        if not self.support_.any():
            self.support_[:] = True
        return self

    def transform(self, x: np.ndarray) -> np.ndarray:
        return np.asarray(x)[:, self.support_]


class CorrelationFilteredVectorizer(DictVectorizer):
    """Fit redundancy filtering on the same rows as the encoder, never on validation rows."""

    def __init__(self, numeric_codes: tuple[str, ...], threshold: float = .98):
        super().__init__(sparse=False)
        self.numeric_codes = numeric_codes
        self.threshold = threshold

    def fit(self, x, y=None):
        super().fit(x, y)
        self.dropped_features_ = []
        self.redundant_with_ = {}
        numeric = [code for code in self.numeric_codes if code in self.vocabulary_]
        if len(numeric) < 2:
            return self
        matrix = np.asarray([[row[code] for code in numeric] for row in x], dtype=float)
        selected = []
        with np.errstate(invalid="ignore", divide="ignore"):
            correlations = np.abs(np.corrcoef(matrix, rowvar=False))
        for index, code in enumerate(numeric):
            match = next((keep for keep in selected if correlations[index, keep] >= self.threshold), None)
            if match is not None:
                self.dropped_features_.append(code)
                self.redundant_with_[code] = numeric[match]
            else:
                selected.append(index)
        keep = [name not in self.dropped_features_ for name in self.feature_names_]
        self.restrict(keep)
        return self

    def fit_transform(self, x, y=None):
        return self.fit(x, y).transform(x)


class LongTailVectorizer(TransformerMixin, BaseEstimator):
    """Fit log1p on sufficiently varied, nonnegative, skewed numeric inputs."""

    minimum_samples = 12
    minimum_distinct = 10
    minimum_skew = 1.5

    def __init__(self, numeric_codes: tuple[str, ...], remove_correlated: bool = False):
        self.numeric_codes = numeric_codes
        self.remove_correlated = remove_correlated

    def fit(self, x, y=None):
        self.encoder_ = (CorrelationFilteredVectorizer(self.numeric_codes) if self.remove_correlated
                         else DictVectorizer(sparse=False))
        self.encoder_.fit(x)
        self.dropped_features_ = getattr(self.encoder_, "dropped_features_", [])
        self.transformed_features_: dict[str, float] = {}
        if len(x) >= self.minimum_samples:
            for code in self.numeric_codes:
                if code not in self.encoder_.vocabulary_:
                    continue
                values = np.asarray([row[code] for row in x], dtype=float)
                if values.min() < 0 or np.unique(values).size < self.minimum_distinct:
                    continue
                scaled = values / values.max()
                centered = scaled - scaled.mean()
                spread = np.std(centered, ddof=1)
                if spread:
                    skew = float(np.mean((centered / spread) ** 3))
                    if abs(skew) >= self.minimum_skew:
                        self.transformed_features_[code] = skew
        self.log_indices_ = [self.encoder_.vocabulary_[code] for code in self.transformed_features_]
        return self

    def get_feature_names_out(self):
        return self.encoder_.get_feature_names_out()

    def raw_transform(self, x):
        return self.encoder_.transform(x)

    def transform_matrix(self, raw: np.ndarray) -> np.ndarray:
        if not self.log_indices_:
            return raw
        transformed = raw.copy()
        values = raw[:, self.log_indices_]
        # Preserve monotonicity for unseen negative values. These values are
        # outside the original training range and remain visible to domain checks.
        transformed[:, self.log_indices_] = np.sign(values) * np.log1p(np.abs(values))
        return transformed

    def transform(self, x):
        return self.transform_matrix(self.raw_transform(x))


def numeric_associations(features: np.ndarray, target: np.ndarray, columns: list[dict]) -> list[dict]:
    result = []
    for column in columns:
        if column.get("kind") != "NUMERIC":
            continue
        code = column["code"]
        values = np.asarray([row[code] for row in features], dtype=float)
        if np.ptp(values) == 0:
            continue
        value = float(np.corrcoef(values, target)[0, 1])
        if np.isfinite(value):
            result.append(dict(code=code, name=column.get("name") or code, r=value))
    return sorted(result, key=lambda item: abs(item["r"]), reverse=True)[:10]


def fit_candidate(estimator: Pipeline, x: np.ndarray, y: np.ndarray, groups: np.ndarray | None = None) -> Pipeline:
    fitted = clone(estimator)
    if groups is None:
        return fitted.fit(x, y)
    _, membership, sizes = np.unique(groups, return_inverse=True, return_counts=True)
    weights = len(y) / (len(sizes) * sizes[membership])
    return fitted.fit(x, y, **{f"{estimator.steps[-1][0]}__sample_weight": weights})


class ExtraTreesTargets(RegressorMixin, BaseEstimator):
    def __init__(self, trees, depth, leaf, features, seed, threads, log_weight=None):
        self.trees = trees
        self.depth = depth
        self.leaf = leaf
        self.features = features
        self.seed = seed
        self.threads = threads
        self.log_weight = log_weight

    def fit(self, x, y, sample_weight=None):
        targets = (y,) if self.log_weight is None else (y, np.log(y))
        self.branches_ = []
        for values in targets:
            mean, scale = float(np.mean(values)), float(np.std(values)) or 1.
            forest = ExtraTreesRegressor(n_estimators=self.trees, max_depth=self.depth, min_samples_leaf=self.leaf,
                                         max_features=self.features, random_state=self.seed, n_jobs=self.threads)
            forest.fit(x, (values - mean) / scale, sample_weight=sample_weight)
            self.branches_.append((forest, mean, scale))
        return self

    def predict(self, x):
        values = [reg.predict(x) * scale + mean for reg, mean, scale in self.branches_]
        if self.log_weight is None:
            return values[0]
        raw = np.maximum(values[0], 1e-9)
        log = np.exp(np.clip(values[1], -20., 25.))
        return (1. - self.log_weight) * raw + self.log_weight * log


def extra_trees_candidate(settings: dict, threads: int, dual: bool):
    trees = settings.get("nEstimators", 180)
    depth = settings.get("maxDepth", 0)
    leaf = settings.get("minSamplesLeaf", 1)
    features = settings.get("maxFeatures", .75)
    seed = settings.get("seed", 20261206)
    weight = settings.get("logWeight", .5)
    if (type(trees) is not int or not 1 <= trees <= 1000 or type(depth) is not int or not 0 <= depth <= 128
            or type(leaf) is not int or not 1 <= leaf <= 100 or type(seed) is not int or not 0 <= seed < 2 ** 32
            or type(features) not in (float, int) or not 0 < features <= 1
            or type(weight) not in (float, int) or not 0 < weight < 1):
        raise ValueError("ExtraTrees 固定参数超出范围")
    estimator = ExtraTreesTargets(trees, depth or None, leaf, features, seed, threads, weight if dual else None)
    params = dict(nEstimators=trees, maxDepth=depth, minSamplesLeaf=leaf, maxFeatures=features, seed=seed)
    if dual:
        params["logWeight"] = weight
    # Preserve the X order for seeded feature sampling, including precomputed columns.
    return ("EXTRA_TREES", params, Pipeline([("vectorizer", DictVectorizer(sparse=False, sort=False)),
        ("nonconstant", VarianceThreshold(1e-15)), ("scaler", StandardScaler()), ("estimator", estimator)]))


class WorkbenchGaussianProcess(GaussianProcessRegressor):
    """Build an ARD kernel after this fold's category encoding determines its width."""

    def __init__(self, random_state: int = 17, noise_level: float = .01, n_restarts_optimizer: int = 2,
                 length_scale: float = 1., kernel_type: str = "matern"):
        self.noise_level = noise_level
        self.length_scale = length_scale
        self.kernel_type = kernel_type
        super().__init__(normalize_y=True, random_state=random_state, n_restarts_optimizer=n_restarts_optimizer)

    def fit(self, x: np.ndarray, y: np.ndarray) -> WorkbenchGaussianProcess:
        from sklearn.gaussian_process.kernels import RBF
        scales = np.full(x.shape[1], self.length_scale)
        kernel = RBF(length_scale=scales) if self.kernel_type == "rbf" else Matern(length_scale=scales, nu=2.5)
        self.kernel = (ConstantKernel(1, (1e-3, 1e3)) * kernel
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


def workbench_pipeline(estimator: Any) -> Pipeline:
    return Pipeline([("vectorizer", DictVectorizer(sparse=False)), ("nonconstant", NonConstantFeatures()),
                     ("scaler", StandardScaler()), ("estimator", estimator)])


_SEED = (17, 0, 2 ** 32 - 1)
_TREE_COUNT = (160, 1, 1000)
_LEARNING_RATE = (.05, .001, 1.)
_ALPHA = (1., .000001, 10000.)

# Defaults and bounds for explicitly selected candidates. Existing automatic presets
# are kept separate so old drafts and unconfigured searches retain their behavior.
FIXED_PARAMETERS = {
    "RIDGE": {"alpha": _ALPHA},
    "LASSO": {"alpha": _ALPHA, "maxIter": (5000, 100, 20000)},
    "ELASTIC_NET": {"alpha": _ALPHA, "l1Ratio": (.5, 0., 1.), "maxIter": (5000, 100, 20000)},
    "SVR": {"kernel": ("rbf", "linear"), "C": (10., .001, 10000.), "epsilon": (.1, 0., 100000.),
            "gammaMode": ("scale", "auto", "fixed"), "gamma": (.1, .000001, 100.)},
    "KNN": {"neighbors": (5, 1, 100), "weights": ("distance", "uniform"), "p": (2, 1, 2)},
    "PLS": {"components": (2, 1, 32), "maxIter": (500, 50, 5000)},
    "GAUSSIAN_PROCESS": {"kernel": ("matern", "rbf"), "lengthScale": (1., .001, 1000.),
                         "noiseLevel": (.01, .000001, .5), "optimizerRestarts": (2, 0, 5), "seed": _SEED},
    "RANDOM_FOREST": {"nEstimators": _TREE_COUNT, "maxDepth": (0, 0, 128),
                      "minSamplesLeaf": (1, 1, 100), "maxFeatures": (1., .01, 1.), "seed": _SEED},
    "LIGHTGBM": {"nEstimators": (100, 1, 1000), "learningRate": _LEARNING_RATE, "numLeaves": (15, 2, 256),
                 "maxDepth": (0, 0, 64), "minChildSamples": (10, 1, 200), "regLambda": (1., 0., 1000.), "seed": _SEED},
    "HIST_GRADIENT_BOOSTING": {"maxIter": (100, 1, 1000), "learningRate": _LEARNING_RATE,
                               "maxLeafNodes": (15, 2, 256), "minSamplesLeaf": (10, 1, 200),
                               "l2Regularization": (1., 0., 1000.), "seed": _SEED},
    "CATBOOST": {"iterations": _TREE_COUNT, "depth": (4, 1, 10), "learningRate": _LEARNING_RATE,
                 "l2LeafReg": (3., 0., 1000.), "seed": _SEED},
    "LOGISTIC_REGRESSION": {"C": (1., .001, 10000.), "maxIter": (2000, 100, 20000), "seed": _SEED},
}
ADDITIONAL_REGRESSION = {"LASSO", "ELASTIC_NET", "SVR", "KNN", "PLS", "HIST_GRADIENT_BOOSTING", "CATBOOST"}


def fixed_candidate(name: str, settings: dict, numeric: bool, threads: int, seed: int,
                    minimum_train_count: int, feature_count: int) -> tuple[str, dict, Pipeline]:
    fields = FIXED_PARAMETERS[name]
    if not isinstance(settings, dict) or settings.keys() - fields.keys():
        raise ValueError("包含未知参数")
    values = {}
    for key, bounds in fields.items():
        default = bounds[0]
        value = settings.get(key, seed if key == "seed" else default)
        if isinstance(default, str):
            valid = isinstance(value, str) and value in bounds
        else:
            valid = ((type(value) is int if type(default) is int else type(value) in (int, float))
                     and bounds[1] <= value <= bounds[2] and math.isfinite(value))
        if not valid:
            raise ValueError(f"{key} 超出允许范围")
        values[key] = value
    p = values
    if name == "RIDGE":
        model = Ridge(alpha=p["alpha"])
    elif name == "LASSO":
        model = Lasso(alpha=p["alpha"], max_iter=p["maxIter"])
    elif name == "ELASTIC_NET":
        model = ElasticNet(alpha=p["alpha"], l1_ratio=p["l1Ratio"], max_iter=p["maxIter"])
    elif name == "SVR":
        model = SVR(kernel=p["kernel"], C=p["C"], epsilon=p["epsilon"],
                    gamma=p["gamma"] if p["gammaMode"] == "fixed" else p["gammaMode"], cache_size=128)
    elif name == "KNN":
        if p["neighbors"] > minimum_train_count:
            raise ValueError(f"邻居数不能超过最小训练折的 {minimum_train_count} 条样本")
        model = KNeighborsRegressor(n_neighbors=p["neighbors"], weights=p["weights"], p=p["p"], n_jobs=threads)
    elif name == "PLS":
        limit = min(minimum_train_count, feature_count)
        if p["components"] > limit:
            raise ValueError(f"当前训练折或特征数最多支持 {limit} 个成分")
        model = PLSRegression(n_components=p["components"], max_iter=p["maxIter"], scale=False)
    elif name == "GAUSSIAN_PROCESS":
        model = WorkbenchGaussianProcess(random_state=p["seed"], noise_level=p["noiseLevel"],
                                        n_restarts_optimizer=p["optimizerRestarts"],
                                        length_scale=p["lengthScale"], kernel_type=p["kernel"])
    elif name == "RANDOM_FOREST":
        forest = RandomForestRegressor if numeric else RandomForestClassifier
        model = forest(n_estimators=p["nEstimators"], max_depth=p["maxDepth"] or None,
                       min_samples_leaf=p["minSamplesLeaf"], max_features=p["maxFeatures"],
                       random_state=p["seed"], n_jobs=threads)
    elif name == "LIGHTGBM":
        from lightgbm import LGBMClassifier, LGBMRegressor
        if p["maxDepth"] and p["numLeaves"] > 2 ** p["maxDepth"]:
            raise ValueError("叶节点数不得超过 2 的最大深度次方")
        lightgbm = LGBMRegressor if numeric else LGBMClassifier
        model = lightgbm(n_estimators=p["nEstimators"], learning_rate=p["learningRate"],
                         num_leaves=p["numLeaves"], max_depth=p["maxDepth"] or -1,
                         min_child_samples=p["minChildSamples"], min_data_in_bin=1,
                         reg_lambda=p["regLambda"], random_state=p["seed"], n_jobs=threads, verbosity=-1)
    elif name == "HIST_GRADIENT_BOOSTING":
        model = HistGradientBoostingRegressor(max_iter=p["maxIter"], learning_rate=p["learningRate"],
                                            max_leaf_nodes=p["maxLeafNodes"], min_samples_leaf=p["minSamplesLeaf"],
                                            l2_regularization=p["l2Regularization"], random_state=p["seed"],
                                            early_stopping=False)
    elif name == "CATBOOST":
        from catboost import CatBoostClassifier, CatBoostRegressor
        catboost = CatBoostRegressor if numeric else CatBoostClassifier
        model = catboost(iterations=p["iterations"], depth=p["depth"], learning_rate=p["learningRate"],
                         l2_leaf_reg=p["l2LeafReg"], random_seed=p["seed"], thread_count=threads,
                         verbose=False, allow_writing_files=False)
    else:  # LOGISTIC_REGRESSION
        model = LogisticRegression(C=p["C"], max_iter=p["maxIter"], random_state=p["seed"])
    return name, values, workbench_pipeline(model)


def candidates(numeric: bool, count: int, minimum_train_count: int, seed: int, threads: int,
               feature_count: int = 1) -> list[tuple[str, dict, Pipeline]]:
    result = []

    def add(name: str, params: dict, estimator: Any) -> None:
        # Every learned transformation is cloned and fitted inside each training fold.
        result.append((name, params, workbench_pipeline(estimator)))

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


def fitted_metrics(model: Any, x: np.ndarray, y: np.ndarray, numeric: bool, classes: list[str],
                   *, independent: bool = False, predicted: np.ndarray | None = None) -> dict:
    if predicted is None:
        predicted = model.predict(x)
    if numeric:
        result = dict(mae=float(mean_absolute_error(y, predicted)), rmse=float(mean_squared_error(y, predicted) ** .5))
        if independent:
            result["bias"] = float(np.mean(y - predicted))
        if not independent or np.unique(y).size > 1:
            result["r2"] = float(r2_score(y, predicted))
        return result
    local_classes = list(model.classes_)
    probabilities = model.predict_proba(x)[:, [local_classes.index(label) for label in classes]]
    return dict(accuracy=float(accuracy_score(y, predicted)), macroF1=float(f1_score(y, predicted, average="macro")),
                logLoss=float(log_loss(y, probabilities, labels=classes)))
