"""Probe a pre-delegated cgroup v2 directory using only a harmless two-process task."""
import argparse
import json
import os
from pathlib import Path
import selectors
import signal
import subprocess
import sys
import tempfile
import time

LIMITS = {"cpu.max": "50000 100000", "memory.max": "67108864", "pids.max": "8"}
CONTROLLERS = {"cpu", "memory", "pids"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def configure(parent, group, limits=LIMITS):
    for name in ("cgroup.controllers", "cgroup.subtree_control"):
        require(CONTROLLERS <= set((parent / name).read_text().split()), "Missing controllers: " + name)
    require((group / "cgroup.type").read_text().strip() == "domain", "Expected a domain cgroup")
    for name, value in limits.items():
        # r+ also refuses to create a missing interface on a synthetic tree.
        with (group / name).open("r+") as stream:
            stream.write(value)
        require((group / name).read_text().split() == value.split(), "Limit readback failed: " + name)


def members(group):
    return {int(pid) for pid in (group / "cgroup.procs").read_text().split()}


def verify_placement(group, leader, child):
    require(leader > 0 and child > 0 and leader != child and members(group) == {leader, child},
            "Task and descendant membership mismatch")


def kill_group(group):
    fd = os.open(group / "cgroup.kill", os.O_WRONLY)
    try:
        require(os.write(fd, b"1") == 1, "Group kill write failed")
    finally:
        os.close(fd)


def verify_empty(group):
    events = dict(line.split() for line in (group / "cgroup.events").read_text().splitlines())
    return events.get("populated") == "0" and not members(group)


# This trusted stub joins the new leaf before forking its only descendant.
STUB = """
import os, signal, sys
with open(sys.argv[1], 'w') as stream:
    stream.write('0')
child = os.fork()
signal.alarm(10)
if child:
    print(child, flush=True)
signal.pause()
"""


def finish(group, leader, child, wait):
    verify_placement(group, leader, child)
    kill_group(group)
    require(wait(timeout=3) == -signal.SIGKILL, "Group kill did not terminate leader")
    deadline = time.monotonic() + 3
    while not verify_empty(group):
        require(time.monotonic() < deadline, "Group remained populated")
        time.sleep(.02)


def exercise(group):
    with subprocess.Popen([sys.executable, "-I", "-c", STUB, str(group / "cgroup.procs")],
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          env={}, start_new_session=True) as task:
        try:
            with selectors.DefaultSelector() as poll:
                poll.register(task.stdout, selectors.EVENT_READ)
                require(poll.select(3), "Placement handshake timed out")
                child = int(os.read(task.stdout.fileno(), 64))
            finish(group, task.pid, child, task.wait)
        finally:
            # Recovery only for our own sleeping stub, including attach failures.
            if task.returncode is None:
                try:
                    os.killpg(task.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass


def probe(parent):
    parent = parent.resolve(strict=True)
    kind = subprocess.check_output(["/usr/bin/stat", "-f", "-c", "%T", str(parent)],
                                   env={}, text=True, timeout=3).strip()
    require(kind == "cgroup2fs", "Expected a real cgroup v2 filesystem")
    group = Path(tempfile.mkdtemp(prefix="governance-probe-", dir=parent))
    try:
        configure(parent, group)
        exercise(group)
    finally:
        group.rmdir()  # Failure to remove the unique probe leaf rejects the result.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("parent", type=Path, help="Existing delegated parent; controllers already enabled")
    args = parser.parse_args()
    try:
        probe(args.parent)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(json.dumps({"qualified": False, "reason": str(exc)}))
        return 1
    print(json.dumps({"qualified": True, "scope": "cgroup capability only", "limits": LIMITS}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
