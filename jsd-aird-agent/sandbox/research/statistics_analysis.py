from collections import defaultdict
from statistics import fmean, variance

from scipy import stats

from inputs import label, number, records
from upstream.assumption_checks import check_normality


def normality(values):
    if len(values) < 3 or min(values) == max(values):
        return None
    result = check_normality(values, plot=False)
    return {key: result[key] for key in ("n", "statistic", "p_value", "interpretation")}


def run(payload):
    design = payload["design"]
    if design not in ("paired", "independent"):
        raise ValueError("design must be paired or independent")
    baseline = label(payload["baseline"], "baseline")
    treatment = label(payload["treatment"], "treatment")
    if baseline == treatment:
        raise ValueError("baseline and treatment must be different")
    confidence = number(payload.get("confidence", 0.95), "confidence")
    if not 0 < confidence < 1:
        raise ValueError("confidence must be between 0 and 1")
    unit = label(payload["unit"], "unit")
    raw = {baseline: defaultdict(list), treatment: defaultdict(list)}
    missing_readings = 0
    for row in records(payload["rows"], "rows"):
        group = label(row["group"], "group")
        batch = label(row["batch"], "batch")
        readings = raw[group][batch]
        value = row["value"]
        if value is None:
            missing_readings += 1
        else:
            readings.append(number(value, "value"))
    means = {group: {batch: fmean(values) for batch, values in batches.items() if values}
             for group, batches in raw.items()}
    base, trial = means[baseline], means[treatment]
    excluded = {group: sorted(raw[group].keys() - values.keys()) for group, values in means.items()}
    result = {
        "design": design,
        "unit": unit,
        "baseline": baseline,
        "treatment": treatment,
        "difference": None,
        "confidence": confidence,
        "interval": None,
        "missing_readings": missing_readings,
        "batches_without_values": excluded,
        "batch_means": means,
    }
    if design == "paired":
        pairs = sorted(base.keys() & trial.keys())
        differences = [trial[batch] - base[batch] for batch in pairs]
        result.update(pairs=pairs, unpaired={baseline: sorted(base.keys() - trial.keys()),
                                           treatment: sorted(trial.keys() - base.keys())})
        series = {"paired_differences": differences}
        result["method"] = "paired t interval"
        if differences:
            result["difference"] = fmean(differences)
        if len(differences) >= 2 and variance(differences) > 0:
            result["interval"] = list(stats.ttest_1samp(differences, 0).confidence_interval(confidence))
    else:
        a, b = list(base.values()), list(trial.values())
        series = {baseline: a, treatment: b}
        result["method"] = "Welch t interval"
        if a and b:
            result["difference"] = fmean(b) - fmean(a)
        if len(a) >= 2 and len(b) >= 2 and (variance(a) > 0 or variance(b) > 0):
            result["interval"] = list(stats.ttest_ind(b, a, equal_var=False).confidence_interval(confidence))
    result["n"] = {name: len(values) for name, values in series.items()}
    result["diagnostics"] = {name: normality(values) for name, values in series.items()}
    target = payload.get("target")
    if target is not None:
        bound = target["bound"]
        if bound not in ("at_least", "at_most"):
            raise ValueError("target.bound must be at_least or at_most")
        threshold = number(target["difference"], "target.difference")
        assessment = "inconclusive"
        if result["interval"] is not None:
            low, high = result["interval"]
            if (low >= threshold if bound == "at_least" else high <= threshold):
                assessment = "supports_target"
            elif (high < threshold if bound == "at_least" else low > threshold):
                assessment = "below_target" if bound == "at_least" else "above_target"
        result["target"] = {"bound": bound, "difference": threshold, "assessment": assessment}
    return result
