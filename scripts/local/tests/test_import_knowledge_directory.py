import importlib.util
from pathlib import Path
import unittest
import tempfile
from unittest.mock import Mock, call, patch

spec = importlib.util.spec_from_file_location("knowledge_import", Path(__file__).parents[1] / "import_knowledge_directory.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SessionActivityTest(unittest.TestCase):
    def test_business_401_with_valid_session_does_not_cancel_or_replay_write(self):
        with tempfile.TemporaryDirectory() as temporary:
            api = self.client(temporary)
            api.session_cookies = b""
            api.session_activity["last"] = module.time.monotonic()
            responses = [
                Mock(returncode=0, stdout=b'{"code":"UPSTREAM_AUTH","requestId":"r1"}\n401'),
                Mock(returncode=0, stdout=b'{"data":{"username":"11"}}\n200'),
            ]
            with patch.object(module.subprocess, "run", side_effect=responses) as run:
                with self.assertRaises(module.ImportErrorWithMessage) as caught:
                    api.json("POST", "/api/v1/knowledge/documents", {})
            self.assertNotIsInstance(caught.exception, module.SessionExpired)
            self.assertFalse(api.cancelled.is_set())
            self.assertIn("requestId=r1", str(caught.exception))
            self.assertEqual(2, run.call_count)
            self.assertTrue(run.call_args_list[1].args[0][-1].endswith("/auth/me"))

    def test_failed_session_probe_stops_and_preserves_original_endpoint(self):
        with tempfile.TemporaryDirectory() as temporary:
            api = self.client(temporary)
            api.session_cookies = b""
            api.session_activity["last"] = module.time.monotonic()
            response = Mock(returncode=0, stdout=b'{"code":"AUTH_REQUIRED"}\n401')
            with patch.object(module.subprocess, "run", return_value=response) as run:
                with self.assertRaises(module.SessionExpired) as caught:
                    api.json("GET", "/api/v1/knowledge/documents/one")
            self.assertTrue(api.cancelled.is_set())
            self.assertIn("/knowledge/documents/one", str(caught.exception))
            self.assertEqual(2, run.call_count)

    def client(self, temporary):
        return module.ApiClient("http://localhost:8083", Path(temporary)/"cookies", "curl")

    def test_activity_is_throttled_and_shared_between_forks(self):
        with tempfile.TemporaryDirectory() as temporary:
            api = self.client(temporary)
            api.session_cookies = b""
            child = api.fork()
            api.json = Mock()
            child.json = Mock()
            with patch.object(module.time, "monotonic", return_value=1000):
                api.keep_session_active()
                child.keep_session_active()
            api.json.assert_called_once_with("POST", "/api/v1/auth/activity", {})
            child.json.assert_not_called()

    def test_expired_session_stops_without_logging_in_again(self):
        with tempfile.TemporaryDirectory() as temporary:
            api = self.client(temporary)
            api.json = Mock(side_effect=module.SessionExpired())
            with patch.object(module.time, "monotonic", return_value=1000):
                with self.assertRaises(module.SessionExpired):
                    api.keep_session_active()

    def test_temporary_activity_error_is_retried_later(self):
        with tempfile.TemporaryDirectory() as temporary:
            api = self.client(temporary)
            api.json = Mock(side_effect=[module.ApiHttpError(503, None, "unavailable"), None])
            with patch.object(module.time, "monotonic", return_value=1000):
                api.keep_session_active()
            with patch.object(module.time, "monotonic", return_value=1301):
                api.keep_session_active()
            self.assertEqual(2, api.json.call_count)


class ImportProgressTest(unittest.TestCase):
    def test_progress_is_visible_in_default_console(self):
        with patch.object(module.builtins, "print") as output:
            module.ConsoleOutput().write("进度 [#---] 已处理 1/4")
        self.assertIn("进度 [#---] 已处理 1/4", output.call_args.args[0])

    def test_scan_skips_macos_companion_files_and_preserves_real_document(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            real = root / "article.docx"
            real.write_bytes(b"real")
            (root / "._article.docx").write_bytes(b"metadata")
            (root / ".DS_Store").write_bytes(b"metadata")
            folder = root / "__MACOSX"
            folder.mkdir()
            (folder / "extra.pdf").write_bytes(b"metadata")
            self.assertEqual([real], module.collect_files(root, root / "manifest.jsonl"))

    def test_progress_counts_failures_as_processed_not_success(self):
        result = module.import_progress(100, 20, 5, 4, 125, names=["article.pdf"])
        for text in ["25.0%", "已处理 25/100", "正文完成 20", "失败/待处理 5",
                     "在途 4", "未提交 71", "2分05秒", "article.pdf"]:
            self.assertIn(text, result)

    def test_paused_and_empty_directory(self):
        result = module.import_progress(0, 0, 0, 0, 0, paused=True)
        self.assertIn("100.0%", result)
        self.assertIn("存储暂停", result)

    def test_resume_skips_scan_and_finished_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary).resolve()
            manifest = source / "manifest.jsonl"
            finished = source / "finished.pdf"
            remaining = source / "remaining.txt"
            finished.write_bytes(b"published")
            remaining.write_bytes(b"unsupported")
            inventory_id, _ = module.import_inventory(source, manifest, False)
            module.append_manifest(manifest, {
                "relativePath": "finished.pdf", "sha256": module.sha256_file(finished),
                "bodyImportStatus": "COMPLETED", "importStatus": "PARTIAL",
                "documentId": "document", "versionId": "version", "inventoryId": inventory_id,
                "directoryImport": {"source": str(source), "baseUrl": "http://127.0.0.1:8080",
                                    "username": "admin", "scope": "INTERNAL",
                                    "categoryMode": "first-directory", "categoryId": None},
            })
            (source / "new.pdf").write_bytes(b"after inventory")
            with patch.object(module.sys, "argv", ["import", str(source), "--manifest", str(manifest),
                                                   "--base-url", "http://127.0.0.1:8080", "--username", "admin"]), \
                    patch.dict(module.os.environ, {"JSD_AIRD_PASSWORD": "test"}), \
                    patch.object(module.shutil, "which", return_value="curl"), \
                    patch.object(module, "ApiClient"), \
                    patch.object(module, "upload_capabilities", return_value={
                        "maxFileBytes": 1000, "supportedExtensions": [".pdf"], "queue": {}}), \
                    patch.object(module, "collect_files", side_effect=AssertionError("re-scanned directory")), \
                    patch.object(module, "sha256_file", wraps=module.sha256_file) as digest, \
                    patch.object(module, "emit") as output:
                self.assertEqual(1, module.main())
            digest.assert_called_once_with(remaining)
            self.assertTrue(any("已处理 1/2" in call.args[0] for call in output.call_args_list))

    def test_rescan_refreshes_inventory_without_importing_state_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary).resolve()
            manifest = source / "manifest.jsonl"
            original = source / "original.pdf"
            original.touch()
            original_id, _ = module.import_inventory(source, manifest, False)
            manifest.touch()
            original.unlink()
            added = source / "added.pdf"
            added.touch()
            self.assertEqual((original_id, [original]), module.import_inventory(source, manifest, False))
            refreshed_id, files = module.import_inventory(source, manifest, True)
            self.assertNotEqual(original_id, refreshed_id)
            self.assertEqual([added], files)

    def test_adopts_legacy_results_without_rechecking_documents(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary).resolve()
            manifest = source / "manifest.jsonl"
            for name, status in (("published.pdf", "COMPLETED"), ("failed.pdf", "FAILED")):
                path = source / name
                path.write_bytes(name.encode())
                module.append_manifest(manifest, {
                    "relativePath": name, "sha256": module.sha256_file(path),
                    "documentId": name, "versionId": "version", "targetScope": "EXTERNAL",
                    "targetCategoryId": "category", "importStatus": status,
                    "bodyImportStatus": status, "reviewRevisionStatus": status,
                })
            with patch.object(module.sys, "argv", ["import", str(source), "--manifest", str(manifest),
                                                   "--username", "11", "--scope", "EXTERNAL"]), \
                    patch.dict(module.os.environ, {"JSD_AIRD_PASSWORD": "test"}), \
                    patch.object(module.shutil, "which", return_value="curl"), \
                    patch.object(module, "ApiClient") as client, \
                    patch.object(module, "CategoryResolver") as categories, \
                    patch.object(module, "upload_capabilities", return_value={
                        "maxFileBytes": 1000, "supportedExtensions": [".pdf"], "queue": {}}), \
                    patch.object(module, "emit") as output:
                categories.return_value.resolve.return_value = {"id": "category", "name": "source"}
                self.assertEqual(1, module.main())
                client.return_value.fork.return_value.json.assert_not_called()
                client.return_value.fork.return_value.stage_file.assert_not_called()
                with patch.object(module, "sha256_file", side_effect=AssertionError("rehashed saved file")):
                    self.assertEqual(1, module.main())
                self.assertTrue(any("已恢复正文完成 1，失败 1，待继续 0" in call.args[0]
                                    for call in output.call_args_list))


class StorageRecoveryTest(unittest.TestCase):
    def test_other_upload_waits_until_real_probe_succeeds(self):
        import threading
        gate = module.StorageRecovery()
        probing = threading.Event()
        release = threading.Event()
        second_ran = threading.Event()
        results = []
        errors = []
        first = Mock(side_effect=[
            module.ApiHttpError(500, None, "对象存储写入失败"), {"fileId": "first"}])
        def waiting(api, seconds):
            probing.set()
            if not release.wait(3):
                raise RuntimeError("probe was not released")
        def run(operation):
            try:
                results.append(gate.run(Mock(), operation))
            except BaseException as error:
                errors.append(error)
        with patch.object(module, "pause", side_effect=waiting):
            a = threading.Thread(target=run, args=(first,))
            b = threading.Thread(target=run, args=(lambda: second_ran.set(),))
            a.start()
            try:
                self.assertTrue(probing.wait(3))
                b.start()
                self.assertFalse(second_ran.wait(0.05))
            finally:
                release.set()
                a.join(3)
                if b.ident is not None:
                    b.join(3)
        self.assertFalse(a.is_alive())
        self.assertFalse(b.is_alive())
        self.assertEqual([], errors)
        self.assertTrue(second_ran.is_set())

    def test_outage_retries_same_upload_and_reopens_gate_only_after_write(self):
        gate = module.StorageRecovery()
        api = Mock()
        operation = Mock(side_effect=[
            module.ApiHttpError(500, None, "对象存储写入失败"),
            module.ApiHttpError(500, None, "对象存储写入失败"),
            {"fileId": "recovered"},
        ])
        def waiting(client, seconds):
            self.assertFalse(gate.ready.is_set())
            self.assertEqual(30, seconds)
        with patch.object(module, "pause", side_effect=waiting) as pause:
            self.assertEqual({"fileId": "recovered"}, gate.run(api, operation))
        self.assertEqual(2, pause.call_count)
        self.assertEqual(3, operation.call_count)
        self.assertTrue(gate.ready.is_set())

    def test_unrelated_500_is_not_replayed(self):
        gate = module.StorageRecovery()
        operation = Mock(side_effect=module.ApiHttpError(500, None, "创建文档失败"))
        with self.assertRaises(module.ApiHttpError):
            gate.run(Mock(), operation)
        operation.assert_called_once()
        self.assertTrue(gate.ready.is_set())

    def test_unrelated_probe_failure_releases_waiters(self):
        gate = module.StorageRecovery()
        operation = Mock(side_effect=[
            module.ApiHttpError(500, None, "对象存储写入失败"),
            module.SessionExpired(),
        ])
        with patch.object(module, "pause"), self.assertRaises(module.SessionExpired):
            gate.run(Mock(), operation)
        self.assertTrue(gate.ready.is_set())

    def test_ambiguous_transport_failure_is_not_replayed(self):
        gate = module.StorageRecovery()
        operation = Mock(side_effect=module.ImportErrorWithMessage("curl timeout"))
        with self.assertRaises(module.ImportErrorWithMessage):
            gate.run(Mock(), operation)
        operation.assert_called_once()


class EnrichmentResumeTest(unittest.TestCase):
    def test_explicit_selection_excludes_unselected_files_and_rejects_parent_paths(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary).resolve()
            selected=root / "article.pdf"; selected.write_bytes(b"selected")
            (root / "cover.pdf").write_bytes(b"unselected")
            self.assertEqual([selected], module.collect_files(root, root / "manifest.jsonl", ["article.pdf", "article.pdf"]))
            with self.assertRaises(module.ImportErrorWithMessage):
                module.collect_files(root, root / "manifest.jsonl", ["../outside.pdf"])

    def record(self):
        return {"documentId": "document", "versionId": "version", "bodyImportStatus": "COMPLETED"}

    def api(self, status="PENDING", vector="MISSING"):
        api = Mock()
        def call(method, path, value=None):
            if path.endswith("/bibliography"):
                return {"status": status, "revision": 2, "message": "等待核对"}
            if path.endswith("/vector-status"):
                return {"status": vector, "total": 3, "embedded": 0, "modelCompatibilityChecked": False}
            if method == "POST" and path.endswith("/bibliography-tasks"):
                return {"id": "task"}
            if method == "GET" and path.endswith("/task"):
                return {"id": "task", "items": [{"id": "item", "versionId": "version", "status": "WAITING_PROVIDER", "retryAt": "later"}]}
            raise AssertionError(f"Unexpected side effect: {method} {path}")
        api.json.side_effect = call
        return api

    def test_resume_reuses_task_and_never_uploads_or_reparses(self):
        api = self.api()
        record = self.record()
        module.sync_enrichment(api, record)
        module.sync_enrichment(api, record)
        self.assertEqual("WAITING_PROVIDER", record["metadataStatus"])
        self.assertEqual("PARTIAL", record["importStatus"])
        self.assertEqual("COMPLETED", record["bodyImportStatus"])
        self.assertEqual(1, sum(call.args[0] == "POST" for call in api.json.call_args_list))
        api.stage_file.assert_not_called()

    def test_accepted_metadata_is_not_resubmitted_but_missing_vectors_stay_visible(self):
        api = self.api("ACCEPTED")
        record = self.record()
        module.sync_enrichment(api, record)
        self.assertEqual("MISSING", record["vectorIndexStatus"])
        self.assertEqual("PARTIAL", record["importStatus"])
        self.assertTrue(all(call.args[0] == "GET" for call in api.json.call_args_list))
        self.assertEqual(1, module.summarize([record])["vectorIncomplete"])

    def test_optional_bibliography_review_is_separate_from_import_completion(self):
        record = self.record()
        module.sync_enrichment(self.api("NEEDS_REVIEW", "PRESENT"), record)
        self.assertEqual("COMPLETED", record["importStatus"])
        self.assertEqual("NEEDS_REVIEW", record["metadataStatus"])
        self.assertEqual(1, module.summarize([record])["metadataNeedsReview"])

    def test_business_document_local_review_does_not_require_paper_bibliography(self):
        api = self.api("NEEDS_REVIEW", "PRESENT")
        original = api.json.side_effect
        def call(method, path, value=None):
            result = original(method, path, value)
            return {**result, "documentType": "INTERNAL"} if path.endswith("/bibliography") else result
        api.json.side_effect = call
        record = self.record()
        module.sync_enrichment(api, record)
        self.assertEqual("COMPLETED", record["importStatus"])
        self.assertEqual("NEEDS_REVIEW", record["metadataStatus"])
        self.assertEqual("LOCAL_ONLY", record["metadataMode"])
        self.assertEqual(1, module.summarize([record])["metadataLocalOnly"])
        self.assertEqual(0, module.summarize([record])["metadataNeedsReview"])
        self.assertTrue(all(call.args[0] == "GET" for call in api.json.call_args_list))

    def test_metadata_failure_is_separate_but_missing_vectors_still_prevent_completion(self):
        for status, vector in (("FAILED", "PRESENT"), ("MISSING_PARSE", "PRESENT"), ("NEEDS_REVIEW", "MISSING")):
            api = self.api(status, vector)
            original = api.json.side_effect
            def call(method, path, value=None):
                result = original(method, path, value)
                return {**result, "documentType": "INTERNAL"} if path.endswith("/bibliography") else result
            api.json.side_effect = call
            record = self.record()
            module.sync_enrichment(api, record)
            self.assertEqual("PARTIAL" if vector != "PRESENT" else "COMPLETED", record["importStatus"])

    def test_unclassified_document_is_imported_without_inventing_paper_identity(self):
        record = self.record()
        module.sync_enrichment(self.api("NEEDS_REVIEW", "PRESENT"), record)
        self.assertEqual("UNKNOWN", record["documentType"])
        self.assertEqual("UNCLASSIFIED", record["metadataMode"])
        self.assertEqual("NEEDS_REVIEW", record["metadataStatus"])
        self.assertEqual("COMPLETED", record["importStatus"])

    def test_query_failure_does_not_reuse_stale_success(self):
        record = {**self.record(), "metadataStatus": "ACCEPTED", "vectorIndexStatus": "PRESENT"}
        api = Mock()
        api.json.side_effect = RuntimeError("offline")
        module.sync_enrichment(api, record)
        self.assertEqual("CHECK_FAILED", record["metadataStatus"])
        self.assertEqual("CHECK_FAILED", record["vectorIndexStatus"])
        self.assertEqual("PARTIAL", record["importStatus"])

    def test_already_published_resume_does_not_republish_or_reauthorize(self):
        api = Mock()
        document = {"id": "document", "currentVersionId": "version", "currentPublicationId": "publication",
                    "reviewStatus": "PUBLISHED", "aiStatus": "APPROVED", "status": "READY"}
        api.json.return_value = document
        self.assertEqual(document, module.finish_document(api, "document", "version", 60, False, 60))
        self.assertTrue(all(call.args[0] == "GET" for call in api.json.call_args_list))


class TerminalParseRetryTest(unittest.TestCase):
    def test_terminal_timeout_requeues_processing_document_only_when_retry_enabled(self):
        for retry, parse_status, terminal, job_status, expected in (
            (True, None, True, "FAILED", True),
            (False, None, True, "FAILED", False),
            (True, "SUCCEEDED", True, "FAILED", False),
            (True, None, False, "RUNNING", False),
            (True, "FAILED", False, "READY", False),
        ):
            with self.subTest(retry=retry, parse_status=parse_status, job_status=job_status):
                api = Mock()
                def request(method, path, value=None):
                    if path.endswith("/processing"):
                        return {"documentStatus": "PROCESSING", "parseRunStatus": parse_status,
                                "terminal": terminal, "jobStatus": job_status,
                                "lastError": "异步任务超时：PT15M"}
                    if path.endswith("/review-status"):
                        return {"reviewRevision": None}
                    return {"currentVersionId": "version", "reviewStatus": "PENDING_REVIEW"}
                api.json.side_effect = request
                with patch.object(module, "queue_api_call") as queue, \
                        patch.object(module, "wait_for_parse", side_effect=RuntimeError("stop after retry decision")):
                    with self.assertRaises((RuntimeError, module.ImportErrorWithMessage)):
                        module.finish_document(api, "document", "version", 60, retry, 60)
                    self.assertEqual(int(expected), queue.call_count)
                    if expected:
                        queue.call_args.args[1]()
                        self.assertEqual(call("POST", "/api/v1/knowledge/documents/document/versions/version/reparse",
                                              {"reviewRevisionId": None, "lockVersion": None}),
                                         api.json.call_args_list[-1])


class PublicationReviewTest(unittest.TestCase):
    path = "/api/v1/workspace-reviews/KNOWLEDGE_VERSION/version"

    def test_manual_review_mode_does_not_submit_or_approve(self):
        api = Mock()
        api.json.return_value = {"status": "NOT_SUBMITTED"}
        with self.assertRaisesRegex(module.ImportErrorWithMessage, "--auto-approve"):
            module.ensure_publication_review(api, "version", auto_approve=False, retry_failed=False)
        api.json.assert_called_once_with("GET", self.path)

    def test_auto_review_uses_formal_submit_and_approve_endpoints(self):
        api = Mock()
        api.json.side_effect = [{"status": "NOT_SUBMITTED"}, {"status": "SUBMITTED"}, {"status": "APPROVED"}]
        module.ensure_publication_review(api, "version", auto_approve=True, retry_failed=False)
        self.assertEqual([call("GET", self.path), call("POST", self.path + "/submit", {}),
                          call("POST", self.path + "/approve", {})], api.json.call_args_list)

    def test_submitted_review_is_not_submitted_again(self):
        api = Mock()
        api.json.side_effect = [{"status": "SUBMITTED"}, {"status": "APPROVED"}]
        module.ensure_publication_review(api, "version", auto_approve=True, retry_failed=False)
        self.assertEqual([call("GET", self.path), call("POST", self.path + "/approve", {})], api.json.call_args_list)

    def test_existing_approval_is_reused_without_auto_approve(self):
        api = Mock()
        api.json.return_value = {"status": "APPROVED"}
        module.ensure_publication_review(api, "version", auto_approve=False, retry_failed=False)
        api.json.assert_called_once_with("GET", self.path)

    def test_rejected_review_requires_an_explicit_retry(self):
        api = Mock()
        api.json.return_value = {"status": "REJECTED"}
        with self.assertRaisesRegex(module.ImportErrorWithMessage, "--retry-failed"):
            module.ensure_publication_review(api, "version", auto_approve=True, retry_failed=False)
        api.json.assert_called_once_with("GET", self.path)

    def test_rejected_review_can_be_retried_through_formal_review(self):
        api = Mock()
        api.json.side_effect = [{"status": "REJECTED"}, {"status": "SUBMITTED"}, {"status": "APPROVED"}]
        module.ensure_publication_review(api, "version", auto_approve=True, retry_failed=True)
        self.assertEqual(call("POST", self.path + "/approve", {}), api.json.call_args_list[-1])

    def test_publication_waits_for_approval_and_keeps_the_current_revision(self):
        for auto_approve in (False, True):
            with self.subTest(auto_approve=auto_approve):
                api = Mock()
                state = {"approval": "NOT_SUBMITTED" if auto_approve else "APPROVED", "published": False}
                def request(method, path, value=None):
                    if method == "GET" and path.endswith("/documents/document"):
                        return {"id": "document", "currentVersionId": "version", "aiStatus": "APPROVED",
                                "currentPublicationId": "publication" if state["published"] else None,
                                "reviewStatus": "PUBLISHED" if state["published"] else "PENDING_REVIEW"}
                    if method == "GET" and path.endswith("/processing"):
                        return {"versionId": "version", "documentStatus": "READY", "parseRunStatus": "SUCCEEDED"}
                    if method == "GET" and path.endswith("/versions/version/review-status"):
                        return {"reviewRevision": {"id": "revision", "lockVersion": 7, "status": "DRAFT"}}
                    if method == "GET" and path == self.path:
                        return {"status": state["approval"]}
                    if method == "POST" and path == self.path + "/submit":
                        self.assertEqual("NOT_SUBMITTED", state["approval"])
                        state["approval"] = "SUBMITTED"
                        return {"status": "SUBMITTED"}
                    if method == "POST" and path == self.path + "/approve":
                        self.assertEqual("SUBMITTED", state["approval"])
                        state["approval"] = "APPROVED"
                        return {"status": "APPROVED"}
                    if method == "GET" and path.endswith("/upload-capabilities"):
                        return {"queue": {"availableSlots": 8, "organizationJobLimit": 8, "totalJobLimit": 16}}
                    if method == "POST" and path.endswith("/publish"):
                        self.assertEqual("APPROVED", state["approval"])
                        self.assertEqual({"reviewRevisionId": "revision", "lockVersion": 7,
                                          "basePublicationId": None, "authorizeAi": True}, value)
                        state["published"] = True
                        return {"status": "QUEUED"}
                    raise AssertionError(f"Unexpected request: {method} {path}")
                api.json.side_effect = request
                result = module.finish_document(api, "document", "version", 60, False, 60,
                                                auto_approve=auto_approve)
                self.assertEqual("PUBLISHED", result["reviewStatus"])

    def test_denied_or_unconfirmed_approval_never_publishes(self):
        for result in (module.ApiHttpError(403, "FORBIDDEN", "无审核权限"), {"status": "SUBMITTED"}):
            with self.subTest(result=result):
                api = Mock()
                api.json.side_effect = [{"status": "SUBMITTED"}, result]
                with self.assertRaises(module.ImportErrorWithMessage):
                    module.ensure_publication_review(api, "version", auto_approve=True, retry_failed=False)
                self.assertFalse(any(c.args[1].endswith("/publish") for c in api.json.call_args_list))

    def test_command_enables_auto_review_by_default_and_allows_opting_out(self):
        for options, expected in (([], True), (["--auto-approve"], True), (["--no-auto-approve"], False)):
            with self.subTest(options=options):
                with patch.object(module.sys, "argv", ["import_knowledge_directory.py", "/srv/kb/import", *options]), \
                        patch.object(module, "import_directory", return_value=0) as importer:
                    self.assertEqual(0, module.main())
                    self.assertEqual(expected, importer.call_args.args[0].auto_approve)


class ReadRetryTest(unittest.TestCase):
    def client(self):
        with patch.object(Path, "touch"):
            return module.ApiClient("http://localhost:8083", Path("unused-cookies"), "curl")

    def test_transient_reads_retry_and_preserve_success(self):
        api = self.client()
        with patch.object(api, "_run", side_effect=[
            module.ApiHttpError(503, "DATABASE_BUSY", "busy"),
            module.ApiHttpError(504, "OPERATION_TIMEOUT", "timeout"),
            {"reviewRevision": {"id": "revision", "lockVersion": 8}},
        ]) as request, patch.object(module, "pause") as pause:
            self.assertEqual(8, api.json("GET", "/review-status")["reviewRevision"]["lockVersion"])
            self.assertEqual(3, request.call_count)
            self.assertEqual([call(api, 2), call(api, 4)], pause.call_args_list)

    def test_retries_are_bounded_and_writes_are_not_repeated(self):
        for method, status, expected in (("GET", 503, 4), ("GET", 504, 4),
                                         ("POST", 504, 1), ("POST", 503, 1), ("GET", 409, 1)):
            with self.subTest(method=method, status=status):
                api = self.client()
                errors = [module.ApiHttpError(status, None, "failure") for _ in range(4)]
                with patch.object(api, "_run", side_effect=errors) as request, patch.object(module, "pause"):
                    with self.assertRaises(module.ApiHttpError) as caught:
                        api.json(method, "/review-status")
                    self.assertEqual(expected, request.call_count)
                    self.assertIn(method + " /review-status", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
