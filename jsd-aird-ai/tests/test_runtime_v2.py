from __future__ import annotations

import hashlib
import io
import json
import math
from pathlib import Path
from zipfile import ZipFile

import joblib
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from fastapi.testclient import TestClient

from jsd_aird_ai.api import create_app
from jsd_aird_ai.service_v2 import FormulaModelV2Service
from jsd_aird_ai.settings import Settings


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def parquet(rows: list[dict]) -> bytes:
    target = io.BytesIO()
    pq.write_table(pa.Table.from_pylist(rows), target)
    return target.getvalue()


def artifact(path: Path, data: bytes) -> dict:
    path.write_bytes(data)
    return {"url": path.as_uri(), "sha256": sha(data)}


def payload(tmp_path: Path, value_type: str = "CONTINUOUS") -> dict:
    rows = []
    sources = []
    labels = ["LOW", "MEDIUM", "HIGH"] if value_type in {"ORDINAL", "CATEGORICAL"} else ["FAIL", "PASS"]
    for index in range(24):
        total = 98.8 if index == 0 else 100.0
        rows.append({
            "row_id": f"row-{index}",
            "formula_json": json.dumps({"basis": "MASS_PERCENT", "recordedTotal": total,
                                          "components": [{"materialId": "m1", "ratio": 30 + index, "unit": "%", "amountKnown": True}]}),
            "inputs_json": json.dumps({"temperature": 20 + index % 4, "substrate": "PET" if index % 2 else "PC"}),
            "target_numeric": float(index * 1.5) if value_type == "CONTINUOUS" else None,
            "target_label": labels[index % 2] if value_type != "CONTINUOUS" else None,
        })
        sources.append({"row_id": f"row-{index}", "formula_lineage": f"formula-{index // 2}",
                        "source_context": f"source-{index // 2}", "sample_id": f"sample-{index}"})
    rows_ref = artifact(tmp_path / "rows.parquet", parquet(rows))
    source_ref = artifact(tmp_path / "source.parquet", parquet(sources))
    snapshot_hash = "1" * 64
    manifest_ref = artifact(tmp_path / "manifest.json", json.dumps({"snapshotHash": snapshot_hash}).encode())
    classes = [] if value_type == "CONTINUOUS" else labels
    return {
        "contractVersion": "formula-model.v2", "requestId": "runtime-v2", "seed": 17,
        "snapshot": {"id": "snapshot-1", "version": 1, "sha256": snapshot_hash,
                     "manifest": manifest_ref, "rows": rows_ref, "sourceMap": source_ref},
        "context": {
            "targetDefinition": {"id": "target-v1", "version": 1, "sha256": "2" * 64,
                                 "code": "GLOSS" if value_type == "CONTINUOUS" else "UV_DRY",
                                 "valueType": value_type, "unit": "GU" if value_type == "CONTINUOUS" else None,
                                 "classes": classes, "positiveClass": "PASS" if value_type == "BINARY" else None,
                                 "observationSemantics": {}},
            "inputScheme": {"id": "scheme-1", "version": 1, "sha256": "3" * 64,
                            "targetVersionId": "target-v1", "fields": [
                                {"fieldVersionId": "formula-v1", "code": "FORMULA_COMPOSITION",
                                 "valueType": "COMPOSITION", "required": True,
                                 "acquisitionTiming": "PRE_EXPERIMENT", "encoding": {}},
                                {"fieldVersionId": "field-v1", "code": "temperature", "valueType": "NUMBER",
                                 "required": True, "acquisitionTiming": "PRE_EXPERIMENT", "encoding": {}}]},
            "materialDictionary": {"id": "dict-1", "version": 1, "sha256": "4" * 64,
                                   "materials": [{"materialId": "m1", "code": "M1", "role": "RESIN", "encoderIndex": 0}]},
            "trainingPolicy": {"id": "policy-1", "version": 1, "sha256": "6" * 64,
                               "config": {"candidateAlgorithms": ["ORDINAL_CUMULATIVE_LOGIT"] if value_type == "ORDINAL" else ["RANDOM_FOREST", "LOGISTIC_REGRESSION"],
                                          "replicateHandling": "KEEP_GROUPED"}},
        },
    }


def client(tmp_path: Path) -> TestClient:
    return TestClient(create_app(Settings(allow_file_urls=True, temporary_root=tmp_path)))






def test_modeling_workbench_trains_from_freely_selected_columns(tmp_path: Path) -> None:
    api = client(tmp_path)
    output = tmp_path / "workbench-model.zip"
    rows = [
        {"id": f"row-{index}", "values": {
            "temperature": 18 + index,
            "substrate": "PET" if index % 2 else "PC",
            "gloss": float(index * 1.7 + (index % 3)),
        }}
        for index in range(18)
    ]
    response = api.post("/internal/v2/modeling/workbench/train", json={
        "requestId": "workbench-run-1",
        "seed": 17,
        "xColumns": [
            {"code": "temperature", "name": "温度", "kind": "NUMERIC"},
            {"code": "substrate", "name": "基材", "kind": "CATEGORICAL"},
        ],
        "yColumn": {"code": "gloss", "name": "光泽", "kind": "NUMERIC", "unit": "GU"},
        "rows": rows,
        "output": output.as_uri(),
    })

    assert response.status_code == 200, response.text
    result = response.json()
    assert result["status"] == "SUCCEEDED"
    assert result["rowCount"] == len(rows)
    assert result["metrics"]["selectedAlgorithm"]
    assert result["metrics"]["mae"] >= 0
    assert result["metrics"]["comparison"]
    assert result["modelBundle"]["sha256"] == sha(output.read_bytes())


def test_independent_workbench_test_values_do_not_change_model_selection(tmp_path, monkeypatch) -> None:
    from sklearn.feature_extraction import DictVectorizer
    from sklearn.linear_model import Ridge
    from sklearn.pipeline import Pipeline

    monkeypatch.setattr("jsd_aird_ai.service_v2.workbench_candidates", lambda *args: [
        ("RIDGE", {"alpha": penalty}, Pipeline([
            ("vectorizer", DictVectorizer(sparse=False)), ("ridge", Ridge(alpha=penalty)),
        ]))
        for penalty in (.01, 100)
    ])
    rows = [
        {"id": f"{group}:{replicate}", "sourceExperimentId": str(group),
         "values": {"x": group * 2 + replicate, "category": "existing", "y": group * 5 + replicate}}
        for group in range(10) for replicate in range(2)
    ]
    service = FormulaModelV2Service(Settings(local_artifact_root=tmp_path))
    request = {
        "requestId": "grouped-test", "evaluationProtocol": "GROUP_HOLDOUT", "seed": 17,
        "xColumns": [{"code": "x", "kind": "NUMERIC"}, {"code": "category", "kind": "CATEGORICAL"}],
        "yColumn": {"code": "y", "kind": "NUMERIC"},
        "rows": rows, "output": (tmp_path / "holdout.zip").as_uri(),
    }
    first = service.train_workbench(request)
    independent = first["metrics"]["independentTest"]
    test_ids = {row["rowId"] for row in independent["rows"]}
    assert len(test_ids) == 4
    assert independent["groupCount"] == 2
    assert first["rowCount"] == 16
    assert len({row_id.split(":")[0] for row_id in test_ids}) == 2
    for row in rows:
        if row["id"] in test_ids:
            row["values"]["y"] += 1_000

    second = service.train_workbench(request)
    repeated = second["metrics"]["independentTest"]
    assert [row["rowId"] for row in repeated["rows"]] == [row["rowId"] for row in independent["rows"]]
    assert [row["predicted"] for row in repeated["rows"]] == [row["predicted"] for row in independent["rows"]]
    assert first["metrics"]["comparison"] == second["metrics"]["comparison"]
    assert repeated["metrics"]["mae"] > 900
    unknown = next(row for row in rows if row["id"] in test_ids)
    unknown["values"]["category"] = "unseen"
    coverage = service.train_workbench(request)["metrics"]["independentTest"]
    assert coverage["scoredCount"] == 3
    unsupported = next(row for row in coverage["rows"] if row["rowId"] == unknown["id"])
    assert unsupported["status"] == "UNKNOWN_CATEGORY"
    assert unsupported["predicted"] is None
    for row in rows:
        row["evaluationGroup"] = str(int(row["sourceExperimentId"]) // 2)
    request["evaluationSettings"] = {
        "splitRule": "GROUP_FIELD", "groupField": "batch", "seed": 2026, "testPercent": 40, "cvFolds": 2,
    }
    configured = service.train_workbench(request)
    assert configured["rowCount"] == 12
    assert configured["metrics"]["evaluationSeed"] == 2026
    assert configured["metrics"]["requestedTestPercent"] == 40
    assert configured["metrics"]["validationFolds"] == 2
    assert configured["metrics"]["independentTest"]["groupCount"] == 2
    assert configured["metrics"]["independentTest"]["rowCount"] == 8
    assert sum(fold["validation"] for fold in configured["metrics"]["foldSizes"]) == 12
    request["evaluationSettings"]["splitRule"] = "INDEPENDENT_ROWS"
    with pytest.raises(Exception, match="不能按独立记录随机拆分"):
        service.train_workbench(request)


def test_automatic_workbench_plan_executes_selection_transform_and_feature_filter(tmp_path: Path) -> None:
    service = FormulaModelV2Service(Settings(local_artifact_root=tmp_path))
    rows = [
        {"id": str(index), "sourceExperimentId": str(index // 3),
         "values": {"x": index, "duplicate": index * 2, "y": index ** 2}}
        for index in range(1, 17)
    ]
    plan = dict(invalidRows="EXCLUDE", featurePolicy="CORRELATION", targetTransform="LOG1P",
                selectionMetric="r2", algorithms=["RIDGE"], maxCandidates=1, budgetMinutes=1,
                patience=2, sampleWeight="EQUAL_GROUPS")
    result = service.train_workbench({
        "requestId": "automatic-plan", "output": (tmp_path / "automatic.zip").as_uri(), "rows": rows,
        "xColumns": [{"code": "x", "kind": "NUMERIC"}, {"code": "duplicate", "kind": "NUMERIC"}],
        "yColumn": {"code": "y", "kind": "NUMERIC"}, "trainingPlan": plan,
    })
    metrics = result["metrics"]
    assert metrics["trainingPlan"] == plan
    assert metrics["selectedAlgorithm"] == "RIDGE"
    assert metrics["selectionDirection"] == "MAXIMIZE"
    assert metrics["preprocessing"]["droppedFeatures"] == ["duplicate"]
    assert metrics["preprocessing"]["sampleWeight"] == "EQUAL_GROUPS"
    assert metrics["searchExecution"]["stopReason"] == "CANDIDATE_LIMIT"
    assert metrics["searchExecution"]["attempted"] == 1


@pytest.mark.parametrize("log_signal", [True, False])
def test_long_tail_workbench_compares_paired_presets_and_freezes_raw_domain(tmp_path: Path, log_signal: bool) -> None:
    service = FormulaModelV2Service(Settings(local_artifact_root=tmp_path))
    rows = []
    for index in range(48):
        raw = math.expm1(index / 3)
        rows.append(dict(id=str(index), values=dict(concentration=raw, y=index / 3 if log_signal else raw)))
    output = tmp_path / "long-tail.zip"
    request = dict(
        requestId="long-tail", output=output.as_uri(), rows=rows,
        xColumns=[dict(code="concentration", kind="NUMERIC")],
        yColumn=dict(code="y", kind="NUMERIC"),
        trainingPlan=dict(compareLongTail=True, algorithms=["LINEAR_REGRESSION"], selectionMetric="rmse", maxCandidates=2),
        evaluationProtocol="GROUP_HOLDOUT", evaluationSettings=dict(splitRule="INDEPENDENT_ROWS", cvFolds=3),
    )
    result = service.train_workbench(request)
    metrics = result["metrics"]
    comparison = metrics["longTailComparison"]
    pair, = comparison["pairs"]
    assert pair["algorithm"] == "LINEAR_REGRESSION"
    assert pair["log1p" if log_signal else "original"] < 1e-7
    assert pair["original" if log_signal else "log1p"] > .1
    assert comparison["foldFeatureCounts"] == [1, 1, 1]
    assert comparison["applied"] == (["concentration"] if log_signal else [])
    assert metrics["searchExecution"]["attempted"] == 2
    assert metrics["independentTest"]["metrics"]["rmse"] < 1e-7
    held_out = {row["rowId"] for row in metrics["independentTest"]["rows"]}
    dev_values = [row["values"]["concentration"] for row in rows if row["id"] not in held_out]
    assert result["applicabilityDomain"]["maximum"] == [max(dev_values)]
    assert result["applicabilityDomain"]["minimum"] == [min(dev_values)]
    if log_signal:
        with ZipFile(output) as archive:
            bundle = joblib.load(io.BytesIO(archive.read("model.joblib")))
        predictor = bundle["vectorizer"]
        assert predictor.raw_transform([{"concentration": 99}])[0, 0] == 99
        assert bundle["model"].predict(predictor.transform([{"concentration": 99}]))[0] == pytest.approx(math.log(100))
        # A negative value confined to Test cannot disable the fitted transform.
        test_row = next(row for row in rows if row["id"] in held_out)
        test_row["values"]["concentration"] = -1
        repeated = service.train_workbench(request)
        assert repeated["metrics"]["longTailComparison"] == comparison
        assert repeated["metrics"]["independentTest"]["scoredCount"] == len(held_out)


def test_long_tail_candidate_is_skipped_when_no_training_fold_meets_rule(tmp_path: Path) -> None:
    service = FormulaModelV2Service(Settings(local_artifact_root=tmp_path))
    result = service.train_workbench(dict(
        requestId="long-tail-small-fold", output=(tmp_path / "small-fold.zip").as_uri(),
        rows=[dict(values=dict(x=math.expm1(index), y=index)) for index in range(16)],
        xColumns=[dict(code="x", kind="NUMERIC")], yColumn=dict(code="y", kind="NUMERIC"),
        trainingPlan=dict(compareLongTail=True, algorithms=["LINEAR_REGRESSION"], maxCandidates=2),
        evaluationSettings=dict(cvFolds=2),
    ))
    comparison = result["metrics"]["longTailComparison"]
    assert comparison["eligible"][0]["code"] == "x"
    assert comparison["foldFeatureCounts"] == [0, 0]
    assert comparison["applied"] == comparison["pairs"] == []
    assert result["metrics"]["searchExecution"]["attempted"] == 1


def test_modeling_workbench_rejects_y_with_one_observed_class() -> None:
    service = FormulaModelV2Service(Settings())
    with pytest.raises(Exception, match="Y 列只有一种结果"):
        service.train_workbench({
            "requestId": "workbench-one-class",
            "seed": 17,
            "xColumns": [{"code": "x", "name": "X", "kind": "NUMERIC"}],
            "yColumn": {"code": "y", "name": "Y", "kind": "CATEGORICAL"},
            "rows": [{"values": {"x": index, "y": "A"}} for index in range(8)],
            "output": "file:///tmp/unused.zip",
        })


@pytest.mark.parametrize("fixed", [True, False])
def test_exploration_uses_training_split_without_fitting_or_reading_test_values(tmp_path, fixed):
    service = FormulaModelV2Service(Settings(local_artifact_root=tmp_path, model_threads=1))
    rows = [dict(id=str(i), evaluationGroup=str(i), evaluationFold=-1 if i < 4 else i % 3,
                 values={"a": i, "b": i * 2, "c": 1, "d": i ** 6, "y": 10 + i}) for i in range(30)]
    request = dict(requestId="explore", rows=rows,
                   xColumns=[dict(code=key, name=key, kind="NUMERIC") for key in "abcd"],
                   yColumn=dict(code="y", kind="NUMERIC"), evaluationProtocol="GROUP_HOLDOUT",
                   evaluationSettings=dict(splitRule="FIXED_FOLDS" if fixed else "GROUP_FIELD",
                                           groupField="batch", seed=42, cvFolds=3))
    profile = service.explore_workbench(request)
    fields = {f["code"]: f for f in profile["fields"]}
    assert fields["b"]["redundantWith"] == "a"
    assert fields["a"]["strength"] == pytest.approx(1.)
    assert fields["c"]["distinct"] == 1
    assert fields["d"]["skew"] >= 1.5
    assert not list(tmp_path.iterdir())
    trained = service.train_workbench({**request, "output": (tmp_path / "model.zip").as_uri(),
                                       "trainingPlan": {"algorithms": ["RIDGE"]}})
    assert trained["metrics"]["foldSizes"] == profile["foldSizes"]
    held = {r["rowId"] for r in trained["metrics"]["independentTest"]["rows"]}
    assert held == set(str(i) for i in range(30)) - set(profile["rowIds"])
    for i in held:
        rows[int(i)]["values"]["y"] = -20000
    assert service.explore_workbench(request) == profile


def test_fixed_folds_and_recipe_dual_model_freeze_training_and_prediction(tmp_path: Path) -> None:
    service = FormulaModelV2Service(Settings(local_artifact_root=tmp_path, model_threads=1))
    output = tmp_path / "fixed-recipe.zip"
    rows = [dict(id=str(i), evaluationGroup=str(i), evaluationFold=-1 if i in (1, 7) else i % 2,
                 values={"a": i + 1, "b": 2, "y": 20 + i * 3}) for i in range(12)]
    request = dict(
        requestId="fixed-recipe", output=output.as_uri(), rows=rows,
        xColumns=[dict(code="a", name="A", kind="NUMERIC"), dict(code="b", name="B", kind="NUMERIC")],
        yColumn=dict(code="y", kind="NUMERIC"), evaluationProtocol="GROUP_HOLDOUT",
        evaluationSettings=dict(splitRule="FIXED_FOLDS", groupField="批组", seed=987),
        trainingPlan=dict(algorithms=["EXTRA_TREES"], targetTransform="DUAL_LOG", extraTrees={"nEstimators": 10},
                          recipeTemplate={"version": 1, "definitions": {
                              "total": ["sum", "A", "B"], "share": ["ratio", "A", "total"]}, "outputs": ["share"]}),
    )
    trained = service.train_workbench(request)
    metrics = trained["metrics"]
    assert [row["rowId"] for row in metrics["independentTest"]["rows"]] == ["1", "7"]
    assert [fold["validation"] for fold in metrics["foldSizes"]] == [6, 4]
    assert metrics["recipeFeatures"] == {"count": 1, "outputs": ["share"]}
    assert metrics["candidateCount"] == 1
    with ZipFile(output) as archive:
        bundle = joblib.load(io.BytesIO(archive.read("model.joblib")))
    raw = bundle["vectorizer"].transform([rows[1]["values"] | {"y": 0}])
    assert raw.tolist() == [[2, 2]]
    assert bundle["model"].named_steps["recipe_features"].transform(raw).tolist() == [[2, 2, .5]]
    assert bundle["model"].predict(raw)[0] == pytest.approx(metrics["independentTest"]["rows"][0]["predicted"])

    rows[1]["evaluationGroup"] = rows[0]["evaluationGroup"]
    with pytest.raises(Exception, match="跨越固定折"):
        service.train_workbench(request)


@pytest.mark.parametrize(("algorithm", "settings"), [
    ("RIDGE", {"alpha": 2.5}),
    ("LASSO", {"alpha": .05, "maxIter": 120}),
    ("ELASTIC_NET", {"alpha": .07, "l1Ratio": .8}),
    ("SVR", {"kernel": "rbf", "C": 2., "gammaMode": "fixed", "gamma": .2}),
    ("KNN", {"neighbors": 3, "weights": "uniform"}),
    ("PLS", {"components": 1}),
    ("GAUSSIAN_PROCESS", {"kernel": "rbf", "lengthScale": 2., "optimizerRestarts": 0}),
    ("RANDOM_FOREST", {"nEstimators": 8, "maxDepth": 3, "seed": 42}),
    ("LIGHTGBM", {"nEstimators": 8, "numLeaves": 5, "minChildSamples": 2}),
    ("HIST_GRADIENT_BOOSTING", {"maxIter": 8, "minSamplesLeaf": 2}),
    ("CATBOOST", {"iterations": 8, "depth": 3}),
    ("LOGISTIC_REGRESSION", {"C": .4, "maxIter": 420}),
])
def test_workbench_trains_one_configured_candidate(tmp_path: Path, algorithm: str, settings: dict) -> None:
    service = FormulaModelV2Service(Settings(local_artifact_root=tmp_path, model_threads=1))
    numeric = algorithm != "LOGISTIC_REGRESSION"
    output = tmp_path / "configured-model.zip"
    request = dict(
        requestId="configured-model", output=output.as_uri(),
        rows=[dict(values=dict(x=i, z=i % 4, y=i * 2 + i % 4 if numeric else str(i % 2))) for i in range(16)],
        xColumns=[dict(code="x", kind="NUMERIC"), dict(code="z", kind="NUMERIC")],
        yColumn=dict(code="y", kind="NUMERIC" if numeric else "CATEGORICAL"),
        evaluationSettings=dict(cvFolds=2),
        trainingPlan=dict(algorithms=[algorithm], algorithmParameters={algorithm: settings}),
    )
    result = service.train_workbench(request)
    candidate, = result["metrics"]["comparison"]
    assert candidate["algorithm"] == algorithm
    assert {key: candidate["parameters"][key] for key in settings} == settings

    request["trainingPlan"]["algorithmParameters"][algorithm]["unknown"] = 1
    with pytest.raises(Exception, match="未知参数"):
        service.train_workbench(request)








@pytest.mark.parametrize("kind", ["NUMERIC", "CATEGORICAL"])
def test_registered_workbench_scores_frozen_model_without_formula(tmp_path: Path, kind: str) -> None:
    api = client(tmp_path)
    output = tmp_path / "registered.zip"
    x_columns = [{"code": "formula:resin", "name": "树脂比例", "kind": "NUMERIC", "unit": "%"},
                 {"code": "substrate", "name": "基材", "kind": "CATEGORICAL"}]
    trained = api.post("/internal/v2/modeling/workbench/train", json={
        "requestId": "register-workbench", "xColumns": x_columns,
        "yColumn": {"code": "y", "name": "结果", "kind": kind},
        "rows": [{"values": {"formula:resin": 20 + i, "substrate": "PET" if i % 2 else "PC",
                             "y": float(i * 2) if kind == "NUMERIC" else ("优" if i % 2 else "良")}}
                 for i in range(12)], "output": output.as_uri()})
    assert trained.status_code == 200, trained.text
    context = payload(tmp_path)["context"]
    context["targetDefinition"].update(valueType="CONTINUOUS" if kind == "NUMERIC" else "CATEGORICAL",
                                       unit=None, classes=[] if kind == "NUMERIC" else ["优", "良"])
    context["inputScheme"]["fields"] = [
        {"fieldVersionId": str(i), "code": x["code"], "name": x["name"], "unit": x.get("unit"),
         "valueType": "NUMBER" if x["kind"] == "NUMERIC" else "CATEGORY", "required": True,
         "acquisitionTiming": "PRE_EXPERIMENT"} for i, x in enumerate(x_columns)]
    binding = {"target": context["targetDefinition"], "inputScheme": context["inputScheme"],
               "materialDictionary": context["materialDictionary"],
               "modelVersionId": "registered-model", "modelBundle": trained.json()["modelBundle"],
               "applicabilityDomain": trained.json()["applicabilityDomain"] | {"nearBoundaryRatio": 0.05}}
    request = {"requestId": "score-registered", "seed": 17, "runId": "prediction-1",
               "inputs": {"formula:resin": 25, "substrate": "PET"}, "modelBindings": [binding]}
    scored = api.post("/internal/v2/models/score", json=request)
    assert scored.status_code == 200, scored.text
    assert scored.json()["results"][0]["status"] == "SUCCEEDED", scored.text
    result = scored.json()["results"][0]["result"]
    assert result["resultType"] == ("CONTINUOUS" if kind == "NUMERIC" else "CATEGORICAL")
    if kind == "NUMERIC":
        assert result["unit"] is None
    else:
        assert set(result["probabilities"]) == {"优", "良"}
    outside = api.post("/internal/v2/models/score", json=request | {"inputs": {"formula:resin": 80, "substrate": "PC"}})
    assert outside.json()["results"][0]["status"] == "SUCCEEDED", outside.text
    assert outside.json()["results"][0]["applicability"]["status"] == "OUT_OF_DOMAIN"
    for bad, code in [({"formula:resin": 25, "substrate": "铝"}, "UNKNOWN_CATEGORY"),
                      ({"formula:resin": "abc", "substrate": "PC"}, "INVALID_X_VALUE")]:
        rejected = api.post("/internal/v2/models/score", json=request | {"inputs": bad}).json()["results"][0]
        assert rejected["status"] == "BLOCKED"
        assert rejected["code"] == code
        assert rejected["detail"]["fieldName"] in {"基材", "树脂比例"}
    output.write_bytes(b"corrupted")
    damaged = api.post("/internal/v2/models/score", json=request)
    assert damaged.json()["results"][0]["status"] == "FAILED"
