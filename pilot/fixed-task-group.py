"""Trusted, single-threaded host supervisor for the fixed #231 launcher."""
import argparse
import hashlib
import json
import shutil
import os
from pathlib import Path
import runpy
import signal
import subprocess
import sys
import tempfile
import time

cg = runpy.run_path(str(Path(__file__).with_name("runner-capability.py")))
capture = runpy.run_path(str(Path(__file__).with_name("bounded.py")))["capture"]
LIMITS = {"cpu.max":"100000 100000", "memory.max":"1073741824", "pids.max":"64"}
RECEIPT = json.loads(Path(__file__).parent.parent.joinpath("policy.json").read_text())["receiptSha256"]


def join(group):
    # Child-side pre-exec hook: no launcher or candidate code has run yet.
    with (group / "cgroup.procs").open("w") as stream:
        stream.write("0")
    if cg["members"](group) != {os.getpid()}:
        raise RuntimeError("Exclusive cgroup membership was not confirmed")


def run_task(parent, sandbox_args):
    if os.geteuid() == 0:
        raise ValueError("A non-root delegated execution identity is required")
    parent = parent.resolve(strict=True)
    kind = subprocess.check_output(["/usr/bin/stat","-f","-c","%T",str(parent)], env={}, timeout=3)
    if kind.strip() != b"cgroup2fs":
        raise ValueError("Task requires a delegated cgroup v2 filesystem")
    group = Path(tempfile.mkdtemp(prefix="fixed-231-", dir=parent))
    try:
        cg["configure"](parent, group, LIMITS)
        cg["kill_group"](group)  # Prove kill is available on our new, empty leaf.
        if not cg["verify_empty"](group):
            raise ValueError("Task group must start empty")
        try:
            node = shutil.which("node")
            if not node:
                raise ValueError("Missing reviewed Node runtime")
            command = ["/bin/sh", str(Path(__file__).with_name("fixed-task-sandbox.sh")), *sandbox_args]
            result = capture(command, preexec_fn=lambda: join(group),
                             env={"PATH": os.defpath, "GOVERNANCE_NODE": os.path.realpath(node)},
                             limit=16384, timeout=500)
            if result.returncode:
                raise ValueError("Fixed executor failed")
            if not cg["verify_empty"](group):
                raise ValueError("Executor left descendants behind")
            for name, keys in [("memory.events", ("oom","oom_kill")), ("pids.events", ("max",))]:
                events = dict(line.split() for line in (group/name).read_text().splitlines())
                if any(int(events[key]) for key in keys):
                    raise ValueError("Task encountered a resource limit")
            if hashlib.sha256(result.stdout).hexdigest() != RECEIPT:
                raise ValueError("Unexpected fixed pilot receipt")
        finally:
            cg["kill_group"](group)
            deadline = time.monotonic() + 3
            while not cg["verify_empty"](group):
                if time.monotonic() >= deadline:
                    raise ValueError("Task group did not drain")
                time.sleep(.02)
    finally:
        group.rmdir()
    return result.stdout


if __name__ == "__main__":
    def stop(signum, frame):
        raise InterruptedError("Task supervisor interrupted")
    signal.signal(signal.SIGTERM, stop)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("parent", type=Path)
    parser.add_argument("--seccomp-x86_64", action="store_true")
    parser.add_argument("checkout", type=Path)
    parser.add_argument("pr_json", type=Path)
    args = parser.parse_args()
    sandbox_args = ["--seccomp-x86_64"] if args.seccomp_x86_64 else []
    sandbox_args.extend([str(args.checkout.resolve()), str(args.pr_json.resolve())])
    try:
        sys.stdout.buffer.write(run_task(args.parent, sandbox_args))
    except (OSError, RuntimeError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        sys.exit(f"Fixed task unverified: {exc}")
