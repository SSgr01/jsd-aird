import hashlib
import io
import json
import tempfile
import threading
import unittest
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

from scripts.local import import_experiment_history as history


class ExperimentHistoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.config = self.root / "accounts.json"
        self.state = self.config.with_suffix(".experiment-history.sqlite3")
        self.calls = []
        self.uploads = {}
        self.jobs = {}
        self.sessions = {}
        self.drop_response = set()
        self.parse_statuses = {}
        self.duplicates = set()
        self.users = ("alice", "bob")
        for user in self.users:
            directory = self.root / user / "2022"
            directory.mkdir(parents=True)
            (directory / "原始实验.csv").write_bytes(b"sample,value\n" + user.encode() + b",1\n")
        (self.root / "bob" / "ignore.txt").touch()
        self.config.write_text(json.dumps({"accounts": [
            {"username": user, "directory": user, "passwordEnv": f"TEST_{user}",
             "dates": {"2022/原始实验.csv": "2022-05-01"}}
            for user in self.users
        ]}), encoding="utf-8")
        self.addCleanup(patch.stopall)
        patch.dict("os.environ", {f"TEST_{user}": f"secret-{user}" for user in self.users}).start()
        case = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.handle_api()

            def do_POST(self):
                self.handle_api()

            def handle_api(self):
                try:
                    body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
                    status, payload, cookies = case.respond(self.path, self.headers, body)
                    if status is None:
                        return
                except Exception as error:
                    case.server_errors.append(error)
                    status, payload, cookies = 500, {"code": "TEST_ERROR"}, []
                data = json.dumps(payload).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for cookie in cookies:
                    self.send_header("Set-Cookie", cookie + "; Path=/")
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):
                pass

        self.server_errors = []
        server = HTTPServer(("127.0.0.1", 0), Handler)
        self.server_url = f"http://127.0.0.1:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

    def respond(self, path, headers, body):
        def ok(data, *cookies):
            return 200, {"code": "SUCCESS", "data": data}, cookies

        path = path.removeprefix("/api/v1/")
        cookie = headers.get("Cookie", "")
        if path == "auth/csrf":
            self.assertNotIn("session=", cookie)
            token = f"token-{len(self.sessions)}"
            return ok({"token": token}, f"csrf={token}")
        if path == "auth/login":
            value = json.loads(body)
            user = value["username"]
            token = headers["X-XSRF-TOKEN"]
            self.assertEqual(cookie, f"csrf={token}")
            self.assertEqual(value["password"], f"secret-{user}")
            self.sessions[token] = user
            return ok({"firstLogin": False}, f"session={user}")
        cookies = dict(part.strip().split("=", 1) for part in cookie.split(";"))
        user = cookies["session"]
        self.assertEqual(self.sessions[cookies["csrf"]], user)
        if body or path.endswith("/retry"):
            self.assertEqual(headers["X-XSRF-TOKEN"], cookies["csrf"])
        if path == "auth/me":
            return ok({"organizationId": "org", "userId": user, "username": user, "displayName": user.title()})
        if path == "auth/session-policy":
            return ok({"idleTimeoutMillis": 1800000})
        if path == "files/staged?kind=EXPERIMENT_SOURCE":
            _, content = body.split(b"\r\n\r\n", 1)
            self.assertIn('filename="原始实验.csv"'.encode(), body)
            self.assertIn(user.encode() + b",1", content)
            sha256 = hashlib.sha256(content.split(b"\r\n--", 1)[0]).hexdigest()
            self.uploads[user] = sha256
            self.calls.append((user, "stage"))
            return ok({"fileId": user + "-source", "originalName": "原始实验.csv", "sha256": sha256})
        if path == "experiment-imports":
            value = json.loads(body)
            self.assertIsInstance(value["duplicateOverride"], bool)
            self.assertEqual(value, {
                "processingMode": "CONTENT_ONLY", "fileId": user + "-source", "fileName": "原始实验.csv",
                "sha256": self.uploads[user], "format": "CSV", "title": "原始实验",
                "ownerName": user.title(), "experimentDate": "2022-05-01",
                "duplicateOverride": value["duplicateOverride"],
            })
            self.calls.append((user, "import"))
            if user in self.duplicates and not value["duplicateOverride"]:
                return 409, {"code": "DUPLICATE_EXPERIMENT_SOURCE"}, []
            self.jobs.setdefault(user, {"status": "DRAFT", "revision": 0})
            if (user, "import") in self.drop_response:
                self.drop_response.remove((user, "import"))
                return None, None, []
            return ok({"jobId": user + "-job", "status": "PARSING"})
        if path == f"experiment-imports/{user}-job":
            statuses = self.parse_statuses.get(user) or []
            status = statuses.pop(0) if len(statuses) > 1 else (statuses[0] if statuses else "COMPLETED")
            return ok({"sourceFileId": user + "-source", "experimentId": user + "-experiment", "status": status})
        if path == f"experiment-imports/{user}-job/retry":
            self.assertEqual(self.parse_statuses[user], ["FAILED"])
            self.calls.append((user, "retry"))
            self.parse_statuses[user] = ["PARSING", "COMPLETED"]
            return ok({"jobId": user + "-job", "status": "PARSING"})
        prefix = f"experiments/{user}-experiment/"
        self.assertTrue(path.startswith(prefix), path)
        action = path.removeprefix(prefix)
        job = self.jobs[user]
        if action != "edit-model":
            expected_action, status = history.WORKFLOW[job["status"]]
            self.assertEqual(action, expected_action)
            self.assertEqual(json.loads(body), {"revision": job["revision"]})
            self.calls.append((user, action))
            job.update(status=status, revision=job["revision"] + 1)
            if (user, action) in self.drop_response:
                self.drop_response.remove((user, action))
                return None, None, []
        return ok({
            "sourceFileId": user + "-source", "editModel": {"importProcessingMode": "CONTENT_ONLY"},
            "summary": {"id": user + "-experiment", **job},
        })

    def run_import(self, *args):
        output = io.StringIO()
        with redirect_stdout(output), redirect_stderr(output):
            status = history.main([str(self.config), "--url", self.server_url, *args])
        self.assertEqual(self.server_errors, [])
        return status, output.getvalue()

    def test_dry_run_lists_dates_without_login_or_state(self):
        result, output = self.run_import("--dry-run")
        self.assertEqual(result, 0, output)
        self.assertIn("2022-05-01  2022", output)
        self.assertIn("忽略文件 1 个", output)
        self.assertFalse(self.state.exists())
        self.assertEqual(self.sessions, {})

    def test_resume_after_lost_import_and_publish_responses(self):
        self.drop_response.update({("alice", "import"), ("bob", "publish")})
        result, output = self.run_import()
        self.assertEqual(result, 1, output)
        self.assertEqual(self.jobs["bob"]["status"], "COMPLETED")
        result, output = self.run_import()
        self.assertEqual(result, 0, output)
        self.assertEqual(self.calls, [
            ("alice", "stage"), ("alice", "import"),
            ("bob", "stage"), ("bob", "import"), ("bob", "submit-review"), ("bob", "approve"), ("bob", "publish"),
            ("alice", "import"), ("alice", "submit-review"), ("alice", "approve"), ("alice", "publish"),
        ])
        result, output = self.run_import()
        self.assertEqual(result, 0, output)
        self.assertEqual(len(self.calls), 11)
        self.assertIn("已发布 2/2 份", output)

    def test_failed_parse_is_retried_only_when_requested(self):
        self.parse_statuses["alice"] = ["FAILED"]
        result, output = self.run_import()
        self.assertEqual(result, 1, output)
        self.assertEqual(self.jobs["alice"]["status"], "DRAFT")
        self.assertEqual(self.calls[:2], [("alice", "stage"), ("alice", "import")])
        with patch.object(history.time, "sleep"):
            result, output = self.run_import("--retry-failed")
        self.assertEqual(result, 0, output)
        self.assertEqual(self.calls[-4:], [
            ("alice", "retry"), ("alice", "submit-review"), ("alice", "approve"), ("alice", "publish"),
        ])

    def test_duplicate_is_skipped_by_default_and_can_be_imported_with_override(self):
        self.duplicates.add("alice")
        result, output = self.run_import()
        self.assertEqual(result, 0, output)
        self.assertIn("[重复跳过] alice", output)
        self.assertIn("已发布 1/2 份，重复跳过 1 份，未完成 0 份", output)
        self.assertNotIn("alice", self.jobs)
        self.assertEqual(self.jobs["bob"]["status"], "COMPLETED")

        result, output = self.run_import("--allow-duplicate-sources")
        self.assertEqual(result, 0, output)
        self.assertEqual(self.jobs["alice"]["status"], "COMPLETED")
        self.assertEqual(self.calls.count(("alice", "stage")), 1)
        self.assertEqual(self.calls.count(("bob", "publish")), 1)


if __name__ == "__main__":
    unittest.main()
