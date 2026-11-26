"""Client-side evidence for reviewed Web #19 draft feedback; no service secrets."""
import argparse
import json
import os
import re
import runpy
import shutil
import subprocess
import tempfile
from pathlib import Path

REPOSITORY = "gduf-community/ai-data-competitions-ui"
OPERATION = "application-draft-clear/v1"
COMMITMENT = "draft_removal_feedback_matches_storage_outcome"
APP = "src/components/competitions/application-form.tsx"
STORAGE = "src/lib/safe-storage.ts"
CHECK = "tests/form-models.test.ts"
CASE = "application draft feedback confirms deletion only after storage succeeds"
BASE_FAILURE = "clearDraft: storage denial must not report deletion"


def git(directory, *args):
    return subprocess.check_output(["git", "-C", str(directory), *args], stderr=subprocess.PIPE)


def identity(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{40}", value):
        raise ValueError("Expected a full immutable Git SHA")
    return value


def exercise(directory, node, expected):
    capture = runpy.run_path(str(Path(__file__).with_name("bounded.py")))["capture"]
    cmd = [node, "--import", "tsx", "--test-reporter=tap", "--test", f"--test-name-pattern=^{CASE}$", CHECK]
    if os.environ.get("GOVERNANCE_OFFLINE_BACKEND") == "seccomp":
        # Each side already gets a fresh Node process. Avoid the test runner's
        # extra supervisor process, which requires an IPC socketpair.
        cmd = [node, "--experimental-test-isolation=none", "--test-reporter=tap", "--test",
               f"--test-name-pattern=^{CASE}$", "/source/offline-check.cjs"]
    with tempfile.TemporaryDirectory(prefix="draft-pilot-home-") as clean_home:
        env = {"PATH": os.defpath, "HOME": clean_home, "CI": "1", "NO_COLOR": "1"}
        out = capture(cmd, cwd=directory, env=env, limit=65536, timeout=60, namespace_init=True)
    output = out.stdout.decode("utf-8")
    lines = output.splitlines()
    if len(lines) > 300:
        raise ValueError("Unexpected checker output")
    specific_pass = any(re.match(r"^ok \d+ - " + re.escape(CASE) + "$", line) for line in lines)
    specific_fail = any(re.match(r"^not ok \d+ - " + re.escape(CASE) + "$", line) for line in lines)
    if expected == "candidate":
        return "passed" if out.returncode == 0 and specific_pass else "failed" if specific_fail else "unverified"
    if out.returncode == 1 and specific_fail and BASE_FAILURE in output:
        return "rejected"
    return "accepted" if out.returncode == 0 and specific_pass else "unverified"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path, help="Reviewed Web checkout, with pinned locked dependencies installed")
    parser.add_argument("pr_json", type=Path, help="Public GitHub pull request REST record, fetched for the current head")
    args = parser.parse_args()
    checkout = args.checkout.resolve()
    pr = json.loads(args.pr_json.read_text())
    head, base = pr["head"], pr["base"]
    number = pr.get("number")
    if type(number) is not int or number < 1 or head["repo"]["full_name"] != REPOSITORY or base["repo"]["full_name"] != REPOSITORY:
        raise ValueError("Not the intended repository's in-repo PR")
    revision, base_revision = identity(head["sha"]), identity(base["sha"])
    if os.getpid() != 1 or os.environ.get("GOVERNANCE_OFFLINE_BACKEND") not in ("netns", "seccomp"):
        raise ValueError("Use the isolated launcher with the resource supervisor")
    if (number, revision, base_revision) != (231, "805ddc4a098dbc4073d81b644d481f6b7e187c78",
                                             "efaff8e0287c2a1f20ec7a130909d83ddc44c8e2"):
        raise ValueError("Only the reviewed #231 revisions are enabled")
    if revision == base_revision:
        raise ValueError("PR head equals base")
    node = shutil.which("node")
    modules = (checkout / "node_modules").resolve(strict=True)
    if node is None or not modules.is_dir():
        raise ValueError("Install the repo's pinned dependencies before running the reviewed checker")
    def blob(commit, file):
        return identity(git(checkout, "rev-parse", f"{commit}:{file}").decode().strip())
    target = dict(repository=REPOSITORY, pullRequest=number, revision=revision, baseRevision=base_revision,
                  app=blob(revision,APP), storage=blob(revision,STORAGE), check=blob(revision,CHECK),
                  baseApp=blob(base_revision,APP), baseStorage=blob(base_revision,STORAGE))
    if target["check"] != "84b1a059d67ad95f31787958103af8dda11c369f":
        raise ValueError("Unexpected reviewed checker")
    candidate_test = git(checkout, "show", f"{revision}:{CHECK}")
    with tempfile.TemporaryDirectory(prefix="governance-draft-") as root:
        root = Path(root)
        dirs = []
        try:
            for name, commit in [("candidate", revision), ("base", base_revision)]:
                directory = root / name
                git(checkout, "worktree", "add", "--detach", str(directory), commit)
                dirs.append(directory)
                (directory / "node_modules").symlink_to(modules, target_is_directory=True)
            # Identical checker on the exact candidate and base app/storage tree.
            (dirs[1] / CHECK).write_bytes(candidate_test)
            positive = exercise(dirs[0], node, "candidate")
            negative = exercise(dirs[1], node, "base")
        finally:
            for directory in reversed(dirs):
                # Only remove isolated worktrees allocated by this script.
                git(checkout, "worktree", "remove", "--force", str(directory))
    result = dict(operation=OPERATION,commitment=COMMITMENT,target=target,
                  evidence=dict(operation=OPERATION,target=target,positive=positive,negative=negative))
    if os.environ.get("GOVERNANCE_OFFLINE_BACKEND") == "seccomp" and (positive, negative) != ("passed", "rejected"):
        raise ValueError(f"Offline behavior evidence incomplete: {positive}, {negative}")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
