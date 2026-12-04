import base64
import json
import time
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from aird_agent.capabilities.literature import review_ledger
from aird_agent.capabilities.literature.handler import LiteratureTools
from aird_agent.core.contracts import digest

PLAN = {"question": "Water resistance of waterborne resins", "include": "Controlled coating tests", "exclude": "Solvent-borne coatings"}


async def test_approved_search_is_recorded_and_delivered_as_a_native_dataset(tmp_path, principal):
    args = {"database": "crossref", "query": "waterborne polyurethane"}
    key = digest({"tool": "literature_search", "arguments": args, "call_id": "search"})
    run = {"id": str(uuid4()), "epoch": 1, "approvals": {key: {
        "decision": "APPROVED", "call_id": "search", "expires_at": time.time() + 60,
    }}}

    @asynccontextmanager
    async def transaction(*_args):
        yield None

    host = AsyncMock(return_value={"provider": "Crossref", "results": [{"doi": "10.1234/a", "title": "Resin coating"}]})
    tools = LiteratureTools(SimpleNamespace(storage_root=tmp_path), SimpleNamespace(transaction=transaction, update=AsyncMock()),
                            host_call=host, active_run=AsyncMock(return_value=run), context_request=lambda _: {},
                            character_budget=lambda: 16000)
    await tools.dispatch(principal, run, {}, "literature_review", {"action": "start", **PLAN}, "start")
    result = await tools.dispatch(principal, run, {}, "literature_search", args, "search")
    exported = await tools.dispatch(principal, run, {}, "literature_review", {"action": "export"}, "export")
    dataset = json.loads(base64.b64decode(exported["dataset"]["content_base64"]))
    assert dataset["records"][0]["record_id"] == result["results"][0]["record_id"]
    assert dataset["searches"][0]["request"] == args
    assert exported["summary"]["providers"] == {"Crossref": 1}
    host.assert_awaited_once_with(principal, "literature_search", args, run["id"])


def test_two_indexes_preserve_hits_and_merge_dois_and_explicit_versions():
    ledger = review_ledger.start(PLAN)
    published = {"doi": "https://doi.org/10.1234/a", "title": "Resin coating", "work_id": "W123"}
    other = {"doi": "10.1234/b", "title": "Resin coating"}
    args = {"query": "waterborne resins", "from_year": 2014}
    baseline = review_ledger.record_search(ledger, args, {"results": [published, other]}, "first-search")
    assert review_ledger.review_view(ledger)["summary"]["unique_records"] == 2
    crossref = {**args, "database": "crossref"}
    page = {"total": 14, "next_cursor": "crossref:3", "results": [
        {"doi": "10.1234/A", "title": "Resin coating"},
        {"doi": "10.1234/preprint", "title": "Early results", "related_version_dois": ["10.1234/a"]},
        {"doi": "10.1234/c", "title": "Improved coating"},
    ]}
    hits = review_ledger.record_search(ledger, crossref, page, "second-search")
    assert review_ledger.record_search(ledger, crossref, page, "second-search") == hits
    assert baseline[0] == hits[0]
    assert baseline[0] != baseline[1]
    failure = {"error": "CROSSREF_UNAVAILABLE"}
    review_ledger.record_search(ledger, {**crossref, "cursor": "crossref:3"}, failure, "unavailable-page")
    result = json.loads(base64.b64decode(review_ledger.export(ledger)["content_base64"]))
    assert result["summary"] == {"search_pages": 3, "failed_pages": 1, "providers": {"OpenAlex": 1, "Crossref": 1},
                                 "raw_hits": 5, "unique_records": 4, "duplicates_removed": 1, "study_groups": 3,
                                 "screening": {"pending": 4}, "included_study_groups": 0}
    published_row, _, preprint, _ = result["records"]
    assert published_row["study_group"] == preprint["study_group"]
    assert published_row["providers"] == ["OpenAlex", "Crossref"]
    assert result["searches"][1]["next_cursor"] == "crossref:3"


def test_only_original_evidence_can_support_inclusion_and_retraction_updates_counts():
    ledger = review_ledger.start(PLAN)
    record, = review_ledger.record_search(ledger, {"query": "resin"}, {"results": [
        {"doi": "10.1234/a", "title": "Resin coating", "publication_year": 2023},
    ]}, "search")
    decision = {"record_id": record, "decision": "included", "reason": "Controlled water soak"}
    with pytest.raises(HTTPException, match="INCLUSION_REQUIRES"):
        review_ledger.screen(ledger, [decision], {})
    with pytest.raises(HTTPException, match="FULL_TEXT_EVIDENCE_REQUIRED"):
        review_ledger.screen(ledger, [{**decision, "evidence_ids": ["e1"]}], {"e1": {"source": {"kind": "WEB_RESULT"}}})
    review_ledger.screen(ledger, [{**decision, "evidence_ids": ["e1"]}], {"e1": {"source": {"kind": "EXTERNAL_FULLTEXT"}}})
    assert review_ledger.review_view(ledger)["summary"]["included_study_groups"] == 1
    review_ledger.verification(ledger, {"query": "https://doi.org/10.1234/a"}, {"results": [{
        "doi": "10.1234/a", "title": "Resin coating", "publication_year": 2024,
        "notices": [{"type": "retraction", "doi": "10.1234/notice"}],
    }]})
    result = review_ledger.review_view(ledger)
    assert result["summary"]["included_study_groups"] == 0
    assert result["records"][0]["decision"] == "excluded"
    assert result["records"][0]["doi_verification"]["differences_to_review"] == ["publication_year"]
