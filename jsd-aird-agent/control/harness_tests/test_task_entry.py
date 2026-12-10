from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from aird_agent.hosts.jsd.composition import Service
from aird_agent.hosts.jsd.assistant_profile import TOOL_NAMES, assistant_tools, bind_scalar_count, validate_route
from aird_agent.server.task_entry import TaskRequest, create_task
from test_business_dispatch import Host


async def dispatch_queued(service, principal, run):
    # The HTTP adapter now accepts into a durable queue. Drive that queue
    # explicitly; other tests' retained owners must not enter this mock host.
    async with service.store.pool.connection() as conn:
        ticket = await (await conn.execute(
            "SELECT * FROM agent_runtime.harness_admission WHERE run_id=%s", (run["id"],))).fetchone()
    original = service.admission.head
    service.admission.head = AsyncMock(return_value=ticket)
    try:
        assert await service.admission.grant(principal, run["id"])
    finally:
        service.admission.head = original
    async with service.store.pool.connection() as conn:
        ticket = await (await conn.execute(
            "SELECT * FROM agent_runtime.harness_admission WHERE run_id=%s", (run["id"],))).fetchone()
    await service.admission.dispatch(ticket)
    return await service.store.get(principal, "run", run["id"])


def test_public_task_contract_cannot_inject_a_second_model_prompt():
    values = {"canonical_conversation_id": uuid4(), "canonical_user_message_id": uuid4(), "question": "Explain"}
    for field in ("instructions", "prompt", "candidates", "profile"):
        with pytest.raises(ValidationError):
            TaskRequest(**values, **{field: "untrusted"})


def test_assistant_declarations_share_existing_tools_and_remove_file_options():
    from aird_agent.capabilities.business_data import business_pack
    from aird_agent.capabilities.definitions import TOOLS

    tools = {item["name"]: item["parameters"] for item in assistant_tools([*business_pack().tools, *TOOLS])}
    assert set(tools) == TOOL_NAMES
    assert tools["business_read"]["additionalProperties"] is False
    assert "include_file" not in tools["business_read"]["properties"]
    assert "not" not in tools["business_read"]["properties"]["section"]
    assert tools["business_query"]["properties"]["output"]["enum"] == ["rows"]


async def test_assistant_rejects_raw_page_reads_before_dispatch(settings, principal):
    from aird_agent.capabilities.business_data import business_pack

    run = {"profile": "assistant", "assistant_route": {"route": "answer"},
           "pack_ids": [business_pack().id], "pack_versions": {"business-data": 1}}
    store = AsyncMock()
    store.get.return_value = run
    service = Service(settings, store, host=Host())
    try:
        with pytest.raises(HTTPException) as failure:
            await service._tool(principal, str(uuid4()), 1, "page-read", "business_read", {
                "ref": {"type": "SPECTRUM", "id": str(uuid4())}, "section": "page",
            })
        assert failure.value.status_code == 422
        assert failure.value.detail["code"] == "INVALID_TOOL_ARGUMENTS"
        assert failure.value.detail["path"] == ["section"]
    finally:
        await service.http.aclose()


def test_assistant_route_requires_one_valid_decision():
    assert validate_route({"route": "answer", "message": ""})["route"] == "answer"
    assert validate_route({"route": "handoff", "message": "请在工作台继续。"})["route"] == "handoff"
    assert validate_route({"route": "direct", "message": "无法保证实验结果。"})["route"] == "direct"
    for invalid in (None, {"route": "handoff", "message": ""}, {"route": "answer", "message": "", "tools": []},
                    {"route": "handoff", "message": "字" * 241}, {"route": "other", "message": "请继续"}):
        with pytest.raises(HTTPException, match="INVALID_ASSISTANT_ROUTE"):
            validate_route(invalid)


def test_number_only_answer_uses_the_authorized_scalar_and_its_evidence():
    evidence_id = "e" + "a" * 24
    evidence = {evidence_id: {"source": {"resource_type": "BUSINESS_QUERY"}, "scalar_count": 1}}
    assert bind_scalar_count("1", evidence) == f"1 [E:{evidence_id}]"
    assert bind_scalar_count("0 个", evidence) == f"1 [E:{evidence_id}]"
    assert bind_scalar_count("无法确定", evidence) == "无法确定"
    assert bind_scalar_count("1", {**evidence, "other": {}}) == "1"


async def test_http_retry_reuses_native_session_and_rejects_changed_input(settings, store, principal):
    host = Host()
    host.scope.update(scope_mode="AUTOMATIC", documents=[])
    service = Service(settings, store, host=host)
    service.dsh_command = AsyncMock(side_effect=lambda actor, action, body:
        {"sessionId": body["session_id"]} if action == "create" else {"accepted": True})
    request = TaskRequest(canonical_conversation_id=uuid4(), canonical_user_message_id=uuid4(), question="Explain")
    try:
        first = await create_task(service, principal, request, "task:test")
        assert first["status"] == "QUEUED" and not service.dsh_command.await_args_list
        first = await dispatch_queued(service, principal, first)
        again = await create_task(service, principal, request, "task:test")
        assert first["id"] == again["id"]
        assert first["dsh_session_id"] == again["dsh_session_id"]
        assert [call.args[1] for call in service.dsh_command.await_args_list] == ["create", "prompt"]
        assert again["canonical_user_message_id"] == str(request.canonical_user_message_id)
        with pytest.raises(HTTPException, match="different input"):
            await create_task(service, principal, request.model_copy(update={"question": "Changed"}), "task:test")
        host.denied = True
        with pytest.raises(HTTPException, match="TEST_ACCESS_REVOKED"):
            await create_task(service, principal, request, "task:test")
    finally:
        await service.http.aclose()


async def test_canonical_channel_is_owner_scoped_and_followup_keeps_native_history(settings, store, principal):
    host = Host()
    host.scope.update(scope_mode="AUTOMATIC", documents=[])
    service = Service(settings, store, host=host)
    service.dsh_command = AsyncMock(side_effect=lambda actor, action, body:
        {"sessionId": body["session_id"]} if action == "create" else {"accepted": True})
    request = TaskRequest(canonical_conversation_id=uuid4(), canonical_user_message_id=uuid4(), question="First")
    other = principal.model_copy(update={"actor_id": uuid4()})
    try:
        first = await create_task(service, principal, request, "same-key")
        first = await dispatch_queued(service, principal, first)
        async with store.transaction(principal, first["id"]) as conn:
            current = await store.get(principal, "run", first["id"], conn)
            current["status"] = "SUCCEEDED"
            await store.update(principal, "run", current, conn)
        followup = request.model_copy(update={"question": "Follow up", "canonical_user_message_id": uuid4()})
        second = await create_task(service, principal, followup, "next-key")
        second = await dispatch_queued(service, principal, second)
        foreign = await create_task(service, other, request, "same-key")
        foreign = await dispatch_queued(service, other, foreign)
        assert second["conversation_id"] == first["conversation_id"]
        assert second["dsh_session_id"] == first["dsh_session_id"]
        assert foreign["conversation_id"] != first["conversation_id"]
        assert foreign["dsh_session_id"] != first["dsh_session_id"]
        assert [call.args[1] for call in service.dsh_command.await_args_list] == ["create", "prompt", "prompt", "create", "prompt"]
        assert all("messages" not in call.args[2] and "prompt" not in call.args[2] for call in service.dsh_command.await_args_list)
    finally:
        await service.http.aclose()
