from collections import defaultdict
from statistics import mean, stdev

from scipy.stats import linregress

from inputs import label, number, records


def upper_limit(limits, key):
    if key not in limits:
        return None
    limit = number(limits[key], key)
    if limit < 0:
        raise ValueError(f"{key} must be nonnegative")
    return limit


def check(value, limit):
    if value is None or limit is None:
        return "not_assessed"
    return "within_limit" if value <= limit else "outside_limit"


def calibration(data, limit):
    points = [(number(row["level"], "level"), number(row["response"], "response"))
              for row in records(data, "calibration")]
    xs, ys = zip(*points)
    if min(xs) < 0 or len({x for x in xs if x > 0}) < 3:
        raise ValueError("calibration requires at least three distinct positive levels")
    fit = linregress(xs, ys)
    if not fit.slope:
        raise ValueError("calibration slope is zero")
    rows = []
    for x, y in points:
        back_calculated = (y - fit.intercept) / fit.slope
        bias = 100 * (back_calculated - x) / x if x else None
        rows.append({"level": x, "response": y, "residual": y - (fit.slope * x + fit.intercept),
                     "back_calculated": back_calculated, "bias_pct": bias,
                     "assessment": check(abs(bias) if bias is not None else None, limit)})
    return {"model": "unweighted linear regression with intercept", "slope": fit.slope,
            "intercept": fit.intercept, "r_squared": fit.rvalue**2,
            "level_min": min(x for x in xs if x > 0), "level_max": max(xs), "rows": rows}


def recovery(data, bias_limit, rsd_limit):
    groups = defaultdict(dict)
    for row in records(data, "recovery"):
        group = label(row["group"], "group")
        prep = label(row["prep"], "prep")
        added = number(row["added"], "added")
        found = number(row["found"], "found")
        if added <= 0 or prep in groups[group]:
            raise ValueError("each recovery group requires positive additions and unique preparation IDs")
        groups[group][prep] = {"prep": prep, "added": added, "found": found, "recovery_pct": 100 * found / added}

    result = []
    for group, preps in groups.items():
        rows = list(preps.values())
        if len({row["added"] for row in rows}) != 1:
            raise ValueError("each recovery group must use a single addition level")
        values = [row["recovery_pct"] for row in rows]
        center = mean(values)
        rsd = 100 * stdev(values) / center if len(values) > 1 and center > 0 else None
        result.append({"group": group, "n": len(values), "mean_recovery_pct": center, "rsd_pct": rsd,
                       "mean_bias_assessment": check(abs(center - 100) if len(values) > 1 else None, bias_limit),
                       "repeatability_assessment": check(rsd, rsd_limit), "rows": rows})
    return result


def run(payload):
    if "calibration" not in payload and "recovery" not in payload:
        raise ValueError("provide calibration, recovery or both")
    limits = payload.get("limits", {})
    if not isinstance(limits, dict) or limits.keys() - {"calibration_abs_bias_pct", "recovery_mean_abs_bias_pct", "repeatability_rsd_pct"}:
        raise ValueError("limits must contain only the supported percentage thresholds")
    result = {"method": label(payload["method"], "method"), "matrix": label(payload["matrix"], "matrix"),
              "unit": label(payload["unit"], "unit"), "limits": limits,
              "scope": "numerical diagnostics only; method fitness and release require separate evidence"}
    if "calibration" in payload:
        result["calibration"] = calibration(payload["calibration"], upper_limit(limits, "calibration_abs_bias_pct"))
    if "recovery" in payload:
        result["recovery"] = recovery(payload["recovery"], upper_limit(limits, "recovery_mean_abs_bias_pct"),
                                      upper_limit(limits, "repeatability_rsd_pct"))
    return result
