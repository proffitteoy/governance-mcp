import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const policy = JSON.parse(readFileSync(new URL("./policy.json", import.meta.url), "utf8"));
const methods = {
  behavior: readFileSync(new URL("./pstack/skills/principle-test-behavior-not-implementation/SKILL.md",import.meta.url),"utf8"),
  correct: readFileSync(new URL("./pstack/skills/correct/SKILL.md",import.meta.url),"utf8"),
  maintain: readFileSync(new URL("./pstack/skills/maintain-verification-skill/SKILL.md",import.meta.url),"utf8")
};
const skillNames = {behavior:"principle-test-behavior-not-implementation",correct:"correct",maintain:"maintain-verification-skill"};
export const skillCatalog = Object.entries(skillNames).map(([key,name]) => ({name,
  description:methods[key].match(/description: "(.*)"/)?.[1] ?? name,
  sha256:createHash("sha256").update(methods[key]).digest("hex"),
  uri:`governance://skills/${name}`}));
export function readGovernanceSkill(name) {
  const key = Object.keys(skillNames).find(key => skillNames[key] === name);
  if (!key) throw new TypeError("Choose a skill from the governance skill catalog");
  return {...skillCatalog.find(skill => skill.name === name),content:methods[key],format:"markdown"};
}
const registrationMethods = {...methods,
  behavior:methods.behavior + "\n\n## Registration display acceptance\n\nStructured dates take precedence over legacy text; missing dates preserve legacy text, otherwise show pending. Inspect the actual formatter and competition-card consumer.",
  maintain:methods.maintain + "\n\n## Registration compatibility adapter\n\nCompare the observed entry, consumer and verifier blob IDs with the reviewed baseline. Changed identities invalidate previous evidence.",
};
export const entryPath = "src/lib/competition-date.ts";
export const consumerPath = "src/components/competitions/competition-card.tsx";
export const baseline = Object.freeze({
  "revision": "efaff8e0287c2a1f20ec7a130909d83ddc44c8e2",
  "entry": "bf45544bc59948675b078f9b9ffedc35c4b824e5",
  "consumer": "6f1bd9318b08c417a0f99edcc0d80b48f6b22185",
  "check": "f512f04edaea550b3175e49921535fd3d2c22e3d"
});
export const commitment = "structured_dates_then_legacy_label_then_pending";
export const operation = "registration-window/v2";
export const inputSchema = {
  type: "object", additionalProperties: false, required: ["target", "commitment", "operation"],
  properties: {
    target: { type: "object", additionalProperties: false, required: Object.keys(baseline),
      properties: Object.fromEntries(Object.keys(baseline).map(k => [k, { type: "string", pattern: "^[a-f0-9]{40}$" }])) },
    commitment: { const: commitment, type: "string" }, operation: { const: operation, type: "string" },
    evidence: { type: "object", additionalProperties: false, required: ["target","operation","positive","negative"],
      properties: { target: { type: "object" }, operation: { const: operation }, positive: { enum: ["passed","failed","unverified"] },
        negative: { enum: ["rejected","accepted","unverified"] } } }
  }
};
function shape(obj, keys) {
  return obj && typeof obj === "object" && !Array.isArray(obj) &&
    Object.keys(obj).every(k => keys.includes(k));
}
function validTarget(t) {
  return shape(t, Object.keys(baseline)) && Object.keys(baseline).every(k => typeof t[k] === "string" && /^[a-f0-9]{40}$/.test(t[k]));
}
const same = (a,b) => Object.keys(baseline).every(k => a[k] === b[k]);
export function advance(request) {
  if (!shape(request, ["target","commitment","operation","evidence"]) || !validTarget(request.target) ||
      request.commitment !== commitment || request.operation !== operation) throw Error("invalid plan");
  const {target, evidence} = request;
  const plan = { project: "gduf-community/ai-data-competitions-ui", target, commitment, operation,
    context: [entryPath, consumerPath], methods:registrationMethods, stage: "registration_display", independentlyVerified: false };
  if (!same(target, baseline)) return {...plan, status:"unverified", next:"review_changed_context_and_rebaseline"};
  if (evidence === undefined) return {...plan, status:"unverified", next:"run_allowlisted_pilot_locally"};
  if (!shape(evidence, ["target","operation","positive","negative"]) || !validTarget(evidence.target) ||
      evidence.operation !== operation || !["passed","failed","unverified"].includes(evidence.positive) ||
      !["rejected","accepted","unverified"].includes(evidence.negative)) throw Error("invalid evidence");
  if (!same(evidence.target,target)) return {...plan,status:"unverified",next:"rerun_for_target"};
  if (evidence.positive === "unverified" || evidence.negative === "unverified") return {...plan,status:"unverified",next:"run_allowlisted_pilot_locally"};
  if (evidence.positive !== "passed" || evidence.negative !== "rejected") return {...plan,status:"caller_reported_failure",next:"inspect_contract_and_repeat"};
  return {...plan,status:"caller_reported_pass",next:"retain_regression_and_recheck_on_change"};
}

export const draftOperation = policy.operation;
export const draftCommitment = policy.commitment;
const cases = new Map([[draftOperation, {
  commitment: draftCommitment,
  repository: policy.repository,
  stage: "application_draft_clear",
  context: Object.values(policy.paths),
  methods: {
    behavior: methods.behavior.split("## Registration display acceptance")[0] +
      "## Application draft acceptance\n\nExercise clear and invalid-draft restore. Allow removal on the success path; deny it on the other. Check what applicants are told against whether their draft actually remains. No confirmation of removal unless it succeeded.",
    correct: methods.correct.split("## Apply to this pilot")[0] +
      "## Apply to draft feedback\n\nTreat unconditional success feedback as a candidate defect class. Do not claim recurrence without two independent examples; retain the failing baseline alongside the repaired case.",
    maintain: methods.maintain.split("## Pass for the registration display adapter")[0] +
      "## Pass for the draft feedback adapter\n\nInspect the reviewed PR head and base. Keep the candidate checker fixed across runs, record the intended assertion failure on the base, and rerun when the candidate or check changes. An unrelated process error is not a rejected counterexample.",
  },
}]]);

const shaPattern = "^[a-f0-9]{40}$";
const targetShaKeys = ["revision","baseRevision","app","storage","check","baseApp","baseStorage"];
const prTargetKeys = ["repository","pullRequest",...targetShaKeys];
const positives = ["passed","failed","unverified"];
const negatives = ["rejected","accepted","unverified"];
const ciConclusions = ["success","failure","cancelled","skipped","timed_out",null];
const exact = (value, keys) => shape(value, keys) && keys.every(k => Object.hasOwn(value,k));
const positiveInt = n => Number.isSafeInteger(n) && n > 0;
const sha = value => typeof value === "string" && new RegExp(shaPattern).test(value);
const samePR = (a,b) => prTargetKeys.every(k => a[k] === b[k]);
const validPR = (t, project) => exact(t,prTargetKeys) && t.repository === project &&
  positiveInt(t.pullRequest) && targetShaKeys.every(k => sha(t[k])) && t.revision !== t.baseRevision;
const validCI = ci => exact(ci,["runId","headSha","conclusion"]) &&
  positiveInt(ci.runId) && sha(ci.headSha) && ciConclusions.includes(ci.conclusion);

function prInputSchema(operation) {
  const entry = cases.get(operation);
  const constString = value => ({const:value,type:"string"});
  const positiveIdentity = {type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER};
  const gitSha = {type:"string",pattern:shaPattern};
  const exactObject = (properties,required=Object.keys(properties)) =>
    ({type:"object",additionalProperties:false,required,properties});
  const target = exactObject({
    repository:constString(entry.repository),pullRequest:positiveIdentity,
    ...Object.fromEntries(targetShaKeys.map(k => [k,gitSha])),
  });
  return exactObject({
    operation:constString(operation),commitment:constString(entry.commitment),target,
    evidence:exactObject({
      operation:constString(operation),target,
      positive:{enum:positives},negative:{enum:negatives},
      ci:exactObject({runId:positiveIdentity,headSha:gitSha,conclusion:{enum:ciConclusions}}),
    },["operation","target","positive","negative"]),
  },["operation","commitment","target"]);
}

export const draftInputSchema = prInputSchema(draftOperation);

export function advancePR(request, workflow) {
  const selected = cases.get(workflow);
  if (!selected || !shape(request,["operation","commitment","target","evidence"]) ||
      request.operation !== workflow || request.commitment !== selected.commitment ||
      !validPR(request.target,selected.repository)) throw Error("invalid plan");
  const {target,evidence} = request;
  const plan = {
    project:selected.repository,target,commitment:selected.commitment,operation:workflow,
    context:selected.context,methods:selected.methods,stage:selected.stage,independentlyVerified:false,
    pullRequestUrl:`https://github.com/${selected.repository}/pull/${target.pullRequest}`,
  };
  const pending = "run_candidate_and_base_with_same_checker";
  if (evidence === undefined) return {...plan,status:"unverified",next:pending};
  const evidenceKeys = ["operation","target","positive","negative"];
  if (!shape(evidence,[...evidenceKeys,"ci"]) || !evidenceKeys.every(k => Object.hasOwn(evidence,k)) ||
      evidence.operation !== workflow || !validPR(evidence.target,selected.repository) ||
      !positives.includes(evidence.positive) || !negatives.includes(evidence.negative) ||
      (Object.hasOwn(evidence,"ci") && !validCI(evidence.ci))) throw Error("invalid evidence");
  if (!samePR(evidence.target,target) || (evidence.ci && evidence.ci.headSha !== target.revision)) {
    return {...plan,status:"unverified",next:"rerun_for_target"};
  }
  const observed = {...plan, evidenceSource:"caller_reported"};
  if (evidence.ci) observed.ci = {...evidence.ci, source:"caller_reported",
    url:`https://github.com/${selected.repository}/actions/runs/${evidence.ci.runId}`};
  if (evidence.positive === "unverified" || evidence.negative === "unverified") {
    return {...observed,status:"unverified",next:pending};
  }
  if (evidence.positive !== "passed" || evidence.negative !== "rejected") {
    return {...observed,status:"caller_reported_failure",next:"inspect_contract_and_repeat"};
  }
  return {...observed,status:"caller_reported_pass",next:"retain_regression_and_recheck_on_change"};
}
