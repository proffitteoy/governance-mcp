"""Synthetic lifecycle tests; never execute a candidate."""
import hashlib
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

module = runpy.run_path(str(Path(__file__).with_name("fixed-task-group.py")))
run_task = module["run_task"]
g = run_task.__globals__


class FixedTaskTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.parent = Path(tmp.name)
        self.data = b"synthetic fixture"
        self.group = None
        self.order = []
        def configure(parent, group, limits):
            self.assertEqual(parent,self.parent)
            self.assertEqual(limits,g["LIMITS"])
            self.group = group
            (group/"cgroup.procs").touch()
            (group/"memory.events").write_text("oom 0\noom_kill 0")
            (group/"pids.events").write_text("max 0")
            self.order.append("limits")
        def kill(group):
            self.order.append("kill")
            if self.order.count("kill") == 2:
                for f in group.iterdir():
                    f.unlink()
        self.ops = {"configure":Mock(side_effect=configure),"kill_group":Mock(side_effect=kill),
                    "verify_empty":Mock(return_value=True),"members":Mock(return_value={os.getpid()})}
        def capture(command, preexec_fn, env, **options):
            self.assertEqual(set(env),{'PATH','GOVERNANCE_NODE'})
            self.assertEqual(Path(command[1]).name,'fixed-task-sandbox.sh')
            preexec_fn()
            self.order.append("exec")
            self.assertEqual((self.group/"cgroup.procs").read_text(),"0")
            return subprocess.CompletedProcess(command,0,self.data,b"")
        self.launch = Mock(side_effect=capture)
        for p in (patch.dict(g, cg=self.ops,capture=self.launch,RECEIPT=hashlib.sha256(self.data).hexdigest()),
                  patch.object(os,"geteuid",return_value=1001),
                  patch.object(subprocess,"check_output",return_value=b"cgroup2fs")):
            p.start()
            self.addCleanup(p.stop)

    def test_order_and_cleanup(self):
        self.assertEqual(run_task(self.parent,["fixture"]),self.data)
        self.assertEqual(self.order,["limits","kill","exec","kill"])
        self.assertFalse(self.group.exists())

    def test_mismatch_before_exec(self):
        self.ops["members"].return_value = set()
        with self.assertRaisesRegex(RuntimeError,"membership"):
            run_task(self.parent,["fixture"])
        self.assertNotIn("exec",self.order)
        self.assertFalse(self.group.exists())

    def test_residual_descendant_voids_receipt(self):
        self.ops["verify_empty"].side_effect = [True,False,True]
        with self.assertRaisesRegex(ValueError,"descendants"):
            run_task(self.parent,["fixture"])
        self.assertFalse(self.group.exists())

    def test_plain_directory_cannot_launch(self):
        with patch.object(subprocess,"check_output",return_value=b"tmpfs"):
            with self.assertRaisesRegex(ValueError,"cgroup v2"):
                run_task(self.parent,["fixture"])
        self.launch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
