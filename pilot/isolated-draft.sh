#!/bin/sh
# Linux caller-side executor. Inputs are reviewed local files and a self-contained Web clone.
set -eu
if [ "$#" -ne 2 ]; then
    echo 'usage: sh isolated-draft.sh WEB_CLONE PR_JSON' >&2
    exit 2
fi
if [ -n "${GOVERNANCE_KEY:-}${VERCEL_OIDC_TOKEN:-}${GH_TOKEN:-}" ]; then
    echo 'Use a credential-free executor account' >&2
    exit 2
fi
web=$(realpath "$1")
pr=$(realpath "$2")
pilot=$(realpath "$(dirname "$0")/application-draft-receipt.py")
node=$(realpath "$(command -v node)")
# Fresh PID, network, user and mount namespaces. Only explicit inputs and system
# runtimes are visible. Git objects and dependencies are read-only host mounts.
exec bwrap --unshare-all --die-with-parent --new-session --cap-drop ALL --clearenv \
    --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib \
    --symlink usr/lib64 /lib64 --proc /proc --dev /dev --tmpfs /tmp \
    --dir /work --dir /source --dir /runtime --ro-bind "$node" /runtime/node \
    --ro-bind "$web/.git/objects" /source/objects --ro-bind "$web/node_modules" /source/modules \
    --ro-bind "$pr" /source/pr.json --ro-bind "$pilot" /source/receipt.py \
    --setenv HOME /tmp --setenv PATH /runtime:/usr/bin:/bin --setenv GIT_CONFIG_NOSYSTEM 1 \
    --chdir /work /bin/sh -ec '
        git init -q /work/web
        # The source may have PR objects outside its advertised refs. Use its
        # read-only object database as an alternate in the disposable checkout.
        echo /source/objects > /work/web/.git/objects/info/alternates
        ln -s /source/modules /work/web/node_modules
        exec /usr/bin/python3 -I /source/receipt.py /work/web /source/pr.json
    '
