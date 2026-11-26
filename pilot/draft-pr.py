"""Verify an isolated executor receipt against GitHub and optionally submit it."""
import argparse
from http.client import HTTPException
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from urllib import request, error
REPO = "gduf-community/ai-data-competitions-ui"
CHECKER = "84b1a059d67ad95f31787958103af8dda11c369f"
OPERATION = "application-draft-clear/v1"
COMMITMENT = "draft_removal_feedback_matches_storage_outcome"
APP = "src/components/competitions/application-form.tsx"
STORAGE = "src/lib/safe-storage.ts"
CHECK = "tests/form-models.test.ts"


def identity(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{40}", value):
        raise ValueError("Invalid Git identity")
    return value


PREVIEW = "https://governance-p6lmuftv4-proffitteoys-projects.vercel.app/api/workflow"
GITHUB = f"https://api.github.com/repos/{REPO}/"


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def exchange(url, headers, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = request.Request(url, data=data, headers=headers)
    with request.build_opener(NoRedirect()).open(req, timeout=30) as response:
        raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError("Oversized response")
        return json.loads(raw)


def github(path):
    headers = {"Accept": "application/json"}
    token = os.getenv("GH_TOKEN")
    if token:
        headers["Authorization"] = "Bearer " + token
    return exchange(GITHUB + path, headers)


def governance(receipt):
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + os.environ["GOVERNANCE_KEY"]}
    oidc = os.getenv("VERCEL_OIDC_TOKEN")
    if oidc:
        headers["x-vercel-trusted-oidc-idp-token"] = oidc
    return exchange(PREVIEW, headers, receipt)


def pr_identity(pr):
    return (pr["number"], pr["head"]["repo"]["full_name"], pr["head"]["sha"],
            pr["base"]["repo"]["full_name"], pr["base"]["sha"])


def target(pr, number, get):
    head, base = pr["head"], pr["base"]
    if (pr["number"] != number or number < 1 or
            any(ref["repo"]["full_name"] != REPO for ref in (head, base))):
        raise ValueError("PR repository or number mismatch")
    sha, parent = identity(head["sha"]), identity(base["sha"])
    if sha == parent:
        raise ValueError("Identical revisions")
    result = dict(repository=REPO, pullRequest=number, revision=sha, baseRevision=parent)
    for key, commit, path in (("app", sha, APP), ("storage", sha, STORAGE), ("check", sha, CHECK),
                              ("baseApp", parent, APP), ("baseStorage", parent, STORAGE)):
        record = get(f"contents/{path}?ref={commit}")
        if record["type"] != "file" or record["path"] != path:
            raise ValueError("GitHub file mismatch")
        result[key] = identity(record["sha"])
    if result["check"] != CHECKER:
        raise ValueError("Unreviewed checker")
    return result


def ci_evidence(run, run_id, expected):
    if (run["id"] != run_id or run["repository"]["full_name"] != REPO or
            run["head_sha"] != expected["revision"] or run["event"] != "pull_request" or
            not any(p["number"] == expected["pullRequest"] and
                    p["head"]["sha"] == expected["revision"] and
                    p["base"]["sha"] == expected["baseRevision"] for p in run["pull_requests"])):
        raise ValueError("CI run does not match PR, head and base")
    if run["status"] != "completed" or run["conclusion"] not in (
            "success", "failure", "cancelled", "skipped", "timed_out"):
        raise ValueError("CI run has no supported final conclusion")
    return dict(runId=run_id, headSha=run["head_sha"], conclusion=run["conclusion"])


def execute(args, get, submit=None):
    path = f"pulls/{args.pr}"
    first = get(path)
    expected = target(first, args.pr, get)
    with args.receipt.open("rb") as stream:
        raw = stream.read(8193)
    if len(raw) > 8192:
        raise ValueError("Oversized receipt")
    if hashlib.sha256(raw).hexdigest() != args.receipt_sha256:
        raise ValueError("Executor artifact digest mismatch")
    receipt = json.loads(raw)
    if set(receipt) != {"operation", "commitment", "target", "evidence"}:
        raise ValueError("Invalid behavior receipt")
    ev = receipt.get("evidence", {})
    if (receipt.get("operation") != OPERATION or receipt.get("commitment") != COMMITMENT or
            ev.get("operation") != OPERATION or ev.get("target") != expected or
            receipt.get("target") != expected or ev.get("positive") != "passed" or
            ev.get("negative") != "rejected"):
        raise ValueError("Missing, stale or unsuccessful paired behavior evidence")
    if set(ev) - {"operation","target","positive","negative","ci"}:
        raise ValueError("Unexpected evidence fields")
    run_id = args.run_id
    if "ci" in ev:
        reported = ev["ci"]["runId"]
        if run_id is not None and run_id != reported:
            raise ValueError("CI run mismatch")
        run_id = reported
    if run_id is not None:
        if type(run_id) is not int or run_id < 1:
            raise ValueError("Invalid CI run")
        verified = ci_evidence(get(f"actions/runs/{run_id}"), run_id, expected)
        if "ci" in ev and ev["ci"] != verified:
            raise ValueError("Stale CI evidence")
        ev["ci"] = verified
    if pr_identity(get(path)) != pr_identity(first):
        raise ValueError("PR changed during pilot; rerun on current target")
    if submit:
        reply = submit(receipt)
        if (reply.get("status") != "caller_reported_pass" or reply.get("target") != expected or
                reply.get("operation") != OPERATION or reply.get("commitment") != COMMITMENT):
            raise ValueError("Service did not accept paired behavior evidence")
        if pr_identity(get(path)) != pr_identity(first):
            raise ValueError("PR changed during submission")
        return dict(status="caller_reported_pass", target=expected, evidence=ev)
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pr", type=int)
    parser.add_argument("receipt", type=Path, help="Trusted JSON artifact from the isolated executor")
    parser.add_argument("--receipt-sha256", required=True, help="Digest from trusted executor artifact metadata")
    parser.add_argument("--run-id", type=int, help="Optional completed pull_request Actions run")
    parser.add_argument("--submit", action="store_true", help="Send verified receipt to the pinned Preview")
    args = parser.parse_args()
    if args.submit and not os.getenv("GOVERNANCE_KEY"):
        parser.error("Missing governance credential")
    print(json.dumps(execute(args, github, governance if args.submit else None), indent=2))



if __name__ == "__main__":
    try:
        main()
    except error.HTTPError as exc:
        sys.exit(f"Pilot stopped: HTTP {exc.code}")
    except (HTTPException, OSError, ValueError, KeyError, TypeError, AttributeError):
        sys.exit("Pilot stopped: target, evidence, transport or service validation failed")
