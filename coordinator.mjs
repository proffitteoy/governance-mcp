import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { advancePR } from "./workflow.mjs";

export const policy = JSON.parse(readFileSync(new URL("./policy.json", import.meta.url), "utf8"));
export const deployment = (() => {
  try { return JSON.parse(readFileSync(new URL("./deployment.json", import.meta.url), "utf8")); }
  catch (error) { if (error.code === "ENOENT") return {}; throw error; }
})();
const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
export class GovernanceError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function requireValue(condition, message, status) {
  if (!condition) throw new GovernanceError(message, status);
}
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => a[k] === b[k]);

async function bounded(response, limit) {
  requireValue(response.ok, `Dependency returned HTTP ${response.status}; retry after checking access.`, 502);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) {
      await response.body.cancel().catch(() => {});
      throw new GovernanceError("Dependency response exceeded its limit.", 502);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Tokens go only to api.github.com. Signed artifact downloads use no credentials.
export function githubClient(token = process.env.GOVERNANCE_GITHUB_TOKEN, fetcher = fetch) {
  return async (path, body) => {
    requireValue(path === "user" || (typeof path === "string" && /^repos\/[\w.-]+\/[\w.-]+\//.test(path) && !path.includes("..")), "Invalid GitHub path.");
    const headers = {accept:"application/vnd.github+json", "x-github-api-version":"2022-11-28"};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body) headers["content-type"] = "application/json";
    const response = await fetcher(`https://api.github.com/${path}`, {
      method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined,
      redirect:"manual", signal:AbortSignal.timeout(15000),
    });
    if (path.endsWith("/zip")) {
      requireValue(response.status === 302, "Artifact download unavailable; rerun verification.", 502);
      const url = new URL(response.headers.get("location"));
      requireValue(url.protocol === "https:" && !url.username && !url.password &&
        /(?:\.blob\.core\.windows\.net|\.actions\.githubusercontent\.com)$/.test(url.hostname), "Unexpected artifact host.", 502);
      return bounded(await fetcher(url, {redirect:"error", signal:AbortSignal.timeout(15000)}), 65536);
    }
    if (response.status === 204) return null;
    const raw = await bounded(response, 2_000_000);
    return JSON.parse(raw.toString("utf8"));
  };
}

async function snapshot(get) {
  const prefix = `repos/${policy.repository}/`;
  const pr = await get(`${prefix}pulls/${policy.pullRequest}`);
  requireValue(pr.number === policy.pullRequest && [pr.head,pr.base].every(ref =>
    ref?.repo?.full_name === policy.repository && sha(ref.sha)), "Unexpected PR identity.", 502);
  const target = {repository:policy.repository,pullRequest:policy.pullRequest,
    revision:pr.head.sha,baseRevision:pr.base.sha};
  if (pr.merged || pr.state !== "open" || target.revision !== policy.revision || target.baseRevision !== policy.baseRevision) {
    return {pr,target};
  }
  await Promise.all(Object.entries(policy.paths).map(async ([key, path]) => {
    const record = await get(`${prefix}contents/${path}?ref=${target.revision}`);
    requireValue(record.type === "file" && record.path === path && sha(record.sha), "Unexpected file identity.", 502);
    target[key] = record.sha;
    if (key === "check") return;
    const base = await get(`${prefix}contents/${path}?ref=${target.baseRevision}`);
    requireValue(base.type === "file" && base.path === path && sha(base.sha), "Unexpected base file identity.", 502);
    target[key === "app" ? "baseApp" : "baseStorage"] = base.sha;
  }));
  return {pr,target};
}

export const governanceInputSchema = {
  type:"object",additionalProperties:false,required:["action","repository","pullRequest"],
  properties:{action:{enum:["inspect","start","status"]},repository:{const:policy.repository,type:"string"},
    pullRequest:{const:policy.pullRequest,type:"integer"},runId:{type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER}},
};

// GitHub stores execution history and artifacts. No in-memory job state is relied on.
export async function govern(input, {github = githubClient(), runnerSha = process.env.GOVERNANCE_RUNNER_SHA ?? deployment.revision,
  runnerRef = process.env.GOVERNANCE_RUNNER_REF ?? "main"} = {}) {
  requireValue(input && typeof input === "object" && !Array.isArray(input) &&
    Object.keys(input).every(k => ["action","repository","pullRequest","runId"].includes(k)) &&
    ["inspect","start","status"].includes(input.action) && input.repository === policy.repository &&
    input.pullRequest === policy.pullRequest && (input.runId === undefined ||
      (input.action === "status" && Number.isSafeInteger(input.runId) && input.runId > 0)), "Use the reviewed repository, PR and action; caller evidence is not accepted.");
  const {pr,target} = await snapshot(github);
  const result = {operation:policy.operation,commitment:policy.commitment,target,
    pullRequestUrl:`https://github.com/${policy.repository}/pull/${policy.pullRequest}`,
    independentlyVerified:false,mergeAllowed:false,storage:"github_actions",policyVersion:policy.version};
  if (pr.merged) return {...result,status:"post_merge_unverified",next:"run_regression_on_actual_main"};
  if (pr.state !== "open") return {...result,status:"closed",next:"select_an_open_reviewed_target"};
  if (target.revision !== policy.revision || target.baseRevision !== policy.baseRevision || target.check !== policy.checker) {
    return {...result,status:"stale",next:"review_changed_context_and_rebaseline"};
  }
  if (!sha(runnerSha)) return {...result,status:"configuration_required",next:"pin_GOVERNANCE_RUNNER_SHA_to_reviewed_runner_commit"};
  const prefix = `repos/${policy.runner.repository}/`;
  const workflow = `.github/workflows/${policy.runner.workflow}`;
  if (input.action === "start") {
    const actor = await github("user");
    requireValue(actor.login === policy.runner.actor, "Dispatch requires the configured primary GitHub account.", 403);
    // GitHub must know this workflow on the default branch before dispatch is enabled.
    const registered = await github(`${prefix}actions/workflows/${policy.runner.workflow}`);
    requireValue(registered.path === workflow && registered.state === "active", "Install the reviewed workflow on main before dispatch.", 409);
    requireValue(/^[\w./-]{1,200}$/.test(runnerRef) && !runnerRef.includes(".."), "Invalid runner ref.");
    const ref = await github(`${prefix}commits/${runnerRef}`);
    requireValue(ref.sha === runnerSha, "Runner ref moved; review and repin before dispatch.", 409);
    await github(`${prefix}actions/workflows/${policy.runner.workflow}/dispatches`, {ref:runnerRef});
    return {...result,status:"queued",runnerSha,next:"poll_status_for_runner_commit"};
  }
  if (input.action === "inspect") return {...result,status:"ready",runnerSha,next:"start_reviewed_verification"};
  let run;
  if (input.runId) run = await github(`${prefix}actions/runs/${input.runId}`);
  else {
    const records = await github(`${prefix}actions/workflows/${policy.runner.workflow}/runs?head_sha=${runnerSha}&per_page=1`);
    run = records.workflow_runs?.[0];
  }
  if (!run) return {...result,status:"not_started",runnerSha,next:"start_reviewed_verification"};
  requireValue(run.repository?.full_name === policy.runner.repository && run.head_sha === runnerSha &&
    run.path === workflow && ["push","workflow_dispatch","schedule"].includes(run.event) &&
    Number.isSafeInteger(run.id) && run.id > 0, "Run does not belong to the reviewed executor.", 409);
  result.execution = {runId:run.id,runnerSha,url:`https://github.com/${policy.runner.repository}/actions/runs/${run.id}`};
  if (run.status !== "completed") return {...result,status:"running",next:"poll_status"};
  if (run.conclusion !== "success") return {...result,status:"execution_failed",next:"inspect_execution_logs_and_retry"};
  const artifacts = await github(`${prefix}actions/runs/${run.id}/artifacts?per_page=100`);
  const matches = artifacts.artifacts?.filter(a => a.name === policy.runner.artifact && !a.expired) ?? [];
  if (matches.length !== 1) return {...result,status:"evidence_unavailable",next:"rerun_to_restore_retained_evidence"};
  const artifact = matches[0];
  requireValue(Number.isSafeInteger(artifact.id) && artifact.id > 0 &&
    /^sha256:[a-f0-9]{64}$/.test(artifact.digest) && artifact.size_in_bytes <= 65536,
    "Invalid artifact metadata.", 409);
  const zip = await github(`${prefix}actions/artifacts/${artifact.id}/zip`);
  requireValue(zip.length <= 65536 && artifact.digest === `sha256:${digest(zip)}`, "Artifact digest mismatch.", 409);
  const entries = unzipSync(zip, {filter:file => {
    requireValue(["receipt.json","provenance.json"].includes(file.name) && file.originalSize <= 8192,
      "Unexpected artifact entry or size.", 409);
    return true;
  }});
  requireValue(Object.keys(entries).length === 2 && entries["receipt.json"] && entries["provenance.json"], "Incomplete artifact.", 409);
  const raw = entries["receipt.json"];
  const receipt = JSON.parse(Buffer.from(raw).toString("utf8"));
  const provenance = JSON.parse(Buffer.from(entries["provenance.json"]).toString("utf8"));
  requireValue(digest(raw) === policy.receiptSha256 && provenance.receiptSha256 === digest(raw) &&
    provenance.runId === run.id && provenance.runnerSha === runnerSha && provenance.repository === policy.runner.repository,
    "Receipt provenance mismatch.", 409);
  requireValue(receipt.target && same(receipt.target,target) && receipt.evidence?.target && same(receipt.evidence.target,target) &&
    advancePR(receipt,policy.operation).status === "caller_reported_pass", "Behavior evidence is stale or unsuccessful.", 409);
  const ciRuns = await github(`repos/${policy.repository}/actions/runs?head_sha=${target.revision}&event=pull_request&per_page=10`);
  const ci = (ciRuns.workflow_runs ?? []).filter(ci => ci.head_sha === target.revision && ci.event === "pull_request" &&
    ci.repository?.full_name === policy.repository && Number.isSafeInteger(ci.id) && ci.id > 0).map(ci => ({
      runId:ci.id,headSha:ci.head_sha,status:ci.status,conclusion:ci.conclusion,
      url:`https://github.com/${policy.repository}/actions/runs/${ci.id}`,source:"github",scope:"ci_only"}));
  // Blob identities are immutable for these commits. Re-read PR refs last.
  // This catches collection-time changes, without claiming atomicity with a later merge.
  const latest = await github(`repos/${policy.repository}/pulls/${policy.pullRequest}`);
  if (latest.number !== policy.pullRequest || latest.state !== "open" || latest.merged ||
      [latest.head,latest.base].some(ref => ref?.repo?.full_name !== policy.repository) ||
      latest.head.sha !== target.revision || latest.base.sha !== target.baseRevision) {
    return {...result,status:"stale",next:"inspect_current_pr_and_rerun"};
  }
  return {...result,status:"awaiting_review",next:"maintainer_review_then_post_merge_regression",
    independentlyVerified:true,verificationScope:"github_provenance_and_paired_receipt",
    evidence:{positive:receipt.evidence.positive,negative:receipt.evidence.negative,
      receiptSha256:digest(raw),artifactId:artifact.id,artifactDigest:artifact.digest},
    ci};
}
