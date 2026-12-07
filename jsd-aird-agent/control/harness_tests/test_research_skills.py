import base64
import json
import os
import subprocess
from pathlib import Path

import pytest

CASES = {
    "figure": {
        "kind": "trend", "title": "老化后强度", "x_label": "老化时间 (h)", "y_label": "拉伸强度 (MPa)",
        "rows": [
            {"group": "基准", "x": 0, "batch": "A1", "value": 18},
            {"group": "基准", "x": 0, "batch": "A1", "value": 20},
            {"group": "基准", "x": 0, "batch": "A2", "value": 17},
            {"group": "基准", "x": 24, "batch": "A1", "value": None},
            {"group": "基准", "x": 48, "batch": "A1", "value": 15},
            {"group": "改进", "x": 0, "batch": "B1", "value": 20},
            {"group": "改进", "x": 24, "batch": "B1", "value": 19},
            {"group": "改进", "x": 48, "batch": "B1", "value": 18},
        ],
    },
    "method-validation": {
        "method": "HPLC 示例 M01", "matrix": "合成树脂样例", "unit": "mg/kg",
        "calibration": [{"level": x, "response": y} for x, y in [(0, 2), (1, 12), (2, 21), (5, 52), (10, 102)]],
        "recovery": [{"group": group, "prep": f"P{index}", "added": added, "found": value}
                     for group, added, values in [("低水平", 2, [1.62, 1.66, 1.70]), ("高水平", 10, [9.8, 10, 10.2])]
                     for index, value in enumerate(values)],
        "limits": {"calibration_abs_bias_pct": 10, "recovery_mean_abs_bias_pct": 10, "repeatability_rsd_pct": 5},
    },
    "molecule": {
        "molecules": [{"label": "A", "smiles": "CCOC(=O)C=C"}, {"label": "B", "smiles": "CCOC(C)=O"},
                      {"label": "正例复本", "smiles": "C=CC(=O)OCC"}, {"label": "占位重复单元", "smiles": "[*]CC[*]"},
                      {"label": "组成不明牌号"}],
        "patterns": [{"label": "丙烯酸酯片段", "smarts": "C=CC(=O)O"}],
        "reference_smiles": "CCOC(=O)C=C",
    },
}


def run_image(image, operation, fixture_dir, *, comparison=False, payload=None):
    payload = dict(CASES[operation] if payload is None else payload)
    if comparison:
        payload["kind"] = "comparison"
        payload["rows"] = [row for row in payload["rows"] if row["x"] == 0]
    (fixture_dir / "input.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    command = (f"/usr/local/bin/python3 -EB /opt/jsd/research/cli.py {operation} "
               "--input /work/input/input.json --output /work/output/report.json")
    if operation == "figure":
        command += " --figure /work/output/figure.png"
    result = subprocess.run([
        "docker", "run", "--rm", "-i", "--network", "none", "--read-only", "--memory", "512m", "--cpus", "1",
        "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m,uid=10001,gid=10001",
        "--tmpfs", "/work/scratch:rw,noexec,nosuid,size=64m,uid=10001,gid=10001",
        "--tmpfs", "/work/output:rw,noexec,nosuid,size=64m,uid=10001,gid=10001",
        "--mount", f"type=bind,source={fixture_dir},target=/work/input,readonly", image, "--stdin",
    ], input=json.dumps({"language": "bash", "script": command}) + "\n", text=True, capture_output=True,
        timeout=60, check=True)
    frames = [json.loads(line) for line in result.stdout.splitlines()]
    assert frames[0] == {"ready": True, "protocol": 3}
    stderr = b"".join(base64.b64decode(frame["base64"]) for frame in frames[1:-1] if frame["stream"] == "stderr")
    assert frames[-1]["event"] == "result"
    receipt = frames[-1]["result"]
    files = {file["path"]: base64.b64decode(file["base64"]) for file in receipt["files"]}
    return receipt["exit_code"], stderr.decode("utf-8"), files


@pytest.mark.parametrize("operation", CASES)
def test_research_workflow_artifact(operation, tmp_path):
    image = os.environ.get("HARNESS_RESEARCH_IMAGE")
    if not image:
        pytest.skip("Set HARNESS_RESEARCH_IMAGE to a built sandbox image")
    baseline = os.environ.get("HARNESS_RESEARCH_BASELINE_IMAGE")
    if baseline:
        status, error, files = run_image(baseline, operation, tmp_path)
        assert status == 2 and "can't open file '/opt/jsd/research/cli.py'" in error and not files
    status, error, files = run_image(image, operation, tmp_path)
    assert status == 0, error
    assert not error
    for name, data in files.items():
        (tmp_path / Path(name).name).write_bytes(data)
    report = json.loads(files["report.json"])
    if operation == "figure":
        assert files["figure.png"].startswith(b"\x89PNG\r\n\x1a\n")
        a0, a24, a48 = [row for row in report["summary"] if row["group"] == "基准"]
        assert (a0["n"], a0["mean"], a0["sd"]) == (2, 18.0, pytest.approx(2**0.5))
        assert (a24["n"], a24["mean"], a24["missing"]) == (0, None, 1)
        assert (a48["n"], a48["sd"]) == (1, None)
        comparison_status, comparison_error, comparison_files = run_image(image, operation, tmp_path, comparison=True)
        assert comparison_status == 0 and not comparison_error
        assert json.loads(comparison_files["report.json"])["kind"] == "comparison"
        (tmp_path / "comparison.png").write_bytes(comparison_files["figure.png"])
        (tmp_path / "comparison-report.json").write_bytes(comparison_files["report.json"])
        (tmp_path / "comparison-input.json").write_bytes((tmp_path / "input.json").read_bytes())
        (tmp_path / "input.json").write_text(json.dumps(CASES[operation], ensure_ascii=False), encoding="utf-8")
    elif operation == "method-validation":
        low, high = report["recovery"]
        assert low["mean_recovery_pct"] == pytest.approx(83)
        assert low["mean_bias_assessment"] == "outside_limit"
        assert low["repeatability_assessment"] == "within_limit"
        assert high["mean_recovery_pct"] == pytest.approx(100)
        assert report["calibration"]["rows"][0]["bias_pct"] is None
        assert report["calibration"]["r_squared"] > 0.999
    else:
        first, second, same, repeat, unknown = report["molecules"]
        assert first["formula"] == "C5H8O2" and first["molar_mass_g_mol"] == pytest.approx(100.117)
        assert first["matches"]["丙烯酸酯片段"] and not second["matches"]["丙烯酸酯片段"]
        assert first["similarity"] == same["similarity"] == 1.0 and 0 < second["similarity"] < 1
        assert "error" in repeat and "error" in unknown


@pytest.fixture
def research_image():
    image = os.environ.get("HARNESS_RESEARCH_IMAGE")
    if not image:
        pytest.skip("Set HARNESS_RESEARCH_IMAGE to a built sandbox image")
    return image


def run_analysis(image, operation, tmp_path, payload):
    status, error, files = run_image(image, operation, tmp_path, payload=payload)
    assert status == 0, error
    return json.loads(files["report.json"])


@pytest.mark.parametrize("design", ["paired", "independent"])
def test_batch_statistics(research_image, tmp_path, design):
    payload = {
        "design": design, "baseline": "A", "treatment": "B", "unit": "MPa",
        "target": {"bound": "at_least", "difference": 2.5},
        "rows": [{"group": group, "batch": str(batch), "value": mean + offset}
                 for group, values in {"A": [19, 20, 21, 18, 19, 20], "B": [21, 23, 25, 20, 22, 22]}.items()
                 for batch, mean in enumerate(values) for offset in (-1, 1)],
    }
    if design == "paired":
        payload["rows"].append({"group": "B", "batch": "unpaired", "value": 500})
    report = run_analysis(research_image, "statistics", tmp_path, payload)
    assert report["difference"] == pytest.approx(8 / 3)
    assert report["target"]["assessment"] == "inconclusive"
    if design == "paired":
        assert report["n"] == {"paired_differences": 6}
        assert report["unpaired"]["B"] == ["unpaired"]
        assert report["interval"] == pytest.approx([1.8098, 3.5235], abs=0.001)
    else:
        assert report["n"] == {"A": 6, "B": 6}
        assert report["method"] == "Welch t interval"
        assert report["interval"][0] < 2.5 < report["interval"][1]


def test_blocked_mixture_schedule(research_image, tmp_path):
    payload = {
        "factors": [{"name": name, "levels": levels} for name, levels in
                    [("resin", [60, 70, 80]), ("filler", [10, 20, 30]), ("additive", [10, 20]),
                     ("temperature", [60, 80])]],
        "mixture": {"components": ["resin", "filler", "additive"], "total": 100},
        "control": {"resin": 70, "filler": 20, "additive": 10, "temperature": 60},
        "blocks": ["D1", "D2"], "seed": 42,
    }
    report = run_analysis(research_image, "run-sheet", tmp_path, payload)
    assert report["combinations"] == 10
    assert report == run_analysis(research_image, "run-sheet", tmp_path, payload)
    assert [row["run"] for row in report["runs"]] == list(range(1, 21))
    for block in payload["blocks"]:
        runs = [row for row in report["runs"] if row["block"] == block]
        assert len(runs) == 10
        assert [row["run_order"] for row in runs] == list(range(1, 11))
        assert sum(row["control"] for row in runs) == 1
        assert len({tuple(row["factors"].values()) for row in runs}) == 10
        assert all(sum(row["factors"][key] for key in payload["mixture"]["components"]) == 100 for row in runs)


def test_report_consistency_distinguishes_analysis_sets(research_image, tmp_path):
    payload = {"facts": [
        {"concept": "strength", "analysis_set": cohort, "location": location, "value": 22.5, "unit": unit, "n": n}
        for cohort, location, unit, n in [("included", "body", "MPa", 6), ("included", "table 2", "MPa", 12),
                                          ("included", "figure 3", "kPa", 6), ("screened", "appendix", "MPa", 8)]
    ] + [{"concept": "pass rate", "analysis_set": "included", "location": "abstract", "value": 80,
          "unit": "%", "numerator": 5, "denominator": 6}]}
    report = run_analysis(research_image, "report-consistency", tmp_path, payload)
    assert report["checked_facts"] == 5
    assert {issue["code"] for issue in report["issues"]} == {
        "UNIT_MISMATCH", "CROSS_SECTION_SAMPLE_SIZE_MISMATCH", "PERCENT_DENOMINATOR_MISMATCH",
    }
