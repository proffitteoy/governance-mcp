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
  }
];
try {
  const { target, report } = JSON.parse(readFileSync(0, "utf8"));
  console.log(JSON.stringify(createEvaluator(reviewed)(target, report)));
} catch {
  console.error("Expected JSON with target.apiSha, target.webSha and target.checkSha");
  process.exitCode = 1;
}
