import { readGovernanceSkill, capabilityNames, capabilityStatesSchema, executionRequirements, resolveExecution, libraryVersion, librarySummary, skillByName, skillUsage, taskWorkflows } from "./skills.mjs";
import { createHash } from "node:crypto";
import { fingerprint, projectPlan, executionCoverage, compositionCoverage, validateExecution, validateSelection, validateWorkspace, workspaceSchema, executionSchema, projectFeaturesSchema, projectComponentsSchema, inputVersionsSchema } from "./project-verification.mjs";
import { askUser, selectChecks, checkProgress, impactSchema, choiceSchema, savedSelectionSchema, checkResultsSchema } from "./check-selection.mjs";
import { compareCollections, makeRecoveryPackage, checkpointHash } from "../scripts/verify-project.mjs";

const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
export class GovernanceError extends Error {
  constructor(message, status = 400, diagnostics) {
    super(message); this.status = status;
    if(diagnostics) { this.diagnostics=diagnostics; this.upstreamStatus=diagnostics.upstreamStatus; }
  }
}
export const errorDetails = error => error instanceof GovernanceError ?
  {error:error.message,...(error.diagnostics?{diagnostics:error.diagnostics}:{})} : {error:"Dependency unavailable; retry or inspect the service build."};
function requireValue(condition, message, status, diagnostics) {
  if (!condition) throw new GovernanceError(message, status, diagnostics);
}
function argumentError(path, message) {
  throw new GovernanceError(`${path}: ${message}`,400,{code:"invalid_arguments",issues:[{path,message}]});
}
// Check the advertised field shapes before any network access; semantic checks remain below.
function validateArguments(value,schema,path="arguments") {
  const types=schema.type===undefined?[]:[schema.type].flat();
  const matches=type=>type==="null"?value===null:type==="array"?Array.isArray(value):type==="object"?
    value!==null && typeof value==="object" && !Array.isArray(value):type==="integer"?Number.isSafeInteger(value):typeof value===type;
  if(types.length && !types.some(matches))argumentError(path,`expected ${types.join(" or ")}`);
  if(schema.enum && !schema.enum.includes(value))argumentError(path,`expected one of ${schema.enum.join(", ")}`);
  if(Object.hasOwn(schema,"const") && value!==schema.const)argumentError(path,`expected ${schema.const}`);
  if(typeof value==="string") {
    if(schema.minLength!==undefined && value.trim().length<schema.minLength)argumentError(path,`minimum length ${schema.minLength}`);
    if(schema.maxLength!==undefined && value.length>schema.maxLength)argumentError(path,`maximum length ${schema.maxLength}`);
    if(schema.pattern && !new RegExp(schema.pattern).test(value))argumentError(path,`must match ${schema.pattern}`);
  }
  if(typeof value==="number" && (value<(schema.minimum??-Infinity) || value>(schema.maximum??Infinity)))
    argumentError(path,`expected ${schema.minimum??"-Infinity"}..${schema.maximum??"Infinity"}`);
  if(Array.isArray(value)) {
    if(value.length<(schema.minItems??0) || value.length>(schema.maxItems??Infinity))argumentError(path,`expected ${schema.minItems??0}..${schema.maxItems??"unbounded"} items`);
    if(schema.uniqueItems && new Set(value).size!==value.length)argumentError(path,"Use distinct items.");
    if(schema.items)value.forEach((item,index)=>validateArguments(item,schema.items,`${path}[${index}]`));
  } else if(value && typeof value==="object") {
    for(const key of schema.required??[])if(value[key]===undefined)argumentError(path==="arguments"?key:`${path}.${key}`,"required");
    for(const [key,item] of Object.entries(value)) {
      if(item===undefined)continue;
      const child=schema.properties?.[key]??schema.additionalProperties,field=path==="arguments"?key:`${path}.${key}`;
      if(child===false)argumentError(field,"Unexpected field");
      if(child && typeof child==="object")validateArguments(item,child,field);
    }
  }
}
const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => a[k] === b[k]);

const anonymousGithub = new WeakMap();
function retryAfterSeconds(response) {
  const retry = response.headers.get("retry-after"), reset = response.headers.get("x-ratelimit-reset");
  const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : reset && /^\d+$/.test(reset) ? Number(reset)-Date.now()/1000 : 60;
  return Math.max(1,Math.min(3600,Math.ceil(seconds)));
}

async function bounded(response, limit, request = {}) {
  if (!response.ok) {
    const status=response.status,rateLimited=status===429 || status===403 &&
      (response.headers.get("x-ratelimit-remaining")==="0" || response.headers.has("retry-after"));
    const requestId=response.headers.get("x-github-request-id");
    throw new GovernanceError(`GitHub returned HTTP ${status}.`,rateLimited?429:status===404?404:502,{
      ...request,code:rateLimited?"github_rate_limited":status===404?"github_not_found_or_inaccessible":status===401?"github_authentication_failed":
        status===403?"github_access_forbidden":status>=500?"github_unavailable":"github_request_failed",upstreamStatus:status,
      ...(requestId && /^[\w:-]{1,100}$/.test(requestId)?{requestId}:{}),retryable:rateLimited || status>=500,
      ...(rateLimited?{retryAfterSeconds:retryAfterSeconds(response)}:{}),
      possibleCauses:status===404?["repository_or_pull_request_missing","credential_repository_access","ref_or_path_missing"]:
        status===401?["credential_invalid_or_expired"]:rateLimited?["upstream_rate_limit"]:status===403?["credential_repository_access","organization_policy"]:["upstream_failure"],
      nextActions:["Check the selected repository, PR, ref and the access of the credential used by this MCP request.",
        "For private access, configure X-Governance-Github-Token in the MCP client's secret headers and call governance_check_access with the target. Never put credentials in tool arguments or chat.",
        "Use externalContext with fixed revisions and evidence from an authorized local checkout to continue without GitHub context."],
    });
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
  let shared;
  if (!token) {
    shared = anonymousGithub.get(fetcher);
    if (!shared) {
      shared = {cache:new Map(),pending:new Map(),bytes:0,blockedUntil:0};
      anonymousGithub.set(fetcher,shared);
    }
  }
  return async (path, body) => {
    requireValue(body===undefined,"The governance GitHub client is read-only.");
    requireValue(path === "user" || (typeof path === "string" && /^repos\/[\w.-]+\/[\w.-]+(?:\/|$)/.test(path) && !path.includes("..")), "Invalid GitHub path.");
    const headers = {accept:"application/vnd.github+json", "x-github-api-version":"2022-11-28"};
    if (token) headers.authorization = `Bearer ${token}`;
    const parts=path.split(/[/?]/),request={stage:path==="user"?"identity":parts[3]==="pulls"?"pull_request":parts[3]==="commits"?"commit":
      parts[3]==="contents"?"repository_content":parts[3]==="git"?"repository_tree":parts[3]==="actions"?"actions":parts[3]?"repository_context":"repository",
      ...(parts[0]==="repos"?{repository:`${parts[1]}/${parts[2]}`} : {}),authentication:token?"provided":"not_provided"};
    const load = async () => {
      let response;
      try {
        response = await fetcher(`https://api.github.com/${path}`, {
          method:"GET", headers,redirect:"manual", signal:AbortSignal.timeout(15000),
        });
      } catch(error) {
        throw new GovernanceError("GitHub request could not complete.",502,{...request,
          code:["TimeoutError","AbortError"].includes(error.name)?"github_timeout":"github_network_error",retryable:true});
      }
      if (shared && (response.status===429 || response.status===403 && response.headers.has("retry-after") ||
          response.headers.get("x-ratelimit-remaining")==="0")) {
        shared.blockedUntil = Math.max(shared.blockedUntil,Date.now()+retryAfterSeconds(response)*1000);
      }
      if (path.endsWith("/zip")) {
        requireValue(response.status === 302, "Artifact download unavailable; rerun verification.", 502);
        const url = new URL(response.headers.get("location"));
        requireValue(url.protocol === "https:" && !url.username && !url.password &&
          /(?:\.blob\.core\.windows\.net|\.actions\.githubusercontent\.com)$/.test(url.hostname), "Unexpected artifact host.", 502);
        return bounded(await fetcher(url, {redirect:"error", signal:AbortSignal.timeout(15000)}), 65536);
      }
      if (response.status === 204) return null;
      let raw;
      try { raw=await bounded(response, 2_000_000,request); }
      catch(error) {
        if(error instanceof GovernanceError) throw error;
        throw new GovernanceError("GitHub response could not be read.",502,{...request,
          code:["TimeoutError","AbortError"].includes(error.name)?"github_timeout":"github_network_error",retryable:true});
      }
      try { return JSON.parse(raw.toString("utf8")); }
      catch { throw new GovernanceError("GitHub returned invalid JSON.",502,{...request,code:"github_invalid_response",retryable:true}); }
    };
    if (!shared) return load();
    // Never cache mutable PR refs, branches, discussions or CI; drift checks must reread them.
    const refs = new URLSearchParams(path.split("?")[1]).getAll("ref");
    const fixed = /^repos\/[^/]+\/[^/]+\/(?:git\/(?:blobs|trees)|commits)\/[a-f0-9]{40}(?:\?[^#]*)?$/.test(path) ||
      /^repos\/[^/]+\/[^/]+\/compare\/[a-f0-9]{40}\.\.\.[a-f0-9]{40}(?:\?[^#]*)?$/.test(path) ||
      /^repos\/[^/]+\/[^/]+\/contents(?:\/[^?]*)?\?/.test(path) && refs.length===1 && /^[a-f0-9]{40}$/.test(refs[0]);
    const cached = shared.cache.get(path);
    if (cached) {
      if (cached.expires > Date.now()) return JSON.parse(cached.raw);
      shared.cache.delete(path); shared.bytes -= cached.bytes;
    }
    if (shared.pending.has(path)) {
      const data = await shared.pending.get(path);
      return Buffer.isBuffer(data) ? Buffer.from(data) : structuredClone(data);
    }
    requireValue(shared.blockedUntil<=Date.now(),"Public GitHub quota is temporarily exhausted; retry later or use externalContext.",429,
      {...request,code:"github_rate_limited",retryable:true,retryAfterSeconds:Math.max(1,Math.ceil((shared.blockedUntil-Date.now())/1000))});
    requireValue(shared.pending.size<16,"Too many public GitHub requests; retry later or use externalContext.",429,
      {...request,code:"github_concurrency_limited",retryable:true,retryAfterSeconds:1});
    const pending = load();
    shared.pending.set(path,pending);
    try {
      const data = await pending;
      if (fixed) {
        const raw = JSON.stringify(data), bytes = Buffer.byteLength(raw);
        while (shared.cache.size && (shared.cache.size>=64 || shared.bytes+bytes>4_000_000)) {
          const oldest = shared.cache.keys().next().value;
          shared.bytes -= shared.cache.get(oldest).bytes; shared.cache.delete(oldest);
        }
        if (bytes<=4_000_000) {shared.cache.set(path,{raw,bytes,expires:Date.now()+60000}); shared.bytes+=bytes;}
      }
      return Buffer.isBuffer(data) ? Buffer.from(data) : structuredClone(data);
    } finally {shared.pending.delete(path);}
  };
}

const repositoryPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_.-]+$/;
const targetProperties = {
  target:{type:"string",maxLength:2048,description:"GitHub PR/repository URL, or owner/repository."},
  repository:{type:"string",maxLength:200,description:"Repository in owner/name form; alternative to target."},
  pullRequest:{type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER},
  ref:{type:"string",minLength:1,maxLength:200,description:"Optional branch, tag or commit for repository governance."},
};
const tasks=Object.keys(taskWorkflows);
const capabilitiesSchema={type:"array",uniqueItems:true,maxItems:capabilityNames.length,items:{enum:capabilityNames}};
const additionalSkillsSchema={type:"array",uniqueItems:true,maxItems:6,items:{type:"string",maxLength:200}};
const sharedEvidenceSchema={type:"array",maxItems:64,items:{type:"object",additionalProperties:false,required:["id","kind","summary","reference"],properties:{
  id:{type:"string",pattern:"^[a-z][a-z0-9_.-]{0,99}$"},kind:{enum:["observation","command","result"]},
  summary:{type:"string",minLength:1,maxLength:1000},reference:{type:"string",minLength:1,maxLength:500},
  command:{type:"array",minItems:1,maxItems:40,items:{type:"string",maxLength:500}},exitCode:{type:["integer","null"]},sha256:{type:"string",pattern:"^[a-f0-9]{64}$"}}}};
const responseModeSchema={enum:["full","compact","recovery"],description:"status/record default to compact. full reads the plan; recovery returns one directly savable recovery package with fixed versions, completed steps, evidence paths and a resume request."};
const stepsSchema={type:"array",maxItems:16,items:{type:"object",additionalProperties:false,
  required:["skill","sha256","status","outputs"],properties:{
    skill:{type:"string",maxLength:200},sha256:{type:"string",pattern:"^[a-f0-9]{64}$"},status:{enum:["completed","blocked"]},
    blockedOn:{type:"string",enum:["code","audit"],description:"For a blocked step, explicitly distinguish unfinished code work from transcript/cross-vendor audit. Audit-only blocking still requires every code output."},
    outputs:{type:"array",maxItems:12,items:{type:"object",additionalProperties:false,required:["name"],anyOf:[{required:["summary","evidence"]},{required:["evidenceRefs"]}],properties:{
      name:{type:"string",maxLength:100},summary:{type:"string",minLength:1,maxLength:1000},
      evidence:{type:"array",minItems:1,maxItems:4,items:{type:"string",minLength:1,maxLength:500}},
      evidenceRefs:{type:"array",minItems:1,maxItems:4,uniqueItems:true,items:{type:"string",pattern:"^[a-z][a-z0-9_.-]{0,99}$"}},
    }}},
  }}};
const projectCheckpointSchema={type:"object",additionalProperties:false,required:["identity","features","components","inputVersions"],properties:{
  identity:{type:"string",pattern:"^[a-f0-9]{64}$"},features:projectFeaturesSchema,components:projectComponentsSchema,inputVersions:inputVersionsSchema,
}};
const evidenceSchema={type:"array",maxItems:4,items:{type:"string",minLength:1,maxLength:500}};
const coverageCategories=["source","synthetic","database","http","browser","ci"];
const requiredCheckNames=[...coverageCategories,"remote_lean"];
const requiredChecksSchema={type:"array",maxItems:7,uniqueItems:true,items:{enum:requiredCheckNames},
  description:"User-required verification: evidence categories and/or remote_lean. Method completion cannot discharge these checks. Omission on resume preserves the checkpoint declaration."};
const coverageSchema={type:"array",maxItems:6,items:{type:"object",additionalProperties:false,required:["category","status","summary","evidence"],properties:{
  category:{enum:coverageCategories},status:{enum:["passed","failed","blocked","not_run"]},summary:{type:"string",minLength:1,maxLength:1000},evidence:evidenceSchema,
}}};
const contextSchema={type:"object",additionalProperties:false,required:["source"],properties:{source:{enum:["github","caller_reported"]},identity:{type:"string",pattern:"^[a-f0-9]{64}$"}}};
const externalContextSchema={type:"object",additionalProperties:false,required:["revision","evidence","files"],properties:{
  revision:{type:"string",pattern:"^[a-f0-9]{40}$"},baseRevision:{type:"string",pattern:"^[a-f0-9]{40}$"},
  sourceRepository:{type:"string",pattern:repositoryPattern.source},evidence:{...evidenceSchema,minItems:1},
  files:{type:"array",maxItems:20,items:{type:"object",additionalProperties:false,required:["path","content"],properties:{
    path:{type:"string",maxLength:500},content:{type:"string",maxLength:20000},
  }}},components:{type:"object",maxProperties:6,additionalProperties:{type:"string",pattern:"^[a-f0-9]{40}$"}},
}};
const reportSchema={type:"object",additionalProperties:false,required:["summary"],properties:{
  checkResults:checkResultsSchema,
  summary:{type:"string",minLength:1,maxLength:2000,description:"Required nonempty report summary."},findings:{type:"array",maxItems:20,items:{type:"string",maxLength:500},description:"Optional; up to 20 textual findings."},steps:stepsSchema,evidence:sharedEvidenceSchema,execution:executionSchema,coverage:coverageSchema,
  checks:{type:"array",maxItems:1,items:{type:"object",additionalProperties:false,required:["check","status","summary","evidence"],properties:{
    check:{const:"remote_lean"},status:{enum:["passed","failed","blocked","not_run"]},summary:{type:"string",minLength:1,maxLength:1000},evidence:evidenceSchema,
    result:{type:"object",additionalProperties:false,required:["action","status","executionVerified"],properties:{
      action:{enum:["check","chart"]},status:{enum:["checked","rejected","incomplete","unavailable"]},executionVerified:{type:"boolean"}}}}}}}};
const checkpointSchema = {type:"object",additionalProperties:false,required:["target","skillVersions"],properties:{
  target:{type:"object",additionalProperties:false,required:["repository","revision"],properties:{
    repository:{type:"string"},pullRequest:{type:"integer",minimum:1},revision:{type:"string",pattern:"^[a-f0-9]{40}$"},
    baseRevision:{type:"string",pattern:"^[a-f0-9]{40}$"},ref:{type:"string"}}},
  skillVersions:{type:"object",additionalProperties:{type:"string",pattern:"^[a-f0-9]{64}$"}},
  stepContracts:{type:"object",additionalProperties:{type:"string",pattern:"^[a-f0-9]{64}$"}},
  libraryVersion:{type:"string",pattern:"^[a-f0-9]{64}$"},task:{enum:tasks},
  capabilities:capabilitiesSchema,
  capabilityStates:capabilityStatesSchema,evidence:sharedEvidenceSchema,
  workspace:workspaceSchema,
  replan:{type:"object",description:"Last caller-reported transition; retain the returned previousCheckpoint in the audit log."},
  additionalSkills:additionalSkillsSchema,steps:stepsSchema,
  project:projectCheckpointSchema,execution:executionSchema,context:contextSchema,coverage:coverageSchema,
  requiredChecks:requiredChecksSchema,checks:reportSchema.properties.checks,selection:savedSelectionSchema,checkResults:checkResultsSchema,
  verificationPath:{type:"string",maxLength:500},
  summary:{type:"string",maxLength:2000},findings:{type:"array",maxItems:20,items:{type:"string",maxLength:500}},
}};
export const governanceInputSchema = {type:"object",additionalProperties:false,
  $defs:{record:{type:"object",required:["checkpoint","report"],properties:{action:{const:"record"},
    checkpoint:{$ref:"#/properties/checkpoint"},report:{$ref:"#/properties/report"}}},
    replan:{type:"object",required:["checkpoint","replanReason"],not:{required:["report"]},properties:{action:{const:"replan"},
      checkpoint:{$ref:"#/properties/checkpoint"},replanReason:{$ref:"#/properties/replanReason"}}},
    batchRecord:{type:"object",required:["targets"],properties:{action:{const:"record"},targets:{type:"array",items:{required:["checkpoint","report"]}}}},
    batchReplan:{type:"object",required:["targets","replanReason"],properties:{action:{const:"replan"},targets:{type:"array",items:{required:["checkpoint"],not:{required:["report"]}}}}}},
  description:"Provide target/repository OR targets. record requires checkpoint and report (report.summary is required; findings is optional). replan requires checkpoint and replanReason, without report. Batch entries carry their own checkpoint/report. These conditional requirements are validated by the server.",
  properties:{...targetProperties,
    action:{type:"string",enum:["inspect","start","resume","status","record","replan"],default:"inspect",description:"inspect/start: target required; resume/status: resupply saved checkpoint; record: checkpoint and report.summary required; replan: checkpoint and replanReason required, report forbidden."},
    selectionUI:{enum:["auto","chat"],description:"Use chat when native multi-select forms are unavailable. inspect always provides a noninteractive preview."},
    responseMode:responseModeSchema,replanReason:{type:"string",minLength:1,maxLength:1000},
    checkpointMode:{type:"string",enum:["full","delta"],default:"full",description:"Opt in to compact checkpointDelta. Apply to the exact prior checkpoint with the submitted report, then verify checkpointSha256. full/recovery retain the full checkpoint."},
    task:{enum:tasks,default:"govern",description:"Execution task after interpreting the user's goal, scope and depth. repository_cleanup is explicitly requested comprehensive repository cleanup; architecture_refactor is cross-module architecture migration. First use or read-only whole-repository scanning does not select cleanup. verify/maintain discover existing verification before choosing create or maintain. For explicit agent instruction work use no_prose_audit (read only), no_prose (enforce and stop if eligible) or no_prose_eval (three-arm blinded ablation). eval pairs skill or prompt variants with controls. Omit to load the task router."},
    capabilities:capabilitiesSchema,
    capabilityStates:capabilityStatesSchema,
    requiredChecks:requiredChecksSchema,impactChecks:impactSchema,checkSelection:choiceSchema,
    additionalSkills:{...additionalSkillsSchema,description:"Add a retained skill when a conditional trigger applies; its requirements and outputs become mandatory."},
    verificationPath:{type:"string",maxLength:500,description:"Optional known project verification SKILL.md, relative to the target repository."},
    features:{...projectFeaturesSchema,description:"Select feature ids from repository governance.json; omitted means all features. Assess new obligations as well."},
    components:{...projectComponentsSchema,description:"Override the refs of repository-declared companion components. Every call resolves their actual commits."},
    inputVersions:{...inputVersionsSchema,description:"Non-secret environment, migration and fixture identities required by the project manifest."},
    checkpoint:checkpointSchema,report:reportSchema,workspace:workspaceSchema,
    externalContext:{...externalContextSchema,description:"Explicit caller-reported fixed context when GitHub access is unavailable. Resupply on every call; never treated as server-verified source."},
    targets:{type:"array",minItems:1,maxItems:8,description:"Batch with independent head/base, checkpoint and report per target. Shared task/action/capabilities apply to every item.",
      items:{type:"object",additionalProperties:false,anyOf:[{required:["target"]},{required:["repository"]}],properties:{...targetProperties,
        externalContext:externalContextSchema,checkpoint:checkpointSchema,report:reportSchema,workspace:workspaceSchema,requiredChecks:requiredChecksSchema,impactChecks:impactSchema,checkSelection:choiceSchema,features:projectFeaturesSchema,components:projectComponentsSchema,inputVersions:inputVersionsSchema}}},
    runId:{type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER,
      description:"Optional legacy #231 evidence lookup only. Omit for normal PR/repository governance."},
  }};
export const skillInputSchema = {type:"object",additionalProperties:false,required:["name"],properties:{
  name:{type:"string",maxLength:200,description:"Plugin-qualified id from governance_list_skills, e.g. pstack/interrogate. Unique legacy names are accepted."},
  task:{enum:tasks,description:"Optional workflow for its primary skill. Use the task supplied in readWith to get the matching mode, prerequisites, capabilities and outputs."},
  capabilities:capabilitiesSchema,capabilityStates:capabilityStatesSchema,responseMode:{enum:["compact","full"],default:"compact"},
  knownHashes:{type:"array",maxItems:100,uniqueItems:true,items:{type:"string",pattern:"^[a-f0-9]{64}$"},description:"Already read and retained resource hashes. Matching skill/adapter content is omitted; unknown skills still return their complete original."},...targetProperties}};
export const contextInputSchema = {type:"object",additionalProperties:false,
  description:"Provide target or repository. PR reads take pullRequest; repository reads may take ref. expectedBaseRevision requires expectedRevision.",properties:{...targetProperties,
    section:{type:"string",enum:["overview","files","discussion","history","ci","stack"],default:"overview"},
    stackRevision:{type:"string",pattern:"^[a-f0-9]{40}$",description:"Keep the default branch commit fixed across stacked-PR pages; use returned next."},
    path:{type:"string",maxLength:500,description:"Read a repository file/directory at the exact target revision."},
    side:{enum:["head","base"],default:"head"},page:{type:"integer",minimum:1,maximum:1000},
    historyPath:{type:"string",maxLength:500,description:"Optional file path filter for section=history."},
    limit:{type:"integer",minimum:1,maximum:30,default:20},
    expectedRevision:{type:"string",pattern:"^[a-f0-9]{40}$",description:"Bind reads and pagination to the workflow checkpoint's head commit."},
    expectedBaseRevision:{type:"string",pattern:"^[a-f0-9]{40}$",description:"Bind PR reads to the checkpoint's base commit as well."},
  }};
export const accessInputSchema = {type:"object",additionalProperties:false,properties:{...targetProperties}};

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

function externalSnapshot(selection, context) {
  fields(context,["revision","baseRevision","sourceRepository","evidence","files","components"]);
  requireValue(sha(context.revision) && (selection.pullRequest ? sha(context.baseRevision) : context.baseRevision===undefined),
    "External PR context requires full revision and baseRevision; repository context uses revision only.");
  requireValue(!sha(selection.ref) || selection.ref===context.revision,"External context must match the requested fixed ref.");
  const sourceRepository=context.sourceRepository??selection.repository;
  requireValue(repositoryPattern.test(sourceRepository) && !sourceRepository.includes("..") && Array.isArray(context.evidence) &&
    context.evidence.length>0 && context.evidence.length<=4 && context.evidence.every(item=>typeof item==="string" && item.trim() && item.length<=500),
    "External context needs a source repository and one to four evidence references, without credentials.");
  requireValue(Array.isArray(context.files) && context.files.length<=20,"Supply up to twenty external context files.");
  const paths=new Set();
  for(const file of context.files) {
    fields(file,["path","content"]);
    requireValue(typeof file.path==="string" && file.path.length<=500 && file.path.length>0 && !file.path.startsWith("/") &&
      !file.path.includes("\\") && !file.path.includes(":") && !file.path.split("/").some(part=>["..",".",".git",""].includes(part)) &&
      !paths.has(file.path) && typeof file.content==="string" && file.content.length<=20000,"Invalid or duplicate external context file.");
    paths.add(file.path);
  }
  requireValue(context.components===undefined || context.components && typeof context.components==="object" && !Array.isArray(context.components) &&
    Object.keys(context.components).length<=6 && Object.entries(context.components).every(([name,revision])=>/^[a-z][a-z0-9_.-]{0,99}$/.test(name) && name!=="target" && sha(revision)),
    "External companions require named fixed revisions.");
  const target={repository:selection.repository,...(selection.pullRequest?{pullRequest:selection.pullRequest,baseRevision:context.baseRevision}:
    {ref:selection.ref??context.revision}),revision:context.revision};
  const identity=checkpointHash({target,sourceRepository,evidence:context.evidence,
    files:[...context.files].sort((a,b)=>a.path.localeCompare(b.path,"en")),components:context.components??{}});
  return {target,sourceRepository,external:context,context:{source:"caller_reported",identity},
    overview:{kind:selection.pullRequest?"pull_request":"repository",url:`https://github.com/${selection.repository}${selection.pullRequest?`/pull/${selection.pullRequest}`:""}`}};
}

async function targetSnapshot(selection, get) {
  const prefix = `repos/${selection.repository}`;
  let repository, pr, revision, baseRevision;
  if (selection.pullRequest !== undefined) {
    pr = await get(`${prefix}/pulls/${selection.pullRequest}`);
    requireValue(pr.number === selection.pullRequest && pr.base?.repo?.full_name?.toLowerCase() === selection.repository.toLowerCase() &&
      sha(pr.head?.sha) && sha(pr.base?.sha),"GitHub returned an inconsistent PR identity.",502,
      {code:"github_invalid_identity",stage:"pull_request",repository:selection.repository,retryable:false});
    repository = pr.base.repo;
    revision = pr.head.sha;
    baseRevision = pr.base.sha;
  } else {
    repository = await get(prefix);
    requireValue(repository.full_name?.toLowerCase() === selection.repository.toLowerCase() &&
      typeof repository.default_branch === "string","GitHub returned an inconsistent repository identity.",502,
      {code:"github_invalid_identity",stage:"repository",repository:selection.repository,retryable:false});
    try {revision = (await get(`${prefix}/commits/${encodeURIComponent(selection.ref ?? repository.default_branch)}`)).sha;}
    catch(error) {
      if(error instanceof GovernanceError && [404,422].includes(error.upstreamStatus)) {
        throw new GovernanceError(error.upstreamStatus===404?
          "GitHub could not resolve the ref; it may be missing or inaccessible. Verify commit/Contents access before treating it as an unpushed local branch.":
          "The requested ref is unavailable on GitHub. Check the remote ref or use externalContext for a local-only branch.",404,
          {...error.diagnostics,code:"github_ref_unavailable",ref:selection.ref??repository.default_branch,
          repositoryMetadataReadable:true,retryable:false,possibleCauses:["remote_ref_missing","local_branch_not_pushed",
            ...(error.upstreamStatus===404?["credential_repository_access"]:[])],
          fixedBaseline:{tool:"governance_read_context",arguments:{repository:selection.repository,ref:repository.default_branch,section:"overview"},
            instructions:"Read the remote baseline, then use its returned target.revision as ref in a new workflow. This baseline does not include unpushed changes."}});
      }
      throw error;
    }
    requireValue(sha(revision),"GitHub did not return a commit for this repository.",502,
      {code:"github_invalid_identity",stage:"commit",repository:selection.repository,retryable:false});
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

function contextFailure(error,input,snapshot) {
  if(!(error instanceof GovernanceError) || !error.diagnostics?.code?.startsWith("github_"))return error;
  const selection=normalizeTarget(input),previous=input.checkpoint?.target,resolved=snapshot?.target;
  const prior=previous?.repository?.toLowerCase()===selection.repository.toLowerCase() && previous.pullRequest===selection.pullRequest &&
    (selection.ref===undefined || selection.ref===previous.ref)?previous:undefined;
  const revision=resolved?.revision??(sha(selection.ref)?selection.ref:input.expectedRevision??prior?.revision);
  const baseRevision=resolved?.baseRevision??input.expectedBaseRevision??prior?.baseRevision;
  const fixed={repository:selection.repository,...(selection.pullRequest?{pullRequest:selection.pullRequest}:{}),
    ...(revision?{revision}:{}),...(baseRevision?{baseRevision}:{})};
  const externalContext={revision:revision??"<FULL_HEAD_COMMIT_SHA>",
    ...(selection.pullRequest?{baseRevision:baseRevision??"<FULL_BASE_COMMIT_SHA>"}:{}),
    evidence:["<PATH_TO_FIXED_CONTEXT_EVIDENCE>"],files:[{path:"README.md",content:"<COMPLETE_FIXED_REVISION_CONTENT>"}]};
  if(snapshot?.sourceRepository && snapshot.sourceRepository!==selection.repository)externalContext.sourceRepository=snapshot.sourceRepository;
  if(prior?.repository===selection.repository && input.checkpoint.project?.components)
    externalContext.components=Object.fromEntries(Object.entries(input.checkpoint.project.components).map(([id,entry])=>[id,sha(entry.ref)?entry.ref:"<FULL_COMPANION_COMMIT_SHA>"]));
  const args={...selection,action:input.checkpoint?"resume":"start",
    ...Object.fromEntries(["task","checkpoint","requiredChecks","impactChecks","checkSelection","features","components","inputVersions","additionalSkills","verificationPath"].filter(key=>input[key]!==undefined).map(key=>[key,input[key]])),externalContext};
  return new GovernanceError(error.message,error.status,{...error.diagnostics,continuation:{tool:"governance_workflow",arguments:args,isTemplate:true,
    knownTarget:fixed,revisionSource:resolved?"server_resolved":revision?"caller_supplied":"not_resolved",
    requiredMaterials:[...(!revision?["externalContext.revision"]:[]),...(selection.pullRequest&&!baseRevision?["externalContext.baseRevision"]:[]),
      "externalContext.evidence","externalContext.files",...(externalContext.components?
        Object.entries(externalContext.components).filter(([,revision])=>!sha(revision)).map(([id])=>`externalContext.components.${id}`):
        ["externalContext.components (when a project index declares companions)"])],
    instructions:"Fill placeholders using authorized local/GitHub reads at the fixed head/base. Include relevant repository instructions, source/diff evidence and any governance.json with companion SHAs. Resupply externalContext on every call; caller_reported context invalidates old GitHub-context coverage. No credentials belong in these arguments."}});
}

export async function checkAccess(input = {},{github=githubClient(null),identity,githubCredentialSource="none",githubLogin} = {}) {
  fields(input,Object.keys(targetProperties));
  const result = {serviceIdentity:identity?.kind ?? "anonymous",githubCredentialSource,
    githubIdentityVerified:githubLogin!==undefined,...(githubLogin!==undefined?{githubLogin}:{}),
    publicAccess:true,externalContextSupported:true,credentialStored:false,
    tokenConfiguration:{header:"X-Governance-Github-Token",location:"mcp_client_secret_or_environment",
      instructions:"Configure this header in the MCP client. Never put a token in tool arguments, target URLs, chat messages or checkpoints. Clients without custom headers can read private context with their own authorized tools and pass externalContext."}};
  if (!Object.keys(input).length) return {...result,status:"configuration_only",accessVerified:false,
    next:{tool:"governance_check_access",arguments:{target:"owner/repository"}}};
  const snap = await targetSnapshot(normalizeTarget(input),github);
  // Reading the root also checks Contents permission; repository metadata alone is insufficient.
  await instructionFiles(snap,github);
  return {...result,status:"readable",accessVerified:true,scope:"target_metadata_and_root_contents",target:snap.target,
    next:{tool:"governance_read_context",arguments:{repository:snap.target.repository,
      ...(snap.target.pullRequest?{pullRequest:snap.target.pullRequest}:{ref:snap.target.revision}),expectedRevision:snap.target.revision,
      ...(snap.target.baseRevision?{expectedBaseRevision:snap.target.baseRevision}:{})}}};
}
async function instructionFiles(snapshot,get,provided,discoverRules=false) {
  const files = provided ?? await get(`repos/${snapshot.sourceRepository}/contents?ref=${snapshot.target.revision}`);
  requireValue(Array.isArray(files),"Repository root is unavailable.",502);
  const entries=files.filter(file=>/^(AGENTS?\.md|README(?:\.[\w-]+)?|docs|governance\.json)$/i.test(file.name) ||
    snapshot.external && /^docs\//i.test(file.path));
  let instructionDiscovery;
  if(discoverRules) {
    const tree=snapshot.external?{tree:files}:await get(`repos/${snapshot.sourceRepository}/git/trees/${snapshot.target.revision}?recursive=1`);
    requireValue(Array.isArray(tree.tree),"Instruction discovery returned no file tree.",502);
    const existing=new Set(entries.map(file=>file.path));
    const matches=tree.tree.filter(file=>(file.type==="blob" || file.type==="file") && !existing.has(file.path) &&
      /(^|\/)(AGENTS?\.md|CLAUDE\.md|\.cursor\/rules\/.+\.(mdc|md)|skills\/[^/]+\/SKILL\.md)$/i.test(file.path));
    entries.push(...matches.slice(0,100).map(file=>({...file,type:"file"})));
    instructionDiscovery={source:snapshot.external?"caller_files":"github_tree",matches:matches.length,
      truncated:Boolean(tree.truncated || matches.length>100),
      instructions:"Review only in-scope files. Check nested rules and project-specific docs locally when the tree is truncated or supplied by the caller. A listed path is not evidence of reading it."};
  }
  const instructions=entries.map(file=>({
    path:file.path,type:file.type,sha:file.sha,
    ...(snapshot.external?{source:"caller_reported",readWith:{action:"read_local_fixed_context",path:file.path,revision:snapshot.target.revision}}:{
    readWith:{tool:"governance_read_context",arguments:{repository:snapshot.target.repository,
      ...(snapshot.target.pullRequest ? {pullRequest:snapshot.target.pullRequest,expectedBaseRevision:snapshot.target.baseRevision} : {ref:snapshot.target.revision}),
      expectedRevision:snapshot.target.revision,path:file.path}}}),
  }));
  return {instructions,instructionDiscovery};
}

async function projectVerification(input,snap,get,files) {
  const entry=files.find(file=>file.name==="governance.json");
  const prior=input.checkpoint?.project;
  if(!entry) {
    requireValue(input.features===undefined && input.components===undefined && input.inputVersions===undefined,
      "This repository has no governance.json; use the generic skill workflow or add a project-owned verification index.");
    return undefined;
  }
  const file=await get(`repos/${snap.sourceRepository}/contents/governance.json?ref=${snap.target.revision}`);
  requireValue(file.type==="file" && file.path==="governance.json" && sha(file.sha) && file.sha===entry.sha &&
    file.encoding==="base64" && typeof file.content==="string" && file.size<=100000,"Project verification index unavailable.",502);
  try {
    const raw=Buffer.from(file.content,"base64").toString("utf8"),manifest=JSON.parse(raw);
    const components=input.components??prior?.components??manifest.components??{};
    const features=input.features??prior?.features;
    const inputVersions=input.inputVersions??prior?.inputVersions??{};
    validateSelection(features,components,inputVersions);
    requireValue(Object.keys(components).length===Object.keys(manifest.components??{}).length &&
      Object.entries(components).every(([name,value])=>value.repository.toLowerCase()===manifest.components?.[name]?.repository.toLowerCase() &&
        Object.keys(value).every(key=>["repository","ref"].includes(key) || JSON.stringify(value[key])===JSON.stringify(manifest.components[name][key]))),
      "Keep every repository-declared companion; only its ref can be overridden.");
    const targets={target:{repository:snap.target.repository,revision:snap.target.revision,
      ...(snap.target.baseRevision?{baseRevision:snap.target.baseRevision}:{})}};
    await Promise.all(Object.entries(components).map(async([name,selection])=>{
      if(snap.external) {
        requireValue(sha(snap.external.components?.[name]),`External context requires the fixed revision of companion ${name}.`);
        targets[name]={repository:selection.repository,revision:snap.external.components[name]};
      } else {
        const component=await targetSnapshot(normalizeTarget(selection),get);
        targets[name]={repository:component.target.repository,revision:component.target.revision};
      }
    }));
    if(snap.external) requireValue(Object.keys(snap.external.components??{}).every(name=>Object.hasOwn(components,name)),"Unknown external companion.");
    const plan=projectPlan(manifest,fingerprint(raw),targets,features,inputVersions);
    return {plan,checkpoint:{identity:plan.identity,features:plan.features.map(feature=>feature.id).sort(),components,inputVersions}};
  } catch(error) {
    if(error instanceof TypeError || error instanceof SyntaxError) throw new GovernanceError(`Invalid project verification: ${error.message}`);
    throw error;
  }
}

export function getSkill(input) {
  fields(input,["name","task","capabilities","capabilityStates","knownHashes","responseMode",...Object.keys(targetProperties)]);
  requireValue(input.task===undefined || tasks.includes(input.task) && taskWorkflows[input.task].primary===skillByName(input.name).id,
    "Use task only for its primary skill, as returned in readWith.");
  requireValue(input.responseMode===undefined || ["compact","full"].includes(input.responseMode),"Use full or compact skill responseMode.");
  requireValue(input.knownHashes===undefined || Array.isArray(input.knownHashes) && input.knownHashes.length<=100 &&
    input.knownHashes.every(hash=>typeof hash==="string" && /^[a-f0-9]{64}$/.test(hash)),"Use known SHA-256 resource hashes.");
  const skill = readGovernanceSkill(input.name,input.capabilities,input.capabilityStates,input.task);
  if(input.knownHashes?.includes(skill.sha256)) {delete skill.content;skill.contentUnchanged=true;}
  if(input.knownHashes?.includes(skill.adapter.sha256)) {
    const {content,...adapter}=skill.adapter;skill.adapter={...adapter,contentUnchanged:true};
  } else if(input.responseMode!=="full") {
    const {content,...adapter}=skill.adapter;skill.adapter={...adapter,contentOmitted:true};
  }
  skill.adapter.readWith={tool:"governance_read_resource",arguments:{path:skill.adapter.path}};
  return {...skill,...(input.task?{task:input.task}:{}),...(input.target !== undefined || input.repository !== undefined ? {target:normalizeTarget(input)} : {}),
    executor:"calling_ai",instructions:"Read the complete original. Follow the scoped usage.mode, procedure and outputs within user authorization and target repository rules. A read_only task never authorizes edits described in the original. Record observed evidence and carry unresolved findings into the next checkpoint."};
}

async function readStackContext(input,snap,get,page,limit) {
  const repository=snap.target.repository,prefix=`repos/${repository}`;
  const defaultBranch=snap.overview.defaultBranch??(await get(prefix)).default_branch;
  requireValue(typeof defaultBranch==="string" && defaultBranch.length>0,"Repository default branch is unavailable.",502);
  const defaultRevision=snap.target.ref===defaultBranch?snap.target.revision:(await get(`${prefix}/commits/${encodeURIComponent(defaultBranch)}`)).sha;
  requireValue(sha(defaultRevision),"Default branch commit is unavailable.",502);
  requireValue(input.stackRevision===undefined || input.stackRevision===defaultRevision,"Default branch changed during stack pagination; refresh the stack.",409);
  const open=await get(`${prefix}/pulls?state=open&per_page=${limit}&page=${page}&sort=updated&direction=desc`);
  requireValue(Array.isArray(open),"Open pull requests are unavailable.",502);
  const raw=[...open],missing=[];
  if(snap.target.pullRequest && !raw.some(pr=>pr.number===snap.target.pullRequest))raw.push(await get(`${prefix}/pulls/${snap.target.pullRequest}`));
  if(snap.target.pullRequest) {
    const requested=raw.find(pr=>pr.number===snap.target.pullRequest);
    requireValue(requested.head?.sha===snap.target.revision && requested.base?.sha===snap.target.baseRevision,"PR changed while reading the stack; refresh its fixed context.",409);
  }
  const branches=[...new Set(raw.map(pr=>pr.base?.ref).filter(branch=>branch && branch!==defaultBranch &&
    !raw.some(pr=>pr.head?.ref===branch && pr.head?.repo?.full_name?.toLowerCase()===repository.toLowerCase())))];
  for(let offset=0;offset<Math.min(branches.length,8);offset+=4)await Promise.all(branches.slice(offset,Math.min(offset+4,8)).map(async branch=>{
    try {
      const candidates=await get(`${prefix}/pulls?state=closed&head=${encodeURIComponent(repository.split("/")[0]+":"+branch)}&per_page=5&sort=updated&direction=desc`);
      requireValue(Array.isArray(candidates),"Closed parent lookup unavailable.",502);
      const matching=candidates.filter(pr=>pr.head?.ref===branch && pr.head?.repo?.full_name?.toLowerCase()===repository.toLowerCase());
      const exact=matching.filter(pr=>raw.some(child=>child.base?.ref===branch && child.base.sha===pr.head.sha));
      const parent=exact.length===1?exact[0]:matching.length===1?matching[0]:undefined;
      if(parent && !raw.some(pr=>pr.number===parent.number)) {
        raw.push(parent);
        if(parent.base?.ref && parent.base.ref!==defaultBranch && !branches.includes(parent.base.ref) &&
            !raw.some(pr=>pr.head?.ref===parent.base.ref && pr.head?.repo?.full_name?.toLowerCase()===repository.toLowerCase()))branches.push(parent.base.ref);
      }
      else if(!parent)missing.push({branch,reason:matching.length?"parent_ambiguous":"parent_not_found"});
    }catch {missing.push({branch,reason:"parent_lookup_unavailable"});}
  }));
  for(const branch of branches.slice(8))missing.push({branch,reason:"parent_lookup_limit"});
  const nodes=raw.map(pr=>{
    requireValue(positiveRequest(pr.number) && ["open","closed"].includes(pr.state) && sha(pr.head?.sha) && sha(pr.base?.sha) && typeof pr.head.ref==="string" && typeof pr.base.ref==="string" &&
      pr.base.repo?.full_name?.toLowerCase()===repository.toLowerCase(),"GitHub returned an inconsistent stack PR.",502);
    return {number:pr.number,url:`https://github.com/${repository}/pull/${pr.number}`,state:pr.state,merged:Boolean(pr.merged||pr.merged_at),
      head:{repository:pr.head.repo?.full_name??null,branch:pr.head.ref,revision:pr.head.sha},base:{branch:pr.base.ref,revision:pr.base.sha},
      mergeRevision:sha(pr.merge_commit_sha)?pr.merge_commit_sha:null,commitCoverage:{status:"unknown"}};
  }).sort((a,b)=>a.number-b.number);
  const edges=nodes.flatMap(child=>{
    const parents=nodes.filter(parent=>parent.number!==child.number && parent.head.repository?.toLowerCase()===repository.toLowerCase() && parent.head.branch===child.base.branch);
    if(parents.length!==1)return [];
    return [{child:child.number,parent:parents[0].number,basis:"base_branch",parentHeadIncluded:"unknown"}];
  });
  const comparisons=[],memo=new Map();
  const compare=(base,head)=>{
    if(base===head)return Promise.resolve("identical");
    const key=base+"..."+head;
    if(!memo.has(key))memo.set(key,get(`${prefix}/compare/${key}?per_page=1`).then(result=>{
      requireValue(["ahead","behind","identical","diverged"].includes(result.status),"Commit comparison unavailable.",502);return result.status;
    }));
    return memo.get(key);
  };
  for(const node of nodes)if(node.state==="open" || node.number===snap.target.pullRequest)comparisons.push(async()=>{
    try {const relation=await compare(defaultRevision,node.head.revision);
      node.commitCoverage={status:["behind","identical"].includes(relation)?"head_in_default":"head_not_in_default",relation,defaultRevision};}
    catch {missing.push({pullRequest:node.number,reason:"commit_comparison_unavailable"});}
  });
  for(const edge of edges)comparisons.push(async()=>{
    try {const parent=nodes.find(node=>node.number===edge.parent),child=nodes.find(node=>node.number===edge.child);
      edge.parentHeadIncluded=["ahead","identical"].includes(await compare(parent.head.revision,child.head.revision));}
    catch {missing.push({pullRequest:edge.child,parent:edge.parent,reason:"parent_commit_comparison_unavailable"});}
  });
  const started=Date.now();let compared=0;
  for(;compared<Math.min(comparisons.length,32) && Date.now()-started<20000;compared+=4)
    await Promise.all(comparisons.slice(compared,Math.min(compared+4,32)).map(run=>run()));
  if(compared<comparisons.length)missing.push({reason:"comparison_budget_exhausted",remaining:comparisons.length-compared});
  const order=[],visited=new Set(),visiting=new Set();
  const visit=number=>{if(visited.has(number))return;if(visiting.has(number)){missing.push({pullRequest:number,reason:"dependency_cycle"});return;}
    visiting.add(number);for(const edge of edges.filter(edge=>edge.child===number))visit(edge.parent);visiting.delete(number);visited.add(number);order.push(number);};
  for(const node of nodes)visit(node.number);
  const afterMerge=nodes.filter(node=>node.state==="open").map(node=>{
    const parent=nodes.find(parent=>edges.some(edge=>edge.child===node.number && edge.parent===parent.number));
    return {pullRequest:node.number,action:node.commitCoverage.status==="head_in_default"?"review_already_covered":parent?.merged?"review_retarget":parent?"merge_parent_first":
      node.base.branch!==defaultBranch?"resolve_parent":"review_against_default",base:node.base.branch,
      ...(parent?{parent:parent.number,...(parent.merged?{suggestedBase:parent.base.branch}:{blockedBy:[parent.number]})}:{}),
      instructions:"PR state does not follow commit ancestry automatically. Inspect the new diff before closing or retargeting, refresh fixed revisions and rerun affected checks. No GitHub mutation is performed."};
  });
  missing.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b),"en"));
  return {target:snap.target,source:"github_api",scope:"pr_and_commit_metadata",independentlyVerified:false,defaultBranch,defaultRevision,nodes,edges,order,afterMerge,
    summary:{open:open.length,stackedOpen:afterMerge.filter(item=>item.base!==defaultBranch).length,
      stillTargetsMergedParent:afterMerge.filter(item=>nodes.find(node=>node.number===item.parent)?.merged).length,
      openHeadsInDefault:nodes.filter(node=>node.state==="open" && node.commitCoverage.status==="head_in_default").length},
    missing,page,limit,hasMore:open.length===limit,consistency:"fixed_commit_comparisons_with_sampled_pr_metadata",
    ...(open.length===limit?{next:{tool:"governance_read_context",arguments:{...input,section:"stack",page:page+1,limit,stackRevision:defaultRevision,
      expectedRevision:snap.target.revision,...(snap.target.baseRevision?{expectedBaseRevision:snap.target.baseRevision}:{})}}}:{}),
    instructions:"Base-branch edges describe PR dependencies; commit ancestry does not prove content equivalence after squash/rebase or behavior. Pagination, unresolved parents and unknown comparisons keep the graph partial. Re-read before merge or retarget."};
}

export async function readContext(input,{github=githubClient()}={}) {
  let snap;
  try {
  validateArguments(input,contextInputSchema);
  fields(input,[...Object.keys(targetProperties),"section","path","side","page","limit","historyPath","expectedRevision","expectedBaseRevision","stackRevision"]);
  requireValue(input.stackRevision===undefined || sha(input.stackRevision),"stackRevision must be a commit SHA.");
  requireValue(input.expectedRevision===undefined || sha(input.expectedRevision),"expectedRevision must be a commit SHA.");
  requireValue(input.expectedBaseRevision===undefined || sha(input.expectedBaseRevision) && input.expectedRevision!==undefined,
    "expectedBaseRevision requires expectedRevision and a commit SHA.");
  const selection=normalizeTarget(input);snap=await targetSnapshot(selection,github);
  requireValue((input.expectedRevision===undefined || input.expectedRevision===snap.target.revision) &&
    (input.expectedBaseRevision===undefined || input.expectedBaseRevision===snap.target.baseRevision),
    "Target changed from the expected commits; refresh the workflow and review the new context.",409);
  const {page,limit}=pageRequest(input);
  const nextRead = () => ({tool:"governance_read_context",arguments:{...input,page:page+1,limit,
    expectedRevision:snap.target.revision,...(snap.target.baseRevision ? {expectedBaseRevision:snap.target.baseRevision} : {})}});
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
  requireValue(["overview","files","discussion","history","ci","stack"].includes(section),"Choose overview, files, discussion, history, ci or stack.");
  if(section==="stack")return await readStackContext(input,snap,github,page,limit);
  if (section === "overview") return {...snap,sourceRepository:snap.sourceRepository,instructions:(await instructionFiles(snap,github)).instructions,library:librarySummary};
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
    requireValue(page===1 || input.expectedRevision!==undefined && input.expectedBaseRevision!==undefined,
      "Continue PR file pagination using next, including expectedRevision and expectedBaseRevision.");
    const files=await github(`repos/${snap.target.repository}/pulls/${snap.target.pullRequest}/files?per_page=${limit}&page=${page}`);
    requireValue(Array.isArray(files),"PR file list is unavailable.",502);
    const latest=await targetSnapshot(selection,github);
    requireValue(same(snap.target,latest.target),"PR changed while reading patches; discard these pages and refresh the workflow.",409);
    return {target:snap.target,files:files.map(file=>({path:file.filename,previousPath:file.previous_filename,
      status:file.status,sha:file.sha,additions:file.additions,deletions:file.deletions,patch:file.patch?.slice(0,10000) ?? null,
      patchTruncated:!file.patch || file.patch.length>10000})),page,limit,hasMore:files.length===limit,
      ...(files.length===limit ? {next:nextRead()} : {}),consistency:"refs_checked_before_and_after"};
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
  } catch(error) {throw contextFailure(error,input,snap);}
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
  const definition=taskWorkflows[task];
  let name=definition.primary,reason="user_task",verification;
  if(["verify","maintain","formal_verify","formal_maintain"].includes(task)) {
    const formal=task.startsWith("formal_");
    verification=snap.external?{status:"incomplete",kind:formal?"formal":"behavioral",reason:"external_verification_discovery_unavailable",candidates:[]}:
      await verificationContext(snap,get,formal?"formal":"behavioral",input.verificationPath??input.checkpoint?.verificationPath);
    name="pstack/"+(verification.status==="incomplete" ? "how" : verification.candidates.length ?
      formal?"maintain-formal-verification-skill":"maintain-verification-skill" :
      formal?"create-formal-verification-skill":"create-verification-skill");
    reason=verification.status==="incomplete" ? "verification_discovery_incomplete" : verification.candidates.length ?
      "project_verification_candidate_found" : "no_project_verification_in_searched_locations";
  }
  const playbook=definition.playbook;
  return {skill:skillByName(name),reason,verification,...(playbook?{playbook:{
    tool:"governance_read_resource",arguments:{path:`pstack/skills/poteto-mode/playbooks/${playbook}.md`}}}:{})};
}

function taskPlan(task,selected,additional=[]) {
  requireValue(Array.isArray(additional) && additional.length<=6 && new Set(additional).size===additional.length,
    "Use up to six distinct additional skill ids.");
  const definition=taskWorkflows[task],ids=[...new Set(definition.steps.map(id=>id==="$selected"?selected.skill.id:id))];
  const conditionalOrder=id=>definition.conditional?.findIndex(rule=>rule.skill===id)??-1;
  const ordered=[...additional].sort((a,b)=>{
    const x=conditionalOrder(a),y=conditionalOrder(b);
    return (x<0?100:x)-(y<0?100:y) || String(a).localeCompare(String(b),"en");
  });
  for(const id of ordered) {
    requireValue(skillByName(id).id===id,"Use plugin-qualified additional skill ids.");
    if(ids.includes(id)) continue;
    const rule=definition.conditional?.find(rule=>rule.skill===id);
    const anchor=rule?.after??rule?.before??selected.skill.id;
    const index=ids.indexOf(anchor==="$selected"?selected.skill.id:anchor);
    ids.splice(index<0?ids.length:index+(rule?.after?1:0),0,id);
  }
  const steps=ids.map(id=>{
    const skill=skillByName(id),primary=id===selected.skill.id,usage=skillUsage(id,primary?task:undefined);
    requireValue(!["explain","investigate","rationale","review","no_prose_audit"].includes(task) || usage.mode==="read_only",
      "Read-only tasks cannot add a skill that modifies the workspace or an external service.");
    const scoped=primary && definition.primary===id;
    return {skill:id,sha256:skill.sha256,readWith:{tool:"governance_get_skill",arguments:{name:id,...(scoped?{task}:{})}},
      ...usage,outputs:{...usage.outputs,...definition.additionalStepOutputs?.[id]}};
  });
  return {primarySkill:selected.skill.id,order:"read_and_start_order",steps,conditional:definition.conditional??[],
    instructions:"Read and start methods in the listed order, including every readBefore resource. The primary method owns execution phases: weave TDD, measurement audits, surface control and model checking into its baseline/implementation/verification phases, rather than completing each helper before starting the next method. Reuse artifacts across methods. Loading is not completion; record named outputs with evidence and the original skill sha256 after the corresponding phase actually runs."};
}

function validateSteps(steps) {
  if(steps===undefined) return;
  requireValue(Array.isArray(steps) && steps.length<=16,"Use up to sixteen skill step reports.");
  const seen=new Set();
  for(const step of steps) {
    fields(step,["skill","sha256","status","outputs","blockedOn"]);
    requireValue(step.blockedOn===undefined || step.status==="blocked" && ["code","audit"].includes(step.blockedOn),"blockedOn requires a blocked step and code or audit.");
    requireValue(typeof step.skill==="string" && step.skill.length<=200 && !seen.has(step.skill) &&
      typeof step.sha256==="string" && /^[a-f0-9]{64}$/.test(step.sha256) && ["completed","blocked"].includes(step.status) &&
      Array.isArray(step.outputs) && step.outputs.length<=12,"Invalid or duplicate skill step report.");
    seen.add(step.skill);
    const outputs=new Set();
    for(const output of step.outputs) {
      fields(output,["name","summary","evidence","evidenceRefs"]);
      requireValue(typeof output.name==="string" && /^[a-z][a-z0-9_]{0,99}$/.test(output.name) && !outputs.has(output.name) &&
        (output.summary===undefined || typeof output.summary==="string" && output.summary.trim().length>0 && output.summary.length<=1000) &&
        (output.evidence===undefined || Array.isArray(output.evidence) && output.evidence.length>0 && output.evidence.length<=4 &&
        output.evidence.every(item=>typeof item==="string" && item.trim().length>0 && item.length<=500)) &&
        (output.evidenceRefs===undefined || Array.isArray(output.evidenceRefs) && output.evidenceRefs.length>0 && output.evidenceRefs.length<=4 &&
          new Set(output.evidenceRefs).size===output.evidenceRefs.length && output.evidenceRefs.every(item=>/^[a-z][a-z0-9_.-]{0,99}$/.test(item))) &&
        (output.evidenceRefs?.length || output.summary && output.evidence?.length),
        "Each named output needs a nonempty summary and one to four evidence references.");
      outputs.add(output.name);
    }
  }
}

function validateSharedEvidence(evidence,steps=[]) {
  requireValue(evidence===undefined || Array.isArray(evidence) && evidence.length<=64,"Use up to 64 shared evidence objects.");
  const ids=new Set();
  for(const item of evidence??[]) {
    fields(item,Object.keys(sharedEvidenceSchema.items.properties));
    requireValue(typeof item.id==="string" && /^[a-z][a-z0-9_.-]{0,99}$/.test(item.id) && !ids.has(item.id) &&
      ["observation","command","result"].includes(item.kind) && typeof item.summary==="string" && item.summary.trim() && item.summary.length<=1000 &&
      typeof item.reference==="string" && item.reference.trim() && item.reference.length<=500 &&
      (item.sha256===undefined || /^[a-f0-9]{64}$/.test(item.sha256)) &&
      (item.command===undefined || Array.isArray(item.command) && item.command.length>0 && item.command.length<=40 && item.command.every(value=>typeof value==="string" && value.length>0 && value.length<=500)) &&
      (item.kind!=="command" || item.command) && (item.exitCode===undefined || item.exitCode===null || Number.isSafeInteger(item.exitCode)),"Invalid or duplicate shared evidence object.");
    ids.add(item.id);
  }
  for(const step of steps) for(const output of step.outputs) for(const ref of output.evidenceRefs??[])
    requireValue(ids.has(ref),`Unknown shared evidence reference: ${ref}.`);
}

const auditCapabilities=["current_session_transcript","cross_vendor_models"];
function completionLayers(result,hasUserChecks) {
  const {plan,checkpoint,execution,reportValidation,requiredVerification,verificationValidation}=result;
  const evaluationSkill=taskWorkflows[result.task].playbook==="eval"?plan.primarySkill:undefined;
  const codePlan={...plan,steps:plan.steps.filter(step=>step.skill!=="pstack/show-me-your-work")};
  const codeSteps=(checkpoint.steps??[]).filter(step=>codePlan.steps.some(expected=>expected.skill===step.skill)).map(step=>
    step.skill!==evaluationSkill && step.status==="blocked" && step.blockedOn==="audit" && codePlan.steps.find(expected=>expected.skill===step.skill).requirements.some(capability=>auditCapabilities.includes(capability))?
      {...step,status:"completed"}:step);
  const codeRequired=new Set(codePlan.steps.flatMap(step=>step.requirements.filter(capability=>step.skill===evaluationSkill || !auditCapabilities.includes(capability))));
  if(plan.verification?.required)codeRequired.add("command_execution");
  const methods=reportCoverage(codePlan,codeSteps,checkpoint.evidence),missingCapabilities=(execution.missing??[]).filter(capability=>codeRequired.has(capability));
  const stale=result.status==="context_changed" || result.verification?.status==="incomplete";
  function statusFor(coverage,missing) {
    if(result.selection.status==="cancelled")return "cancelled";
    if(stale)return "unverified";
    if(coverage.status!=="complete")return "methods_pending";
    if(missing?.length)return "capability_required";
    if(result.checkValidation.status==="failed" || requiredVerification.status==="failed" || verificationValidation?.status==="failed")return "failed";
    if(result.checkValidation.status==="blocked" || requiredVerification.status==="blocked")return "blocked";
    if(result.checkValidation.status==="incomplete" || requiredVerification.status==="incomplete" || verificationValidation?.status==="incomplete")return "verification_pending";
    return hasUserChecks || plan.verification?.required?"complete":"methods_only";
  }
  const auditSteps=plan.steps.filter(step=>step.requirements.some(capability=>auditCapabilities.includes(capability)));
  const auditSkills=auditSteps.map(step=>step.skill),auditRequired=new Set(auditSteps.flatMap(step=>step.requirements));
  const missing=reportValidation.missing.filter(item=>auditSkills.includes(item.skill));
  const auditMissing=(execution.missing??[]).filter(capability=>auditRequired.has(capability));
  return {status:statusFor(reportValidation,execution.missing),scope:"declared_requirements_only",methods:reportValidation.status,checks:result.checkValidation.status,
    requiredVerification:requiredVerification.status,projectVerification:verificationValidation?.status??"not_configured",
    source:"caller_reported",independentlyVerified:false,
    codeGovernance:{status:statusFor(methods,missingCapabilities),methods:methods.status,missing:methods.missing,missingCapabilities,
      scope:"declared_requirements_only",source:"caller_reported",independentlyVerified:false},
    audit:{status:!auditSkills.length?"not_configured":stale?"unverified":auditMissing.length?"blocked":missing.length?"incomplete":"complete",
      skills:auditSkills,missing,missingCapabilities:auditMissing,source:"caller_reported",independentlyVerified:false}};
}

function workflowResponse(result,input) {
  const {checkpoint,plan}=result;
  const hasUserChecks=Boolean(checkpoint.requiredChecks?.length || checkpoint.selection.extras.length);
  result.completion=completionLayers(result,hasUserChecks);
  result.receipt={methods:result.completion.methods,verificationScope:result.completion.scope,
    selection:checkpoint.selection.status,checks:result.checkValidation.status,
    otherFailures:(checkpoint.coverage??[]).filter(item=>item.status==="failed"&&!result.requiredVerification.checks.some(c=>c.check===item.category)).map(item=>item.category),
    codeGovernance:result.completion.codeGovernance,audit:result.completion.audit,
    requiredVerification:result.completion.requiredVerification,projectVerification:result.completion.projectVerification,
    evidenceSource:"caller_reported",independentlyVerified:false,
    localBinding:checkpoint.workspace || checkpoint.execution?.workspace?"caller_reported":"not_reported",composition:result.composition.status,
    unconfigured:[...(plan.verification?[]:["project_verification"]),...(hasUserChecks?[]:["user_required_checks"])],
    blockers:[...(checkpoint.selection.status!=="cancelled"?result.checkValidation.pending.map(item=>({area:"checks",...item})):
        [{area:"selection",status:checkpoint.selection.status}]),
      ...result.reportValidation.missing.map(item=>({area:"methods",...item})),
      ...result.requiredVerification.checks.filter(item=>item.status!=="passed").map(({check,status})=>({area:"required_verification",check,status})),
      ...(result.verificationValidation?.missing??[]).map(item=>({area:"project_verification",...item})),
      ...(result.verificationValidation?.failed??[]).map(item=>({area:"project_verification",...item})),
      ...(result.execution.missing??[]).map(capability=>({area:"capabilities",capability})),
      ...result.composition.missing.map(item=>({area:"composition",...item})),
      ...(result.verification?.status==="incomplete"?[{area:"context",reason:result.verification.reason??"verification_context_incomplete"}]:[]),
      ...(result.status==="context_changed"?[{area:"context",reason:"context_changed"}]:[])]};
  result.responseMode=workflowResponseMode(input);
  if(result.responseMode==="recovery")return makeRecoveryPackage(result);
  result.recovery={responseMode:"recovery",saveWith:["node","verify-project.mjs","--save-recovery","/absolute/ignored/recovery.json"],
    instructions:"Save after meaningful steps. Request responseMode=recovery for a standalone package, or pipe a checkpoint-bearing receipt to the shared runner; do not print both MCP representations."};
  if(result.responseMode==="full")return result;
  result.resourceHashes={library:checkpoint.libraryVersion,skills:checkpoint.skillVersions,stepContracts:checkpoint.stepContracts,
    project:checkpoint.project?.identity,context:fingerprint({target:checkpoint.target,context:checkpoint.context})};
  result.changes={updated:Object.keys(checkpoint).filter(key=>checkpoint[key]!==input.checkpoint?.[key] &&
      (input.checkpoint?.[key]===undefined || checkpointHash(checkpoint[key])!==checkpointHash(input.checkpoint[key]))),
    removed:Object.keys(input.checkpoint??{}).filter(key=>!Object.hasOwn(checkpoint,key))};
  result.checkpointSha256=checkpointHash(checkpoint);
  if(input.action==="status" && !result.changes.updated.length && !result.changes.removed.length) {
    delete result.checkpoint;result.checkpointUnchanged=true;
  }
  if(input.checkpointMode==="delta" && input.checkpoint && result.checkpoint) {
    const fromReport=result.changes.updated.filter(key=>input.report?.[key]!==undefined && checkpointHash(input.report[key])===checkpointHash(checkpoint[key]));
    result.checkpointDelta={baseHash:checkpointHash(input.checkpoint),
      set:Object.fromEntries(result.changes.updated.filter(key=>!fromReport.includes(key)).map(key=>[key,checkpoint[key]])),
      fromReport,removed:result.changes.removed};
    delete result.checkpoint;
    if(result.previousCheckpoint) {
      result.previousCheckpointHash=checkpointHash(result.previousCheckpoint);
      delete result.previousCheckpoint;
    }
    result.recovery.instructions="Apply checkpointDelta to the exact saved checkpoint and submitted report, verifying checkpointSha256, before saving. The shared saver accepts --base-checkpoint and --report; full/recovery exports a complete checkpoint.";
  }
  result.coverage={...result.coverage,categories:Object.fromEntries(Object.entries(result.coverage.categories).map(([category,item])=>[category,{category,status:item.status}]))};
  result.requiredVerification={...result.requiredVerification,checks:result.requiredVerification.checks.map(({check,status})=>({check,status}))};
  result.details={tool:"governance_workflow",arguments:{...normalizeTarget(input),action:"status",responseMode:"full"},
    instructions:"Resupply the saved or reconstructed checkpoint and any externalContext to read full details. Keep the prior checkpoint when checkpointUnchanged=true."};
  for(const key of ["overview","plan","skills","library","instructions","workflow","routing","verification"])delete result[key];
  return result;
}

function workflowResponseMode(input) {
  return input.responseMode??(["status","record"].includes(input.action)?"compact":"full");
}

function reportCoverage(plan,steps=[],evidence=[]) {
  const missing=[];
  for(const expected of plan.steps) {
    const actual=steps.find(step=>step.skill===expected.skill);
    const outputs=Object.keys(expected.outputs).filter(name=>!actual?.outputs.some(output=>output.name===name));
    let insufficientTrials=false;
    if(expected.trials && actual) {
      const seen=new Set();
      for(const name of expected.trials.arms) {
        const arm=actual.outputs.find(output=>output.name===name);
        if(!arm)continue;
        const references=[...(arm.evidence??[]),...(arm.evidenceRefs??[]).map(id=>evidence.find(item=>item.id===id).reference)];
        const before=seen.size;
        for(const ref of references)seen.add(ref.trim());
        if(seen.size-before<expected.trials.replicates) {
          insufficientTrials=true;
          outputs.push(name);
        }
      }
    }
    if(!actual || actual.status!=="completed" || actual.sha256!==expected.sha256 || outputs.length)
      missing.push({skill:expected.skill,reason:!actual?"step_not_reported":actual.sha256!==expected.sha256?"skill_version_changed":
        actual.status!=="completed"?"step_blocked":insufficientTrials?"insufficient_distinct_trials":"outputs_missing",outputs});
  }
  for(const step of steps) requireValue(plan.steps.some(expected=>expected.skill===step.skill),"Report only planned skills; add conditional skills with additionalSkills first.");
  for(const step of steps) requireValue(step.blockedOn!=="audit" || plan.steps.find(expected=>expected.skill===step.skill).requirements.some(capability=>auditCapabilities.includes(capability)),
    "blockedOn=audit requires a planned transcript/cross-vendor audit obligation.");
  return {status:missing.length?"incomplete":"complete",missing,source:"caller_reported",executionVerified:false};
}

function validateCoverage(coverage,categories=coverageCategories,key="category") {
  if(coverage===undefined) return;
  requireValue(Array.isArray(coverage) && coverage.length<=categories.length,"Use distinct evidence checks from the tool schema.");
  const seen=new Set();
  for(const item of coverage) {
    fields(item,[key,"status","summary","evidence",...(key==="check"?["result"]:[])]);
    requireValue(categories.includes(item[key]) && !seen.has(item[key]) && ["passed","failed","blocked","not_run"].includes(item.status) &&
      typeof item.summary==="string" && item.summary.trim() && item.summary.length<=1000 && Array.isArray(item.evidence) && item.evidence.length<=4 &&
      item.evidence.every(ref=>typeof ref==="string" && ref.trim() && ref.length<=500) &&
      (!["passed","failed"].includes(item.status) || item.evidence.length>0),"Observed coverage requires evidence; categories must be distinct.");
    seen.add(item[key]);
    if(key==="check") {
      if(item.result!==undefined) {
        fields(item.result,["action","status","executionVerified"]);
        requireValue(["check","chart"].includes(item.result.action) && ["checked","rejected","incomplete","unavailable"].includes(item.result.status) &&
          typeof item.result.executionVerified==="boolean","Report the remote Lean execution result, not an action=status response.");
      }
      requireValue(item.status!=="passed" || item.result?.status==="checked" && item.result.executionVerified===true,
        "A passed remote Lean requirement needs a checked execution result; configuration/status alone does not complete it.");
    }
  }
}

function requiredCheckCoverage(required=[],checkpoint={}) {
  requireValue(Array.isArray(required) && required.length<=7 && new Set(required).size===required.length &&
    required.every(check=>requiredCheckNames.includes(check)),"Declare distinct requiredChecks from the tool schema.");
  const checks=required.map(check=>({check,...(check==="remote_lean" ? checkpoint.checks?.find(item=>item.check===check) :
    checkpoint.coverage?.find(item=>item.category===check))})).map(item=>({...item,status:item.status??"not_run"}));
  return {status:!required.length?"not_declared":checks.some(item=>item.status==="failed")?"failed":
    checks.some(item=>item.status==="blocked")?"blocked":checks.every(item=>item.status==="passed")?"complete":"incomplete",
    checks,source:"caller_reported",executionVerified:false,independentlyVerified:false};
}

async function governBatch(input,options) {
  fields(input,["targets","action","task","capabilities","capabilityStates","additionalSkills","verificationPath","requiredChecks","selectionUI","responseMode","checkpointMode","replanReason"]);
  requireValue(input.responseMode!=="recovery","Export recovery one target at a time; each target has its own checkpoint.");
  requiredCheckCoverage(input.requiredChecks);
  requireValue(Array.isArray(input.targets) && input.targets.length>0 && input.targets.length<=8,"Use one to eight distinct batch targets.");
  requireValue(input.action===undefined || ["inspect","start","resume","status","record","replan"].includes(input.action),"Choose an action from the tool schema.");
  requireValue(input.task===undefined || tasks.includes(input.task),"Choose a task from the tool schema.");
  executionRequirements([],input.capabilities,input.capabilityStates);
  const seen=new Set();
  for(const item of input.targets) {
    fields(item,[...Object.keys(targetProperties),"externalContext","checkpoint","report","workspace","features","components","inputVersions","requiredChecks","impactChecks","checkSelection"]);
    const target=normalizeTarget(item),key=JSON.stringify({...target,repository:target.repository.toLowerCase()});
    requireValue(!seen.has(key),"Use distinct batch targets."); seen.add(key);
  }
  const {targets,...shared}=input;
  const settled=await Promise.allSettled(targets.map(item=>govern({...shared,...item},options)));
  const results=settled.map((item,index)=>item.status==="fulfilled"?item.value:
    {target:normalizeTarget(targets[index]),status:item.reason instanceof GovernanceError && item.reason.status===400?"invalid_request":"context_unavailable",...errorDetails(item.reason)});
  const compositionMissing=results.flatMap(item=>(item.composition?.missing??(item.error?[{reason:"target_context_unavailable"}]:[])).map(missing=>({repository:item.target.repository,...missing})));
  return {status:results.some(item=>item.error)?"partial":"batch",executor:"calling_ai",independentlyVerified:false,
    composition:{status:compositionMissing.length?"incomplete":results.some(item=>item.composition?.status==="complete")?"complete":"not_configured",missing:compositionMissing,
      targets:results.map(item=>({repository:item.target.repository,order:item.composition?.order??[],status:item.composition?.status??"unavailable"})),source:"caller_reported",independentlyVerified:false},
    checkpointStorage:"caller_per_target",results,summary:{total:results.length,selectionDefaulted:results.filter(item=>item.selection?.status==="defaulted").length,
      checksComplete:results.filter(item=>item.checkValidation?.status==="complete").length,errors:results.filter(item=>item.error).length,contextUnavailable:results.filter(item=>item.status==="context_unavailable").length,
      sourceReviewed:results.filter(item=>item.coverage?.categories.source.status==="passed").length,
      methodsComplete:results.filter(item=>item.reportValidation?.status==="complete").length,
      codeGovernanceComplete:results.filter(item=>item.completion?.codeGovernance.status==="complete").length,
      auditComplete:results.filter(item=>item.completion?.audit.status==="complete").length,
      userVerificationComplete:results.filter(item=>item.completion?.status==="complete").length,
      projectVerificationComplete:results.filter(item=>item.verificationValidation?.status==="complete").length,
      categories:Object.fromEntries(coverageCategories.map(category=>[category,Object.fromEntries(["passed","failed","blocked","not_run","unreported"].map(status=>
        [status,results.filter(item=>(item.coverage?.categories[category].status??"unreported")===status).length]))])),
      environmentBlocked:results.filter(item=>item.requiredVerification?.status==="blocked" || Object.values(item.coverage?.categories??{}).some(category=>category.status==="blocked") ||
        item.verificationValidation?.missing.some(missing=>missing.reason==="environment_failure")).length},
    instructions:"Save each result.checkpoint separately and return it in that target's batch entry. Refs are frozen independently, not as an atomic multi-repository snapshot. Source coverage, method completion and project execution are separate counts."};
}

export async function govern(input,options={}) {
  let snap;
  try {
  validateArguments(input,governanceInputSchema);
  if(input && Object.hasOwn(input,"targets")) return governBatch(input,options);
  fields(input,[...Object.keys(targetProperties),"action","task","capabilities","capabilityStates","additionalSkills","verificationPath","checkpoint","report","workspace","runId","impactChecks","checkSelection","features","components","inputVersions","externalContext","requiredChecks","selectionUI","responseMode","checkpointMode","replanReason"]);
  try {validateWorkspace(input.workspace);}catch(error){throw new GovernanceError(error.message);}
  requiredCheckCoverage(input.requiredChecks);
  const targetRequest=normalizeTarget(input),action=input.action ?? "inspect";
  requireValue(["inspect","start","resume","status","record","replan"].includes(action),"Choose an action from the tool schema.");
  requireValue(input.responseMode===undefined || ["full","compact","recovery"].includes(input.responseMode),"Use full, compact or recovery responseMode.");
  if(action==="replan") {
    if(!input.checkpoint)argumentError("checkpoint","required for action=replan");
    if(!input.replanReason?.trim())argumentError("replanReason","required for action=replan");
    if(input.report!==undefined)argumentError("report","forbidden for action=replan");
  }
  requireValue(input.replanReason===undefined || action==="replan","replanReason requires action=replan.");
  if((action==="record" || input.report!==undefined) && input.checkpoint===undefined)argumentError("checkpoint","required; start the task first");
  if(action==="record" && input.report===undefined)argumentError("report","required for action=record");
  executionRequirements([],input.capabilities,input.capabilityStates);
  if(input.verificationPath!==undefined) requireValue(typeof input.verificationPath==="string" && input.verificationPath.length<=500 &&
    !input.verificationPath.startsWith("/") && !input.verificationPath.includes("\\") &&
    !input.verificationPath.split("/").some(p=>["..",".git",""].includes(p)) && input.verificationPath.endsWith("/SKILL.md"),
    "Use a relative verificationPath ending in /SKILL.md.");
  if (input.runId !== undefined) {
    requireValue(action === "status","runId is an optional legacy evidence lookup; omit it for normal governance.");
    const {verifyPilot}=await import("./legacy.mjs");
    return verifyPilot({...targetRequest,action,runId:input.runId},options);
  }
  snap=input.externalContext!==undefined?externalSnapshot(targetRequest,input.externalContext):await targetSnapshot(targetRequest,options.github ?? githubClient());
  const context=snap.context??{source:"github"};
  const previous=input.checkpoint;
  if (previous !== undefined) {
    fields(previous,["target","skillVersions","stepContracts","libraryVersion","task","capabilities","capabilityStates","additionalSkills","verificationPath","summary","findings","steps","evidence","workspace","project","execution","context","coverage","requiredChecks","checks","replan","selection","checkResults"]);
    try {validateWorkspace(previous.workspace);}catch(error){throw new GovernanceError(error.message);}
    validateSteps(previous.steps);
    validateSharedEvidence(previous.evidence,previous.steps);
    requireValue(previous.stepContracts===undefined || previous.stepContracts && typeof previous.stepContracts==="object" && !Array.isArray(previous.stepContracts) &&
      Object.keys(previous.stepContracts).length<=16 && Object.entries(previous.stepContracts).every(([key,value])=>key.length<=200 && /^[a-f0-9]{64}$/.test(value)),"Invalid step contract identities.");
    requireValue(previous.replan===undefined || previous.replan && typeof previous.replan==="object" && !Array.isArray(previous.replan) && JSON.stringify(previous.replan).length<=16000,"Invalid replan audit.");
    validateCoverage(previous.coverage);
    requiredCheckCoverage(previous.requiredChecks);
    validateCoverage(previous.checks,["remote_lean"],"check");
    if(previous.context!==undefined) {
      fields(previous.context,["source","identity"]);
      requireValue(["github","caller_reported"].includes(previous.context.source) &&
        (previous.context.source==="github"?previous.context.identity===undefined:/^[a-f0-9]{64}$/.test(previous.context.identity)),"Invalid checkpoint context identity.");
    }
    try {
      validateExecution(previous.execution);
      if(previous.project!==undefined) {
        fields(previous.project,["identity","features","components","inputVersions"]);
        requireValue(typeof previous.project.identity==="string" && /^[a-f0-9]{64}$/.test(previous.project.identity),"Invalid project checkpoint identity.");
        validateSelection(previous.project.features,previous.project.components,previous.project.inputVersions);
      }
    } catch(error) { if(error instanceof TypeError) throw new GovernanceError(error.message); throw error; }
    executionRequirements([],previous.capabilities,previous.capabilityStates);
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
  const files=snap.external?snap.external.files.map(file=>({name:file.path,path:file.path,type:"file",sha:createHash("sha1").update(`blob ${Buffer.byteLength(file.content)}\0${file.content}`).digest("hex")})):
    await (options.github??githubClient())(`repos/${snap.sourceRepository}/contents?ref=${snap.target.revision}`);
  requireValue(Array.isArray(files),"Repository root is unavailable.",502);
  const get=snap.external?async path=>{
    const match=path.match(/\/contents\/([^?]+)\?ref=([a-f0-9]{40})$/),name=match?.[1].split("/").map(decodeURIComponent).join("/");
    const file=snap.external.files.find(file=>file.path===name),entry=files.find(file=>file.path===name);
    requireValue(file && match[2]===snap.target.revision,"External context file unavailable.");
    return {...entry,encoding:"base64",size:Buffer.byteLength(file.content),content:Buffer.from(file.content).toString("base64")};
  }:options.github??githubClient();
  const selected=await selectWorkflow(input,snap,get,task);
  const additional=input.additionalSkills!==undefined ? input.additionalSkills : previous?.additionalSkills===undefined ? [] : previous.additionalSkills;
  const project=await projectVerification(input,snap,get,files);
  if(project) project.plan.required=!["govern","explain","investigate","rationale","no_prose_audit"].includes(task);
  if(project && ["verify","maintain"].includes(task) && (selected.reason==="no_project_verification_in_searched_locations" || snap.external)) {
    selected.skill=skillByName("pstack/maintain-verification-skill");
    selected.reason="project_verification_index_found";
    selected.verification={...selected.verification,...(snap.external?{status:"complete",basis:"caller_supplied_project_index",reason:"project_verification_index_provided"}:{}),projectIndex:"governance.json"};
  }
  const plan=taskPlan(task,selected,additional);
  const evaluation=taskWorkflows[task].playbook==="eval";
  const discoverRules=workflowResponseMode(input)==="full" && (evaluation || plan.steps.some(step=>step.skill==="pstack/no-prose"));
  const {instructions,instructionDiscovery}=await instructionFiles(snap,get,files,discoverRules);
  if(instructionDiscovery)plan.instructionDiscovery=instructionDiscovery;
  const requiredChecks=[...(input.requiredChecks??previous?.requiredChecks??[])].sort();
  requireValue((previous?.requiredChecks??[]).every(check=>requiredChecks.includes(check)),"Preserve all user-required checks; replan cannot remove requiredChecks.");
  requireValue(!previous?.project || previous.selection?.preview || (action!=="replan" && !input.features) ||
    previous.project.features.every(feature=>project?.checkpoint.features.includes(feature)),
    "A continuation cannot reduce the existing project feature verification scope.");
  if(project) plan.verification=project.plan;
  const {selection,menu,prompt,evidenceChecks}=selectChecks({input,task,target:snap.target,context,plan,requiredChecks,previous,
    answer:options.selectionAnswer,invalid:argumentError});
  plan.requiredChecks=evidenceChecks.map(check=>({check,source:"caller_reported",
    instructions:check==="remote_lean"?"Run governance_verify_lean action=check or chart after its status preflight. Report the actual result and evidence in report.checks; status alone is not execution.":
      "Report this required evidence category in report.coverage; method reports do not satisfy it."}));
  const versions=Object.fromEntries(plan.steps.map(step=>[step.skill,step.sha256]));
  const stepContracts=Object.fromEntries(plan.steps.map(step=>[step.skill,fingerprint({sha256:step.sha256,mode:step.mode,trials:step.trials,outputs:step.outputs,requirements:step.requirements,readBefore:step.readBefore,
    playbook:step.skill===selected.skill.id?taskWorkflows[task].playbook:undefined})]));
  const verificationPath=input.verificationPath??previous?.verificationPath;
  const workspace=input.workspace??input.report?.execution?.workspace??previous?.workspace??previous?.execution?.workspace;
  try {validateWorkspace(workspace);}catch(error){throw new GovernanceError(error.message);}
  const evidenceReuse=compareCollections(previous?.workspace??previous?.execution?.workspace,workspace);
  const workspaceMismatch=workspace && (workspace.workspaces.target?.revision!==snap.target.revision || Object.values(workspace.workspaces).some(entry=>entry.dirty));
  const changed=Boolean(previous && (!same(previous.target,snap.target) || !same(previous.skillVersions,versions) ||
    previous.libraryVersion!==libraryVersion || (previous.task??"govern")!==task || previous.verificationPath!==verificationPath ||
    !same([...(previous.requiredChecks??[])].sort(),requiredChecks) ||
    previous.project?.identity!==project?.checkpoint.identity || !same(previous.context??{source:"github"},context) || evidenceReuse.status==="stale" || workspaceMismatch));
  const report=input.report;
  if(report && selection.status==="cancelled")
    argumentError("report","Cannot record a cancelled workflow. Start a new workflow without the cancelled checkpoint.");
  if(report && !changed && previous?.selection && (previous.selection.basis!==selection.basis || !same(previous.selection.ids,selection.ids)))
    argumentError("report","Cannot record a changed check selection. Resume the workflow first.");
  if (report !== undefined) {
    fields(report,["summary","findings","steps","evidence","execution","coverage","checks","checkResults"]);
    validateSteps(report.steps);
    validateSharedEvidence(report.evidence,report.steps);
    validateCoverage(report.coverage);
    validateCoverage(report.checks,["remote_lean"],"check");
    requireValue(!report.checks?.length || requiredChecks.includes("remote_lean"),"Declare remote_lean in requiredChecks before reporting it.");
    try { validateExecution(report.execution); } catch(error) { throw new GovernanceError(error.message); }
    requireValue(!input.workspace || !report.execution?.workspace || compareCollections(input.workspace,report.execution.workspace).status==="reusable",
      "Current collection and execution workspace do not match; rerun before recording.");
    requireValue(typeof report.summary === "string" && report.summary.trim().length>0 && report.summary.length<=2000 &&
      (report.findings===undefined || (Array.isArray(report.findings) && report.findings.length<=20 &&
        report.findings.every(item=>typeof item === "string" && item.length<=500))),"Use a short summary and up to 20 textual findings.");
  }
  requireValue(action !== "record" || report,"record requires the caller's report.");
  const checkpoint={target:snap.target,skillVersions:versions,stepContracts,libraryVersion,task,context,selection};
  if(requiredChecks.length)checkpoint.requiredChecks=requiredChecks;
  if(project) checkpoint.project=project.checkpoint;
  if(additional.length) checkpoint.additionalSkills=[...additional];
  // A new evaluation report needs a current host declaration, even after resuming a capable checkpoint.
  const currentCapabilities=input.capabilities??(evaluation && report && input.capabilityStates===undefined?[]:undefined);
  const capabilities=currentCapabilities??(input.capabilityStates!==undefined?undefined:previous?.capabilities);
  const capabilityStates=input.capabilityStates??(currentCapabilities!==undefined?undefined:previous?.capabilityStates);
  plan.execution=resolveExecution(plan.steps,currentCapabilities,input.capabilityStates);
  if(capabilities!==undefined) checkpoint.capabilities=[...capabilities];
  if(capabilityStates!==undefined)checkpoint.capabilityStates=capabilityStates;
  if(workspace)checkpoint.workspace=workspace;
  if(verificationPath!==undefined) checkpoint.verificationPath=verificationPath;
  let retained=changed ? undefined : (report ?? previous);
  if(previous?.replan)checkpoint.replan=previous.replan;
  if(action==="replan") {
    const stable=same(previous.target,snap.target) && previous.libraryVersion===libraryVersion && previous.project?.identity===project?.checkpoint.identity &&
      same(previous.context??{source:"github"},context) && previous.verificationPath===verificationPath && evidenceReuse.status!=="stale" && !workspaceMismatch;
    const reused=(previous.steps??[]).filter(step=>stable && previous.stepContracts?.[step.skill]===stepContracts[step.skill] && step.sha256===versions[step.skill]);
    retained=stable?{...previous,steps:reused}:undefined;
    checkpoint.replan={reason:input.replanReason,previousCheckpointSha256:checkpointHash(previous),previousTask:previous.task??"govern",
      added:Object.keys(versions).filter(skill=>!Object.hasOwn(previous.skillVersions,skill)),
      removed:Object.keys(previous.skillVersions).filter(skill=>!Object.hasOwn(versions,skill)),
      modified:Object.keys(versions).filter(skill=>Object.hasOwn(previous.skillVersions,skill) && previous.stepContracts?.[skill]!==stepContracts[skill]),reused:reused.map(step=>step.skill),
      invalidated:(previous.steps??[]).filter(step=>!reused.includes(step)).map(step=>({skill:step.skill,reason:stable?"method_contract_changed":"context_or_project_changed"})),
      evidenceReuse:stable?(previous.evidence??[]).map(item=>item.id):[],preservedChecks:requiredChecks};
  }
  if (retained?.summary !== undefined) checkpoint.summary=retained.summary;
  if (retained?.findings !== undefined) checkpoint.findings=retained.findings;
  if (retained?.steps !== undefined) checkpoint.steps=retained.steps;
  if (retained?.evidence !== undefined) checkpoint.evidence=retained.evidence;
  if (retained?.execution !== undefined) checkpoint.execution=retained.execution;
  if(checkpoint.execution?.workspace && workspace && compareCollections(checkpoint.execution.workspace,workspace).status==="reusable")
    checkpoint.execution={...checkpoint.execution,workspace};
  if(checkpoint.execution?.workspace)delete checkpoint.workspace;
  if (retained?.coverage !== undefined) checkpoint.coverage=retained.coverage;
  if (retained?.checks !== undefined) checkpoint.checks=retained.checks;
  if(selection.status!=="cancelled" && retained?.checkResults && (report || previous?.selection?.basis===selection.basis))
    checkpoint.checkResults=retained.checkResults;
  const checkValidation=checkProgress(selection,checkpoint.checkResults,checkpoint.evidence,argumentError);
  const execution=executionRequirements([...new Set([...plan.steps.flatMap(step=>step.requirements),
    ...(project?.plan.required ? ["command_execution"] : [])])],capabilities,capabilityStates);
  const evaluationBlocked=evaluation && plan.steps.find(step=>step.skill===plan.primarySkill).requirements.some(c=>execution.missing?.includes(c));
  // Preserve partial evidence, but a later capability refresh alone cannot validate a blocked run.
  if(report && evaluationBlocked && checkpoint.steps) {
    checkpoint.steps=checkpoint.steps.map(step=>step.skill===plan.primarySkill?{...step,status:"blocked"}:step);
  }
  const coverage=reportCoverage(plan,checkpoint.steps,checkpoint.evidence);
  const requiredVerification=requiredCheckCoverage(evidenceChecks,checkpoint);
  let verificationValidation;
  try { verificationValidation=executionCoverage(project?.plan,checkpoint.execution); }
  catch(error) { throw new GovernanceError(error.message); }
  const pendingCheck=requiredVerification.checks.find(check=>check.status!=="passed");
  if(currentCapabilities===undefined && input.capabilityStates===undefined && (capabilities!==undefined || capabilityStates!==undefined)) {
    execution.evidence="checkpoint_capabilities";
    // Keep unresolved gaps, but do not promote historical availability to a current declaration.
    if(execution.status==="reported_available") execution.status="unreported";
  }
  let next=null;
  if(selection.status==="cancelled")next={action:"stop"};
  else if(coverage.status!=="complete") {
    const step=plan.steps.find(step=>step.skill===coverage.missing[0]?.skill)??plan.steps[0];
    next={tool:"governance_get_skill",...(evaluationBlocked?{instructions:"Resolve execution.missing, complete the required trials and resubmit the report with current capabilities."}:{}),
      arguments:{...step.readWith.arguments,repository:snap.target.repository,
        ...(currentCapabilities!==undefined?{capabilities:currentCapabilities}:{}),
        ...(input.capabilityStates!==undefined?{capabilityStates:input.capabilityStates}:{}),
        ...(snap.target.pullRequest ? {pullRequest:snap.target.pullRequest} : {ref:snap.target.revision})}};
  } else if(pendingCheck) {
    next={action:"execute_required_check",check:pendingCheck.check,status:pendingCheck.status};
    if(pendingCheck.check==="remote_lean") {
      next.preflight={tool:"governance_verify_lean",arguments:{action:"status"}};
      next.instructions="Resolve preflight blockers, execute check/chart with the intended source, then record the result and evidence; status does not complete this check.";
    }
  } else if(verificationValidation && !["complete","not_required"].includes(verificationValidation.status)) {
    next={action:"execute_project_verification",identity:project.plan.identity,missing:verificationValidation.missing,failed:verificationValidation.failed};
  } else if(selected.verification?.status==="incomplete") {
    next={action:"resolve_verification_context",reason:selected.verification.reason};
  } else if(execution.missing?.length) {
    next={action:"resolve_capabilities",missing:execution.missing};
  } else if(checkValidation.pending.length) {
    next={action:"complete_checks",items:checkValidation.pending};
  }
  return workflowResponse({target:snap.target,overview:snap.overview,
    selection:{...selection,mandatory:menu.mandatory,source:"caller_reported",
      ...(prompt || workflowResponseMode(input)==="full"?{menu}:{})},checkValidation,
    status:selection.status==="cancelled"?"cancelled":changed && action!=="replan" ? "context_changed" :
      action==="replan"?"replanned":
      selected.verification?.status==="incomplete" ? "context_required" : execution.status==="capability_required" ? "capability_required" :
      (action === "record" || retained?.summary!==undefined) && (verificationValidation?.status==="failed" || requiredVerification.status==="failed" || checkValidation.status==="failed") ? "verification_failed" :
      coverage.status==="complete" && (pendingCheck || checkValidation.pending.length && !verificationValidation?.missing?.length) ? "verification_required" :
      (action === "record" && coverage.status==="incomplete" || (action === "record" || retained?.summary!==undefined) && verificationValidation?.status==="incomplete") ? "report_incomplete" :
      action === "record" ? "caller_reported" : action === "inspect" || action === "status" ? "ready" : "in_progress",
    executor:"calling_ai",independentlyVerified:false,checkpoint,checkpointStorage:"caller",requiredVerification,evidenceReuse,
    composition:compositionCoverage(project?.plan,workspace),
    context:{...context,repositoryVerified:!snap.external,...(snap.external?{evidence:snap.external.evidence,projectDiscovery:project?"provided":"unavailable"}:{})},
    coverage:{source:"caller_reported",categories:Object.fromEntries(coverageCategories.map(category=>[category,
      checkpoint.coverage?.find(item=>item.category===category)??{category,status:"unreported",evidence:[]}])),
      methods:coverage.status,requiredVerification:requiredVerification.status,projectVerification:verificationValidation?.status??(snap.external?"unavailable":"not_configured")},
    ...(changed || action==="replan" ? {previousCheckpoint:previous,previousCoverage:"unverified"} : {}),
    ...(action==="replan"?{replan:checkpoint.replan}:{}),
    ...(report ? {reportSource:"caller_reported"} : {}),reportValidation:coverage,...(verificationValidation?{verificationValidation}:{}),plan,
    instructions,
    library:librarySummary,skills:plan.steps.map(step=>({...skillByName(step.skill),mode:step.mode,inputs:step.inputs,
      requirements:step.requirements,requiredOutputs:Object.keys(step.outputs)})),task,execution,
    routing:{reason:selected.reason,primarySkill:selected.skill.id,...(selected.playbook?{playbook:selected.playbook}:{})},
    ...(selected.verification?{verification:selected.verification}:{}),
    next:prompt?askUser(menu,next):next,
    workflow:[snap.external?"Read instructions, source and the fixed head/base diff with the caller's authorized local tools; preserve external provenance.":
      "Read repository instructions and relevant source with governance_read_context.",
      "Assess impactChecks. When next.action=ask_user, ask once about extras. If unanswered, follow next.ifNoAnswer with no new extras.",
      "Load the appropriate complete Skill with governance_get_skill; the calling AI performs the analysis and authorized work.",
      "Verify concrete observations with the caller's tools. Distinguish observed checks from plans and reports.",
      "Return a checkpoint with findings and evidence references; preserve it in the caller's workspace or repository for future governance."]},input);
  } catch(error) {throw contextFailure(error,input,snap);}
}
