import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";

const pins = {
  "compatible": {
    "api": "d7915317932578bd4df576bff46482d1b7c507875366794a7134ab49b1d9a64d",
    "web": "81b8cd3aed3c6cdd77312b315ee92d412ea2c37ca71e1a4a48ffb0ac1a33b5a7",
    "check": "1a53cf1c7ad4a322bb637aabd2aa2564bfac2058538e4e2fea8f25d2948bbf82"
  },
  "incompatible": {
    "api": "d7915317932578bd4df576bff46482d1b7c507875366794a7134ab49b1d9a64d",
    "web": "b071c2c77c42b5b806efa94d9f0f349b03c601ec479a3151b86912746eaffc90",
    "check": "1a53cf1c7ad4a322bb637aabd2aa2564bfac2058538e4e2fea8f25d2948bbf82"
  }
};
function invoke(program, request) {
  return spawnSync(program.endsWith(".py") ? (process.env.PYTHON ?? "python3") : process.execPath, [program], {
    input: JSON.stringify(request), encoding: "utf8"
  });
}
for (const [name, mode, target, status, exit, executed] of [
  ["positive", "run", pins.compatible, "passed", 0, true],
  ["wrong field", "run", pins.incompatible, "failed", 1, true],
  ["plan", "plan", pins.compatible, "pending", 0, false],
  ...Object.keys(pins.compatible).map(key => [key + " drift", "run",
    { ...pins.compatible, [key]: "0".repeat(64) }, "target_uncovered", 0, false])
]) {
  test(name, () => {
    const run = invoke("scripts/verify.py", { mode, target });
    assert.equal(run.status, exit, run.stderr);
    const result = JSON.parse(run.stdout);
    assert.deepEqual(result.target, target);
    assert.equal(result.stage, "score_contract");
    assert.equal(result.status, status);
    assert.equal(result.executed, executed);
    if (executed) assert.equal(result.tests, 1);
  });
}
test("reject caller command", () => {
  assert.notEqual(invoke("scripts/verify.py", { mode: "run", target: pins.compatible, command: "noop" }).status, 0);
});
const mixed = {"apiSha":"fcd8c2e1076b6426e8047c02c7e0a79540d67640","webSha":"284b1841358febfb5844b56a3bf5e618bd1eb911","checkSha":"7964a5a638a0c5fcb9ee10feab37d1837e19b67d"};
for (const [stage, expected] of [
  ["postgres_integration", "passed"], ["artifact_upload", "infrastructure_blocked"], ["release_pair", "target_uncovered"]
]) {
  test("mixed CI / " + stage, () => {
    const run = invoke("src/competition.mjs", { stage, target: mixed });
    assert.equal(run.status, 0, run.stderr);
    const result = JSON.parse(run.stdout);
    assert.equal(result.status, expected);
    assert.equal(result.executed_here, false);
    if (stage === "release_pair") assert.ok(result.plan.entries.includes("scripts/verify-runtime-pair.mjs"));
    else assert.equal(result.run_attempt, 1);
  });
}
test("changed companion plans manual validation", () => {
  const target = { ...mixed, webSha: "a".repeat(40) };
  const result = JSON.parse(invoke("src/competition.mjs", { target }).stdout);
  assert.equal(result.status, "target_uncovered");
  assert.equal(result.plan.inputs.companion_web_sha, target.webSha);
  assert.equal(result.plan.require_api_ref_resolves_to, target.apiSha);
});
