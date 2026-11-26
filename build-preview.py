"""Create and verify a fresh Vercel Build Output API v3 directory (offline)."""
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SHARED = (
    "http.mjs", "workflow.mjs", "coordinator.mjs", "actions-auth.mjs", "policy.json", "pstack/LICENSE",
    "pstack/skills/correct/SKILL.md",
    "pstack/skills/maintain-verification-skill/SKILL.md",
    "pstack/skills/principle-test-behavior-not-implementation/SKILL.md",
)


def build(output):
    output.mkdir(parents=True, exist_ok=False)
    expected = {}

    def emit(name, content):
        path = output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        expected[name] = content

    emit("config.json", b'{"version":3}\n')
    revision = os.environ.get("VERCEL_GIT_COMMIT_SHA") or subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if len(revision) != 40 or any(c not in "0123456789abcdef" for c in revision):
        raise RuntimeError("Missing immutable build revision")
    release = dict(revision=revision, environment=os.environ.get("VERCEL_ENV", "local"))
    (output / "static").mkdir()
    for route in ("workflow", "mcp"):
        prefix = f"functions/api/{route}.func/"
        entry = f"api/{route}.mjs"
        config = {"runtime": "nodejs24.x", "launcherType": "Nodejs",
                  "handler": entry, "shouldAddHelpers": True, "maxDuration": 60}
        emit(prefix + ".vc-config.json", (json.dumps(config) + "\n").encode())
        emit(prefix + "deployment.json", (json.dumps(release) + "\n").encode())
        dependency = ROOT / "node_modules/fflate"
        if not (dependency / "package.json").is_file():
            raise RuntimeError("Run npm ci before building")
        bundled = tuple(p.relative_to(ROOT).as_posix() for p in dependency.rglob("*") if p.is_file())
        for name in (*SHARED, entry, *bundled):
            emit(prefix + name, (ROOT / name).read_bytes())

    observed = {p.relative_to(output).as_posix(): p.read_bytes()
                for p in output.rglob("*") if p.is_file()}
    if observed != expected or any((output / "static").iterdir()):
        raise RuntimeError("Unexpected build output")
    print(f"Verified {len(observed)} files, 2 Node functions, 0 static files")


if __name__ == "__main__":
    if len(sys.argv) > 2:
        sys.exit("Usage: python3 build-preview.py [fresh-output-directory]")
    build(Path(sys.argv[1] if len(sys.argv) == 2 else ".vercel/output"))
