#!/bin/sh
# A credential-free host supervisor owns the leaf from creation through teardown.
set -eu
if [ -n "${GOVERNANCE_KEY:-}${VERCEL_OIDC_TOKEN:-}${GH_TOKEN:-}" ]; then
    echo 'Use a credential-free executor account' >&2
    exit 2
fi
exec /usr/bin/python3 -I "$(dirname "$0")/fixed-task-group.py" \
    "${GOVERNANCE_CGROUP_PARENT:?Set the delegated cgroup v2 parent}" "$@"
