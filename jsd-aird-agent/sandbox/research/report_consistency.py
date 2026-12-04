from collections import defaultdict
from math import isclose

from inputs import label, number, records


def run(payload):
    grouped = defaultdict(list)
    issues = []
    facts = records(payload["facts"], "facts")
    for fact in facts:
        concept = label(fact["concept"], "concept")
        analysis_set = label(fact["analysis_set"], "analysis_set")
        location = label(fact["location"], "location")
        value = number(fact["value"], "value")
        unit = label(fact["unit"], "unit")
        n = fact.get("n")
        if n is not None and (type(n) is not int or n < 0):
            raise ValueError("n must be a nonnegative integer")
        numerator, denominator = fact.get("numerator"), fact.get("denominator")
        if numerator is not None or denominator is not None:
            numerator = number(numerator, "numerator")
            denominator = number(denominator, "denominator")
            if not 0 <= numerator <= denominator or denominator == 0:
                raise ValueError("require 0 <= numerator <= denominator and denominator > 0")
            if unit in ("%", "percent") and not isclose(value, 100 * numerator / denominator,
                                                        rel_tol=0, abs_tol=0.05):
                issues.append({"code": "PERCENT_DENOMINATOR_MISMATCH", "fact": fact,
                               "expected": 100 * numerator / denominator})
        grouped[concept, analysis_set].append({**fact, "location": location, "unit": unit})
    for (concept, analysis_set), occurrences in grouped.items():
        for field, code in (
            ("unit", "UNIT_MISMATCH"),
            ("value", "CROSS_SECTION_VALUE_MISMATCH"),
            ("n", "CROSS_SECTION_SAMPLE_SIZE_MISMATCH"),
            ("numerator", "CROSS_SECTION_NUMERATOR_MISMATCH"),
            ("denominator", "CROSS_SECTION_DENOMINATOR_MISMATCH"),
        ):
            present = [fact for fact in occurrences if fact.get(field) is not None]
            if len({fact[field] for fact in present}) < 2:
                continue
            if field == "value" and len({fact["unit"] for fact in present}) > 1:
                continue
            issues.append({"code": code, "concept": concept, "analysis_set": analysis_set,
                           "occurrences": [{"location": fact["location"], "value": fact[field]}
                                           for fact in present]})
    return {"checked_facts": len(facts), "checked_concepts": len(grouped), "issues": issues}
