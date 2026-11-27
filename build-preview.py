"""Create and verify a fresh Vercel Build Output API v3 directory (offline)."""
import json
import hashlib
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SHARED = (
    "http.mjs", "workflow.mjs", "legacy.mjs", "deployment.mjs",
    "coordinator.mjs", "project-verification.mjs", "skills.mjs", "actions-auth.mjs", "oauth.mjs", "policy.json",
    "skill-library.json", "skill-contracts.json", "docs/skill-client.md",
)


def build(output):
    library = json.loads((ROOT / "skill-library.json").read_text(encoding="utf-8"))
    bundled_skills = []
    for name, record in library["files"].items():
        plugin, relative = name.split("/", 1)
        directory = library["sources"][plugin]["directory"]
        if directory not in (plugin, f"plugins/{plugin}") or any(
                part in ("", ".", "..") for part in name.split("/")):
            raise RuntimeError("Invalid bundled library path")
        path = ROOT / directory / relative
        if not path.resolve().is_relative_to((ROOT / directory).resolve()):
            raise RuntimeError("Bundled resource escaped its directory")
        content = path.read_bytes()
        blob = hashlib.sha1(f"blob {len(content)}\0".encode() + content).hexdigest()
        if (len(content) != record["bytes"] or blob != record["blob"] or
                hashlib.sha256(content).hexdigest() != record["sha256"]):
            raise RuntimeError(f"Bundled source differs from its pinned identity: {name}")
        bundled_skills.append((f"{directory}/{relative}", record["mode"]))
    output.mkdir(parents=True, exist_ok=False)
    expected = {}

    def emit(name, content):
        path = output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        expected[name] = content

    routes = [
        {"src": "/\\.well-known/oauth-protected-resource(?:/api/(mcp|workflow))?",
         "dest": "/api/oauth?route=resource&target=$1"},
        {"src": "/\\.well-known/oauth-authorization-server", "dest": "/api/oauth?route=metadata"},
        {"src": "/oauth/(register|authorize|callback|token)", "dest": "/api/oauth?route=$1"},
        {"handle": "filesystem"},
    ]
    emit("config.json", (json.dumps({"version": 3, "routes": routes}) + "\n").encode())
    revision = os.environ.get("VERCEL_GIT_COMMIT_SHA") or subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if len(revision) != 40 or any(c not in "0123456789abcdef" for c in revision):
        raise RuntimeError("Missing immutable build revision")
    release = dict(revision=revision, environment=os.environ.get("VERCEL_ENV", "local"))
    (output / "static").mkdir()
    for route in ("workflow", "mcp", "oauth"):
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
        for name, mode in bundled_skills:
            emit(prefix + name, (ROOT / name).read_bytes())
            if os.name != "nt":
                (output / (prefix + name)).chmod(0o755 if mode == "100755" else 0o644)

    observed = {p.relative_to(output).as_posix(): p.read_bytes()
                for p in output.rglob("*") if p.is_file()}
    if observed != expected or any((output / "static").iterdir()):
        raise RuntimeError("Unexpected build output")
    print(f"Verified {len(observed)} files, 3 Node functions, 0 static files")


if __name__ == "__main__":
    if len(sys.argv) > 2:
        sys.exit("Usage: python3 build-preview.py [fresh-output-directory]")
    build(Path(sys.argv[1] if len(sys.argv) == 2 else ".vercel/output"))
