"""Reconcile a failed import cohort against a current read-only KB snapshot."""

import argparse
import csv
import io
import json
import os
import re
import subprocess
from collections import Counter
from pathlib import Path
from uuid import UUID


QUERY = """
COPY (
WITH scope AS MATERIALIZED (
    SELECT organization_id FROM kb.document WHERE id = :'sample_doc'::uuid
), resolved AS MATERIALIZED (
    SELECT a.*, s.organization_id, coalesce(recorded.id, match.document_id) AS resolved_id,
           coalesce(match.candidates, 0) AS hash_candidates, s.organization_id IS NOT NULL AS org_found
    FROM import_audit a
    LEFT JOIN scope s ON true
    LEFT JOIN kb.document recorded ON recorded.id = a.document_id
        AND recorded.organization_id = s.organization_id
    LEFT JOIN LATERAL (
        SELECT count(*) AS candidates,
               CASE WHEN count(*) = 1 THEN min(h.document_id::text)::uuid END AS document_id
        FROM (
            SELECT DISTINCT d.id AS document_id
            FROM kb.document_version v
            JOIN kb.document d ON d.id = v.document_id
            WHERE v.sha256 = a.sha256 AND d.organization_id = s.organization_id
              AND d.lifecycle_status = 'ACTIVE'
            LIMIT 2
        ) h
    ) match ON recorded.id IS NULL AND a.sha256 IS NOT NULL
), live AS MATERIALIZED (
    SELECT a.*, d.title, d.lifecycle_status, d.library_scope, d.category_id,
           v.id AS current_version_id, v.status AS version_status, v.review_status,
           p.id AS publication_id, p.document_version_id AS published_version_id,
           g.status AS ai_status,
           CASE WHEN a.sha256 IS NOT NULL THEN v.sha256 = a.sha256 ELSE v.id = a.version_id END AS current_matches,
           CASE WHEN a.sha256 IS NOT NULL THEN pv.sha256 = a.sha256 ELSE pv.id = a.version_id END AS published_matches,
           vf.id IS NOT NULL AND vf.status <> 'DELETED' AS current_file,
           pf.id IS NOT NULL AND pf.status <> 'DELETED' AS published_file,
           EXISTS (SELECT 1 FROM kb.document_chunk c
                   WHERE c.document_id = d.id AND c.document_version_id = p.document_version_id
                     AND c.review_revision_id = p.review_revision_id AND c.chunk_role = 'CHILD') AS searchable,
           pr.status AS parse_status, r.status AS revision_status,
           coalesce(nullif(pr.error_message, ''), nullif(v.error_message, '')) AS parse_error,
           r.failure_reason AS publish_error
    FROM resolved a
    LEFT JOIN kb.document d ON d.id = a.resolved_id
    LEFT JOIN kb.document_version v ON v.document_id = d.id AND v.version_no = d.current_version_no
    LEFT JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
    LEFT JOIN kb.document_version pv ON pv.id = p.document_version_id AND pv.document_id = d.id
    LEFT JOIN ops.file_object vf ON vf.id = v.file_object_id AND vf.organization_id = d.organization_id
    LEFT JOIN ops.file_object pf ON pf.id = pv.file_object_id AND pf.organization_id = d.organization_id
    LEFT JOIN kb.document_ai_grant g ON g.document_id = d.id AND g.organization_id = d.organization_id
    LEFT JOIN LATERAL (
        SELECT status, error_message FROM kb.document_parse_run
        WHERE organization_id = d.organization_id AND document_id = d.id AND document_version_id = v.id
        ORDER BY run_no DESC LIMIT 1
    ) pr ON true
    LEFT JOIN LATERAL (
        SELECT status, failure_reason FROM kb.document_review_revision
        WHERE organization_id = d.organization_id AND document_version_id = v.id
        ORDER BY revision_no DESC LIMIT 1
    ) r ON true
), versions AS (
    SELECT DISTINCT organization_id, current_version_id FROM live WHERE current_version_id IS NOT NULL
), jobs AS (
    SELECT v.current_version_id, bool_or(j.status IN ('READY', 'RUNNING')) AS active_job,
           (array_agg(j.status ORDER BY j.created_at DESC, j.id DESC))[1] AS last_job_status,
           (array_agg(j.last_error ORDER BY j.created_at DESC, j.id DESC))[1] AS job_error
    FROM ops.async_job j
    JOIN versions v ON v.organization_id = j.organization_id
        AND j.payload_jsonb->>'versionId' = v.current_version_id::text
    WHERE j.job_type IN ('KB_INGEST_DOCUMENT', 'KB_BUILD_KNOWLEDGE_INDEX', 'KB_REPAIR_PARSE')
    GROUP BY v.current_version_id
)
SELECT l.*, coalesce(j.active_job, false) AS active_job, j.last_job_status, j.job_error
FROM live l LEFT JOIN jobs j USING (current_version_id)
ORDER BY l.row_no
) TO STDOUT WITH (FORMAT CSV, HEADER true);
"""

UNSUPPORTED = re.compile(r"文件格式不在.*支持范围|不支持的文件格式|unsupported (?:file|format)", re.I)
INVALID_SOURCE = re.compile(
    r"incorrect password|password.protected|encrypted|bad password|加密|密码|损坏|"
    r"超过.*字节限制|unsupported|不支持|invalid pdf|invalid file|no extractable",
    re.I,
)
EMPTY_BODY = re.compile(r"确认文本不能为空|没有可检索内容|没有生成待校对内容|没有可用的已保存解析结果|正文为空")


def optional_uuid(value):
    return str(UUID(value)) if value else ""


def failed_cohort(manifest):
    inventory = json.loads(manifest.with_name(manifest.name + ".files.json").read_text(encoding="utf-8"))
    paths = set(inventory["files"])
    latest = {}
    with manifest.open(encoding="utf-8") as source:
        for line in source:
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                continue
            path = record.get("relativePath")
            if record.get("inventoryId") == inventory["id"] and path in paths:
                latest[path] = record
    cohort = [latest[path] for path in sorted(latest) if latest[path].get("importStatus") == "FAILED"]
    return cohort, Path(inventory["source"])


def audit_input(cohort):
    data = io.StringIO()
    writer = csv.writer(data, lineterminator="\n")
    for number, item in enumerate(cohort, 1):
        sha = item.get("sha256") or ""
        writer.writerow((
            number, optional_uuid(item.get("documentId")), optional_uuid(item.get("versionId")),
            sha.lower() if re.fullmatch(r"[0-9a-fA-F]{64}", sha) else "",
        ))
    return """
CREATE TEMP TABLE import_audit (
    row_no integer PRIMARY KEY, document_id uuid, version_id uuid, sha256 char(64)
);
COPY import_audit FROM STDIN WITH (FORMAT CSV);
""" + data.getvalue() + "\\.\n" + """
ANALYZE import_audit;
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '90s';
SET LOCAL lock_timeout = '3s';
""" + QUERY + "\nCOMMIT;\n"


def classify(live, record, retry_error=None):
    error = " ".join(filter(None, (
        live["parse_error"], live["publish_error"], live["job_error"], record.get("message"), retry_error,
    )))
    if int(live["hash_candidates"]) > 1:
        return "同哈希多文档，需核对"
    if not live["resolved_id"]:
        if UNSUPPORTED.search(error):
            return "格式不支持，排除重试"
        if INVALID_SOURCE.search(error):
            return "先处理原文件"
        return "无匹配文档，核对后再导入"
    if live["lifecycle_status"] != "ACTIVE":
        return "文档非有效状态，需核对"
    if live["published_matches"] == "t":
        if live["published_file"] != "t" or live["searchable"] != "t":
            return "有发布版，需核对原件或正文索引"
        if live["ai_status"] != "APPROVED":
            return "有发布版，待核对AI授权"
        category = record.get("targetCategoryId")
        if live["library_scope"] != "EXTERNAL" or (category and category != live["category_id"]):
            return "已可用，归类需确认"
        return "已发布授权且有正文"
    if live["current_matches"] != "t" or live["publication_id"]:
        return "版本已变化或另有发布版，需核对"
    category = record.get("targetCategoryId")
    if live["library_scope"] != "EXTERNAL" or (category and category != live["category_id"]):
        return "归类冲突，需核对"
    if live["active_job"] == "t":
        return "解析或发布任务在途"
    if live["current_file"] != "t" or INVALID_SOURCE.search(error):
        return "先处理原文件"
    if live["version_status"] == "REJECTED" or live["review_status"] == "REJECTED":
        return "已拒绝，需核对原因"
    if EMPTY_BODY.search(error):
        return "正文不可检索，先补正文或OCR"
    if live["version_status"] == "READY" and live["parse_status"] == "SUCCEEDED":
        if live["revision_status"] in {"DRAFT", "FAILED"}:
            return "可重试发布"
        return "已解析，需核对校对状态"
    if live["version_status"] == "PENDING_PROVIDER":
        return "待核对解析服务"
    if (live["version_status"] == "FAILED" or live["parse_status"] == "FAILED"
            or live["last_job_status"] in {"FAILED", "CANCELLED"}):
        return "可重试解析"
    return "状态未收敛，需核对"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default="/home/knowledge-test/.knowledge-import-external.jsonl")
    parser.add_argument("--output", type=Path, default="/home/knowledge-test/import-failure-audit.jsonl")
    parser.add_argument("--sample-doc", default="382d1d7b-78ee-465d-87f1-9078997fd0c9")
    parser.add_argument("--retry-log", type=Path, help="Optional targeted retry JSONL with API validation errors.")
    args = parser.parse_args()
    if args.output.resolve() == args.manifest.resolve():
        raise SystemExit("The output must be separate from the import manifest.")

    cohort, source = failed_cohort(args.manifest)
    if not cohort:
        raise SystemExit("No FAILED records were found in the current inventory.")
    try:
        result = subprocess.run(
            ["runuser", "-u", "postgres", "--", "/usr/pgsql-15/bin/psql", "-X", "-q",
             "-v", "ON_ERROR_STOP=1", "-v", "sample_doc=" + str(UUID(args.sample_doc)), "-d", "jsd_ai"],
            input=audit_input(cohort), text=True, encoding="utf-8", stdout=subprocess.PIPE, check=True,
            env={**os.environ, "PGCLIENTENCODING": "UTF8"},
        )
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.returncode) from error

    rows = list(csv.DictReader(io.StringIO(result.stdout)))
    if (len(rows) != len(cohort) or any(
            row["org_found"] != "t" or int(row["row_no"]) != i for i, row in enumerate(rows, 1))):
        raise SystemExit("The database rows do not match the import cohort or organization.")

    counts = Counter()
    retry_docs = {"可重试发布": set(), "可重试解析": set()}
    retries = {}
    if args.retry_log:
        with args.retry_log.open(encoding="utf-8") as log:
            for line in log:
                retry = json.loads(line)
                retries[retry["document_id"], retry["version_id"]] = retry
    os.umask(0o077)
    with args.output.open("x", encoding="utf-8") as report:
        for live, record in zip(rows, cohort):
            relative = record["relativePath"]
            retry = retries.get((live["resolved_id"], live["current_version_id"]), {})
            retry_error = retry.get("reason") if retry.get("status") == "FAILED" else None
            action = classify(live, record, retry_error)
            source_present = (source / relative).is_file()
            counts[action] += 1
            if action in retry_docs:
                retry_docs[action].add(live["current_version_id"])
            report.write(json.dumps({
                "action": action, "relative_path": relative, "source_present": source_present,
                "import_error": record.get("message"), "retry_error": retry_error, **live,
            }, ensure_ascii=False) + "\n")
    print(f"异常文件记录 {len(cohort)}")
    for action, count in counts.most_common():
        suffix = f"（去重版本 {len(retry_docs[action])}）" if action in retry_docs else ""
        print(f"{count:>5}  {action}{suffix}")
    print(f"逐条明细 {args.output}")


if __name__ == "__main__":
    main()
