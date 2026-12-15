#!/usr/bin/env python3
"""Run serial production probes using the existing authenticated evaluator."""

import argparse
from datetime import datetime, timezone
import getpass
import json
import math
import os
from pathlib import Path
import re
import time

from evaluate_knowledge_quality import Client, evidence_metrics, run_case, write_json


def distribution(values):
    ordered = sorted(value for value in values if value is not None)
    result = {"samples": len(ordered)}
    for label, fraction in (("p50_ms", 0.5), ("p95_ms", 0.95), ("max_ms", 1)):
        result[label] = ordered[math.ceil(fraction * len(ordered)) - 1] if ordered else None
    return result


def retrieval_judgments(hits, case):
    relevant = set(case.get("relevant_documents", []))
    top = list(dict.fromkeys(hit["documentId"] for hit in hits if hit.get("documentId")))[:10]
    first = next((rank for rank, document in enumerate(top, 1) if document in relevant), None)
    result = {"returned_documents_at_10": len(top)}
    if relevant:
        result.update(document_hit_at_5=first is not None and first <= 5,
                      document_recall_at_10=len(set(top) & relevant) / len(relevant),
                      document_reciprocal_rank_at_10=1 / first if first else 0)
    groups = case.get("evidence_groups", [])
    if groups:
        child_hits = [hit for hit in hits if hit.get("sourceType") == "KNOWLEDGE_CHUNK"]
        result["evidence_recall_at_20"] = evidence_metrics(child_hits, groups, [], [])["evidence_recall_at_20"]
    return result


def search(client, case, path):
    started = time.monotonic()
    record = {"case": case["id"], "query": case["query"], "status": "FAILED"}
    try:
        hits = client.json("POST", "/api/v1/knowledge/search", {"query": case["query"], "limit": 20})
        if not isinstance(hits, list) or any(not isinstance(hit, dict) or "documentId" not in hit for hit in hits):
            raise ValueError("Unexpected search response")
        record.update(status="SUCCEEDED", hit_count=len(hits), hits=hits,
                      judgments=retrieval_judgments(hits, case))
    except (OSError, RuntimeError, ValueError) as error:
        record["error"] = str(error)
    record["total_ms"] = round((time.monotonic() - started) * 1000)
    write_json(path, record)
    return record


def summarize(mode, records):
    successful = [record for record in records if record["status"] == "SUCCEEDED"]
    result = {
        "requests": len(records),
        "status_counts": {status: sum(record["status"] == status for record in records)
                          for status in sorted({record["status"] for record in records})},
    }
    if mode == "search":
        result["http_total"] = distribution(record["total_ms"] for record in successful)
        result["empty_results"] = sum(record["hit_count"] == 0 for record in successful)
        result["per_query"] = [
            {key: record.get(key) for key in ("case", "round", "status", "total_ms", "hit_count", "judgments")}
            for record in records
        ]
        # Use the first pass so repeatedly executing the same query does not inflate the sample size.
        first = [record["judgments"] for record in successful if record["round"] == 1]
        for metric in ("document_hit_at_5", "document_recall_at_10",
                       "document_reciprocal_rank_at_10", "evidence_recall_at_20"):
            values = [item[metric] for item in first if metric in item]
            result[metric] = {"mean": sum(values) / len(values) if values else None, "cases": len(values)}
    else:
        result["server_timing"] = {
            key: distribution(record.get("server_timing", {}).get(key) for record in successful)
            for key in ("initial_queue_ms", "first_text_ms", "total_ms")
        }
        result["client_collection"] = distribution(
            record.get("collection_ms") for record in successful if record.get("client_timing_valid")
        )
        result["per_case"] = [
            {key: record.get(key) for key in ("case", "run_id", "status", "server_timing", "model_usage")}
            for record in records
        ]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("search", "kb_workbench", "literature", "optimization"))
    parser.add_argument("--cases", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True, help="New directory for this measurement")
    parser.add_argument("--base-url", default="http://127.0.0.1:82")
    parser.add_argument("--username", required=True)
    parser.add_argument("--timeout", type=int, default=600, help="Client timeout in seconds")
    parser.add_argument("--repeat", type=int, choices=range(1, 11), default=1, help="Search only")
    parser.add_argument("--gap", type=float, default=1.0, help="Seconds between requests")
    parser.add_argument("--allow-compute", action="store_true", help="Enable cases marked starts_compute")
    args = parser.parse_args()
    if args.timeout <= 0 or not math.isfinite(args.gap) or args.gap < 0:
        parser.error("Timeout must be positive and gap must be finite and nonnegative")
    if args.mode != "search" and args.repeat != 1:
        parser.error("--repeat is only available in search mode")
    cases = json.loads(args.cases.read_text(encoding="utf-8-sig"))[args.mode]
    if not cases or any(not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", case.get("id", "")) for case in cases):
        parser.error("Select at least one case with a safe case ID")
    if len({case["id"] for case in cases}) != len(cases):
        parser.error("Case IDs must be unique within the selected mode")
    field = "query" if args.mode == "search" else "question"
    for case in cases:
        value = case.get(field)
        if not isinstance(value, str) or not value.strip() or "REPLACE_" in json.dumps(case):
            parser.error(f"Fill in {field} and replace all placeholders for {case['id']}")
        if case.get("starts_compute") and not args.allow_compute:
            parser.error(f"{case['id']} requires --allow-compute")
    args.out.mkdir(mode=0o700, parents=True, exist_ok=False)
    password = os.environ.get("JSD_AIRD_EVAL_PASSWORD") or getpass.getpass("Workbench password: ")
    client = Client(args.base_url, args.username, password, args.timeout)
    records = []
    for round_no in range(1, args.repeat + 1):
        for case in cases:
            if records:
                time.sleep(args.gap)
            if args.mode == "search":
                path = args.out / f"{case['id']}-{round_no}.json"
                record = search(client, case, path)
                record["round"] = round_no
                write_json(path, record)
            else:
                run_case(client, case, "research", args.out)
                path = args.out / f"{case['id']}-research.json"
                record = json.loads(path.read_text(encoding="utf-8"))
            records.append(record)
            print(f"{case['id']}  {record['status']}  {record.get('total_ms')} ms", flush=True)
            result = summarize(args.mode, records)
            result.update(mode=args.mode, updated_at=datetime.now(timezone.utc).isoformat())
            write_json(args.out / "summary.json", result)
            if args.mode != "search" and record["status"] != "SUCCEEDED":
                # A timeout or pending approval may leave work in progress.
                raise SystemExit("Stopped at an unfinished/failed run. Inspect its record before continuing.")


if __name__ == "__main__":
    main()
