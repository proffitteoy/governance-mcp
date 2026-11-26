#!/bin/sh
# Linux caller-side executor. Inputs are reviewed local files and a self-contained Web clone.
set -eu
# Reject direct invocation outside the supervisor's real task leaf.
IFS=: read -r hierarchy controllers relative < /proc/self/cgroup
case "$hierarchy:$controllers:$relative" in 0::/*/fixed-231-*|0::/fixed-231-*) ;; *) exit 125 ;; esac
leaf="/sys/fs/cgroup$relative"
test "$(stat -f -c %T "$leaf")" = cgroup2fs
read -r cpu < "$leaf/cpu.max"
read -r memory < "$leaf/memory.max"
read -r pids < "$leaf/pids.max"
test "$cpu/$memory/$pids" = "100000 100000/1073741824/64"
backend=netns
if [ "${1:-}" = "--seccomp-x86_64" ]; then
    backend=seccomp
    shift
fi
if [ "$#" -ne 2 ]; then
    echo 'usage: sh isolated-draft.sh [--seccomp-x86_64] WEB_CLONE PR_JSON' >&2
    exit 2
fi
if [ -n "${GOVERNANCE_KEY:-}${VERCEL_OIDC_TOKEN:-}${GH_TOKEN:-}" ]; then
    echo 'Use a credential-free executor account' >&2
    exit 2
fi
web=$(realpath "$1")
pr=$(realpath "$2")
pilot=$(realpath "$(dirname "$0")/application-draft-receipt.py")
node=$GOVERNANCE_NODE
# Both modes isolate processes and mounts. The opt-in mode confines network
# operations with seccomp; the default mode creates a network namespace.
if [ "$backend" = seccomp ]; then
    set -- /usr/bin/python3 -I "$(dirname "$pilot")/offline-seccomp.py" \
        --ro-bind "$(dirname "$pilot")/offline-check.cjs" /source/offline-check.cjs \
        --ro-bind /usr/bin/ln /usr/bin/ln --ro-bind /usr/bin/dash /usr/bin/sh --ro-bind /usr/bin/git /usr/bin/git \
        --ro-bind /usr/bin/python3.13 /usr/bin/python3 \
        --ro-bind /usr/lib/python3.13 /usr/lib/python3.13 \
        --ro-bind /usr/lib/x86_64-linux-gnu /usr/lib/x86_64-linux-gnu \
        --ro-bind /usr/lib64 /usr/lib64
else
    set -- /usr/bin/python3 -I "$(dirname "$pilot")/bounded.py" /usr/bin/bwrap --unshare-all --ro-bind /usr /usr
fi
exec "$@" --as-pid-1 --die-with-parent --new-session --cap-drop ALL --clearenv \
    --symlink usr/bin /bin --symlink usr/lib /lib \
    --symlink usr/lib64 /lib64 --proc /proc --dev /dev --tmpfs /tmp \
    --dir /work --dir /source --dir /runtime --ro-bind "$node" /runtime/node \
    --ro-bind "$web/.git/objects" /source/objects --ro-bind "$web/node_modules" /source/node_modules \
    --ro-bind "$(dirname "$pilot")/bounded.py" /source/bounded.py --ro-bind "$pr" /source/pr.json --ro-bind "$pilot" /source/receipt.py \
    --ro-bind "$(dirname "$pilot")/../policy.json" /source/policy.json \
    --setenv GOVERNANCE_OFFLINE_BACKEND "$backend" --setenv HOME /tmp --setenv PATH /runtime:/usr/bin:/bin --setenv GIT_CONFIG_NOSYSTEM 1 \
    --chdir /work -- /bin/sh -ec '
        git init -q --template= /work/web
        # The source may have PR objects outside its advertised refs. Use its
        # read-only object database as an alternate in the disposable checkout.
        echo /source/objects > /work/web/.git/objects/info/alternates
        ln -s /source/node_modules /work/web/node_modules
        exec /usr/bin/python3 -I -c "import runpy; runpy.run_path(\"/source/receipt.py\", run_name=\"__main__\")" /work/web /source/pr.json
    '
