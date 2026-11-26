"""Small synthetic output and PID namespace regression tests (Linux)."""
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import time
import unittest

HELPER = Path(__file__).with_name("bounded.py").resolve()
capture = runpy.run_path(str(HELPER))["capture"]
BudgetExceeded = capture.__globals__["BudgetExceeded"]


class OutputTest(unittest.TestCase):
    def test_combined_limit(self):
        script = "import os;os.write(1,b'a'*12);os.write(2,b'b'*4)"
        result = capture([sys.executable, "-c", script], limit=16, timeout=3)
        self.assertEqual((result.stdout, result.stderr), (b"a"*12, b"b"*4))
        with self.assertRaises(BudgetExceeded):
            capture([sys.executable, "-c", script], limit=15, timeout=3)

    def test_deadline_after_streams_close(self):
        script = "import os,time;os.close(1);os.close(2);time.sleep(2)"
        with self.assertRaises(subprocess.TimeoutExpired):
            capture([sys.executable, "-c", script], limit=16, timeout=.25)

    def test_namespace_tree_teardown(self):
        # One short-lived detached descendant signals readiness, then would
        # write a second marker if it survived teardown. No candidate input.
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            delayed = "import pathlib,time;pathlib.Path('/markers/ready').touch();time.sleep(1);pathlib.Path('/markers/survived').touch()"
            producer = ("import os,subprocess,time,pathlib; "
                        + "subprocess.Popen(['/usr/bin/python3','-c'," + repr(delayed) + "],start_new_session=True); "
                        + "\nwhile not pathlib.Path('/markers/ready').exists(): time.sleep(.01)"
                        + "\nos.write(2,b'z'*33);time.sleep(2)")
            inner = ("import runpy;runpy.run_path('/helper.py')['capture']("
                     + repr(['/usr/bin/python3','-c',producer])
                     + ",limit=32,timeout=3,namespace_init=True)")
            cmd = ["/usr/bin/bwrap","--unshare-user","--unshare-pid","--unshare-ipc","--as-pid-1",
                   "--die-with-parent","--clearenv","--cap-drop","ALL","--ro-bind","/usr","/usr",
                   "--symlink","usr/lib","/lib","--symlink","usr/lib64","/lib64",
                   "--proc","/proc","--dev","/dev","--bind",directory,"/markers",
                   "--ro-bind",str(HELPER),"/helper.py","--","/usr/bin/python3","-I","-c"]
            for external in (False, True):
                with self.subTest(external=external):
                    (root/"ready").unlink(missing_ok=True)
                    if external:
                        with self.assertRaises(BudgetExceeded):
                            capture(cmd+[producer],limit=32,timeout=4,env={})
                    else:
                        result = capture(cmd+[inner],limit=1024,timeout=4,env={})
                        self.assertEqual(result.returncode,125,result.stderr)
                    self.assertTrue((root/"ready").exists())
                    time.sleep(1.1)
                    self.assertFalse((root/"survived").exists())


if __name__ == "__main__":
    unittest.main()
