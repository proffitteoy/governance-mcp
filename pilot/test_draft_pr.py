import argparse
import hashlib
import tempfile
import subprocess
import copy
import importlib.util
import contextlib
import io
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread
from urllib.error import HTTPError
from pathlib import Path
import unittest
from unittest.mock import patch, Mock

spec = importlib.util.spec_from_file_location("caller", Path(__file__).with_name("draft-pr.py"))
caller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(caller)


class CallerTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.args = argparse.Namespace(pr=1, receipt=Path(directory.name)/"receipt.json", run_id=None)
        self.pr = dict(number=1, head=dict(repo=dict(full_name=caller.REPO), sha="1"*40),
                       base=dict(repo=dict(full_name=caller.REPO), sha="2"*40))
        self.latest = self.pr
        self.after = self.pr
        self.check = caller.CHECKER
        self.reads = 0
        self.target = caller.target(self.pr, 1, self.get)
        self.ev = dict(target=self.target,operation=caller.OPERATION,positive="passed",negative="rejected")
        self.receipt = dict(target=self.target,operation=caller.OPERATION,commitment=caller.COMMITMENT,evidence=self.ev)
        self.send = Mock(return_value={**self.receipt,"status":"caller_reported_pass"})

    def get(self, path):
        if path == "pulls/1":
            self.reads += 1
            return [self.pr,self.latest,self.after][self.reads-1]
        if path == "actions/runs/3":
            return dict(id=3, repository=dict(full_name=caller.REPO), event="pull_request",
                        head_sha="1"*40, status="completed", conclusion="success",
                        pull_requests=[self.pr])
        filename, revision = path.removeprefix("contents/").split("?ref=")
        return dict(path=filename,type="file",sha=self.check if filename==caller.CHECK else revision)

    def write(self):
        raw = caller.json.dumps(self.receipt).encode()
        self.args.receipt.write_bytes(raw)
        self.args.receipt_sha256 = hashlib.sha256(raw).hexdigest()

    def test_submit_cli_without_executor(self):
        self.write()
        argv = ["pilot","1",str(self.args.receipt),"--receipt-sha256",self.args.receipt_sha256,
                "--run-id","3","--submit"]
        with patch("sys.argv", argv), patch.dict(os.environ,{"GOVERNANCE_KEY":"synthetic"}), patch.object(caller,"github",self.get), patch.object(caller,"governance",self.send), patch.object(subprocess,"Popen",side_effect=AssertionError("executed child")), contextlib.redirect_stdout(io.StringIO()):
            caller.main()
        self.send.assert_called_once()
        self.assertEqual(self.send.call_args.args[0]["evidence"]["ci"]["runId"],3)

    def test_reject_before_send(self):
        for change in ("head","base","checker","blob","missing","ci","digest"):
            with self.subTest(change=change):
                self.latest = copy.deepcopy(self.pr)
                self.reads = 0
                self.check = caller.CHECKER
                candidate = copy.deepcopy(self.receipt)
                if change in ("head","base"):
                    self.latest[change]["sha"] = "9"*40
                elif change=="checker":
                    self.check = "3"*40
                elif change=="blob":
                    candidate["evidence"]["target"]["storage"] = "4"*40
                elif change=="missing":
                    del candidate["evidence"]["positive"]
                    self.args.run_id = 3
                elif change=="ci":
                    candidate["evidence"]["ci"] = dict(runId=3,headSha="1"*40,conclusion="failure")
                raw = caller.json.dumps(candidate).encode()
                self.args.receipt.write_bytes(raw)
                self.args.receipt_sha256 = hashlib.sha256(raw).hexdigest() if change!="digest" else "0"*64
                with self.assertRaises(ValueError):
                    caller.execute(self.args,self.get,self.send)
                self.send.assert_not_called()

    def test_moved_after_submission(self):
        self.write()
        self.after = copy.deepcopy(self.pr)
        self.after["head"]["sha"] = "9"*40
        with self.assertRaisesRegex(ValueError,"during submission"):
            caller.execute(self.args,self.get,self.send)

    def test_wrong_reply(self):
        self.write()
        self.send.return_value["target"] = {}
        with self.assertRaisesRegex(ValueError,"Service"):
            caller.execute(self.args,self.get,self.send)


class TransportTest(unittest.TestCase):
    def test_separate_credentials(self):
        with patch.dict(os.environ, {"GOVERNANCE_KEY":"service-test", "GH_TOKEN":"github-test",
                                     "VERCEL_OIDC_TOKEN":"identity-test"}), patch.object(caller, "exchange") as send:
            caller.github("pulls/231")
            url, headers = send.call_args.args
            self.assertTrue(url.startswith(caller.GITHUB))
            self.assertEqual(headers, {"Accept":"application/json","Authorization":"Bearer github-test"})
            caller.governance({})
            url, headers, body = send.call_args.args
            self.assertEqual(url, caller.PREVIEW)
            self.assertEqual(headers["Authorization"], "Bearer service-test")
            self.assertEqual(headers["x-vercel-trusted-oidc-idp-token"], "identity-test")

    def test_http_submission_with_synthetic_identity(self):
        captured = []
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                captured.append((self.path, self.headers.get("Authorization"),
                                 caller.json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"status":"caller_reported_pass"}')
            def log_message(self, *args):
                pass
        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = Thread(target=server.handle_request)
            thread.start()
            try:
                with patch.object(caller, "PREVIEW", f"http://127.0.0.1:{server.server_port}/api/workflow"), patch.dict(os.environ, {"GOVERNANCE_KEY":"synthetic"}, clear=True):
                    self.assertEqual(caller.governance({"sample":1})["status"], "caller_reported_pass")
            finally:
                thread.join(5)
        self.assertEqual(captured, [("/api/workflow","Bearer synthetic",{"sample":1})])

    def test_redirect_stops_at_first_request(self):
        seen = []
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                seen.append(self.path)
                self.send_response(307)
                self.send_header("Location", "/second")
                self.end_headers()
            def log_message(self, *args):
                pass
        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                with self.assertRaises(HTTPError):
                    caller.exchange(f"http://127.0.0.1:{server.server_port}/first",
                                    {"Authorization":"Bearer synthetic"}, {})
                self.assertEqual(seen, ["/first"])
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
