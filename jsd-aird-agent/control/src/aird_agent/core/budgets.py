"""Per-window execution budgets and safe diagnostics for the native turn."""

import re
import time

from fastapi import HTTPException

BUDGET_ERRORS = frozenset({"BUDGET_EXCEEDED", "TOKEN_BUDGET_EXCEEDED"})
LABELS = {
    "tokens": "累计 Token", "steps": "执行步数", "model_calls": "模型调用次数",
    "tool_calls": "工具调用次数", "active_seconds": "运行时长（秒）",
}
PHASES = {
    "reading": "读取资料", "generation": "生成文件", "validation": "校验文件",
    "registration": "登记下载", "model": "模型生成", "step": "推进任务",
    "tool": "调用工具",
}
FILE_ACTION = re.compile(r"生成|导出|制作|交付|另存|转成|做成|\b(?:generate|export|create|deliver|save as)\b", re.I)
FILE_FORMAT = re.compile(r"工作簿|下载文件|交付文件|(?<![A-Za-z0-9])(?:xlsx|docx|pdf|pptx|csv|excel|word|spreadsheet)(?![A-Za-z0-9])", re.I)


def usage_records(run):
    return ([item.get("usage", {}) for item in run["dsh_model_attempts"]]
            if run.get("dsh_model_attempts") else run.get("dsh_usage", []))


def token_count(usage):
    total = usage.get("totalTokens")
    if total is not None:
        return total
    return sum(usage.get(key) or 0 for key in ("inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"))


def latest_attempt_tokens(run, purpose=None):
    attempts = run.get("dsh_model_attempts") or []
    for attempt in reversed(attempts):
        if attempt.get("usage") and (purpose is None or attempt.get("purpose") == purpose):
            return token_count(attempt["usage"])
    if not attempts and purpose is None:
        return token_count(next((usage for usage in reversed(usage_records(run)) if usage), {}))
    return 0


def totals(run):
    started = run.get("started_at")
    return {
        **{key: run.get(key, 0) for key in ("steps", "model_calls", "tool_calls")},
        "tokens": run.get("dsh_legacy_usage_tokens", 0) + sum(map(token_count, usage_records(run))),
        "active_seconds": int(run.get("active_seconds", 0) + (max(0, time.time() - started) if started else 0)),
    }


def budget_usage(run):
    baseline = run.get("budget_baseline", {})
    return {key: max(0, amount - baseline.get(key, 0)) for key, amount in totals(run).items()}


def limits(settings):
    return {
        "tokens": settings.max_total_tokens, "steps": settings.max_steps,
        "model_calls": settings.max_model_calls, "tool_calls": settings.max_tool_calls,
        "active_seconds": settings.max_active_seconds,
    }


def should_finalize_answer(settings, run, used, maximum, kind, purpose):
    requirements = run.get("research_requirements") or {}
    if (run.get("profile") != "agent" or run.get("automation")
            or str(run.get("dsh_session_id", "")).startswith(("session-conversion-", "folder-"))
            or run.get("dsh_file_work") or run.get("output_repair")
            or requirements.get("require_report") or requirements.get("fulltext_documents")
            or kind != "model" or purpose != "conversation"):
        return False
    last = latest_attempt_tokens(run, "conversation")
    return (
        maximum["tokens"] - used["tokens"] <= 2 * last + settings.model_output_tokens
        or used["steps"] >= maximum["steps"]
        or maximum["model_calls"] - used["model_calls"] <= 1
        or used["tool_calls"] >= maximum["tool_calls"]
    )


def file_run(run):
    return (not run.get("automation") and "files" in run.get("pack_ids", [])
            and not str(run.get("dsh_session_id", "")).startswith(("session-conversion-", "folder-")))


def requests_file(text):
    return bool(FILE_ACTION.search(text) and FILE_FORMAT.search(text))


def tool_limit(run, maximum, delivery):
    if file_run(run) and run.get("dsh_file_work") and not delivery:
        return maximum - min(3, maximum // 4)
    return maximum


def tool_phase(name):
    if name in {"artifact_save", "present"}:
        return "registration"
    if name == "artifact_checkpoint":
        return "validation"
    if name in {"write", "edit", "apply_patch", "dsh_execute", "bash", "business_export_records"}:
        return "generation"
    if name and ("read" in name or "search" in name or name in {"glob", "grep"}):
        return "reading"
    return "tool"


class BudgetExceeded(HTTPException):
    def __init__(self, axis, used, maximum, phase):
        super().__init__(409, {
            "code": "TOKEN_BUDGET_EXCEEDED" if axis == "tokens" else "BUDGET_EXCEEDED",
            "axis": axis, "used": used, "limit": maximum, "phase": phase,
        })


def check_limit(axis, used, maximum, phase):
    if used >= maximum:
        raise BudgetExceeded(axis, used, maximum, phase)


def failure_message(detail):
    if detail.get("axis") not in LABELS or detail.get("phase") not in PHASES:
        return None
    return (f"{PHASES[detail['phase']]}时已达到{LABELS[detail['axis']]}上限"
            f"（{detail['used']}/{detail['limit']}）。可在原会话检查已有成果后继续。")
