import { readFileSync } from "node:fs";
import { createEvaluator } from "./evidence.mjs";

// This entry point is scoped to the competition API and Web repositories.
const reviewed = [
  {
    "apiSha": "5d1e10ae707f2c5ed1a1ea34e4d929fe7893f736",
    "webSha": "284b1841358febfb5844b56a3bf5e618bd1eb911",
    "checkSha": "9f3bddbbbb781fdb77b2e3b2de25ba8b1299023f",
    "status": "passed",
    "source": "https://github.com/gduf-community/competition-Q-A-website/actions/runs/44249712796/job/134617342548"
  },
  {
    "apiSha": "fcd8c2e1076b6426e8047c02c7e0a79540d67640",
    "webSha": "284b1841358febfb5844b56a3bf5e618bd1eb911",
    "checkSha": "7964a5a638a0c5fcb9ee10feab37d1837e19b67d",
    "status": "passed",
    "source": "https://github.com/gduf-community/competition-Q-A-website/actions/runs/45212047843/job/137823863818"
  }
];
try {
  const { target, report, stage = "postgres_integration" } = JSON.parse(readFileSync(0, "utf8"));
  if (!["postgres_integration", "release_pair", "artifact_upload"].includes(stage)) throw new Error();
  const result = createEvaluator(stage === "postgres_integration" ? reviewed : [])(target, report);
  const hit = reviewed.find(record => result.sources.includes(record.source));
  const output = { stage, target, ...result, executed_here: false };
  if (hit) Object.assign(output, {
    checkout: { api: hit.apiSha, web: hit.webSha }, workflow_ref: null, workflow_sha: null, run_attempt: 1
  });
  if (stage === "artifact_upload" && target.apiSha === reviewed[1].apiSha &&
      target.checkSha === reviewed[1].checkSha && target.webSha === reviewed[1].webSha) {
    Object.assign(output, { status: "infrastructure_blocked", reason: "artifact_storage_quota",
      checkout: { api: reviewed[1].apiSha, web: null }, workflow_ref: null, workflow_sha: null,
      run_attempt: 1, sources: ["https://github.com/gduf-community/competition-Q-A-website/actions/runs/45212047843/job/137823864156"] });
  }
  if (!output.sources.length) output.plan = stage === "release_pair"
    ? { entries: ["tests/ci/runtime-pair.test.mjs", "scripts/verify-runtime-pair.mjs"], require: "matching API and Web runtime artifacts" }
    : { workflow: ".github/workflows/ci.yml", trigger: "workflow_dispatch",
        require_api_ref_resolves_to: target.apiSha, inputs: { companion_web_sha: target.webSha } };
  console.log(JSON.stringify(output));
} catch {
  console.error("Expected JSON with target.apiSha, target.webSha and target.checkSha");
  process.exitCode = 1;
}
