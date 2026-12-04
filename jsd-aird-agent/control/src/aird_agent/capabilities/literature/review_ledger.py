"""Audit trail for discovery and screening within a literature run."""

import base64
import hashlib
import json
import re
import unicodedata
from collections import Counter
from datetime import UTC, datetime

from fastapi import HTTPException

from aird_agent.core.contracts import digest

MAX_SEARCH_PAGES = 40
PAGE_SIZE = 10


def doi_key(value):
    value = re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", str(value or "").strip().lower())
    return value if re.fullmatch(r"10\.\d{4,9}/[^\s?#\\]+", value) else ""


def normalized(value):
    return "".join(char for char in unicodedata.normalize("NFKC", value).casefold() if char.isalnum())


def start(args):
    plan = {key: args.get(key, "").strip() for key in ("question", "include", "exclude")}
    if not all(plan.values()):
        raise HTTPException(422, "LITERATURE_REVIEW_PLAN_REQUIRED")
    return {"plan": plan, "searches": {}, "records": {}, "screening": {}, "verifications": {}}


def project(row):
    item = {key: row[key] for key in ("publication_year", "work_id", "automatic_acquisition_allowed", "is_retracted")
            if row.get(key) is not None}
    item.update({key: str(row.get(key) or "")[:limit] for key, limit in
                 (("title", 500), ("type", 80), ("source_url", 500), ("abstract", 1400))})
    item["doi"] = doi_key(row.get("doi"))
    item["authors"] = [
        str(author.get("name") or " ".join(str(author.get(key, "")) for key in ("given", "family")).strip())[:150]
        for author in (row.get("authors") or [])[:10] if isinstance(author, dict)
    ]
    item["related_version_dois"] = [doi for value in (row.get("related_version_dois") or [])[:30] if (doi := doi_key(value))]
    item["notices"] = [{key: str(entry.get(key, ""))[:300] for key in ("type", "doi", "source")}
                       for entry in (row.get("notices") or [])[:30] if isinstance(entry, dict)]
    return item


def record_search(ledger, args, result, call_id):
    queries = ledger["searches"]
    key = digest(call_id)
    if key in queries:
        return queries[key]["record_ids"]
    if len(queries) >= MAX_SEARCH_PAGES:
        raise HTTPException(409, "LITERATURE_REVIEW_SEARCH_BUDGET_EXCEEDED")
    provider = args.get("database", "openalex")
    provider = "Crossref" if provider == "crossref" else "OpenAlex"
    rows = result.get("results", [])
    receipt = {
        "request": dict(args), "provider": provider,
        "retrieved_at": result.get("retrieved_at") or datetime.now(UTC).isoformat(),
        "executed_filter": result.get("executed_filter"), "provider_total": result.get("total"),
        "next_cursor": result.get("next_cursor"), "truncated": result.get("truncated", False),
        "received": len(rows), "record_ids": [],
    }
    if result.get("error"):
        receipt["error"] = result["error"]
    for index, row in enumerate(rows):
        item = project(row)
        identity = item["doi"] or item.get("work_id") or f"{key}:{index}"
        record_id = "lr" + digest(identity)[:24]
        record = ledger["records"].setdefault(record_id, {"record_id": record_id, "versions": {}})
        record["versions"][provider] = item
        receipt["record_ids"].append(record_id)
    queries[key] = receipt
    return receipt["record_ids"]


def verification(ledger, args, result):
    doi = doi_key(args["query"])
    if not doi or "lr" + digest(doi)[:24] not in ledger["records"]:
        return
    checked = {"provider": "Crossref", "checked_at": result.get("retrieved_at") or datetime.now(UTC).isoformat()}
    if result.get("results"):
        checked["metadata"] = project(result["results"][0])
    else:
        checked["error"] = result.get("error", "CROSSREF_NOT_FOUND")
    old = ledger["verifications"].get(doi)
    if not old or "error" not in checked or "metadata" not in old:
        ledger["verifications"][doi] = checked


def record_view(ledger, record):
    versions = record["versions"]
    primary = versions.get("OpenAlex") or versions["Crossref"]
    checked = ledger["verifications"].get(primary["doi"])
    metadata = checked.get("metadata") if checked else None
    all_versions = list(versions.values()) + ([metadata] if metadata else [])
    retracted = any(row.get("is_retracted") or any(notice["type"].lower() in {"retraction", "withdrawal", "removal"}
                                                  for notice in row["notices"]) for row in all_versions)
    review = ledger["screening"].get(record["record_id"], {"decision": "pending"})
    if retracted:
        review = {"decision": "excluded", "reason": "RETRACTION_OR_WITHDRAWAL_FOUND"}
    out = {**primary, **review, "record_id": record["record_id"], "providers": list(versions), "retracted": retracted}
    out["related_version_dois"] = sorted({doi for row in all_versions for doi in row["related_version_dois"]})
    out["notices"] = list({digest(notice): notice for row in all_versions for notice in row["notices"]}.values())
    if checked:
        out["doi_verification"] = dict(checked)
    if metadata:
        conflicts = []
        if primary["title"] and metadata["title"] and normalized(primary["title"]) != normalized(metadata["title"]):
            conflicts.append("title")
        if primary.get("publication_year") and metadata.get("publication_year") and primary["publication_year"] != metadata["publication_year"]:
            conflicts.append("publication_year")
        if primary["authors"] and metadata["authors"] and normalized(primary["authors"][0]) != normalized(metadata["authors"][0]):
            conflicts.append("first_author")
        out["doi_verification"]["differences_to_review"] = conflicts
    return out


def screen(ledger, decisions, evidence):
    pending = {}
    for item in decisions:
        record_id = item["record_id"]
        record = ledger["records"].get(record_id)
        if not record or record_id in pending:
            raise HTTPException(422, "LITERATURE_REVIEW_RECORD_UNKNOWN_OR_REPEATED")
        reason = item["reason"].strip()
        ids = item.get("evidence_ids", [])
        if not reason or any(value not in evidence for value in ids):
            raise HTTPException(422, "LITERATURE_REVIEW_REASON_AND_VALID_EVIDENCE_REQUIRED")
        included = item["decision"] == "included"
        if included and (not ids or record_view(ledger, record)["retracted"]):
            raise HTTPException(422, "LITERATURE_REVIEW_INCLUSION_REQUIRES_NON_RETRACTED_FULL_TEXT_EVIDENCE")
        if included and any(evidence[value].get("source", {}).get("kind") not in
                            {"EXTERNAL_FULLTEXT", "KB_PUBLICATION", "RUN_UPLOAD"} for value in ids):
            raise HTTPException(422, "LITERATURE_REVIEW_FULL_TEXT_EVIDENCE_REQUIRED")
        pending[record_id] = {
            "decision": item["decision"], "reason": reason, "evidence_ids": ids,
            "source_refs": [{"evidence_id": value, **evidence[value].get("source", {})} for value in ids],
        }
    ledger["screening"].update(pending)


def group_versions(records):
    # Explicit DOI relations can connect versions even when a linked version was not retrieved.
    parent = {}

    def root(key):
        parent.setdefault(key, key)
        while parent[key] != key:
            key = parent[key]
        return key

    for row in records:
        record_id = row["doi"] or row["record_id"]
        for related in row["related_version_dois"]:
            a, b = sorted((root(record_id), root(related)))
            parent[b] = a
    for row in records:
        row["study_group"] = "ls" + digest(root(row["doi"] or row["record_id"]))[:24]


def review_view(ledger, *, offset=0, full=False):
    rows = [record_view(ledger, record) for record in ledger["records"].values()]
    group_versions(rows)
    searches = list(ledger["searches"].values())
    state_counts = Counter(row["decision"] for row in rows)
    raw_hits = sum(search["received"] for search in searches)
    result = {"plan": ledger["plan"], "summary": {
        "search_pages": len(searches), "failed_pages": sum("error" in item for item in searches),
        "providers": dict(Counter(item["provider"] for item in searches if "error" not in item)),
        "raw_hits": raw_hits, "unique_records": len(rows), "duplicates_removed": raw_hits - len(rows),
        "study_groups": len({row["study_group"] for row in rows}), "screening": dict(state_counts),
        "included_study_groups": len({row["study_group"] for row in rows if row["decision"] == "included"}),
    }}
    if full:
        for row in rows:
            row["source_metadata"] = ledger["records"][row["record_id"]]["versions"]
        return {**result, "records": rows, "searches": searches, "doi_verifications": ledger["verifications"]}
    result["records"] = rows[offset:offset + PAGE_SIZE]
    result["next_offset"] = offset + PAGE_SIZE if offset + PAGE_SIZE < len(rows) else None
    return result


def export(ledger):
    content = json.dumps(review_view(ledger, full=True), ensure_ascii=False, indent=2).encode()
    sha = hashlib.sha256(content).hexdigest()
    return {"name": f"business-{sha[:20]}.json", "sha256": sha, "bytes": len(content),
            "format": "literature-review", "content_base64": base64.b64encode(content).decode()}
