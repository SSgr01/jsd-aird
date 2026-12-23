from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from aird_agent.hosts.jsd.host import HostToolError

from aird_agent.capabilities.business_data import business_pack
from aird_agent.core.capabilities import ExecutionContext
from aird_agent.core.contracts import digest
from aird_agent.evidence.links import citation_links
from aird_agent.evidence.presentation import model_result
from aird_agent.evidence.registry import canonical_candidate


async def test_explicit_sample_follows_required_scope_using_authorized_project_refs():
    required = HostToolError(400, "INVALID_TOOL_ARGUMENTS", "required", repair={
        "rule": "required", "required_filters": ["project_id"]})
    projects = {"candidates":[{"ref":{"type":"PROJECT","id":value}} for value in ("p1", "p2")]}
    record = {"ref":{"type":"MEETING_MINUTES","id":"m","project_id":"p2"}}
    host = AsyncMock(side_effect=[required, projects, {"candidates":[]}, {"candidates":[record]}])
    context = ExecutionContext(None, {"id":"run","profile":"assistant"}, {}, host)
    args = {"type":"MEETING_MINUTES", "query":"handover", "limit":1, "read_records":False, "sample_scope":True}
    result = await business_pack().handlers["business_search"](context, args)
    assert result["candidates"] == [record] and result["sampled_projects"] == ["p1", "p2"]
    requests = [call.args[2] for call in host.await_args_list]
    assert all(request["_assistant"] and "sample_scope" not in request for request in requests)
    assert requests[1]["type"] == "PROJECT"
    assert [(request["filters"]["project_id"], request["query"]) for request in requests[2:]] == [
        ("p1", "handover"), ("p2", "handover")]


@pytest.mark.parametrize("status, filters", [(403, {}), (400, {"project_id":"explicit"})])
async def test_sample_never_replaces_explicit_scope_or_permission_failure(status, filters):
    error = HostToolError(status, "INVALID_TOOL_ARGUMENTS", "unavailable", repair={
        "rule": "required", "required_filters": ["project_id"]})
    host = AsyncMock(side_effect=error)
    context = ExecutionContext(None, {"id":"run","profile":"assistant"}, {}, host)
    with pytest.raises(HostToolError):
        await business_pack().handlers["business_search"](context, {
            "type":"MEETING_MINUTES", "filters":filters, "sample_scope":True})
    host.assert_awaited_once()


async def test_workbench_lookup_keeps_sample_scope_and_uses_it_on_the_next_page():
    required = HostToolError(400, "INVALID_TOOL_ARGUMENTS", "required", repair={
        "rule":"required", "required_filters":["project_id"]})
    host = AsyncMock(side_effect=[required, {"candidates":[{"ref":{"type":"PROJECT","id":"p"}}]},
                                 {"candidates":[{"ref":{"type":"MEETING_MINUTES","id":"m"}}], "next_offset":1}])
    context = ExecutionContext(None, {"id":"run","profile":"agent"}, {}, host)
    result = await business_pack().handlers["lookup_evidence"](context, {"types":["MEETING_MINUTES"],"sample_scope":True})
    search, = result["searches"]
    assert search["sampled_projects"] == ["p"] and not result["records_complete"]
    assert search["next_request"]["filters"] == {"project_id":"p"} and search["next_request"]["offset"] == 1
    assert host.await_args.args[2]["limit"] == 1


@pytest.mark.parametrize("scope", [{"automation":{"id":"scheduled"}}, {"context_refs":[{"resource_id":"selected"}]}])
async def test_workbench_sample_does_not_pick_a_different_project_for_scoped_runs(scope):
    required = HostToolError(400, "INVALID_TOOL_ARGUMENTS", "required", repair={
        "rule":"required", "required_filters":["project_id"]})
    host = AsyncMock(side_effect=required)
    context = ExecutionContext(None, {"profile":"agent","id":"r", **scope}, {}, host)
    with pytest.raises(HTTPException):
        await business_pack().handlers["business_search"](context, {"type":"MEETING_MINUTES","sample_scope":True})
    assert host.await_count <= 1


async def test_sample_miss_preserves_topic_and_only_suggests_a_scoped_continuation():
    required = HostToolError(400, "INVALID_TOOL_ARGUMENTS", "required", repair={
        "rule":"required", "required_filters":["project_id"]})
    projects = {"candidates":[{"ref":{"type":"PROJECT","id":"p1"}}]}
    host = AsyncMock(side_effect=[required, projects, {"candidates":[]}])
    context = ExecutionContext(None, {"id":"run","profile":"assistant"}, {}, host)
    result = await business_pack().handlers["business_search"](context, {
        "type":"PROJECT_DOCUMENT", "query":"scheduling", "sample_scope":True})
    assert result["candidates"] == []
    assert host.await_count == 3 and host.await_args.args[2]["query"] == "scheduling"
    assert result["unfiltered_sample_request"] == {
        "type":"PROJECT_DOCUMENT", "filters":{"project_id":"p1"}, "limit":1, "read_records":False}


async def test_open_search_attaches_one_pinned_page_and_respects_catalog_only():
    ref = {"type": "EXPERIMENT", "id": "ranked", "version_id": "v3"}
    hit = {"ref": ref, "document_match": {"positions": [{"sheet": "Measurements", "row": 124}]}}
    observed = []

    async def host(principal, action, args, run_id):
        if action == "business_search":
            return {"candidates": [hit] if args["type"] == "EXPERIMENT" else []}
        observed.append(args)
        return {"candidates": [{"ref": ref, "text": "B124 72"}], "reading": {"next_offset": 40}}

    context = ExecutionContext(SimpleNamespace(), {"id": "run", "profile": "agent"}, {}, host)
    search = business_pack().handlers["business_search"]
    query = {"types": ["EXPERIMENT", "PROJECT"], "query": "sample"}
    result = await search(context, query)
    assert len(observed) == 1
    assert observed[0] == {"ref": ref, "section": "content", "sheet": "Measurements",
                           "limit": 40, "cell_range": "A122:XFD140"}
    assert result["candidates"][-1]["text"] == "B124 72"
    assert result["records_complete"] is False
    assert result["match_read"]["reading"]["next_offset"] == 40
    catalog = await search(context, {**query, "read_records": False})
    assert catalog["candidates"] == [hit] and len(observed) == 1


async def test_discovery_continuations_use_the_per_type_page_returned():
    requests = []

    async def host(principal, action, args, run_id):
        requests.append(args)
        return {"candidates": [], "next_offset": args["limit"]}

    context = ExecutionContext(SimpleNamespace(), {"id": "run", "profile": "agent"}, {}, host)
    search = business_pack().handlers["business_search"]
    result = await search(context, {"types": ["PROJECT", "EXPERIMENT"], "query": "batch", "limit": 10})
    assert [args["limit"] for args in requests] == [3, 3]
    for entry in result["searches"]:
        request = entry["next_request"]
        assert request["type"] == entry["type"] and request["offset"] == 3
        await search(context, request)
        assert requests[-1]["offset"] == 3 and requests[-1]["query"] == "batch"


async def test_sample_lookup_uses_bounded_authorized_search_without_inventing_keywords():
    from unittest.mock import AsyncMock

    host = AsyncMock(return_value={"candidates": [], "next_offset": 2})
    context = ExecutionContext(SimpleNamespace(), {"id": "run", "profile": "agent"}, {}, host)
    lookup = business_pack().handlers["lookup_evidence"]
    result = await lookup(context, {"types": ["INVENTORY_BALANCE"]})
    payload = host.await_args.args[2]
    assert payload == {"type": "INVENTORY_BALANCE", "limit": 2, "_page_only": True}
    assert result["searches"][0]["next_request"]["offset"] == 2


async def test_cross_source_lookup_preserves_business_result_when_literature_is_unavailable():
    from unittest.mock import AsyncMock

    runtime = SimpleNamespace(tools_for=lambda run: [], dispatch=AsyncMock())
    hit = {"ref": {"type": "PROJECT", "id": "found"}, "text": "project description"}
    host = AsyncMock(return_value={"candidates": [hit]})
    context = ExecutionContext(SimpleNamespace(), {"id": "run", "profile": "agent"}, {}, host, runtime=runtime)
    lookup = business_pack().handlers["lookup_evidence"]
    query = {"query": "material", "types": ["PROJECT"], "knowledge_query": "polymer surface"}
    denied = await lookup(context, query)
    assert denied["candidates"] == [hit] and "knowledge_status" in denied
    runtime.dispatch.assert_not_awaited()
    runtime.tools_for = lambda run: [{"name": "knowledge_search"}]
    runtime.dispatch.side_effect = HTTPException(403, "revoked")
    revoked = await lookup(context, query)
    assert revoked["candidates"] == [hit] and revoked["knowledge_status"]["status"] == 403


async def test_background_material_reads_receive_only_server_frozen_project_scope():
    calls = []
    async def host(principal, action, arguments, run_id):
        calls.append(arguments)
        return {}
    from aird_agent.hosts.jsd.briefings import Briefings
    run = {'id': 'report', 'automation': {'builtin_id': 'project-morning'}}
    runtime = SimpleNamespace(briefings=Briefings)
    context = ExecutionContext(SimpleNamespace(user_id=uuid4()), run, {}, host, runtime=runtime)
    args = {'ref': {'type': 'PROJECT_DOCUMENT', 'id': str(uuid4())}}
    with pytest.raises(HTTPException, match='BACKGROUND_REPORT_SCOPE_REQUIRED'):
        await business_pack().handlers['business_read'](context, args)
    assert not calls
    project = str(uuid4())
    run['briefing_snapshot'] = {'frozen': True, 'sections': {'PROJECT': [{'ref': {'type': 'PROJECT', 'id': project}}]}}
    await business_pack().handlers['business_read'](context, {**args, 'report_project_ids': ['forged']})
    assert calls[0]['report_project_ids'] == [project]


async def test_record_export_batches_pinned_reads_and_never_submits_partial_sources():
    calls = []
    async def host(principal, action, args, run_id):
        calls.append((action, args))
        if args['ref']['id'] == 'denied':
            raise HTTPException(403, 'ACCESS_DENIED')
        return {'candidates': [{'text': '{}', 'ref': args['ref']}], 'reading': {'complete': True}}
    context = ExecutionContext(SimpleNamespace(), {'id': 'run', 'pack_ids': ['business-data', 'files']}, {}, host)
    refs = [{'type': 'EXPERIMENT', 'id': 'one', 'version_id': 'frozen'}, {'type': 'EXPERIMENT', 'id': 'two', 'revision': 'v2'}]
    result = await business_pack().handlers['business_export_records'](context, {'refs': refs})
    assert result['complete'] and len(result['candidates']) == 2 and result['business_export']['name'].endswith('.xlsx')
    assert all(args['section'] == 'record' for _, args in calls)
    assert [args['ref'] for _, args in calls] == refs
    result = await business_pack().handlers['business_export_records'](context, {'refs': [refs[0], {'type': 'EXPERIMENT', 'id': 'denied'}]})
    assert result['error'] == 'EXPORT_SOURCE_INCOMPLETE' and 'business_export' not in result
    context.run['automation'] = {'builtin_id': 'experiment-review'}
    with pytest.raises(HTTPException, match='CAPABILITY_NOT_AUTHORIZED'):
        await business_pack().handlers['business_export_records'](context, {'refs': refs})


async def test_compute_identity_is_server_owned_and_missing_identity_does_not_submit():
    calls = []

    async def host(principal, action, arguments, run_id):
        calls.append((principal, action, arguments, run_id))
        return {"id": "isolated-computation", "executionStatus": "QUEUED"}

    pack = business_pack()
    context = ExecutionContext(SimpleNamespace(user_id=uuid4()), {"id": "isolated-run"}, {}, host, call_id="native-tool-call")
    await pack.handlers["run_prediction"](context, {"request": {"inputs": {"UV_ENERGY": 0}}, "operation_key": "model-forgery"})
    assert calls[0][2]["operation_key"] == digest(["isolated-run", "native-tool-call"])
    assert calls[0][2]["request"]["inputs"]["UV_ENERGY"] == 0
    context = ExecutionContext(context.principal, context.run, {}, host)
    with pytest.raises(HTTPException, match="BUSINESS_CALL_ID_REQUIRED"):
        await pack.handlers["run_prediction"](context, {"request": {}})
    assert len(calls) == 1


async def test_round_trace_exposes_direct_round_link_without_using_task_path():
    task_id, round_id = str(uuid4()), str(uuid4())
    task_path = f"/assistant/experiment-optimization?runId={task_id}"
    round_path = f"/assistant/experiment-optimization?runId={round_id}"

    async def host(principal, action, arguments, run_id):
        return {"path": task_path, "rounds": [
            {"path": round_path, "formalReadingStatus": "NO_COMPARABLE_READINGS"},
            {"path": "//bad.invalid"},
        ]}

    runtime = SimpleNamespace(settings=SimpleNamespace(public_url="http://127.0.0.1:5173/"))
    context = ExecutionContext(SimpleNamespace(), {"id": "run"}, {}, host, runtime)
    result = await business_pack().handlers["get_optimization_task"](
        context, {"task_id": task_id, "method": "BAYESIAN", "section": "ROUND_TRACE"})
    assert result["rounds"][0]["roundUrl"] == "http://127.0.0.1:5173" + round_path
    assert result["rounds"][0]["formalReadingSummary"] == "本轮暂无可比较的正式实测，无法评价调整后的实测效果。"
    assert "roundUrl" not in result["rounds"][1]
    assert "budgetScope" not in result
    rounds = await business_pack().handlers["get_optimization_task"](
        context, {"task_id": task_id, "method": "BAYESIAN", "section": "ROUNDS"})
    assert rounds["budgetScope"] == "预算只限制生成后续候选。已有实验组的实测回填不受此限制。"


async def test_optimization_tasks_read_shared_java_results_without_write_identity():
    task_id = str(uuid4())
    task = {"id": task_id, "method": "TAGUCHI", "path": f"/assistant/experiment-optimization?task={task_id}"}
    calls = []

    async def host(principal, action, arguments, run_id):
        calls.append((action, arguments, run_id))
        return {"items": [task]} if action == "list_optimization_tasks" else {
            **task, "robustness": {"recommended": []}}

    pack = business_pack()
    context = ExecutionContext(SimpleNamespace(), {"id": "run"}, {}, host)
    filters = {"keyword": "转速", "method": "TAGUCHI"}
    result = await pack.handlers["list_optimization_tasks"](context, filters)
    selected = {"task_id": result["items"][0]["id"], "method": result["items"][0]["method"]}
    assert await pack.handlers["get_optimization_task"](context, selected) == {
        **task, "robustness": {"recommended": []}}
    assert calls == [("list_optimization_tasks", filters, "run"), ("get_optimization_task", selected, "run")]
    assert not {"list_optimization_tasks", "get_optimization_task"} & pack.mutations


async def test_research_sources_resolve_from_retrieved_handles_and_never_accept_unknown_handles():
    calls = []
    source = {"kind": "KB_PUBLICATION", "document_id": "paper", "version_id": "v2"}

    async def host(principal, action, arguments, run_id):
        calls.append(arguments)
        return {}

    pack = business_pack()
    run = {"id": "research-run", "evidence": {"e-real": {"source": source}}}
    context = ExecutionContext(SimpleNamespace(user_id=uuid4()), run, {}, host, call_id="recommendation")
    args = {"request": {}, "source_refs": [{"evidence_id": "e-real"}],
            "research_basis": [{"source_ref": {"evidence_id": "e-real"}, "conclusion": "conditions matter"}]}
    await pack.handlers["run_experiment_optimization"](context, args)
    assert calls[0]["source_refs"] == [source]
    assert calls[0]["research_basis"][0]["source_ref"] == source
    assert args["research_basis"][0]["source_ref"] == {"evidence_id": "e-real"}
    binding = {"task_id": "design-task", "source_refs": args["source_refs"], "research_basis": args["research_basis"]}
    await pack.handlers["bind_optimization_task_research_basis"](context, binding)
    assert calls[1]["task_id"] == "design-task"
    assert calls[1]["source_refs"] == [source]
    assert calls[1]["research_basis"][0]["source_ref"] == source
    with pytest.raises(HTTPException, match="RESEARCH_SOURCE_NOT_READ"):
        await pack.handlers["bind_optimization_task_research_basis"](context, {
            **binding, "source_refs": [{"evidence_id": "e-invented"}]})
    args["source_refs"] = [{"evidence_id": "e-invented"}]
    with pytest.raises(HTTPException, match="RESEARCH_SOURCE_NOT_READ"):
        await pack.handlers["run_experiment_optimization"](context, args)
    assert len(calls) == 2
    args["source_refs"] = []
    with pytest.raises(HTTPException, match="RESEARCH_BASIS_SOURCE_NOT_LINKED"):
        await pack.handlers["run_experiment_optimization"](context, args)
    assert len(calls) == 2


def test_query_proof_stays_in_ledger_and_model_receives_compact_typed_results():
    import hashlib

    text = "隔离库存样本：12.50 kg"
    candidate = {"text": text, "model_text": "业务查询结果见rows", "ref": {"type": "INVENTORY_BALANCE", "id": "sample"},
                 "source": {"kind": "BUSINESS_RECORD", "resource_type": "BUSINESS_QUERY", "resource_id": "query",
                            "document_id": "query", "version_id": "snapshot", "source_node_key": "query:sample",
                            "title": "库存", "content_sha256": hashlib.sha256(text.encode()).hexdigest(),
                            "anchor": {"business_adapter": "v1", "read_path": "/api/v1/agents/business/query?q=sample&snapshot_hash=fixed"}}}
    proof = canonical_candidate(candidate)
    result = model_result({"candidates": [proof], "rows": [{"kg": 12.5, "missing": None}],
                           "dataset": {"content_base64": "private-payload"}})
    assert proof["text"] == text
    assert result["candidates"][0]["text"] == "业务查询结果见rows"
    assert result["candidates"][0]["ref"] == candidate["ref"]
    assert result["rows"][0] == {"kg": 12.5, "missing": None}
    assert "private-payload" not in str(result)
    assert citation_links({proof["evidence_id"]: proof}, "https://example.test")[proof["evidence_id"]]["url"].startswith("https://example.test/api/v1/agents/business/")


def test_discovered_business_material_keeps_files_and_page_coordinates_for_model():
    files = [{'file_id': 'source', 'name': '固化条件.docx', 'bytes': 100, 'sha256': 'fixed'}]
    reading = {'section': 'content', 'offset': 20, 'returned': 20, 'total': 41, 'next_offset': 40}
    candidate = {'source': {'resource_type': 'PROJECT_DOCUMENT'}, 'text': '已保存正文', 'files': files, 'reading': reading}
    shown = model_result({'candidates': [candidate]})['candidates'][0]
    assert shown['files'] == files and shown['reading'] == reading


def test_mutating_business_tools_are_discoverable_and_not_initially_activated():
    pack = business_pack()
    assert set(pack.initial_tools) == {
        "lookup_evidence", "business_search", "business_read", "business_read_many", "business_export_records", "business_links",
        "business_query", "get_compute_context", "list_optimization_tasks", "get_optimization_task",
    }
    assert pack.mutations == {"run_prediction", "run_formula_design", "run_experiment_optimization",
                              "run_model_training", "activate_trained_model", "continue_experiment_optimization",
                              "experiment_conversion", "bind_optimization_task_research_basis"}
    for spec in pack.tools:
        assert "operation_key" not in spec["parameters"].get("properties", {})


def test_compute_candidates_keep_inputs_readings_and_material_source_positions():
    candidate = {"candidateId": "recipe-2", "inputs": {"resin": 0, "temperature": 80},
                 "predictedResults": {"value": 84.2}, "actualInputs": {"temperature": 81}}
    dossier = {"facts": {"properties": [{"name": "density", "value": 1.02, "unit": "g/mL",
        "sources": [{"documentId": "document-1", "versionNo": 2, "lineStart": 8, "lineEnd": 8}]}]}}
    result = model_result({"runs": [{"candidates": [candidate], "materialDossiers": [dossier]}]})
    assert result["runs"][0]["candidates"][0] == candidate
    assert result["runs"][0]["materialDossiers"][0] == dossier


def test_outline_model_projection_keeps_reading_ranges_and_omits_geometry():
    page = {"entries": [{"node_offset": 58, "end_offset_exclusive": 63, "kind": "HEADING_CANDIDATE",
                        "title": "3.9. Evaluation of Haze", "source_node_key": "ledger-node",
                        "anchor": {"page": 7, "polygon": [0, 0, 1, 1], "provider": "MINERU"}}],
            "trace": {"total_nodes": 100, "fulltext_coverage": False}, "next_offset": 96}
    result = model_result(page)
    assert result["entries"] == [{"node_offset": 58, "end_offset_exclusive": 63, "kind": "HEADING_CANDIDATE",
                                  "title": "3.9. Evaluation of Haze", "page": 7}]
    assert result["next_offset"] == 96
    assert page["entries"][0]["anchor"]["polygon"]
    assert all(field not in str(result) for field in ("MINERU", "polygon", "source_node_key"))


@pytest.mark.parametrize("status", [401, 403])
async def test_host_permission_refusal_keeps_status_but_never_forwards_internal_fields(settings, principal, status):
    import httpx

    from aird_agent.hosts.jsd.host import JsdHostGateway

    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(
        status, json={"code": "DATA_SCOPE_DENIED", "message": "SHIPMENT internal-org private-field"}
    ))) as client:
        with pytest.raises(HTTPException) as caught:
            await JsdHostGateway(settings, client).call(principal, "business_search", {"type": "SHIPMENT"})
    assert caught.value.status_code == status
    assert ("登录状态已失效" if status == 401 else "无权读取") in caught.value.detail
    assert all(field not in caught.value.detail for field in ("SHIPMENT", "DATA_SCOPE_DENIED", "private-field", "internal-org"))
