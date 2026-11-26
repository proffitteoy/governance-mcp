"""Run the reviewed draft-feedback pilot locally. Default: dry run, no service key required."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib import request, parse, error
import runpy

PILOT = Path(__file__).with_name("application-draft-receipt.py")
spec = runpy.run_path(str(PILOT))
REPO = spec["REPOSITORY"]
identity = spec["identity"]


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def exchange(url, token=None, body=None):
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    req = request.Request(url, data=data, headers=headers)
    with request.build_opener(NoRedirect()).open(req, timeout=30) as response:
        return json.load(response)


def target(pr, number, checkout, checker):
    head, base = pr["head"], pr["base"]
    if (pr["number"] != number or number < 1 or
            any(ref["repo"]["full_name"] != REPO for ref in (head, base))):
        raise ValueError("PR repository or number mismatch")
    sha, parent = identity(head["sha"]), identity(base["sha"])
    if sha == parent:
        raise ValueError("Identical revisions")
    def git(*args):
        return spec["git"](checkout, *args).decode().strip()
    if git("remote", "get-url", "origin").removesuffix(".git") not in (
            "https://github.com/" + REPO, "git@github.com:" + REPO):
        raise ValueError("Unexpected checkout origin")
    result = dict(repository=REPO, pullRequest=number, revision=sha, baseRevision=parent)
    for key, commit, path in [("app", sha, "APP"), ("storage", sha, "STORAGE"),
                              ("check", sha, "CHECK"), ("baseApp", parent, "APP"),
                              ("baseStorage", parent, "STORAGE")]:
        result[key] = identity(git("rev-parse", commit + ":" + spec[path]))
    if result["check"] != identity(checker):
        raise ValueError("Reviewed checker does not match candidate")
    return result


def generate(checkout, pr):
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "pr.json"
        path.write_text(json.dumps(pr))
        env = {"HOME": directory, "PATH": os.environ["PATH"], "GIT_CONFIG_NOSYSTEM": "1"}
        result = subprocess.run([sys.executable, "-I", str(PILOT), str(checkout), str(path)],
                                env=env, capture_output=True, timeout=180)
        if result.returncode:
            raise ValueError("Receipt generator failed; check commit objects and locked dependencies")
        return json.loads(result.stdout)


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
    expected = target(first, args.pr, args.checkout, args.checker)
    receipt = generate(args.checkout, first)
    ev = receipt.get("evidence", {})
    if (receipt.get("operation") != spec["OPERATION"] or receipt.get("commitment") != spec["COMMITMENT"] or
            ev.get("operation") != spec["OPERATION"] or ev.get("target") != expected or
            receipt.get("target") != expected or ev.get("positive") != "passed" or
            ev.get("negative") != "rejected"):
        raise ValueError("Missing, stale or unsuccessful paired behavior evidence")
    if args.run_id is not None:
        ev["ci"] = ci_evidence(get(f"actions/runs/{args.run_id}"), args.run_id, expected)
    if target(get(path), args.pr, args.checkout, args.checker) != expected:
        raise ValueError("PR changed during pilot; rerun on current target")
    if submit:
        reply = submit(receipt)
        if reply.get("status") != "caller_reported_pass":
            raise ValueError("Service did not accept paired behavior evidence")
        return reply
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pr", type=int)
    parser.add_argument("checkout", type=Path, help="Web clone with both commit objects and locked node_modules")
    parser.add_argument("--checker", required=True, help="Independently reviewed candidate checker Git blob SHA")
    parser.add_argument("--run-id", type=int, help="Optional completed pull_request Actions run")
    parser.add_argument("--submit", metavar="HTTPS_REST_URL", help="Trusted governance /api/workflow URL")
    args = parser.parse_args()
    submit = None
    if args.submit:
        url = parse.urlsplit(args.submit)
        if (url.scheme != "https" or not url.hostname or url.username or url.password or
                url.path != "/api/workflow" or url.query or url.fragment):
            parser.error("Expected trusted HTTPS /api/workflow endpoint")
        key = os.environ.get("GOVERNANCE_KEY")
        if not key:
            parser.error("Set GOVERNANCE_KEY for submission or omit --submit for dry run")
        submit = lambda receipt: exchange(args.submit, key, receipt)
    def get(path):
        return exchange(f"https://api.github.com/repos/{REPO}/{path}", os.getenv("GH_TOKEN"))
    print(json.dumps(execute(args, get, submit), indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError, error.URLError) as exc:
        sys.exit(f"Pilot stopped: {exc}")
