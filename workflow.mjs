import { readFileSync } from "node:fs";
const methods = {
  behavior: readFileSync(new URL("./pstack/skills/principle-test-behavior-not-implementation/SKILL.md",import.meta.url),"utf8"),
  correct: readFileSync(new URL("./pstack/skills/correct/SKILL.md",import.meta.url),"utf8"),
  maintain: readFileSync(new URL("./pstack/skills/maintain-verification-skill/SKILL.md",import.meta.url),"utf8")
};
export const entryPath = "src/lib/competition-date.ts";
export const consumerPath = "src/components/competitions/competition-card.tsx";
export const baseline = Object.freeze({
  "revision": "efaff8e0287c2a1f20ec7a130909d83ddc44c8e2",
  "entry": "bf45544bc59948675b078f9b9ffedc35c4b824e5",
  "consumer": "6f1bd9318b08c417a0f99edcc0d80b48f6b22185",
  "check": "a161a78729815c7b8d03bde9fc13b812b97a69c2"
});
export const commitment = "structured_dates_then_legacy_label_then_pending";
export const operation = "registration-window/v1";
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
    context: [entryPath, consumerPath], methods, stage: "registration_display", independentlyVerified: false };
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
