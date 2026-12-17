import numpy as np
import pytest

from jsd_aird_ai.service_v2 import FormulaModelV2Service
from jsd_aird_ai.settings import Settings
from jsd_aird_ai.workbench_selection import rank_features


def test_nonlinear_and_categorical_ranking():
    x = np.linspace(-1, 1, 100)
    y = x ** 2
    mi, order, _ = rank_features(np.column_stack([x, np.ones(100)]), y, False, 17, 2)
    assert mi[0] > .5 and mi[1] == 0 and order == [0]
    labels = np.arange(100) % 2
    mi, order, scores = rank_features(np.column_stack([labels, labels]), labels, True, 17, 2)
    assert order == [0, 1] and mi[0] == pytest.approx(np.log(2))
    assert scores[1] == pytest.approx(0)


def test_workbench_fold_selection_excludes_holdout(tmp_path):
    service = FormulaModelV2Service(Settings(local_artifact_root=tmp_path, model_threads=1))
    rows = [dict(id=str(i), evaluationGroup=str(i), evaluationFold=i % 3 if i < 36 else -1,
                 values=dict(x=1000 if not i else 2000+i, b=i % 2, y=i**2)) for i in range(42)]
    request = dict(requestId="fold-selection", output=(tmp_path / 'features.zip').as_uri(), rows=rows,
                   xColumns=[dict(code=x, kind="NUMERIC") for x in ("x", "b")],
                   yColumn=dict(code="y", kind="NUMERIC"), evaluationProtocol="GROUP_HOLDOUT",
                   evaluationSettings=dict(splitRule="FIXED_FOLDS", groupField="组"),
                   trainingPlan=dict(algorithms=["RIDGE"], mrmrCount=1, compareRobust=True,
                                     compareLongTail=True, maxCandidates=5))
    exploration = service.explore_workbench(request)
    fields = {f["code"]: f for f in exploration["fields"]}
    assert len(exploration["rowIds"]) == 36
    assert fields["x"]["iqr"]["count"] == 1 and fields["x"]["skew"] < -1.5
    assert fields["b"]["semantic"] == "二值变量"
    result = service.train_workbench(request)["metrics"]
    variants = {v["xTransform"]: v for v in result["comparison"]}
    assert set(variants) == {"ORIGINAL", "ROBUST", "MRMR", "MRMR_ROBUST", "LOG1P"}
    assert variants["MRMR"]["selectedFeatures"] == ["x"]
    for row in rows[-6:]:
        row["values"]["y"] += 100000
    request["output"] = (tmp_path / "changed.zip").as_uri()
    changed = service.train_workbench(request)["metrics"]
    assert changed["comparison"] == result["comparison"]
    assert changed["independentTest"]["metrics"] != result["independentTest"]["metrics"]
