from __future__ import annotations

import numpy as np
import pytest

from jsd_aird_ai.errors import FormulaModelError
import jsd_aird_ai.service_v2 as runtime
from jsd_aird_ai.service_v2 import FormulaModelV2Service
from jsd_aird_ai.settings import Settings


def service() -> FormulaModelV2Service:
    return FormulaModelV2Service(Settings())


@pytest.mark.parametrize("algorithm", ["GAUSSIAN_PROCESS_EI", "HISTORICAL_OLS"])
def test_multiple_objectives_and_batch_limit(algorithm):
    request = {
        "algorithm": algorithm, "target": "strength", "direction": "MAXIMIZE",
        "features": [{"code": "a"}, {"code": "b"}],
        "objectives": [{"code": "strength", "direction": "MAXIMIZE"},
                       {"code": "cost", "direction": "MINIMIZE"},
                       {"code": "gloss", "direction": "MATCH", "targetValue": 4, "tolerance": 0.2}],
        "rows": [{"a": a, "b": b, "strength": a + b, "cost": 2*a - b + 10, "gloss": a + 2*b}
                 for a in range(5) for b in range(4)],
        "candidateCount": 96,
    }
    result = service().recommend_from_history(request)
    candidates = result["candidates"]
    assert len(candidates) == 96
    scores = [c["compromiseScore"] for c in candidates]
    assert scores == sorted(scores, reverse=True)
    points = []
    for c in candidates:
        a, b, y = c["predictions"]
        assert all(p.get("uncertainty", p.get("mae")) >= 0 for p in c["predictions"])
        points.append([a["value"], -b["value"], -max(0, abs(y["value"] - 4) - 0.2)])
    for point, c in zip(points, candidates):
        assert c["pareto"] == (not any(all(b >= a for a, b in zip(point, other)) and point != other for other in points))
    with pytest.raises(FormulaModelError):
        service().recommend_from_history(request | {"candidateCount": 97})


@pytest.mark.parametrize("algorithm", ["GAUSSIAN_PROCESS_EI", "HISTORICAL_OLS"])
def test_target_weights_change_the_top_recommendation(algorithm):
    request = {
        "algorithm": algorithm, "target": "strength", "direction": "MAXIMIZE",
        "features": [{"code": "x"}],
        "rows": [{"x": x, "strength": x + 1, "cost": x + 2} for x in range(10)],
        "candidateCount": 4,
    }
    def recommend(strength, cost):
        return service().recommend_from_history(request | {"objectives": [
            {"code": "strength", "direction": "MAXIMIZE", "weight": strength},
            {"code": "cost", "direction": "MINIMIZE", "weight": cost},
        ]})
    stronger, cheaper = recommend(30, 1), recommend(1, 30)
    assert stronger["searchEvidence"]["ranking"] == "WEIGHTED_IDEAL_DISTANCE"
    assert stronger["candidates"][0]["values"]["x"] > cheaper["candidates"][0]["values"]["x"]
    with pytest.raises(FormulaModelError, match="目标权重"):
        recommend(0, 1)


def rows() -> list[dict[str, float | str]]:
    result = []
    for temperature in np.linspace(20, 32, 13):
        result.append({"temperature": float(temperature), "substrate": "A" if temperature < 26 else "B",
                       "strength": float(10 - (temperature - 27) ** 2 / 8)})
    return result


def test_historical_gp_ei_uses_measured_xy_without_model_bindings() -> None:
    result = service().recommend_from_history({
        "features": [
            {"code": "temperature", "name": "温度", "kind": "NUMERIC", "minimum": 20, "maximum": 32},
            {"code": "substrate", "name": "基材", "kind": "CATEGORICAL"},
        ],
        "target": "strength", "direction": "MAXIMIZE", "rows": rows(), "candidateCount": 4, "seed": 7,
    })

    assert result["searchEngine"] == "GAUSSIAN_PROCESS_EI"
    assert result["searchEvidence"]["trainingRowCount"] == 13
    assert len(result["candidates"]) == 4
    assert all(20 <= candidate["values"]["temperature"] <= 32 for candidate in result["candidates"])
    assert all("substrate" in candidate["values"] for candidate in result["candidates"])
    for candidate in result["candidates"]:
        values = candidate["values"]
        same_substrate = [row for row in rows() if row["substrate"] == values["substrate"]]
        assert all(abs(values["temperature"] - row["temperature"]) >= 0.3 for row in same_substrate)


def test_nominal_search_prefers_near_target_over_larger_response() -> None:
    request = {
        "features": [{"code": "x", "kind": "NUMERIC", "minimum": 0, "maximum": 10}],
        "rows": [{"x": float(x), "y": float(x) * 2} for x in range(11)],
        "target": "y", "direction": "MATCH", "targetValue": 9, "tolerance": 0.25,
        "candidateCount": 2, "seed": 7,
    }
    result = service().recommend_from_history(request)
    assert [candidate["predictedValue"] for candidate in result["candidates"]] == pytest.approx([9, 9], abs=1)
    assert result["searchEvidence"]["bestObservedValue"] == 8
    with pytest.raises(FormulaModelError, match="容差"):
        service().recommend_from_history({**request, "tolerance": 0})


def test_linear_surrogate_groups_repeats_and_ranks_new_conditions() -> None:
    request = {
        "algorithm": "HISTORICAL_OLS", "features": [{"code": "x", "kind": "NUMERIC"}],
        "target": "y", "candidateCount": 3, "seed": 7,
        "rows": [{"x": x, "y": 2 * x + 1 + error} for x in (0, 2, 5, 10) for error in (-2, 2)],
    }
    result = service().recommend_from_history(request)
    assert result["searchEngine"] == "HISTORICAL_OLS"
    evidence = result["searchEvidence"]
    assert evidence["trainingRowCount"] == 8
    assert evidence["trainingConditionCount"] == evidence["duplicateTrainingRowCount"] == 4
    assert evidence["crossValidationMae"] == pytest.approx(0, abs=1e-9)
    candidates = result["candidates"]
    assert len(candidates) == 3
    assert candidates[0]["applicability"]["nearSearchBoundary"] == ["x"]
    assert [item["predictedValue"] for item in candidates] == sorted(
        (item["predictedValue"] for item in candidates), reverse=True)
    for item in candidates:
        x = item["values"]["x"]
        assert min(abs(x - observed) for observed in (0, 2, 5, 10)) >= 0.25
        assert item["predictedValue"] == pytest.approx(2 * x + 1)
        assert "uncertainty" not in item
    nominal = service().recommend_from_history(request | {"direction": "MATCH", "targetValue": 7, "tolerance": 0.2})
    assert nominal["candidates"][0]["predictedValue"] == pytest.approx(7, abs=0.1)
    minimize = service().recommend_from_history(request | {"direction": "MINIMIZE"})
    assert minimize["candidates"][0]["predictedValue"] < 2


def test_linear_surrogate_needs_distinct_conditions_and_measurable_error() -> None:
    request = {
        "algorithm": "HISTORICAL_OLS", "target": "y",
        "features": [{"code": "x", "kind": "NUMERIC"}],
        "rows": [{"x": x, "y": x + 1} for x in (0, 2, 5, 0, 2, 5)],
    }
    with pytest.raises(FormulaModelError, match="4 种完整的实验条件"):
        service().recommend_from_history(request)
    with pytest.raises(FormulaModelError, match="预测误差"):
        service().recommend_from_history(request | {
            "features": [{"code": "x", "kind": "NUMERIC"}, {"code": "batch", "kind": "CATEGORICAL"}],
            "rows": [{"x": x, "y": x + 1, "batch": str(x)} for x in range(4)],
        })


def test_history_search_excludes_unmeasured_prior_conditions_and_reports_exhaustion() -> None:
    history = [
        {"resin": "A", "coating": "X", "y": 11},
        {"resin": "A", "coating": "Y", "y": 12},
        {"resin": "B", "coating": "X", "y": 14},
        {"resin": "B", "coating": "X", "y": 15},
    ]
    request = {
        "features": [{"code": code, "kind": "CATEGORICAL"} for code in ("resin", "coating")],
        "target": "y", "rows": history, "candidateCount": 2,
    }
    first = service().recommend_from_history(request)
    assert first["status"] == "PARTIAL"
    assert first["searchEvidence"]["trainingRowCount"] == 4
    assert [candidate["values"] for candidate in first["candidates"]] == [{"resin": "B", "coating": "Y"}]

    second = service().recommend_from_history(request | {"priorConditions": [first["candidates"][0]["values"]]})
    assert second["status"] == "BLOCKED"
    assert second["candidates"] == []
    assert second["searchEvidence"]["stopReason"] == "DUPLICATE_CONDITIONS"


def test_boundary_hints_distinguish_search_edges_from_history_and_skip_fixed_factors() -> None:
    history = [row | {"time": 10} for row in rows()]
    result = service().recommend_from_history({
        "features": [
            {"code": "temperature", "minimum": 33, "maximum": 34},
            {"code": "time", "minimum": 10, "maximum": 10},
            {"code": "substrate", "kind": "CATEGORICAL"},
        ],
        "target": "strength", "rows": history, "candidateCount": 8, "seed": 7,
    })
    assert result["candidates"]
    for candidate in result["candidates"]:
        value = candidate["values"]["temperature"]
        assert candidate["applicability"]["outsideObservedRange"] == ["temperature"]
        assert candidate["applicability"]["nearSearchBoundary"] == (
            ["temperature"] if min(value - 33, 34 - value) <= 0.05 else [])
    assert any(candidate["applicability"]["nearSearchBoundary"] for candidate in result["candidates"])


def test_noisy_gram_formulas_produce_distinct_plausible_predictions() -> None:
    rng = np.random.default_rng(89)
    history = []
    for _ in range(140):
        a, b, additive = rng.uniform(110, 360), rng.uniform(35, 165), rng.uniform(3, 27)
        center = 69 + 28 * a / (a + b + additive) + 0.08 * additive
        history.append({"a": a, "b": b, "additive": additive, "contact": center + rng.normal(0, 1.2)})
    result = service().recommend_from_history({
        "features": [{"code": code, "kind": "NUMERIC", "minimum": low, "maximum": high}
                     for code, low, high in [("a", 110, 360), ("b", 35, 165), ("additive", 3, 27)]],
        "target": "contact", "direction": "MAXIMIZE", "rows": history, "candidateCount": 4, "seed": 7,
    })
    predictions = []
    for candidate in result["candidates"]:
        values = candidate["values"]
        a, b, additive = values["a"], values["b"], values["additive"]
        center = 69 + 28 * a / (a + b + additive) + 0.08 * additive
        assert abs(candidate["predictedValue"] - center) < 2.5
        predictions.append(candidate["predictedValue"])
    assert np.ptp(predictions) > 0.05


def test_historical_optimization_rejects_insufficient_data_with_actionable_message() -> None:
    try:
        service().recommend_from_history({
            "features": [{"code": "temperature", "kind": "NUMERIC"}],
            "target": "strength", "direction": "MAXIMIZE",
            "rows": [{"temperature": 20, "strength": 1}, {"temperature": 22, "strength": 2}],
        })
    except FormulaModelError as error:
        assert error.message == "至少需要 4 条 X 和 Y 都填写完整的历史实验"
    else:
        raise AssertionError("insufficient history should not start a GP fit")


def test_historical_gp_keeps_selected_formula_proportions_at_the_recorded_total() -> None:
    formula_codes = ["formula:additive", "formula:resin_a", "formula:resin_b"]
    history = []
    for index, additive in enumerate(np.linspace(51, 54, 13)):
        resin_a = 2 + index * 0.15
        resin_b = 100 - additive - resin_a
        history.append({
            "formula:additive": float(additive),
            "formula:resin_a": float(resin_a),
            "formula:resin_b": float(resin_b),
            "wear": float(900 + 30 * index - 2 * index**2),
        })

    result = service().recommend_from_history({
        "features": [
            {"code": "formula:additive", "name": "助剂比例", "kind": "NUMERIC", "minimum": 51, "maximum": 54},
            {"code": "formula:resin_a", "name": "树脂A比例", "kind": "NUMERIC", "minimum": 2, "maximum": 3.8},
            {"code": "formula:resin_b", "name": "树脂B比例", "kind": "NUMERIC", "minimum": 42.2, "maximum": 47},
        ],
        "compositionGroups": [{"codes": formula_codes, "total": 100}],
        "target": "wear", "direction": "MAXIMIZE", "rows": history, "candidateCount": 4, "seed": 19,
    })

    assert len(result["candidates"]) == 4
    for candidate in result["candidates"]:
        values = candidate["values"]
        assert abs(sum(values[code] for code in formula_codes) - 100) < 1e-8
        assert 51 <= values["formula:additive"] <= 54
        assert 2 <= values["formula:resin_a"] <= 3.8
        assert 42.2 <= values["formula:resin_b"] <= 47


def test_fixed_zero_and_nonzero_materials_are_retained_in_complete_candidates() -> None:
    history = [{"a": float(a), "b": 95.0 - float(a), "zero": 0.0, "fixed": 5.0,
                "y": 100.0 - (float(a) - 43.5) ** 2} for a in np.linspace(30, 60, 13)]
    result = service().recommend_from_history({
        "features": [{"code": code, "kind": "NUMERIC", "minimum": low, "maximum": high}
                     for code, low, high in [("a", 30, 60), ("b", 35, 65), ("zero", 0, 0), ("fixed", 5, 5)]],
        "compositionGroups": [{"codes": ["a", "b", "zero", "fixed"], "total": 100}],
        "target": "y", "rows": history, "seed": 19,
    })
    assert len(result["candidates"]) == 4
    for candidate in result["candidates"]:
        values = candidate["values"]
        assert values["zero"] == 0
        assert values["fixed"] == 5
        assert abs(sum(values.values()) - 100) < 1e-8
        assert all(abs(values["a"] - row["a"]) > 0.01 for row in history)


def test_fixing_a_previously_variable_factor_keeps_its_training_information() -> None:
    result = service().recommend_from_history({
        "features": [{"code": "temperature", "kind": "NUMERIC", "minimum": 27, "maximum": 27, "fixedValue": 27},
                     {"code": "substrate", "kind": "CATEGORICAL"}],
        "target": "strength", "rows": rows(), "seed": 9,
    })
    assert result["candidates"]
    assert all(candidate["values"]["temperature"] == 27 for candidate in result["candidates"])


def test_ranges_with_no_actual_freedom_are_rejected_before_fitting() -> None:
    with pytest.raises(FormulaModelError, match="没有可调整空间"):
        service().recommend_from_history({
            "features": [{"code": "temperature", "kind": "NUMERIC", "minimum": 27, "maximum": 27}],
            "target": "strength", "rows": rows(),
        })


def test_non_negative_count_predictions_are_filtered_but_unknown_units_keep_negative_values(monkeypatch) -> None:
    def negative_prediction(self, values, return_std=False, **kwargs):
        mean = np.full(len(values), -2.0)
        return (mean, np.full(len(values), 0.1)) if return_std else mean

    monkeypatch.setattr(runtime.GaussianProcessRegressor, "predict", negative_prediction)
    request = {
        "features": [{"code": "temperature", "kind": "NUMERIC", "minimum": 20, "maximum": 32}],
        "target": "strength", "direction": "MAXIMIZE", "rows": rows(), "candidateCount": 2, "seed": 7,
    }

    allowed = service().recommend_from_history(request)
    assert allowed["candidates"]
    assert all(candidate["predictedValue"] == -2.0 for candidate in allowed["candidates"])

    with pytest.raises(FormulaModelError, match="负的计数预测") as error:
        service().recommend_from_history(request | {"resultConstraints": {"nonNegative": True}})
    assert error.value.code.value == "NO_FEASIBLE_CANDIDATE"
