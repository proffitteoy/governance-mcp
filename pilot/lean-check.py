"""Trusted supervisor inside a disposable Vercel VM; accepts no caller command."""
import ctypes
import json
import os
from pathlib import Path
import resource
import selectors
import signal
import subprocess
import time


def confined_user():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
    resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
    resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))
    resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))
    # PR_SET_NO_NEW_PRIVS also prevents passwordless sudo or setuid binaries.
    if ctypes.CDLL(None, use_errno=True).prctl(38, 1, 0, 0, 0) != 0:
        raise OSError("Cannot prohibit privilege escalation")
    os.setgroups([])
    os.setgid(65534)
    os.setuid(65534)


def check(lean=Path("/opt/lean/bin/lean"), work=Path("/vercel/sandbox")):
    if os.geteuid() != 0:
        raise RuntimeError("The trusted supervisor must start as root")
    work.chmod(0o755)
    source = work / "Main.lean"
    os.chown(source, 0, 0)
    source.chmod(0o644)
    command = [str(lean), "--memory=768", "--threads=1", "--timeout=2000000", str(source)]
    task = subprocess.Popen(command, cwd=work, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, start_new_session=True, preexec_fn=confined_user,
                            env={"PATH": "/usr/bin:/bin", "HOME": "/tmp", "TMPDIR": "/tmp"})
    streams = {task.stdout: bytearray(), task.stderr: bytearray()}
    reason = None
    try:
        deadline = time.monotonic() + 25
        with selectors.DefaultSelector() as poll:
            for stream in streams:
                poll.register(stream, selectors.EVENT_READ)
            while poll.get_map():
                if time.monotonic() >= deadline:
                    reason = "timeout"
                    break
                for event, _ in poll.select(min(0.1, max(0, deadline - time.monotonic()))):
                    data = os.read(event.fileobj.fileno(), 4096)
                    if not data:
                        poll.unregister(event.fileobj)
                        continue
                    remaining = 16384 - sum(len(value) for value in streams.values())
                    streams[event.fileobj].extend(data[:remaining])
                    if len(data) > remaining:
                        reason = "output_limit"
                        break
                if reason:
                    break
    finally:
        if reason is None:
            try:
                task.wait(timeout=max(0.1, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                reason = "timeout"
        # Kill any descendant still holding an output pipe, including after Lean exits.
        try:
            os.killpg(task.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        task.wait(timeout=3)
        for stream in streams:
            stream.close()
    if reason is None and task.returncode < 0:
        reason = "resource_limit"
    return {"exitCode": task.returncode, "reason": reason,
            "stdout": streams[task.stdout].decode("utf-8", errors="replace"),
            "stderr": streams[task.stderr].decode("utf-8", errors="replace")}


if __name__ == "__main__":
    print(json.dumps(check()))
