"""Create and verify a fresh Vercel Build Output API v3 directory (offline)."""
import json
import hashlib
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHARED = (
    "src/http.mjs", "src/workflow.mjs", "src/legacy.mjs", "src/deployment.mjs",
    "src/coordinator.mjs", "src/check-selection.mjs", "src/project-verification.mjs", "src/skills.mjs", "src/actions-auth.mjs", "pilot/policy.json",
    "skill-library.json", "skill-contracts.json", "docs/skill-client.md",
    "docs/skills/web-performance-regression/SKILL.md",
    "README.md", "docs/README.md", "docs/development.md", "docs/deployment.md", "scripts/verify-project.mjs", "docs/governance-workflow.md", "docs/skill-usage.md",
    "docs/project-verification.md", "docs/formal-verification-feasibility.md", "docs/poteto-research.md",
    "src/lean.mjs", "pilot/lean-check.py", "pilot/lean-chart.mjs",
)


def build(output):
    # Bundle CJS -> ESM edges: Lambda disables Node's experimental require(ESM).
    sdk_bundle = subprocess.check_output([
        "node", str(ROOT / "node_modules/esbuild/bin/esbuild"), "--bundle", "--format=esm",
        "--platform=node", "--target=node24", "--log-level=error",
        "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    ], input=b"export { Sandbox } from '@vercel/sandbox';\n", cwd=ROOT)
    snapshot_id = os.environ.get("GOVERNANCE_LEAN_SNAPSHOT_ID") or None
    if os.environ.get("GOVERNANCE_PREPARE_LEAN") == "1" and not snapshot_id:
        prepared = json.loads(subprocess.check_output(
            ["node", "src/lean.mjs", "--prepare"], cwd=ROOT, text=True))
        snapshot_id = prepared["snapshotId"]
        print(f"Prepared Lean snapshot {snapshot_id}; reuse it with GOVERNANCE_LEAN_SNAPSHOT_ID")
    if snapshot_id is not None and (not isinstance(snapshot_id, str) or
            not 1 <= len(snapshot_id) <= 200 or
            any(not (char.isascii() and (char.isalnum() or char in "_-")) for char in snapshot_id)):
        raise RuntimeError("Invalid Lean snapshot identity")
    chart_snapshot_id = os.environ.get("GOVERNANCE_LEAN_CHART_SNAPSHOT_ID") or None
    if os.environ.get("GOVERNANCE_PREPARE_LEAN_CHART") == "1" and not chart_snapshot_id:
        prepared = json.loads(subprocess.check_output(
            ["node", "src/lean.mjs", "--prepare-chart"], cwd=ROOT, text=True))
        chart_snapshot_id = prepared["snapshotId"]
        print(f"Prepared Lean chart snapshot {chart_snapshot_id}; reuse it with GOVERNANCE_LEAN_CHART_SNAPSHOT_ID")
    if chart_snapshot_id is not None and (not isinstance(chart_snapshot_id, str) or
            not 1 <= len(chart_snapshot_id) <= 200 or
            any(not (char.isascii() and (char.isalnum() or char in "_-")) for char in chart_snapshot_id)):
        raise RuntimeError("Invalid Lean chart snapshot identity")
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

    routes = [{"handle": "filesystem"}]
    emit("config.json", (json.dumps({"version": 3, "routes": routes}) + "\n").encode())
    revision = os.environ.get("VERCEL_GIT_COMMIT_SHA") or subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if len(revision) != 40 or any(c not in "0123456789abcdef" for c in revision):
        raise RuntimeError("Missing immutable build revision")
    release = dict(revision=revision, environment=os.environ.get("VERCEL_ENV", "local"))
    (output / "static").mkdir()
    emit("static/index.html", (ROOT / "public/index.html").read_bytes())
    catalog = json.loads((ROOT / "skill-contracts.json").read_text(encoding="utf-8"))["checkGroups"]
    picker = (ROOT / "public/checks.html").read_text(encoding="utf-8")
    payload = json.dumps(catalog, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    marker = '<script id="catalog" type="application/json">[]</script>'
    if picker.count(marker) != 1:
        raise RuntimeError("Expected a single check catalog placeholder")
    emit("static/checks.html", picker.replace(marker, marker.replace("[]", payload)).encode())
    for route in ("workflow", "mcp"):
        prefix = f"functions/api/{route}.func/"
        entry = f"api/{route}.mjs"
        config = {"runtime": "nodejs24.x", "launcherType": "Nodejs",
                  "handler": entry, "shouldAddHelpers": True, "maxDuration": 60}
        emit(prefix + ".vc-config.json", (json.dumps(config) + "\n").encode())
        emit(prefix + "src/deployment.json", (json.dumps(release) + "\n").encode())
        emit(prefix + "src/lean-runtime.json", (json.dumps({"snapshotId": snapshot_id, "chartSnapshotId": chart_snapshot_id}) + "\n").encode())
        emit(prefix + "src/lean-sandbox-sdk.mjs", sdk_bundle)
        if route == "mcp":
            sdk_uri = (output / (prefix + "src/lean-sandbox-sdk.mjs")).resolve().as_uri()
            subprocess.run(["node", "--no-experimental-require-module", "--input-type=module", "-e",
                f"import({json.dumps(sdk_uri)}).then(m=>{{if(typeof m.Sandbox.create!=='function')process.exit(1)}})"], check=True)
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
    if observed != expected:
        raise RuntimeError("Unexpected build output")
    print(f"Verified {len(observed)} files, 2 Node functions, 2 static files")


if __name__ == "__main__":
    if len(sys.argv) > 2:
        sys.exit("Usage: python3 scripts/build-preview.py [fresh-output-directory]")
    build(Path(sys.argv[1] if len(sys.argv) == 2 else ".vercel/output"))
