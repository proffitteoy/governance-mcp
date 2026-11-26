import argparse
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
        self.args = argparse.Namespace(pr=1, checkout=".", checker="1"*40, run_id=3)
        self.target = dict(revision="2"*40, baseRevision="3"*40, pullRequest=1)
        self.receipt = dict(operation=caller.spec["OPERATION"], commitment=caller.spec["COMMITMENT"],
                            target=self.target, evidence=dict(operation=caller.spec["OPERATION"],
                            target=self.target, positive="passed", negative="rejected"))
        self.run = dict(id=3, repository=dict(full_name=caller.REPO), event="pull_request",
                        head_sha=self.target["revision"], status="completed", conclusion="success",
                        pull_requests=[dict(number=1, head=dict(sha=self.target["revision"]),
                                            base=dict(sha=self.target["baseRevision"]))])
        self.send = Mock(return_value={**self.receipt, "status": "caller_reported_pass"})

    def exercise(self, changed=False):
        targets = [self.target, dict(self.target, baseRevision="4"*40) if changed else self.target, self.target]
        with patch.object(caller, "target", side_effect=targets), patch.object(caller, "generate", return_value=self.receipt):
            return caller.execute(self.args, Mock(side_effect=[{}, self.run, {}, {}]), self.send)

    def test_submit(self):
        self.exercise()
        self.send.assert_called_once_with(self.receipt)
        self.assertEqual(self.receipt["evidence"]["ci"]["runId"], 3)

    def test_changed_while_submitting(self):
        with patch.object(caller, "target", side_effect=[self.target, self.target, {}]), patch.object(caller, "generate", return_value=self.receipt):
            with self.assertRaisesRegex(ValueError, "during submission"):
                caller.execute(self.args, Mock(side_effect=[{}, self.run, {}, {}]), self.send)

    def test_mismatched_service_target(self):
        self.send.return_value["target"] = {}
        with self.assertRaisesRegex(ValueError, "Service"):
            self.exercise()

    def test_moved_base(self):
        with self.assertRaisesRegex(ValueError, "changed"):
            self.exercise(True)
        self.send.assert_not_called()

    def test_green_without_behavior(self):
        del self.receipt["evidence"]
        with self.assertRaisesRegex(ValueError, "behavior"):
            self.exercise()
        self.send.assert_not_called()

    def test_wrong_run(self):
        self.run["pull_requests"][0]["number"] = 2
        with self.assertRaisesRegex(ValueError, "CI run"):
            self.exercise()
        self.send.assert_not_called()

    def test_old_checker_receipt(self):
        self.receipt["evidence"]["target"] = dict(self.target, check="5"*40)
        with self.assertRaisesRegex(ValueError, "stale"):
            self.exercise()
        self.send.assert_not_called()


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

    def test_checker_environment(self):
        with patch.dict(os.environ, {"GOVERNANCE_KEY":"service-test","GH_TOKEN":"github-test",
                                     "VERCEL_OIDC_TOKEN":"identity-test"}), patch.object(caller.subprocess, "run") as run:
            run.return_value = Mock(returncode=0, stdout=b"{}")
            caller.generate(".", {})
            self.assertEqual(set(run.call_args.kwargs["env"]), {"HOME","PATH","GIT_CONFIG_NOSYSTEM"})

    def test_arbitrary_endpoint_is_private_error(self):
        with patch("sys.argv", ["pilot","231",".","--checker","x","--submit","https://invalid.example/private-marker"]), contextlib.redirect_stderr(io.StringIO()) as err, patch.object(caller, "exchange") as send:
            with self.assertRaises(SystemExit):
                caller.main()
            send.assert_not_called()
            self.assertNotIn("private-marker", err.getvalue())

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
