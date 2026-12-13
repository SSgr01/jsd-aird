import pytest
from jsonschema import Draft202012Validator

from aird_agent.capabilities.registry import default_registry
from aird_agent.capabilities.schema import model_tool_parameters
from aird_agent.hosts.jsd.bindings import JsdBindings


def test_nested_unique_items_only_applies_at_tool_execution():
    registry = default_registry()
    tool = next(tool for tool in registry.tools(["literature"]) if tool["name"] == "literature_review")
    parameters = tool["parameters"]
    model_parameters = model_tool_parameters(parameters)
    evidence_ids = model_parameters["properties"]["decisions"]["items"]["properties"]["evidence_ids"]
    assert "uniqueItems" not in evidence_ids
    assert evidence_ids["maxItems"] == 5

    arguments = {"action": "screen", "decisions": [{
        "record_id": "lr" + "1" * 24,
        "decision": "included",
        "reason": "Matches the inclusion criteria",
        "evidence_ids": ["e" + "1" * 24] * 2,
    }]}
    Draft202012Validator(model_parameters).validate(arguments)
    errors = list(Draft202012Validator(parameters).iter_errors(arguments))
    assert [error.validator for error in errors] == ["uniqueItems"]


@pytest.mark.parametrize('query', ['load_workspace_dependencies', '不存在的专有工具xyz'])
async def test_unknown_native_tool_does_not_activate_enterprise_catalog(query):
    bindings = JsdBindings()
    bindings.tools_for = lambda run: [
        {'name': 'search_experiments', 'description': '搜索授权实验'},
        {'name': 'create_experiment_draft', 'description': '创建可编辑实验草稿'},
    ]
    result = await bindings.dispatch(None, {}, {}, 'tool_search', {'query': query}, 'discovery')
    assert result == {'tools': [], 'activate_tools': []}


async def test_chinese_experiment_request_discovers_relevant_tools_without_all_tools_fallback():
    bindings = JsdBindings()
    bindings.tools_for = lambda run: [
        {'name': 'search_experiments', 'description': '搜索授权实验'},
        {'name': 'create_experiment_draft', 'description': '创建可编辑实验草稿'},
        {'name': 'report_save', 'description': '保存正式报告'},
    ]
    result = await bindings.dispatch(None, {}, {}, 'tool_search', {'query': '查询实验并创建草稿'}, 'discovery')
    assert set(result['activate_tools']) == {'search_experiments', 'create_experiment_draft'}
