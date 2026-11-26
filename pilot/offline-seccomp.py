"""Linux x86-64 offline backend for isolated-draft.sh; default-deny native syscall filter."""
import ctypes as C
import errno
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile

ALLOW = 0x7fff0000
ERRNO = 0x00050000
# Filesystem accesses are scoped by Bubblewrap mounts. IPC is restricted to
# pipes, private shared memory and descendants of the isolated PID namespace.
PERMITTED = """
read write readv writev pread64 pwrite64 preadv pwritev close close_range
open openat access faccessat faccessat2 stat lstat fstat newfstatat statx
lseek getdents64 readlink readlinkat getcwd chdir fchdir mkdir mkdirat
rmdir unlink unlinkat rename renameat renameat2 link linkat symlink symlinkat
chmod fchmod fchmodat umask utimensat ftruncate truncate fsync fdatasync
flock fcntl dup dup2 dup3 pipe pipe2 poll ppoll select pselect6
epoll_create1 epoll_ctl epoll_wait epoll_pwait eventfd2
mmap mremap munmap mprotect madvise brk msync mincore membarrier
futex set_tid_address set_robust_list rseq sched_yield sched_getaffinity sched_getparam sched_getscheduler
getpid getppid gettid getuid geteuid getgid getegid getgroups
getpgrp getpgid getsid setpgid setsid uname sysinfo getrlimit prlimit64 getrusage
arch_prctl prctl getrandom clock_gettime clock_getres gettimeofday time
nanosleep clock_nanosleep timerfd_create timerfd_settime timerfd_gettime
rt_sigaction rt_sigprocmask rt_sigreturn rt_sigsuspend rt_sigtimedwait
sigaltstack kill tgkill getitimer setitimer alarm restart_syscall
execve fork vfork wait4 waitid exit exit_group statfs fstatfs
copy_file_range sendfile splice getcpu times getpriority
inotify_init1 inotify_add_watch inotify_rm_watch
""".split()


class Comparison(C.Structure):
    _fields_ = [("arg", C.c_uint), ("op", C.c_uint), ("mask", C.c_uint64), ("value", C.c_uint64)]


def export_filter(stream):
    if sys.platform != "linux" or platform.machine() != "x86_64" or C.sizeof(C.c_void_p) != 8:
        raise RuntimeError("Requires native Linux x86-64 LP64")
    lib = C.CDLL("/lib/x86_64-linux-gnu/libseccomp.so.2")
    def bind(name, result, *args):
        fn = getattr(lib, "seccomp_" + name)
        fn.restype, fn.argtypes = result, args
        return fn
    ptr, u32, integer = C.c_void_p, C.c_uint32, C.c_int
    arch = bind("arch_native", u32)
    if arch() != 0xc000003e:
        raise RuntimeError("Unexpected native audit architecture")
    ctx = bind("init", ptr, u32)(ERRNO | errno.EPERM)
    if not ctx:
        raise RuntimeError("Cannot initialize filter")
    resolve = bind("syscall_resolve_name", integer, C.c_char_p)
    add = bind("rule_add_array", integer, ptr, u32, integer, C.c_uint, C.POINTER(Comparison))
    release = bind("release", None, ptr)
    def rule(name, action=ALLOW, cmp=None):
        nr = resolve(name.encode("ascii"))
        if nr < 0 or add(ctx, action, nr, int(cmp is not None), C.pointer(cmp) if cmp else None):
            raise RuntimeError("Cannot configure " + name)
    try:
        for name in PERMITTED:
            rule(name)
        # Reject non-native ABIs (libseccomp default bad-arch action is KILL).
        # clone3 uses an indirect flags struct; request libc's legacy fallback.
        # Only query a descriptor's socket identity. This returns ENOTSOCK
        # for pipe stdio, as libuv expects; no socket creation or transfer.
        rule("getsockname")
        rule("getsockopt")
        for request in (0x5401, 0x541b, 0x5421):  # TCGETS, FIONREAD, FIONBIO
            rule("ioctl", cmp=Comparison(1, 4, request, 0))
        rule("clone3", ERRNO | errno.ENOSYS)
        rule("clone", cmp=Comparison(0, 7, 0x7e020080, 0))  # MASKED_EQ, no CLONE_NEW*
        if bind("export_bpf", integer, ptr, integer)(ctx, stream.fileno()):
            raise RuntimeError("Cannot export filter")
        stream.seek(0)
    finally:
        release(ctx)


PROBE = """
import errno, os, socket, stat, subprocess, sys
from pathlib import Path
def sockets():
    for maker in (lambda: socket.socket(socket.AF_INET), lambda: socket.socket(socket.AF_INET6),
                  lambda: socket.socket(socket.AF_UNIX), socket.socketpair):
        try:
            maker()
        except OSError as exc:
            if exc.errno == errno.EPERM:
                continue
        raise SystemExit("socket boundary failed")
sockets()
try:
    os.getresgid()
except PermissionError:
    pass
else:
    raise SystemExit("filter-specific control failed")
if sys.argv[1] != "child":
    for name in os.listdir("/proc/self/fd"):
        fd = int(name)
        try:
            mode = os.fstat(fd).st_mode
        except OSError:
            continue
        if fd > 2 or stat.S_ISSOCK(mode):
            raise SystemExit("unexpected inherited descriptor")
    if os.readlink("/proc/self/fd/0") != "/dev/null" or not all(stat.S_ISFIFO(os.fstat(n).st_mode) for n in (1,2)):
        raise SystemExit("unexpected standard streams")
    if Path(sys.argv[1]).exists() or Path("/workspace").exists():
        raise SystemExit("host path visible")
    unexpected = set(os.environ) - {"HOME","PATH","PWD","GIT_CONFIG_NOSYSTEM","LC_CTYPE","GOVERNANCE_OFFLINE_BACKEND"}
    if os.environ.get("PWD") != os.getcwd():
        raise SystemExit("unexpected working directory")
    if unexpected:
        raise SystemExit("unexpected environment names: " + ",".join(sorted(unexpected)))
    for pair in sys.argv[3:]:
        name, host = pair.split("=", 1)
        if os.readlink("/proc/self/ns/" + name) == host:
            raise SystemExit("namespace not isolated: " + name)
    status = Path("/proc/self/status").read_text()
    if "NoNewPrivs:\\t1" not in status or "Seccomp:\\t2" not in status:
        raise SystemExit("filter not active")
    subprocess.run([sys.executable,"-I","-c",sys.argv[2],"child"],check=True)
"""


def main():
    # Called with the common mount arguments and payload chosen by the trusted
    # shell launcher. Never pass received PR content as launcher arguments.
    with tempfile.NamedTemporaryFile(prefix="governance-host-marker-") as marker, tempfile.TemporaryFile() as bpf:
        export_filter(bpf)
        os.getresgid()  # harmless host control, deliberately excluded by this filter
        args = ["/usr/bin/bwrap", "--unshare-user", "--unshare-pid", "--unshare-ipc",
                "--disable-userns", "--seccomp", str(bpf.fileno()), *sys.argv[1:]]
        split = args.index("--")
        namespaces = [name + "=" + os.readlink("/proc/self/ns/" + name) for name in ("user","pid","mnt","ipc")]
        for command in ([*args[:split+1], "/usr/bin/python3", "-I", "-c", PROBE, marker.name, PROBE, *namespaces], args):
            bpf.seek(0)
            result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, env={}, close_fds=True,
                                    pass_fds=(bpf.fileno(),), timeout=240)
            if result.returncode:
                sys.stderr.buffer.write(result.stderr[:2000])
                raise SystemExit("Offline sandbox stopped")
        sys.stdout.buffer.write(result.stdout)


if __name__ == "__main__":
    main()
