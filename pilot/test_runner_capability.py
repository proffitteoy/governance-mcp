"""Synthetic cgroup policy checks. Ordinary directories never qualify via the CLI."""
from pathlib import Path
import signal
import tempfile
import unittest
from unittest.mock import patch
import importlib.util

spec = importlib.util.spec_from_file_location("probe", Path(__file__).with_name("runner-capability.py"))
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class CapabilityTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.parent = Path(tmp.name)
        self.leaf = self.parent / "task"
        self.leaf.mkdir()
        for key in ("cgroup.controllers", "cgroup.subtree_control"):
            (self.parent / key).write_text("cpu memory pids")
        for key, value in {"cgroup.type":"domain","cgroup.procs":"31\n32\n",
                           "cgroup.events":"populated 1","cgroup.kill":"",**dict.fromkeys(probe.LIMITS,"")}.items():
            (self.leaf / key).write_text(value)

    def test_simulated_success(self):
        def wait(timeout):
            self.assertEqual((self.leaf / "cgroup.kill").read_bytes(), b"1")
            (self.leaf / "cgroup.procs").write_text("")
            (self.leaf / "cgroup.events").write_text("populated 0")
            return -signal.SIGKILL
        probe.configure(self.parent,self.leaf)
        probe.finish(self.leaf,31,32,wait)

    def test_missing_delegation(self):
        (self.parent / "cgroup.subtree_control").write_text("cpu memory")
        with self.assertRaisesRegex(ValueError,"Missing controllers"):
            probe.configure(self.parent,self.leaf)

    def test_readback_mismatch(self):
        read = Path.read_text
        with patch.object(Path,"read_text",lambda path: "max" if path.name=="memory.max" else read(path)):
            with self.assertRaisesRegex(ValueError,"readback"):
                probe.configure(self.parent,self.leaf)

    def test_missing_descendant(self):
        (self.leaf / "cgroup.procs").write_text("31")
        with self.assertRaisesRegex(ValueError,"membership"):
            probe.finish(self.leaf,31,32,None)

    def test_missing_kill(self):
        (self.leaf / "cgroup.kill").unlink()
        with self.assertRaises(OSError):
            probe.finish(self.leaf,31,32,None)

    def test_still_populated(self):
        with patch.object(probe.time,"monotonic",side_effect=[0,4]):
            with self.assertRaisesRegex(ValueError,"populated"):
                probe.finish(self.leaf,31,32,lambda timeout: -signal.SIGKILL)

    def test_fixture_cannot_qualify(self):
        with self.assertRaisesRegex(ValueError,"real cgroup"):
            probe.probe(self.parent)


if __name__ == "__main__":
    unittest.main()
