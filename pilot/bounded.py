"""Bound pipe capture and wall time for the Linux pilot."""
import os
import selectors
import subprocess
import sys
import time


class BudgetExceeded(RuntimeError):
    pass


def capture(command, *, limit, timeout, namespace_init=False, **options):
    deadline = time.monotonic() + timeout
    buffers = [bytearray(), bytearray()]
    used = 0
    proc = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, **options)
    try:
        with selectors.DefaultSelector() as poll:
            for index, stream in enumerate((proc.stdout, proc.stderr)):
                poll.register(stream, selectors.EVENT_READ, index)
            while poll.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise BudgetExceeded("Wall time exceeded")
                for key, _ in poll.select(remaining):
                    chunk = os.read(key.fd, min(8192, limit - used + 1))
                    if not chunk:
                        poll.unregister(key.fd)
                    elif used + len(chunk) > limit:
                        raise BudgetExceeded("Output budget exceeded")
                    else:
                        buffers[key.data].extend(chunk)
                        used += len(chunk)
        proc.wait(timeout=max(0, deadline - time.monotonic()))
        return subprocess.CompletedProcess(command, proc.returncode, *map(bytes, buffers))
    except BaseException:
        if namespace_init and os.getpid() == 1:
            # The kernel kills every remaining process in this PID namespace,
            # including descendants that changed process group or session.
            os.write(2, b"Pilot checker stopped by resource supervisor\n")
            os._exit(125)
        proc.kill()
        proc.wait()
        raise
    finally:
        proc.stdout.close()
        proc.stderr.close()


def run_sandbox(command, pass_fds=()):
    # The trusted launcher passes bwrap with --die-with-parent and a new PID
    # namespace. Killing bwrap tears down its monitored namespace process.
    return capture(command, limit=16384, timeout=240, env={}, pass_fds=pass_fds)


if __name__ == "__main__":
    result = run_sandbox(sys.argv[1:])
    if result.returncode:
        sys.stderr.buffer.write(result.stderr[:2000])
        sys.exit(1)
    sys.stdout.buffer.write(result.stdout)
