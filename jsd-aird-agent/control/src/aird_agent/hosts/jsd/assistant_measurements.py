"""Check reported measurements against the KB snippets cited beside the claim."""

import re
import unicodedata
from decimal import Decimal


FAILURE = "KNOWLEDGE_MEASUREMENT_CITATION_REQUIRED"
MARK = re.compile(r"\[E:([a-zA-Z0-9_-]+)\]")
GROUP = re.compile(r"\[E:[a-zA-Z0-9_-]+\](?:[ \t,，、]*\[E:[a-zA-Z0-9_-]+\])*")
MEASURE = re.compile(
    r"(?<![a-zA-Z0-9_.])([+\-]?\s*(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\s*"
    r"(°\s*[CF]|摄氏度|华氏度|(?:wt|vol)\s*%|%|(?:[kMGT]?Pa)|"
    r"J\s*(?:/\s*m\s*2|m\s*\^?\s*-\s*2)|(?:mL|μL|μm|nm|mm|cm|mg|kg|kJ|mV|mA|"
    r"kHz|MHz|Hz|毫秒|秒钟?|分钟|小时|min(?:utes?)?|hours?|seconds?|ms|s|h))"
    r"(?![a-zA-Z0-9/²³])"
)
SCALES = {
    "摄氏度": ("°C", 1), "华氏度": ("°F", 1), "h": ("s", 3600),
    "秒": ("s", 1), "秒钟": ("s", 1), "second": ("s", 1), "seconds": ("s", 1),
    "min": ("s", 60), "minute": ("s", 60), "minutes": ("s", 60), "分钟": ("s", 60),
    "hour": ("s", 3600), "hours": ("s", 3600), "小时": ("s", 3600),
    "kPa": ("Pa", 1000), "MPa": ("Pa", 1000000), "GPa": ("Pa", 1000000000),
}


def quantities(text):
    plain = unicodedata.normalize("NFKC", text).replace("−", "-")
    plain = re.sub(r"\\(?:mathrm|mathsf|text|operatorname)\s*", "", plain).replace(r"\circ", "°")
    plain = re.sub(r"[\x24{}\\*]", "", plain)
    plain = re.sub(r"\^\s*°", "°", plain)
    result = {}
    for match in MEASURE.finditer(plain):
        number, unit = match.groups()
        unit = re.sub(r"\s+", "", unit)
        if unit.startswith("J") and "m" in unit:
            unit = "J/m²"
        unit, scale = SCALES.get(unit, (unit, 1))
        key = (Decimal(re.sub(r"[\s,]", "", number)) * scale, unit)
        result[key] = match[0].strip()
    return result


def measurement_issues(text, evidence):
    kb = {eid: item for eid, item in evidence.items() if item.get("source", {}).get("kind") == "KB_PUBLICATION"}
    if not kb:
        return []
    issues, parsed = [], {}

    def check(claim, ids):
        if ids and not any(eid in kb for eid in ids):
            return
        if not ids and len(kb) != len(evidence):
            return
        values = quantities(claim)
        if not values:
            return
        for eid in ids:
            if eid not in parsed:
                parsed[eid] = quantities(evidence[eid].get("text", ""))
            values = {key: label for key, label in values.items() if key not in parsed[eid]}
        for key, label in values.items():
            issues.append((key, {"code": FAILURE, "quantity": label, "excerpt": claim.strip()[:400],
                                 "cited_evidence_ids": ids}))

    for paragraph in re.split(r"\n\s*\n", text):
        last, ids = 0, []
        for marker in GROUP.finditer(paragraph):
            ids = MARK.findall(marker[0])
            check(paragraph[last:marker.start()], ids)
            last = marker.end()
        check(paragraph[last:], ids)
    return issues


def measurement_diagnostics(run, text):
    evidence = run.get("evidence", {})
    issues = measurement_issues(text, evidence)
    missing = {key for key, _ in issues}
    delivered = set(run.get("evidence_delivery", {})) | set(run.get("turn_evidence_ids", []))
    excerpts, alternatives = [], []
    for eid, item in evidence.items():
        if (delivered and eid not in delivered) or item.get("source", {}).get("kind") != "KB_PUBLICATION":
            continue
        body = item.get("text", "")
        found = missing.intersection(quantities(body))
        if not found:
            # A paper title and abstract can mention a quantity that none of
            # the current passages support. Offer an actual alternative passage.
            passage = body.split("\n\n", 1)[-1].strip()
            if len(passage) >= 120:
                alternatives.append((len(passage), {"citation": f"[E:{eid}]", "title": item["source"].get("title"),
                                                    "excerpt": passage[:400]}))
            continue
        # Retain the exact source substring, including its original units and notation.
        for pos in range(0, len(body), 160):
            excerpt = body[pos:pos + 320]
            matches = found.intersection(quantities(excerpt))
            if matches:
                excerpts.append({"citation": f"[E:{eid}]", "title": item["source"].get("title"), "excerpt": excerpt})
                found -= matches
            if not found or len(excerpts) >= 8:
                break
        if len(excerpts) >= 8:
            break
    if not excerpts:
        excerpts = [item for _, item in sorted(alternatives, key=lambda entry: -entry[0])[:3]]
    return {"code": FAILURE, "issues": [issue for _, issue in issues[:8]], "available_evidence": excerpts,
            "instruction": "所列量值缺少同段引用支持。核对候选原文的材料、条件、指标及量值后再决定引用。"
                           "若信息不足，改述原文明确支持的要点；说明资料缺口时仅指出缺少哪项指标或条件，省略待核实的数字。"
                           "勿从数值相同推断材料或配方。"}
