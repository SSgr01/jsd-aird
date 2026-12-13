from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from aird_agent.capabilities.file_translation import turn_translation_files
from aird_agent.capabilities.registry import default_registry
from aird_agent.core.capabilities import ExecutionContext


def test_turn_translation_files_match_only_registered_inputs():
    current = {"id": str(uuid4()), "version_id": str(uuid4()), "sha256": "a" * 64, "name": "guide.docx"}
    previous = {**current, "id": str(uuid4()), "sha256": "b" * 64}
    unregistered = {"sha256": "c" * 64, "name": "error.pdf"}
    inputs = [{"attachment_id": "sha256:" + item["sha256"], "name": item["name"]}
              for item in (current, current, unregistered)]
    files = turn_translation_files({"native_attachments": [previous, unregistered, current]}, inputs)
    assert files == [{"file_id": current["id"], "name": "guide.docx"}]


@pytest.mark.asyncio
async def test_submit_batch_and_read_uses_the_conversation_versions(principal):
    registry = default_registry()
    pack = ["core", "file-translation"]
    files = [{"id": str(uuid4()), "version_id": str(uuid4()), "name": name}
             for name in ("guide.docx", "log.xlsx")]
    store = SimpleNamespace(get=AsyncMock(return_value={"native_attachments": files}))
    host = AsyncMock(side_effect=[
        {"status": "QUEUED", "reader_url": "/render/translation?uploadId=1"},
        {"status": "RUNNING", "reader_url": "/render/translation?uploadId=2"},
        {"status": "SUCCEEDED", "text": "已检查排水口", "next_offset": 7},
    ])
    run = {"id": str(uuid4()), "conversation_id": str(uuid4())}
    context = ExecutionContext(principal, run, {}, host, SimpleNamespace(store=store))
    args = {"source_language": "en", "target_language": "zh-CN"}

    listed = await registry.handler(pack, "file_translation_list")(context, {})
    assert listed["files"] == [{"file_id": file["id"], "name": file["name"]} for file in files]
    submit = registry.handler(pack, "file_translation_submit")
    with pytest.raises(HTTPException) as error:
        await submit(context, {**args, "file_ids": [files[0]["id"], str(uuid4())]})
    assert error.value.status_code == 404
    host.assert_not_awaited()

    submitted = await submit(context, {**args, "file_ids": [file["id"] for file in files]})
    assert [receipt["status"] for receipt in submitted["files"]] == ["QUEUED", "RUNNING"]
    for call, file in zip(host.await_args_list, files):
        assert call.args == (principal, "file_translation_submit", {
            **args, "source_id": file["id"], "version_id": file["version_id"],
            "conversation_id": run["conversation_id"],
        }, run["id"])
    result = await registry.handler(pack, "file_translation_read")(context, {
        **args, "file_id": files[0]["id"], "offset": 3,
    })
    assert result["text"] == "已检查排水口"
    assert result["next_offset"] == 7
    assert host.await_args.args[2]["offset"] == 3
