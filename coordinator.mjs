import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { advancePR, readGovernanceSkill } from "./workflow.mjs";
import { capabilityNames, executionRequirements, libraryVersion, librarySummary, skillByName } from "./skills.mjs";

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
  if (!response.ok) {
    const error = new GovernanceError(`GitHub returned HTTP ${response.status}; check repository access or retry later.`,response.status===404 ? 404 : 502);
    error.upstreamStatus = response.status;
    throw error;
  }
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
    requireValue(path === "user" || (typeof path === "string" && /^repos\/[\w.-]+\/[\w.-]+(?:\/|$)/.test(path) && !path.includes("..")), "Invalid GitHub path.");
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

// GitHub stores execution history and artifacts. No in-memory job state is relied on.
export async function verifyPilot(input, {github = githubClient(), runnerSha = process.env.GOVERNANCE_RUNNER_SHA ?? deployment.revision,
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

const repositoryPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_.-]+$/;
const targetProperties = {
  target:{type:"string",maxLength:2048,description:"GitHub PR/repository URL, or owner/repository."},
  repository:{type:"string",maxLength:200,description:"Repository in owner/name form; alternative to target."},
  pullRequest:{type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER},
  ref:{type:"string",minLength:1,maxLength:200,description:"Optional branch, tag or commit for repository governance."},
};
const tasks=["govern","investigate","explain","rationale","review","fix","feature","refactor","performance",
  "verify","maintain","formal_verify","formal_maintain","correct"];
const capabilitiesSchema={type:"array",uniqueItems:true,maxItems:capabilityNames.length,items:{enum:capabilityNames}};
const checkpointSchema = {type:"object",additionalProperties:false,required:["target","skillVersions"],properties:{
  target:{type:"object",additionalProperties:false,required:["repository","revision"],properties:{
    repository:{type:"string"},pullRequest:{type:"integer",minimum:1},revision:{type:"string",pattern:"^[a-f0-9]{40}$"},
    baseRevision:{type:"string",pattern:"^[a-f0-9]{40}$"},ref:{type:"string"}}},
  skillVersions:{type:"object",additionalProperties:{type:"string",pattern:"^[a-f0-9]{64}$"}},
  libraryVersion:{type:"string",pattern:"^[a-f0-9]{64}$"},task:{enum:tasks},
  capabilities:capabilitiesSchema,
  verificationPath:{type:"string",maxLength:500},
  summary:{type:"string",maxLength:2000},findings:{type:"array",maxItems:20,items:{type:"string",maxLength:500}},
}};
export const governanceInputSchema = {type:"object",additionalProperties:false,
  anyOf:[{required:["target"]},{required:["repository"]}],
  allOf:[
    {if:{required:["action"],properties:{action:{const:"record"}}},then:{required:["checkpoint","report"]}},
    {if:{required:["report"]},then:{required:["checkpoint"]}},
  ],properties:{...targetProperties,
    action:{enum:["inspect","start","resume","status","record"],default:"inspect"},
    task:{enum:tasks,default:"govern",description:"The user's intended work. verify/maintain discover existing project verification before choosing create or maintain. Omit to load the task router."},
    capabilities:capabilitiesSchema,
    verificationPath:{type:"string",maxLength:500,description:"Optional known project verification SKILL.md, relative to the target repository."},
    checkpoint:checkpointSchema,
    report:{type:"object",additionalProperties:false,required:["summary"],properties:{
      summary:{type:"string",maxLength:2000},findings:{type:"array",maxItems:20,items:{type:"string",maxLength:500}}}},
    runId:{type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER,
      description:"Optional legacy #231 evidence lookup only. Omit for normal PR/repository governance."},
  }};
export const skillInputSchema = {type:"object",additionalProperties:false,required:["name"],properties:{
  name:{type:"string",maxLength:200,description:"Plugin-qualified id from governance_list_skills, e.g. pstack/interrogate. Unique legacy names are accepted."},
  capabilities:capabilitiesSchema,...targetProperties}};
export const contextInputSchema = {type:"object",additionalProperties:false,
  anyOf:[{required:["target"]},{required:["repository"]}],properties:{...targetProperties,
    section:{enum:["overview","files","discussion","history","ci"],default:"overview"},
    path:{type:"string",maxLength:500,description:"Read a repository file/directory at the exact target revision."},
    side:{enum:["head","base"],default:"head"},page:{type:"integer",minimum:1,maximum:1000},
    historyPath:{type:"string",maxLength:500,description:"Optional file path filter for section=history."},
    limit:{type:"integer",minimum:1,maximum:30,default:20},
  }};

function fields(input, allowed) {
  requireValue(input && typeof input === "object" && !Array.isArray(input) &&
    Object.keys(input).every(key=>allowed.includes(key)),"Unexpected request fields.");
}

export function normalizeTarget(input) {
  requireValue(input && typeof input === "object","Provide a GitHub PR or repository target.");
  let selected;
  function parse(value) {
    requireValue(typeof value === "string" && value.length <= 2048,"Provide a GitHub URL or owner/repository.");
    if (repositoryPattern.test(value) && !value.includes("..")) return {repository:value};
    let url;
    try { url = new URL(value); } catch { throw new GovernanceError("Expected a GitHub PR URL, repository URL or owner/repository."); }
    requireValue(url.protocol === "https:" && url.hostname === "github.com" && !url.port && !url.username && !url.password,
      "Use an HTTPS github.com PR or repository URL.");
    const match = url.pathname.match(/^\/([A-Za-z0-9][A-Za-z0-9_.-]*)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:\/pull\/([1-9]\d*))?\/?$/);
    requireValue(match && !match[1].includes("..") && !match[2].includes(".."),"Expected a repository URL or /owner/repo/pull/number.");
    const target = {repository:`${match[1]}/${match[2]}`};
    if (match[3]) target.pullRequest = Number(match[3]);
    return target;
  }
  if (input.target !== undefined) selected = parse(input.target);
  if (input.repository !== undefined) {
    const alternate = parse(input.repository);
    requireValue(!selected || (selected.repository.toLowerCase() === alternate.repository.toLowerCase() &&
      (alternate.pullRequest === undefined || alternate.pullRequest === selected.pullRequest)),"Conflicting repository targets.");
    selected ??= alternate;
  }
  requireValue(selected,"Provide target or repository.");
  if (input.pullRequest !== undefined) {
    requireValue(positiveRequest(input.pullRequest) && (selected.pullRequest === undefined || selected.pullRequest === input.pullRequest),
      "Invalid or conflicting PR number.");
    selected.pullRequest = input.pullRequest;
  }
  if (selected.pullRequest !== undefined) requireValue(positiveRequest(selected.pullRequest),"Invalid PR number.");
  if (input.ref !== undefined) {
    requireValue(typeof input.ref === "string" && /^[\w./-]{1,200}$/.test(input.ref) && !input.ref.includes("..") &&
      selected.pullRequest === undefined,"ref is available for repository targets; PR revisions come from GitHub.");
    selected.ref = input.ref;
  }
  return selected;
}
const positiveRequest = value => Number.isSafeInteger(value) && value > 0;

async function targetSnapshot(selection, get) {
  const prefix = `repos/${selection.repository}`;
  let repository, pr, revision, baseRevision;
  if (selection.pullRequest !== undefined) {
    pr = await get(`${prefix}/pulls/${selection.pullRequest}`);
    requireValue(pr.number === selection.pullRequest && pr.base?.repo?.full_name?.toLowerCase() === selection.repository.toLowerCase() &&
      sha(pr.head?.sha) && sha(pr.base?.sha),"GitHub returned an inconsistent PR identity.",502);
    repository = pr.base.repo;
    revision = pr.head.sha;
    baseRevision = pr.base.sha;
  } else {
    repository = await get(prefix);
    requireValue(repository.full_name?.toLowerCase() === selection.repository.toLowerCase() &&
      typeof repository.default_branch === "string","GitHub returned an inconsistent repository identity.",502);
    revision = (await get(`${prefix}/commits/${encodeURIComponent(selection.ref ?? repository.default_branch)}`)).sha;
    requireValue(sha(revision),"GitHub did not return a commit for this repository.",502);
  }
  const target = {repository:repository.full_name,...(pr ? {pullRequest:pr.number,baseRevision} :
    {ref:selection.ref ?? repository.default_branch}),revision};
  const sourceRepository = pr?.head?.repo?.full_name ?? repository.full_name;
  requireValue(repositoryPattern.test(sourceRepository),"PR source repository is unavailable.",502);
  return {target,sourceRepository,overview:pr ? {
    kind:"pull_request",url:`https://github.com/${target.repository}/pull/${pr.number}`,title:pr.title,
    description:(pr.body ?? "").slice(0,8000),descriptionTruncated:(pr.body?.length ?? 0)>8000,
    state:pr.merged ? "merged" : pr.state,draft:Boolean(pr.draft),headBranch:pr.head.ref,baseBranch:pr.base.ref,
    changedFiles:pr.changed_files,additions:pr.additions,deletions:pr.deletions,mergeRevision:pr.merged ? pr.merge_commit_sha : null,
  } : {kind:"repository",url:`https://github.com/${target.repository}`,description:repository.description,
    defaultBranch:repository.default_branch,private:Boolean(repository.private)}};
}

function pageRequest(input) {
  const page=input.page ?? 1,limit=input.limit ?? 20;
  requireValue(positiveRequest(page) && page<=1000 && positiveRequest(limit) && limit<=30,"Use page >= 1 and limit between 1 and 30.");
  return {page,limit};
}
async function instructionFiles(snapshot,get) {
  const files = await get(`repos/${snapshot.sourceRepository}/contents?ref=${snapshot.target.revision}`);
  requireValue(Array.isArray(files),"Repository root is unavailable.",502);
  return files.filter(file=>/^(AGENTS?\.md|README(?:\.[\w-]+)?|docs)$/i.test(file.name)).map(file=>({
    path:file.path,type:file.type,sha:file.sha,
    readWith:{tool:"governance_read_context",arguments:{repository:snapshot.target.repository,
      ...(snapshot.target.pullRequest ? {pullRequest:snapshot.target.pullRequest} : {ref:snapshot.target.revision}),path:file.path}},
  }));
}

export function getSkill(input) {
  fields(input,["name","capabilities",...Object.keys(targetProperties)]);
  const skill = readGovernanceSkill(input.name,input.capabilities);
  return {...skill,...(input.target !== undefined || input.repository !== undefined ? {target:normalizeTarget(input)} : {}),
    executor:"calling_ai",instructions:"Read this complete Skill, then use the target context and your authorized tools. Follow the target repository's instructions. Record observed evidence and carry unresolved findings into the next checkpoint."};
}

export async function readContext(input,{github=githubClient()}={}) {
  fields(input,[...Object.keys(targetProperties),"section","path","side","page","limit","historyPath"]);
  const selection=normalizeTarget(input),snap=await targetSnapshot(selection,github);
  const {page,limit}=pageRequest(input);
  requireValue(input.side === undefined || ["head","base"].includes(input.side),"Choose head or base.");
  if (input.path !== undefined) {
    requireValue(typeof input.path === "string" && input.path.length<=500 && !input.path.startsWith("/") &&
      !input.path.includes("\\") && !input.path.split("/").some(part=>["..",".git",""].includes(part)),"Use a relative repository path without traversal.");
    requireValue(input.side !== "base" || snap.target.baseRevision,"A base side is available only for PR targets.");
    const revision=input.side === "base" ? snap.target.baseRevision : snap.target.revision;
    const repository=input.side === "base" ? snap.target.repository : snap.sourceRepository;
    const file=await github(`repos/${repository}/contents/${input.path.split("/").map(encodeURIComponent).join("/")}?ref=${revision}`);
    if (Array.isArray(file)) return {target:snap.target,path:input.path,revision,entries:file.slice((page-1)*limit,page*limit)
      .map(file=>({path:file.path,type:file.type,sha:file.sha})),page,limit,hasMore:file.length>page*limit};
    requireValue(file.type === "file" && file.path === input.path && sha(file.sha),"Requested file is unavailable.",502);
    if (file.encoding !== "base64" || typeof file.content !== "string" || file.size>200000) {
      return {target:snap.target,path:file.path,revision,sha:file.sha,status:"content_unavailable",next:"read_with_authorized_repository_tools"};
    }
    const bytes=Buffer.from(file.content,"base64");
    requireValue(!bytes.includes(0),"This context tool reads text files only.");
    const content=bytes.toString("utf8");
    return {target:snap.target,path:file.path,revision,sha:file.sha,content:content.slice(0,30000),truncated:content.length>30000};
  }
  const section=input.section ?? "overview";
  requireValue(["overview","files","discussion","history","ci"].includes(section),"Choose overview, files, discussion, history or ci.");
  if (section === "overview") return {...snap,sourceRepository:snap.sourceRepository,instructions:await instructionFiles(snap,github),library:librarySummary};
  if (section === "history") {
    requireValue(input.historyPath===undefined || typeof input.historyPath==="string" && input.historyPath.length<=500 &&
      !input.historyPath.startsWith("/") && !input.historyPath.includes("\\") && !input.historyPath.split("/").includes(".."),"Use a relative historyPath.");
    const commits=await github(`repos/${snap.sourceRepository}/commits?sha=${snap.target.revision}&per_page=${limit}&page=${page}`+
      (input.historyPath ? `&path=${encodeURIComponent(input.historyPath)}` : ""));
    requireValue(Array.isArray(commits),"Commit history is unavailable.",502);
    return {target:snap.target,commits:commits.map(c=>({sha:c.sha,message:c.commit?.message?.slice(0,8000),
      truncated:(c.commit?.message?.length??0)>8000,author:c.author?.login??c.commit?.author?.name,
      date:c.commit?.author?.date,url:c.html_url,parents:c.parents?.map(p=>p.sha)})),page,limit,hasMore:commits.length===limit};
  }
  if (section === "files") {
    requireValue(snap.target.pullRequest,"Changed files are available for PR targets; use path for repository directories.");
    const files=await github(`repos/${snap.target.repository}/pulls/${snap.target.pullRequest}/files?per_page=${limit}&page=${page}`);
    requireValue(Array.isArray(files),"PR file list is unavailable.",502);
    return {target:snap.target,files:files.map(file=>({path:file.filename,previousPath:file.previous_filename,
      status:file.status,sha:file.sha,additions:file.additions,deletions:file.deletions,patch:file.patch?.slice(0,10000) ?? null,
      patchTruncated:!file.patch || file.patch.length>10000})),page,limit,hasMore:files.length===limit};
  }
  if (section === "discussion") {
    requireValue(snap.target.pullRequest,"Discussion is available for PR targets.");
    const prefix=`repos/${snap.target.repository}`;
    const [comments,reviews,inline]=await Promise.all([
      github(`${prefix}/issues/${snap.target.pullRequest}/comments?per_page=${limit}&page=${page}`),
      github(`${prefix}/pulls/${snap.target.pullRequest}/reviews?per_page=${limit}&page=${page}`),
      github(`${prefix}/pulls/${snap.target.pullRequest}/comments?per_page=${limit}&page=${page}`),
    ]);
    requireValue([comments,reviews,inline].every(Array.isArray),"PR conversation is unavailable.",502);
    const present=comment=>({id:comment.id,author:comment.user?.login,body:comment.body?.slice(0,4000),
      truncated:(comment.body?.length ?? 0)>4000,url:comment.html_url,state:comment.state,path:comment.path,
      line:comment.line,updatedAt:comment.updated_at ?? comment.submitted_at});
    return {target:snap.target,comments:comments.map(present),reviews:reviews.map(present),inlineComments:inline.map(present),
      page,limit,hasMore:[comments,reviews,inline].some(list=>list.length===limit)};
  }
  const prefix=`repos/${snap.target.repository}`,query=`per_page=${limit}&page=${page}`;
  const [runs,checks,statuses]=await Promise.all([
    github(`${prefix}/actions/runs?head_sha=${snap.target.revision}&${query}`),
    github(`${prefix}/commits/${snap.target.revision}/check-runs?${query}`),
    github(`${prefix}/commits/${snap.target.revision}/statuses?${query}`),
  ]);
  requireValue(Array.isArray(runs.workflow_runs)&&Array.isArray(checks.check_runs)&&Array.isArray(statuses),"CI metadata is unavailable.",502);
  return {target:snap.target,runs:runs.workflow_runs.map(run=>({id:run.id,name:run.name,headSha:run.head_sha,
    status:run.status,conclusion:run.conclusion,url:run.html_url,scope:"ci_only"})),
    checks:checks.check_runs.map(check=>({id:check.id,name:check.name,status:check.status,conclusion:check.conclusion,
      headSha:check.head_sha,url:check.html_url,detailsUrl:check.details_url,scope:"ci_only"})),
    statuses:statuses.map(status=>({id:status.id,name:status.context,state:status.state,url:status.target_url,
      description:status.description,scope:"ci_only"})),page,limit,
    hasMore:[runs.workflow_runs,checks.check_runs,statuses].some(items=>items.length===limit)};
}

async function verificationContext(snap,get,kind,explicitPath) {
  const prefix=`repos/${snap.sourceRepository}`,roots=[".cursor/skills/",".claude/skills/",".agents/skills/",".codex/skills/","skills/"];
  if(explicitPath!==undefined) requireValue(typeof explicitPath==="string" && explicitPath.length<=500 &&
    !explicitPath.startsWith("/") && !explicitPath.includes("\\") && !explicitPath.split("/").some(p=>["..",".git",""].includes(p)) &&
    explicitPath.endsWith("/SKILL.md"),"Use a relative verificationPath ending in /SKILL.md.");
  try {
    let providedFile;
    let tree;
    if(explicitPath) {
      const featurePath=explicitPath.slice(0,-"SKILL.md".length)+"features";
      const featureFiles=kind==="formal" ? Promise.resolve([]) : get(`${prefix}/contents/${featurePath.split("/").map(encodeURIComponent).join("/")}?ref=${snap.target.revision}`)
        .catch(error=>{if(error instanceof GovernanceError && error.upstreamStatus===404) return [];throw error;});
      const [file,features]=await Promise.all([
        get(`${prefix}/contents/${explicitPath.split("/").map(encodeURIComponent).join("/")}?ref=${snap.target.revision}`),featureFiles]);
      requireValue(Array.isArray(features),"Verification feature map is unavailable.",502);
      providedFile=file;
      tree={truncated:false,tree:[{path:explicitPath,type:"blob",sha:file.sha},...features.filter(f=>f.type==="file")
        .map(f=>({path:f.path,type:"blob",sha:f.sha}))]};
    } else tree=await get(`${prefix}/git/trees/${snap.target.revision}?recursive=1`);
    requireValue(Array.isArray(tree.tree),"Verification discovery returned no file tree.",502);
    if(tree.truncated) return {status:"incomplete",kind,reason:"github_tree_truncated",searchedRoots:roots,candidates:[]};
    const files=tree.tree.filter(f=>f.type==="blob"),paths=new Set(files.map(f=>f.path));
    const candidates=explicitPath ? files.filter(f=>f.path===explicitPath) : files.filter(f=>
      roots.some(root=>f.path.startsWith(root) && /^[^/]+\/SKILL\.md$/.test(f.path.slice(root.length))));
    if(candidates.length>30) return {status:"incomplete",kind,reason:"too_many_project_skills",searchedRoots:roots,candidates:[]};
    if(explicitPath && candidates.length===0) return {status:"incomplete",kind,reason:"requested_verification_not_found",candidates:[]};
    const found=await Promise.all(candidates.map(async candidate=>{
      const file=providedFile??await get(`${prefix}/contents/${candidate.path.split("/").map(encodeURIComponent).join("/")}?ref=${snap.target.revision}`);
      requireValue(file.type==="file" && file.path===candidate.path && sha(file.sha) && file.sha===candidate.sha &&
        file.encoding==="base64" && typeof file.content==="string" && file.size<=200000,"Project skill content unavailable.",502);
      const content=Buffer.from(file.content,"base64").toString("utf8"),folder=candidate.path.slice(0,-"SKILL.md".length);
      const behavior=/^#{1,3}\s+[^\n]*\blaunch\b/im.test(content) && /^#{1,3}\s+[^\n]*\bdriv(?:e|ing)\b/im.test(content) &&
        [...paths].some(p=>p.startsWith(folder+"features/")&&p.endsWith(".md"));
      const formal=/(?:\bTLA\+|\b(?:TLC|model.check(?:er|ing)|Lean|Dafny|Kani|Verus|CBMC|SMT|SPIN)\b)/i.test(content) &&
        /\b(?:invariant|propert(?:y|ies)|assumptions|sync commit|coverage|covered code)\b/i.test(content) && /```/.test(content);
      return (kind==="behavioral"?behavior:formal) ? {path:candidate.path,sha:file.sha,classification:kind,
        basis:"source_sections_and_files",executionVerified:false} : null;
    }));
    const classified=found.filter(Boolean);
    return {status:!classified.length&&candidates.length ? "incomplete" : "complete",kind,
      ...(!classified.length&&candidates.length ? {reason:"project_skills_need_client_classification"} : {}),
      searchedRoots:explicitPath ? [explicitPath] : roots,candidates:classified,
      inspected:candidates.map(f=>({path:f.path,sha:f.sha})),executionVerified:false};
  } catch(error) {
    if(!(error instanceof GovernanceError)) throw error;
    return {status:"incomplete",kind,reason:"repository_context_unavailable",message:error.message,candidates:[]};
  }
}

async function selectWorkflow(input,snap,get,task) {
  const playbooks={investigate:"investigation",fix:"bug-fix",feature:"feature",refactor:"refactoring",performance:"perf-issue"};
  const named={investigate:"how",explain:"how",rationale:"why",review:"interrogate",correct:"correct"};
  let name=named[task]??"poteto-mode",reason="user_task",verification;
  if(["verify","maintain","formal_verify","formal_maintain"].includes(task)) {
    const formal=task.startsWith("formal_");
    verification=await verificationContext(snap,get,formal?"formal":"behavioral",input.verificationPath??input.checkpoint?.verificationPath);
    name=verification.status==="incomplete" ? "how" : verification.candidates.length ?
      formal?"maintain-formal-verification-skill":"maintain-verification-skill" :
      formal?"create-formal-verification-skill":"create-verification-skill";
    reason=verification.status==="incomplete" ? "verification_discovery_incomplete" : verification.candidates.length ?
      "project_verification_candidate_found" : "no_project_verification_in_searched_locations";
  }
  const playbook=playbooks[task]??(task==="govern"&&input.action==="resume"?"session-pickup":undefined);
  return {skill:skillByName(`pstack/${name}`),reason,verification,...(playbook?{playbook:{
    tool:"governance_read_resource",arguments:{path:`pstack/skills/poteto-mode/playbooks/${playbook}.md`}}}:{})};
}

export async function govern(input,options={}) {
  fields(input,[...Object.keys(targetProperties),"action","task","capabilities","verificationPath","checkpoint","report","runId"]);
  const selection=normalizeTarget(input),action=input.action ?? "inspect";
  requireValue(["inspect","start","resume","status","record"].includes(action),"Choose inspect, start, resume, status or record.");
  if(action==="record" || input.report!==undefined)
    requireValue(input.checkpoint!==undefined,"Recording a report requires the checkpoint from the reviewed target; start the task first.");
  executionRequirements([],input.capabilities);
  if(input.verificationPath!==undefined) requireValue(typeof input.verificationPath==="string" && input.verificationPath.length<=500 &&
    !input.verificationPath.startsWith("/") && !input.verificationPath.includes("\\") &&
    !input.verificationPath.split("/").some(p=>["..",".git",""].includes(p)) && input.verificationPath.endsWith("/SKILL.md"),
    "Use a relative verificationPath ending in /SKILL.md.");
  if (input.runId !== undefined) {
    requireValue(action === "status","runId is an optional legacy evidence lookup; omit it for normal governance.");
    return verifyPilot({...selection,action,runId:input.runId},options);
  }
  const snap=await targetSnapshot(selection,options.github ?? githubClient());
  const previous=input.checkpoint;
  if (previous !== undefined) {
    fields(previous,["target","skillVersions","libraryVersion","task","capabilities","verificationPath","summary","findings"]);
    executionRequirements([],previous.capabilities);
    requireValue(previous.target && typeof previous.target === "object" && !Array.isArray(previous.target) &&
      typeof previous.target.repository === "string" && sha(previous.target.revision) &&
      previous.skillVersions && typeof previous.skillVersions === "object" && !Array.isArray(previous.skillVersions) &&
      Object.keys(previous.skillVersions).length<=150 && Object.entries(previous.skillVersions).every(([k,v])=>k.length<=200&&/^[a-f0-9]{64}$/.test(v)) &&
      (previous.libraryVersion===undefined || /^[a-f0-9]{64}$/.test(previous.libraryVersion)) &&
      (previous.task===undefined || tasks.includes(previous.task)),"Use a checkpoint returned by governance_workflow.");
    requireValue((previous.summary===undefined || typeof previous.summary === "string" && previous.summary.length<=2000) &&
      (previous.findings===undefined || Array.isArray(previous.findings) && previous.findings.length<=20 &&
        previous.findings.every(item=>typeof item === "string" && item.length<=500)),"Invalid checkpoint report.");
    fields(previous.target,["repository","revision","pullRequest","baseRevision","ref"]);
    requireValue(repositoryPattern.test(previous.target.repository) &&
      (previous.target.baseRevision===undefined || sha(previous.target.baseRevision)) &&
      (previous.target.pullRequest===undefined || positiveRequest(previous.target.pullRequest)) &&
      (previous.target.ref===undefined || typeof previous.target.ref==="string" && previous.target.ref.length<=200) &&
      (previous.verificationPath===undefined || typeof previous.verificationPath==="string" && previous.verificationPath.length<=500),
      "Invalid checkpoint target or verification path.");
  }
  const task=input.task??previous?.task??"govern";
  requireValue(tasks.includes(task),"Choose a task from the tool schema.");
  const selected=await selectWorkflow(input,snap,options.github??githubClient(),task);
  const versions={[selected.skill.id]:selected.skill.sha256};
  const changed=Boolean(previous && (!same(previous.target,snap.target) || !same(previous.skillVersions,versions) ||
    previous.libraryVersion!==libraryVersion || (previous.task??"govern")!==task));
  const report=input.report;
  if (report !== undefined) {
    fields(report,["summary","findings"]);
    requireValue(typeof report.summary === "string" && report.summary.length<=2000 &&
      (report.findings===undefined || (Array.isArray(report.findings) && report.findings.length<=20 &&
        report.findings.every(item=>typeof item === "string" && item.length<=500))),"Use a short summary and up to 20 textual findings.");
  }
  requireValue(action !== "record" || report,"record requires the caller's report.");
  const checkpoint={target:snap.target,skillVersions:versions,libraryVersion,task};
  const capabilities=input.capabilities??previous?.capabilities;
  if(capabilities!==undefined) checkpoint.capabilities=[...capabilities];
  const verificationPath=input.verificationPath??previous?.verificationPath;
  if(verificationPath!==undefined) checkpoint.verificationPath=verificationPath;
  const retained=changed ? undefined : (report ?? previous);
  if (retained?.summary !== undefined) checkpoint.summary=retained.summary;
  if (retained?.findings !== undefined) checkpoint.findings=retained.findings;
  const execution=executionRequirements(selected.skill.requirements,capabilities);
  if(input.capabilities===undefined && capabilities!==undefined) {
    execution.evidence="checkpoint_capabilities";
    // Keep unresolved gaps, but do not promote historical availability to a current declaration.
    if(execution.status==="reported_available") execution.status="unreported";
  }
  return {target:snap.target,overview:snap.overview,status:changed ? "context_changed" :
      selected.verification?.status==="incomplete" ? "context_required" : execution.status==="capability_required" ? "capability_required" :
      action === "record" ? "caller_reported" : action === "inspect" || action === "status" ? "ready" : "in_progress",
    executor:"calling_ai",independentlyVerified:false,checkpoint,checkpointStorage:"caller",
    ...(changed ? {previousCheckpoint:previous,previousCoverage:"unverified"} : {}),
    ...(report ? {reportSource:"caller_reported"} : {}),
    instructions:await instructionFiles(snap,options.github ?? githubClient()),library:librarySummary,skills:[selected.skill],task,execution,
    routing:{reason:selected.reason,...(selected.playbook?{playbook:selected.playbook}:{})},
    ...(selected.verification?{verification:selected.verification}:{}),
    next:{tool:"governance_get_skill",arguments:{name:selected.skill.id,repository:snap.target.repository,
      ...(input.capabilities!==undefined?{capabilities:input.capabilities}:{}),
      ...(snap.target.pullRequest ? {pullRequest:snap.target.pullRequest} : {ref:snap.target.revision})}},
    workflow:["Read repository instructions and relevant source with governance_read_context.",
      "Load the appropriate complete Skill with governance_get_skill; the calling AI performs the analysis and authorized work.",
      "Verify concrete observations with the caller's tools. Distinguish observed checks from plans and reports.",
      "Return a checkpoint with findings and evidence references; preserve it in the caller's workspace or repository for future governance."]};
}
