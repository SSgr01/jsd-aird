"""Run-scoped navigation receipts; bodies live only in the canonical evidence ledger."""

import copy

from fastapi import HTTPException

from aird_agent.core.contracts import digest
from aird_agent.evidence.delivery import covered, delivery_result, delivery_snapshot
from aird_agent.evidence.metadata import attach_metadata
from aird_agent.evidence.models import SourceRef


def remember_knowledge_failure(run, scope, code):
    failures = [entry for entry in run.get("knowledge_failed_scopes", []) if entry[0] != scope]
    run["knowledge_failed_scopes"] = [*failures, [scope, code]][-32:]


def retrieval_progress(result, known):
    def version(item):
        source = item["source"]
        return (
            source.get("kind"),
            source.get("document_id"),
            source.get("publication_id"),
            source.get("version_id"),
        )

    candidates = result.get("candidates", []) + result.get("context_candidates", [])
    return {
        "new_evidence_count": len({item["evidence_id"] for item in candidates} - known.keys()),
        "new_source_versions": len(
            {version(item) for item in candidates} - {version(item) for item in known.values()}
        ),
    }


async def invalidate_search(runtime, principal, run, key):
    async with runtime.store.transaction(principal, run["id"]) as conn:
        active = await runtime.active(principal, run["id"], run["epoch"], conn)
        active.get("ranking_snapshots", {}).pop(key, None)
        active.pop("navigation_cache", None)
        active.pop("navigation_stalls", None)
        await runtime.store.update(principal, "run", active, conn)


def assistant_search_page(result, offset, limit):
    """Keep ranking order and continuation while registering evidence only from this page."""
    candidates = result.get("candidates", [])
    if len(candidates) <= limit:
        return result
    candidates = candidates[:limit]
    documents = {(item["source"]["document_id"], item["source"]["publication_id"]) for item in candidates}
    return {**result, "candidates": candidates, "next_offset": offset + len(candidates),
            "context_candidates": [item for item in result.get("context_candidates", [])
                                   if (item["source"]["document_id"], item["source"]["publication_id"]) in documents],
            "document_metadata": [item for item in result.get("document_metadata", [])
                                  if (item["document_id"], item["publication_id"]) in documents]}


async def cached_host(runtime, principal, run, action, args):
    current = await runtime.store.get(principal, "run", run["id"])
    policy = current.get("retrieval_policy", {})
    key_args = {key: value for key, value in args.items() if key != "refresh"}
    if "query" in key_args:
        key_args["query"] = " ".join(key_args["query"].lower().split())
        key_args.setdefault("match_mode", "auto")
    key_args.setdefault("offset", 0)
    identity = [
        action,
        run["scope_hash"],
        run.get("private_documents"),
        list(principal.key),
        policy.get("fingerprint"),
    ]
    assistant_search = action == "knowledge_search" and run.get("profile") == "assistant"
    if assistant_search:
        key_args.setdefault("limit", 4)
    signature = digest([identity, key_args])
    search = action in {"knowledge_search", "private_source_search"}
    failure_scope = None
    if action == "knowledge_search":
        failure_scope = digest([
            identity, run["epoch"], args.get("retrieval_scope"), args.get("context_refs"), args.get("topic_id"),
        ])
        failure = dict(current.get("knowledge_failed_scopes", [])).get(failure_scope)
        if failure is None and failure_scope in current.get("knowledge_timeout_scopes", []):
            failure = "RETRIEVAL_TIMEOUT"
        if failure:
            reason = "超时" if failure == "RETRIEVAL_TIMEOUT" else "服务暂时不可用"
            return {
                "candidates": [],
                "retrieval_status": "PARTIAL",
                "retrieval_notice": (
                    f"本轮在同一知识库范围的检索{reason}，覆盖不完整。"
                    "请停止换词重试，用已取得的资料回答并说明缺口。"
                ),
                "trace": {"fulltext_coverage": False, "candidate_count": 0, "fallbacks": [f"PRIOR_{failure}"]},
            }
    snapshot_key = digest([identity, {k: v for k, v in key_args.items()
                                       if k != "offset" and not (assistant_search and k == "limit")}])
    progress_key = digest(
        [
            action,
            args.get("document_id") or args.get("source", {}).get("document_id"),
            args.get("source_node_key") or args.get("source", {}).get("source_node_key"),
            args.get("offset", 0),
            args.get("cursor", 0),
            args.get("relation", "neighbors"),
        ]
    )
    entry = current.get("navigation_cache", {}).get(signature)
    # A stalled page cannot be replayed indefinitely. An unseen query/window
    # still reaches the host: it may produce new evidence and resolve the stall.
    if entry and not args.get("refresh") and current.get("navigation_stalls", {}).get(progress_key, 0) >= 3:
        raise HTTPException(
            409, "READ_NO_PROGRESS: switch to outline/context, read new quote spans or advance offset/window"
        )
    known_ids = set(current.get("evidence", {}))
    # Library reuse always goes through the host to verify the authorized window revision, without re-ranking.
    if (
        entry and not args.get("refresh")
        and ("outline" not in action or entry["metadata"].get("document_metadata"))
        and entry["metadata"].get("trace", {}).get("scope") != "AUTHORIZED_LIBRARY"
        and all(eid in current["evidence"] for group in entry["groups"].values() for eid in group["ids"])
    ):
        result = copy.deepcopy(entry["metadata"])
        for name, group in entry["groups"].items():
            result[name] = [
                {**copy.deepcopy(current["evidence"][eid]), **location}
                for eid, location in zip(group["ids"], group["locations"])
            ]
        candidates = result.get("candidates", []) + result.get("context_candidates", [])
        if result.get("document_metadata"):
            await runtime.host_call(principal, "authorize", {"documents": [
                {"document_id": item["document_id"], "publication_id": item["publication_id"]}
                for item in result["document_metadata"]
            ]}, run["id"])
        if candidates:
            try:
                await runtime.host_call(
                    principal,
                    "validate_cached_evidence",
                    {"candidates": [{"source": c["source"], "text": c["text"]} for c in candidates]},
                    run["id"],
                )
            except Exception as error:
                if search and isinstance(error, HTTPException) and error.status_code in (404, 409):
                    await invalidate_search(runtime, principal, run, snapshot_key)
                    raise HTTPException(
                        409, "RETRIEVAL_SNAPSHOT_CHANGED: restart search at offset 0"
                    ) from error
                raise
        result.setdefault("trace", {}).update(
            cache_hit=True, rewrite_model_calls=0, rerank_calls=0, embedding_calls=0
        )
        if search:
            result["trace"].update(retrieval_progress(result, current["evidence"]))
        if not candidates and "outline" not in action:
            raise HTTPException(409, "READ_NO_PROGRESS: cached empty result; change query or source/window")
        async with runtime.store.transaction(principal, run["id"]) as conn:
            active = await runtime.active(principal, run["id"], run["epoch"], conn)
            stalls = active.setdefault("navigation_stalls", {})
            stalls[progress_key] = stalls.get(progress_key, 0) + 1
            await runtime.store.update(principal, "run", active, conn)
        return result
    request = {key: value for key, value in args.items() if key != "refresh"}
    if assistant_search:
        request.pop("limit", None)
    snapshot = current.get("ranking_snapshots", {}).get(snapshot_key) if search else None
    if snapshot:
        request["ranking_snapshot"] = snapshot
    elif search and policy.get("research", {}).get("rewrite") and request.get("match_mode", "auto") == "auto":
        await runtime.callback(
            principal, run["id"], "auxiliary", {"epoch": run["epoch"], "purpose": "research_query_rewrite"}
        )
        request["rewrite_budget_reserved"] = True
    try:
        result = await runtime.host_call(principal, action, request, run["id"])
        if assistant_search:
            result = assistant_search_page(result, key_args["offset"], key_args["limit"])
    except HTTPException as error:
        if "RETRIEVAL_SNAPSHOT_CHANGED" in str(error.detail):
            await invalidate_search(runtime, principal, run, snapshot_key)
        code = getattr(error, "tool_error", {}).get("error_code")
        if failure_scope and code in {"RETRIEVAL_TIMEOUT", "BUSINESS_UNAVAILABLE"}:
            async with runtime.store.transaction(principal, run["id"]) as conn:
                active = await runtime.active(principal, run["id"], run["epoch"], conn)
                remember_knowledge_failure(active, failure_scope, code)
                await runtime.store.update(principal, "run", active, conn)
        raise
    # Snapshots contain handles/versions/positions only. They are never exposed as editable tool arguments.
    ranking = result.pop("ranking_snapshot", None)
    groups = {}
    for name in ("candidates", "context_candidates"):
        ids, locations = [], []
        for candidate in result.get(name, []):
            candidate["evidence_id"] = (
                "e" + digest(SourceRef.model_validate(candidate["source"]).model_dump(mode="json"))[:24]
            )
            ids.append(candidate["evidence_id"])
            locations.append({k: candidate[k] for k in ("node_offset", "role", "score") if k in candidate})
        groups[name] = {"ids": ids, "locations": locations}
    if search:
        result.setdefault("trace", {}).update(retrieval_progress(result, current.get("evidence", {})))
    await runtime.remember_sources(principal, run, result)
    ids = set(eid for group in groups.values() for eid in group["ids"])
    async with runtime.store.transaction(principal, run["id"]) as conn:
        current = await runtime.active(principal, run["id"], run["epoch"], conn)
        if (failure_scope and not ids and result.get("retrieval_status") == "PARTIAL"
                and {"BM25_TIMEOUT", "VECTOR_TIMEOUT", "RETRIEVAL_DEADLINE_EXCEEDED"}.intersection(
                    result.get("trace", {}).get("fallbacks", [])
                )):
            remember_knowledge_failure(current, failure_scope, "RETRIEVAL_TIMEOUT")
        new_content = bool(ids - known_ids) or (search and unseen_search_spans(result, args.get("query", ""), current))
        stalls = current.setdefault("navigation_stalls", {})
        blocked = (not args.get("refresh") and stalls.get(progress_key, 0) >= 3
                   and not new_content and "outline" not in action)
        stalls[progress_key] = (
            stalls.get(progress_key, 0) + 1 if not new_content and "outline" not in action else 0
        )
        cache = current.setdefault("navigation_cache", {})
        cache[signature] = {
            "groups": groups,
            "metadata": {k: v for k, v in result.items() if k not in groups},
        }
        while len(cache) > 32:
            del cache[next(iter(cache))]
        if ranking is not None:
            snapshots = current.setdefault("ranking_snapshots", {})
            snapshots[snapshot_key] = ranking
            while len(snapshots) > 16:
                del snapshots[next(iter(snapshots))]
        await runtime.store.update(principal, "run", current, conn)
    if blocked:
        raise HTTPException(
            409, "READ_NO_PROGRESS: no new evidence; read existing source quotes or advance the source window"
        )
    return result


async def context_for(runtime, principal, run, candidate, before=1, after=1, cursor=0, relation="neighbors"):
    source = candidate["source"]
    if source["kind"] not in {"KB_PUBLICATION", "RUN_UPLOAD", "EXTERNAL_FULLTEXT"}:
        from fastapi import HTTPException

        raise HTTPException(422, "SOURCE_KIND_HAS_NO_DOCUMENT_CONTEXT")
    private = source["kind"] in {"RUN_UPLOAD", "EXTERNAL_FULLTEXT"}
    if private and relation == "parent":
        return {"candidates": [], "trace": {"parent_status": "NOT_APPLICABLE", "fulltext_coverage": False}}
    args = {"before": before, "after": after, "cursor": cursor, "relation": relation}
    if private:
        args.update(
            document_id=source["document_id"],
            source_node_key=source["source_node_key"],
            conversation_id=run["conversation_id"],
        )
    else:
        args["source"] = source
    return await cached_host(
        runtime, principal, run, "private_source_context" if private else "source_context", args
    )


def preview_context(result):
    return attach_metadata({
        "nodes": [
            {
                "evidence_id": c["evidence_id"],
                "node_offset": c.get("node_offset"),
                "role": c.get("role"),
                "preview": c["text"][:300],
                "preview_only": True,
            }
            for c in result.get("candidates", [])
        ],
        "next_cursor": result.get("next_offset"),
        "trace": result.get("trace", {}),
        "instruction": "Use evidence_read for exact source quotations; previews are not complete reading.",
    }, result.get("document_metadata", []), 6000)


def quote_window(candidate, query=""):
    """Keep an exact sentence with its same-node context, never a rewritten fact."""
    import re

    from aird_agent.evidence.quotes import body_start, quotes

    spans = quotes(candidate)
    terms = re.findall(r"\w+", query.casefold())
    start = body_start(spans)
    index = max(range(start, len(spans)),
                key=lambda i: sum(term in spans[i]["text"].casefold() for term in terms), default=0)
    return index, spans, spans[max(start, index - 2):index + 3]


def unseen_search_spans(result, query, run):
    receipts = run.get("evidence_delivery", {})
    for candidate in result.get("candidates", []):
        _, _, window = quote_window(candidate, query)
        if any(not covered(receipts.get(candidate["evidence_id"], []), span["start"], span["end"])
               for span in window):
            return True
    return any(not covered(receipts.get(item["evidence_id"], []), 0, len(item["text"]))
               for item in result.get("context_candidates", []) if item.get("text"))


def search_preview(result, budget, delivered=None):
    """Bound search transport, retaining canonical bodies/quote handles in the ledger."""
    import json

    from aird_agent.evidence.quotes import quotes

    snapshot = delivery_snapshot(delivered or {}, result)

    def compact(page):
        return delivery_result(dict(snapshot), "knowledge_search", {}, page)[0]

    def size(page):
        from aird_agent.evidence.presentation import model_result

        return len(json.dumps(model_result(compact(page)), ensure_ascii=False))

    page = {
        "hits": [],
        **{key: result[key] for key in ("retrieval_status", "retrieval_notice") if key in result},
        "trace": result.get("trace", {}),
        "context": result.get("context"),
        "parent_context": [],
        "next_offset": result.get("next_offset"),
        "next_cursor": result.get("next_cursor"),
        "instruction": (
            "Read matching quotes with their context; values may describe different samples or tests. "
            "These are previews, not full-document reading. If requires_read, use evidence_read before asserting results. "
            "Use evidence_context for missing conditions and table headers/footnotes. "
            "Once a paper is located, scope searches with documents or read its outline and relevant sections."
        ),
    }
    assistant = (delivered or {}).get("profile") == "assistant"
    if assistant:
        page["instruction"] = (
            "事实就近附含有该事实的 hits 或 parent_context 原文旁的 citation。"
            "引用数值和实验条件时核对该段正文；只含题名、作者的命中仅支持书目信息。"
            "若只需一条有依据的要点，原文足够即可作答。表格缺表头或片段缺条件时，"
            "用 knowledge_search 限定该文献并检索所缺内容；需要更多命中时按 next_offset 或 next_cursor 续查。"
        )
    parent_used = 0
    for candidate in result.get("context_candidates", []):
        context = {
            "evidence_id": candidate["evidence_id"],
            "source": candidate["source"],
            "role": "PARENT_CONTEXT",
            "text": candidate["text"],
            "quote_count": len(quotes(candidate)),
        }
        if assistant:
            context["citation"] = f"[E:{candidate['evidence_id']}]"
        context_size = size({"parent_context": [context]}) + 2
        if parent_used + context_size > min(6000, budget // 3):
            page.setdefault("parent_evidence_ids", []).append(candidate["evidence_id"])
            continue
        page["parent_context"].append(context)
        parent_used += context_size
    for candidate in result.get("candidates", []):
        index, spans, window = quote_window(candidate, result.get("query", ""))
        hit = {
            "evidence_id": candidate["evidence_id"],
            "source": candidate["source"],
            "node_offset": candidate.get("node_offset"),
            "quote_offset": index,
            "quote_count": len(spans),
        }
        hit["quote"] = spans[index] if spans else None
        hit["context_quotes"] = [span for span in window if span != spans[index]]
        if candidate.get("table_context"):
            hit["table_context"] = candidate["table_context"]
            hit["requires_read"] = True
        proposed = {**page, "hits": [*page["hits"], hit]}
        if size(proposed) > budget - 128:
            # A bare matching value can lose the sample/condition that gives it
            # meaning. Keep the window atomically or return a read handle only.
            hit.pop("context_quotes", None)
            hit.pop("quote", None)
            hit["requires_read"] = True
            proposed = {**page, "hits": [*page["hits"], hit]}
        if size(proposed) > budget - 128:
            if not page["hits"]:
                page.pop("context", None)
                proposed = {**page, "hits": [hit]}
            if size(proposed) > budget - 128:
                break
        page = proposed
    total = result.get("trace", {}).get("candidate_count", 0)
    offset = result.get("trace", {}).get("offset", 0)
    if len(page["hits"]) < len(result.get("candidates", [])):
        page["next_offset"] = offset + len(page["hits"])
    if not page["hits"] and result.get("candidates"):
        page["evidence_ids"] = [result["candidates"][0]["evidence_id"]]
        page["instruction"] = (
            "Source metadata exceeds preview budget; use evidence_read with this evidence ID."
        )
    page["trace"] = {**page["trace"], "candidate_count": total, "preview_only": True}
    from aird_agent.evidence.presentation import model_result

    metadata = result.get("document_metadata", [])
    if assistant:
        # Bibliographic abstracts usually have no citable node of their own.
        evidence = delivered.get("evidence", {})
        metadata = [item if item.get("evidence_id") in evidence else
                    {k: v for k, v in item.items() if k not in {"abstract", "abstract_truncated"}}
                    for item in metadata]
    return attach_metadata(compact(page), metadata, budget, projection=model_result)
