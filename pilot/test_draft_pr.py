import argparse
import importlib.util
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
        self.send = Mock(return_value={"status": "caller_reported_pass"})

    def exercise(self, changed=False):
        targets = [self.target, dict(self.target, baseRevision="4"*40) if changed else self.target]
        with patch.object(caller, "target", side_effect=targets), patch.object(caller, "generate", return_value=self.receipt):
            return caller.execute(self.args, Mock(side_effect=[{}, self.run, {}]), self.send)

    def test_submit(self):
        self.exercise()
        self.send.assert_called_once_with(self.receipt)
        self.assertEqual(self.receipt["evidence"]["ci"]["runId"], 3)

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


if __name__ == "__main__":
    unittest.main()
