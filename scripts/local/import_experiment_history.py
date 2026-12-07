#!/usr/bin/env python3
"""Batch import and publish historical experiments under their owners' accounts."""

from __future__ import annotations

import argparse
import getpass
import hashlib
import http.client
import http.cookiejar
import json
import mimetypes
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from contextlib import closing
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path


FORMATS = {
    ".xls": "XLS", ".xlsx": "XLSX", ".csv": "CSV", ".doc": "DOCX", ".docx": "DOCX", ".pdf": "PDF",
    **dict.fromkeys((".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tif", ".tiff"), "IMAGE"),
}
MAX_BYTES = 200 * 1024 * 1024
CHINA_TIME = timezone(timedelta(hours=8))
WORKFLOW = {
    "DRAFT": ("submit-review", "PENDING_REVIEW"),
    "PENDING_REVIEW": ("approve", "APPROVED"),
    "APPROVED": ("publish", "COMPLETED"),
}


class ImportFailure(Exception):
    pass


class ApiFailure(ImportFailure):
    def __init__(self, method, path, status, payload):
        self.status = status
        self.code = payload.get("code") or "HTTP_ERROR"
        trace = payload.get("traceId")
        message = payload.get("message") if path != "/api/v1/auth/login" else "登录未通过"
        super().__init__(
            f"{method} {path.split('?')[0]} HTTP {status} {self.code}"
            + (f" {message}" if message else "")
            + (f"（traceId={trace}）" if trace else "")
        )


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class ExperimentApi:
    def __init__(self, url):
        self.url = url
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), NoRedirect(),
        )
        self.csrf = None
        self.activity_interval = 300
        self.next_activity = float("inf")

    def request(self, method, path, *, value=None, body=None, headers=None):
        if not path.startswith("/api/v1/auth/") and time.monotonic() >= self.next_activity:
            self.request("POST", "/api/v1/auth/activity")
            self.next_activity = time.monotonic() + self.activity_interval
        headers = {"Accept": "application/json", "X-Request-Id": str(uuid.uuid4()), **(headers or {})}
        if method == "POST" and self.csrf:
            headers["X-XSRF-TOKEN"] = self.csrf
        if value is not None:
            body = json.dumps(value, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(self.url + path, method=method, data=body, headers=headers)
        try:
            with self.opener.open(request, timeout=120) as response:
                status = response.status
                raw = response.read()
        except urllib.error.HTTPError as error:
            with error:
                status = error.code
                raw = error.read()
        except (OSError, http.client.HTTPException) as error:
            raise ImportFailure(f"{method} {path.split('?')[0]} 请求未完成（{type(error).__name__}）") from error
        try:
            payload = json.loads(raw)
        except (ValueError, UnicodeError):
            payload = None
        if not isinstance(payload, dict) or payload.get("code") != "SUCCESS" or not 200 <= status < 300:
            raise ApiFailure(method, path, status, payload if isinstance(payload, dict) else {})
        return payload.get("data")

    def login(self, username, password):
        csrf = self.request("GET", "/api/v1/auth/csrf")
        self.csrf = csrf.get("token") if isinstance(csrf, dict) else None
        if not self.csrf:
            raise ImportFailure("无法取得登录安全令牌")
        login = self.request("POST", "/api/v1/auth/login", value={
            "username": username, "password": password, "rememberMe": False,
        })
        if login.get("firstLogin"):
            raise ImportFailure("账号需先在网页完成首次登录或修改初始密码")
        profile = self.request("GET", "/api/v1/auth/me")
        if profile["username"].casefold() != username.casefold():
            raise ImportFailure(f"登录会话归属 {profile['username']}，与配置账号 {username} 不一致")
        policy = self.request("GET", "/api/v1/auth/session-policy")
        self.activity_interval = min(300, policy["idleTimeoutMillis"] / 3000)
        self.next_activity = time.monotonic() + self.activity_interval
        return profile

    def stage(self, path):
        boundary = uuid.uuid4().hex
        filename = path.name.replace("\\", "\\\\").replace('"', '\\"')
        if "\r" in filename or "\n" in filename:
            raise ImportFailure("文件名包含换行符")
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        prefix = (
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\""
            f"\r\nContent-Type: {mime}\r\n\r\n"
        ).encode("utf-8")
        suffix = f"\r\n--{boundary}--\r\n".encode("ascii")
        with path.open("rb") as stream:
            size = os.fstat(stream.fileno()).st_size
            if not 0 < size <= MAX_BYTES:
                raise ImportFailure("文件必须大于 0 字节且不超过 200 MiB")

            def parts():
                yield prefix
                remaining = size
                while remaining:
                    chunk = stream.read(min(remaining, 1024 * 1024))
                    if not chunk:
                        raise ImportFailure("上传期间文件大小发生变化")
                    remaining -= len(chunk)
                    yield chunk
                yield suffix

            return self.request("POST", "/api/v1/files/staged?kind=EXPERIMENT_SOURCE", body=parts(), headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Content-Length": str(len(prefix) + size + len(suffix)),
            })


@dataclass
class Account:
    username: str
    directory: Path
    password_env: str | None
    files: list[tuple[Path, str]]
    ignored: int


def read_accounts(config):
    accounts = []
    raw = json.loads(config.read_text(encoding="utf-8-sig"))
    if not isinstance(raw, dict) or not isinstance(raw.get("accounts"), list) or not raw["accounts"]:
        raise ImportFailure("配置需要包含非空的 accounts 数组")
    for item in raw["accounts"]:
        if not isinstance(item, dict) or item.keys() - {"username", "directory", "passwordEnv", "dates"}:
            raise ImportFailure("账号配置只支持 username、directory、passwordEnv、dates")
        username, directory = item.get("username"), item.get("directory")
        if not all(isinstance(value, str) and value.strip() for value in (username, directory)):
            raise ImportFailure("每个账号必须填写 username 和 directory")
        username = username.strip()
        root = (config.parent / directory).resolve(strict=True)
        if not root.is_dir():
            raise ImportFailure(f"{username} 的资料路径不是目录：{root}")
        for account in accounts:
            if account.username.casefold() == username.casefold():
                raise ImportFailure(f"账号重复：{username}")
            if root.is_relative_to(account.directory) or account.directory.is_relative_to(root):
                raise ImportFailure(f"人员目录重叠：{root} 与 {account.directory}")
        password_env = item.get("passwordEnv")
        if password_env is not None and (not isinstance(password_env, str) or not password_env.isidentifier()):
            raise ImportFailure(f"{username} 的 passwordEnv 必须是环境变量名")
        dates = item.get("dates", {})
        if not isinstance(dates, dict) or any(not isinstance(value, str) for value in dates.values()):
            raise ImportFailure(f"{username} 的 dates 必须是相对文件路径到日期的映射")
        files, ignored = scan_directory(root, dates)
        accounts.append(Account(username, root, password_env, files, ignored))
    return accounts


def scan_directory(root, dates):
    files = []
    used_dates = set()
    ignored = 0

    def fail(error):
        raise error

    for directory, subdirs, names in os.walk(root, onerror=fail):
        parent = Path(directory)
        subdirs[:] = sorted(name for name in subdirs if (parent / name).resolve() == parent / name)
        for name in sorted(names):
            path = parent / name
            if path.suffix.lower() not in FORMATS or name.startswith(("~$", "._")) or path.is_symlink() or not path.is_file():
                ignored += 1
                continue
            relative = path.relative_to(root).as_posix()
            if relative in dates:
                day = date.fromisoformat(dates[relative])
                used_dates.add(relative)
            else:
                day = datetime.fromtimestamp(path.stat().st_mtime, CHINA_TIME).date()
            files.append((path, day.isoformat()))
    if unused := dates.keys() - used_dates:
        raise ImportFailure(f"{root} 的 dates 包含未扫描到的文件：{', '.join(sorted(unused))}")
    return files, ignored


def open_state(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=0)
    try:
        db.execute("PRAGMA locking_mode=EXCLUSIVE")
        db.execute("BEGIN EXCLUSIVE")
        db.execute("""
            CREATE TABLE IF NOT EXISTS history_import (
                server TEXT NOT NULL, organization_id TEXT NOT NULL, user_id TEXT NOT NULL,
                path TEXT NOT NULL, sha256 TEXT NOT NULL, file_id TEXT NOT NULL, file_name TEXT NOT NULL,
                experiment_date TEXT NOT NULL, job_id TEXT, published_id TEXT,
                PRIMARY KEY (server, organization_id, user_id, path, sha256)
            )
        """)
        db.commit()
        return db
    except Exception:
        db.close()
        raise


def source_sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        if not 0 < os.fstat(stream.fileno()).st_size <= MAX_BYTES:
            raise ImportFailure("文件必须大于 0 字节且不超过 200 MiB")
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


KEY = "server=? AND organization_id=? AND user_id=? AND path=? AND sha256=?"


def save(db, sql, parameters):
    with db:
        db.execute(sql, parameters)


def submit(api, db, account_key, owner, path, day, allow_duplicates):
    sha256 = source_sha256(path)
    key = (*account_key, str(path), sha256)
    row = db.execute(
        f"SELECT file_id, file_name, experiment_date, job_id, published_id FROM history_import WHERE {KEY}", key,
    ).fetchone()
    if row:
        file_id, file_name, day, job_id, published_id = row
        if published_id:
            return key, file_id, job_id, published_id
    else:
        staged = api.stage(path)
        if staged["sha256"] != sha256:
            raise ImportFailure("文件指纹在上传期间发生变化，请重新运行")
        file_id, file_name = staged["fileId"], staged["originalName"]
        job_id = None
        # The API reuses the import job for a staged file ID, including after a lost response.
        save(db, """
            INSERT INTO history_import(server, organization_id, user_id, path, sha256, file_id, file_name, experiment_date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, (*key, file_id, file_name, day))
    if job_id is None:
        result = api.request("POST", "/api/v1/experiment-imports", value={
            "processingMode": "CONTENT_ONLY",
            "fileId": file_id, "fileName": file_name, "sha256": sha256, "format": FORMATS[path.suffix.lower()],
            "title": path.stem, "ownerName": owner, "experimentDate": day,
            "duplicateOverride": allow_duplicates,
        })
        job_id = result["jobId"]
        save(db, f"UPDATE history_import SET job_id=? WHERE {KEY}", (job_id, *key))
    return key, file_id, job_id, None


def wait_for_experiment(api, file_id, job_id, args):
    path = f"/api/v1/experiment-imports/{job_id}"
    deadline = time.monotonic() + args.wait_seconds
    retry = args.retry_failed
    while True:
        job = api.request("GET", path)
        if job["sourceFileId"] != file_id:
            raise ImportFailure(f"任务 {job_id} 的原件与本批次不符")
        status = job["status"]
        if status == "COMPLETED":
            if experiment_id := job.get("experimentId"):
                return experiment_id
            raise ImportFailure(f"任务 {job_id} 已完成，但当前账号无法读取关联实验")
        if status in {"FAILED", "CANCELLED"} and retry:
            api.request("POST", path + "/retry")
            retry = False
            deadline = time.monotonic() + args.wait_seconds
        elif status != "PARSING":
            raise ImportFailure(f"任务 {job_id} 状态 {status}：{job.get('errorMessage') or '请查看上传记录'}")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise ImportFailure(f"等待任务 {job_id} 超时，可用同一配置续跑")
        time.sleep(min(args.poll_seconds, remaining))


def publish(api, file_id, experiment_id):
    path = f"/api/v1/experiments/{experiment_id}"
    detail = api.request("GET", path + "/edit-model")
    if (detail["sourceFileId"] != file_id
            or detail["editModel"].get("importProcessingMode") != "CONTENT_ONLY"):
        raise ImportFailure(f"实验 {experiment_id} 的来源与本批次无模板导入不符")
    summary = detail["summary"]
    if summary["id"] != experiment_id:
        raise ImportFailure(f"实验 {experiment_id} 的详情返回了不同的实验编号")
    while summary["status"] != "COMPLETED":
        if summary["status"] not in WORKFLOW:
            raise ImportFailure(f"实验 {experiment_id} 无法继续自动发布，当前状态 {summary['status']}")
        action, expected = WORKFLOW[summary["status"]]
        detail = api.request("POST", f"{path}/{action}", value={"revision": summary["revision"]})
        summary = detail["summary"]
        if summary["status"] != expected or summary["id"] != experiment_id:
            raise ImportFailure(f"实验 {experiment_id} 执行 {action} 后返回了意外的状态")


def run_account(api, db, account, args):
    password = os.environ.get(account.password_env) if account.password_env else None
    if not password:
        if account.password_env:
            raise ImportFailure(f"环境变量 {account.password_env} 未设置")
        if not sys.stdin.isatty():
            raise ImportFailure("非交互运行需要配置 passwordEnv")
        password = getpass.getpass(f"{account.username} 的登录密码：")
    profile = api.login(account.username, password)
    owner = (profile.get("displayName") or "").strip() or profile["username"]
    account_key = (api.url, profile["organizationId"], profile["userId"])
    successes = 0
    duplicates = 0
    for offset in range(0, len(account.files), args.batch_size):
        queued = []
        for path, day in account.files[offset:offset + args.batch_size]:
            try:
                key, file_id, job_id, published_id = submit(
                    api, db, account_key, owner, path, day, args.allow_duplicate_sources,
                )
                if published_id:
                    print(f"[已发布] {account.username} / {path.relative_to(account.directory)} → {published_id}", flush=True)
                    successes += 1
                else:
                    queued.append((path, key, file_id, job_id))
            except (ImportFailure, OSError, KeyError, TypeError) as error:
                if (not args.allow_duplicate_sources and isinstance(error, ApiFailure)
                        and error.status == 409 and error.code == "DUPLICATE_EXPERIMENT_SOURCE"):
                    print(f"[重复跳过] {account.username} / {path.relative_to(account.directory)}", flush=True)
                    duplicates += 1
                    continue
                log_error(account, path, error)
                if isinstance(error, ApiFailure) and error.status == 401:
                    return successes, duplicates
        for path, key, file_id, job_id in queued:
            try:
                experiment_id = wait_for_experiment(api, file_id, job_id, args)
                publish(api, file_id, experiment_id)
                save(db, f"UPDATE history_import SET published_id=? WHERE {KEY}", (experiment_id, *key))
                print(f"[发布成功] {account.username} / {path.relative_to(account.directory)} → {experiment_id}", flush=True)
                successes += 1
            except (ImportFailure, OSError, KeyError, TypeError) as error:
                log_error(account, path, error)
                if isinstance(error, ApiFailure) and error.status == 401:
                    return successes, duplicates
    return successes, duplicates


def log_error(account, path, error):
    print(f"[未完成] {account.username} / {path.relative_to(account.directory)}：{error}", file=sys.stderr, flush=True)


def positive_integer(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("必须为正整数")
    return number


def main(argv=None):
    parser = argparse.ArgumentParser(description="按人员账号批量无模板导入历史实验并发布")
    parser.add_argument("config", type=Path, help="人员和实验目录的 JSON 配置")
    parser.add_argument("--url", default=os.environ.get("JSD_AIRD_URL", "http://127.0.0.1:8080"), help="平台 API 地址")
    parser.add_argument("--state", type=Path, help="续跑数据库，默认放在配置文件旁")
    parser.add_argument("--dry-run", action="store_true", help="仅列出账号、文件和实验日期")
    parser.add_argument("--retry-failed", action="store_true", help="每个失败或已取消的任务重试一次")
    parser.add_argument("--allow-duplicate-sources", action="store_true", help="允许同一组织再次导入相同内容")
    parser.add_argument("--batch-size", type=positive_integer, default=4, help="每个账号每批提交文件数（默认 4）")
    parser.add_argument("--poll-seconds", type=positive_integer, default=3, help="查询任务间隔（默认 3 秒）")
    parser.add_argument("--wait-seconds", type=positive_integer, default=900, help="单个任务等待上限（默认 900 秒）")
    args = parser.parse_args(argv)
    try:
        url = urllib.parse.urlsplit(args.url)
        if url.scheme not in {"http", "https"} or not url.hostname or url.username is not None or url.query or url.fragment:
            raise ImportFailure("--url 必须是有效的 HTTP(S) API 地址，且不能包含凭据或查询参数")
        base_url = url.geturl().rstrip("/")
        config = args.config.resolve(strict=True)
        accounts = read_accounts(config)
        total = sum(len(account.files) for account in accounts)
        for account in accounts:
            print(f"{account.username}：{len(account.files)} 份，忽略文件 {account.ignored} 个，目录 {account.directory}", flush=True)
            if args.dry_run:
                for path, day in account.files:
                    print(f"  {day}  {path.relative_to(account.directory)}")
        if not total or args.dry_run:
            return 0
        state_path = (args.state or config.with_suffix(".experiment-history.sqlite3")).resolve()
        print(f"续跑记录 {state_path}", flush=True)
        successes = 0
        duplicates = 0
        with closing(open_state(state_path)) as db:
            for account in accounts:
                if not account.files:
                    continue
                try:
                    published, skipped = run_account(ExperimentApi(base_url), db, account, args)
                    successes += published
                    duplicates += skipped
                except (ImportFailure, OSError, KeyError, TypeError) as error:
                    print(f"[账号未完成] {account.username}：{error}", file=sys.stderr, flush=True)
        unfinished = total - successes - duplicates
        print(f"已发布 {successes}/{total} 份，重复跳过 {duplicates} 份，未完成 {unfinished} 份", flush=True)
        return 1 if unfinished else 0
    except (ImportFailure, OSError, sqlite3.Error, ValueError) as error:
        print(f"批量导入停止：{error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("批量导入已中断，可用同一配置和续跑数据库继续", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
