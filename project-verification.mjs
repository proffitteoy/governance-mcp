import { createHash } from "node:crypto";

const id = /^[a-z][a-z0-9_.-]{0,99}$/;
const digest = /^[a-f0-9]{64}$/;
const repo = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_.-]+$/;
const object = value => value && typeof value === "object" && !Array.isArray(value);
const strings = (value, max = 100) => Array.isArray(value) && value.length <= max && value.every(x => typeof x === "string" && x.trim().length > 0 && x.length <= 500);
const requireValue = (condition, message) => { if (!condition) throw new TypeError(message); };
const keys = (value, allowed) => requireValue(object(value) && Object.keys(value).every(key => allowed.includes(key)), "Unexpected project verification fields.");
const relativePath = value => typeof value==="string" && value.length>0 && value.length<=500 && !value.startsWith("/") &&
  !/[\\:\0]/.test(value) && !value.split("/").some(part=>["..",".",".git",""].includes(part));
export const fingerprint = value => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
export const projectFeaturesSchema = {type:"array",minItems:1,maxItems:30,uniqueItems:true,items:{type:"string",pattern:id.source}};
export const projectComponentsSchema = {type:"object",maxProperties:6,additionalProperties:{type:"object",additionalProperties:false,required:["repository","ref"],properties:{repository:{type:"string",pattern:repo.source},ref:{type:"string",maxLength:200}}}};
export const inputVersionsSchema = {type:"object",maxProperties:20,additionalProperties:{type:"string",minLength:1,maxLength:200}};
export const executionSchema = {type:"object",additionalProperties:false,required:["identity","checks"],properties:{
  identity:{type:"string",pattern:digest.source},
  checks:{type:"array",maxItems:40,items:{type:"object",additionalProperties:false,required:["check","status","source","command","environment","exitCode","assertions","artifacts"],properties:{
    check:{type:"string",pattern:id.source},status:{enum:["passed","failed","incomplete","not_applicable"]},
    source:{enum:["caller_reported","ci"]},sourceReference:{type:"string",maxLength:500},
    command:{type:"array",minItems:1,maxItems:40,items:{type:"string",maxLength:500}},environment:{type:"string",minLength:1,maxLength:1000},
    exitCode:{type:["integer","null"]},failureType:{enum:["product","environment","not_run"]},
    assertions:{type:"array",maxItems:30,items:{type:"object",additionalProperties:false,required:["property","status","evidence"],properties:{
      property:{type:"string",pattern:id.source},status:{enum:["passed","failed","incomplete","not_applicable"]},evidence:{type:"array",minItems:1,maxItems:4,items:{type:"string",minLength:1,maxLength:500}},
      coverage:{type:"object",additionalProperties:false,required:["method","evidence"],properties:{method:{enum:["import_trace","mutation"]},evidence:{type:"array",minItems:1,maxItems:4,items:{type:"string",minLength:1,maxLength:500}}}},
    }}},artifacts:{type:"array",maxItems:4,items:{type:"string",minLength:1,maxLength:500}},
  }}},
}};

// This is a repository-owned index of existing checks, not executable server code.
export function validateManifest(manifest) {
  keys(manifest,["version","components","inputs","features","checks","outputDirectory","toolchain"]);
  requireValue(manifest.version === 1 && Array.isArray(manifest.features) && manifest.features.length > 0 && manifest.features.length <= 30 &&
    Array.isArray(manifest.checks) && manifest.checks.length > 0 && manifest.checks.length <= 40,"Expected a version 1 project verification manifest.");
  validateSelection(undefined, manifest.components ?? {});
  if(manifest.toolchain!==undefined) {
    keys(manifest.toolchain,["node"]);
    requireValue(typeof manifest.toolchain.node==="string" && manifest.toolchain.node.trim().length>0 && manifest.toolchain.node.length<=200,"Declare a Node version constraint.");
  }
  requireValue(manifest.outputDirectory === undefined || typeof manifest.outputDirectory === "string" &&
    /^[\w./-]{1,200}$/.test(manifest.outputDirectory) && !manifest.outputDirectory.startsWith("/") &&
    !manifest.outputDirectory.split("/").some(part => ["..",".git",""].includes(part)),"Use a repository-relative output directory.");
  requireValue(strings(manifest.inputs ?? [],20) && (manifest.inputs ?? []).every(x => id.test(x)),"Invalid project input version names.");
  const checks = new Set(), features = new Set();
  for (const check of manifest.checks) {
    keys(check,["id","command","properties","requires","kind","timeoutSeconds","platforms","testFiles","coverage","category"]);
    requireValue(id.test(check.id) && !checks.has(check.id) && strings(check.command,40) && strings(check.properties,30) && check.properties.length > 0 &&
      new Set(check.properties).size === check.properties.length && check.properties.every(x => id.test(x)) && ["command","browser"].includes(check.kind) &&
      strings(check.requires ?? [],20) && (check.requires ?? []).every(x => /^[A-Z][A-Z0-9_]*$/.test(x)) &&
      (check.platforms === undefined || strings(check.platforms,3) && check.platforms.length > 0 && check.platforms.every(x => ["linux","darwin","win32"].includes(x))) &&
      Number.isInteger(check.timeoutSeconds) && check.timeoutSeconds >= 1 && check.timeoutSeconds <= 7200,"Invalid project check.");
    requireValue(check.testFiles===undefined || strings(check.testFiles,100) && check.testFiles.length>0 && check.testFiles.every(relativePath),"Use repository-relative planned test files or globs.");
    requireValue(check.category===undefined || ["synthetic","database","http","browser"].includes(check.category),"Invalid check evidence category.");
    if(check.coverage!==undefined) {
      requireValue(Array.isArray(check.coverage) && check.coverage.length>0 && check.coverage.length<=30,"Declare consumer coverage per property.");
      const properties=new Set();
      for(const binding of check.coverage) {
        keys(binding,["property","targets","tests"]);
        requireValue(check.properties.includes(binding.property) && !properties.has(binding.property) && strings(binding.targets,20) && binding.targets.length>0 &&
          binding.targets.every(target=>relativePath(target.split("#")[0])) && strings(binding.tests,30) && binding.tests.length>0 && binding.tests.every(relativePath),
          "Consumer coverage needs a planned property, target paths/symbols and test paths.");
        properties.add(binding.property);
      }
    }
    checks.add(check.id);
  }
  for (const feature of manifest.features) {
    keys(feature,["id","description","documentation","checks"]);
    requireValue(id.test(feature.id) && !features.has(feature.id) && typeof feature.description === "string" && feature.description.length > 0 && feature.description.length <= 1000 &&
      strings(feature.documentation,10) && feature.documentation.length > 0 && strings(feature.checks,40) && feature.checks.length > 0 &&
      new Set(feature.checks).size === feature.checks.length && feature.checks.every(x => checks.has(x)),"Invalid feature or unknown project check.");
    features.add(feature.id);
  }
  requireValue([...checks].every(check => manifest.features.some(feature => feature.checks.includes(check))),"Every check must belong to a feature.");
  return manifest;
}

export function validateSelection(features, components = {}, inputs = {}) {
  requireValue(features === undefined || strings(features,30) && features.length > 0 && features.every(x => id.test(x)) && new Set(features).size === features.length,"Use distinct project feature ids.");
  requireValue(object(components) && Object.keys(components).length <= 6,"Use up to six companion components.");
  for (const [name, selection] of Object.entries(components)) {
    keys(selection,["repository","ref"]);
    requireValue(id.test(name) && name !== "target" && repo.test(selection.repository) && !selection.repository.includes("..") &&
      typeof selection.ref === "string" && /^[\w./-]{1,200}$/.test(selection.ref) && !selection.ref.includes(".."),"Use a repository and ref for each companion component.");
  }
  requireValue(object(inputs) && Object.keys(inputs).length <= 20 && Object.entries(inputs).every(([name,value]) =>
    id.test(name) && typeof value === "string" && value.trim().length > 0 && value.length <= 200),"Use named input versions, without secrets.");
}

export function projectPlan(manifest, manifestSha256, targets, features, inputVersions = {}) {
  validateManifest(manifest);
  const selected = features ?? manifest.features.map(feature => feature.id);
  validateSelection(selected, {}, inputVersions);
  requireValue(selected.every(name => manifest.features.some(feature => feature.id === name)),"Unknown feature; read the repository governance.json.");
  const selection = [...selected].sort();
  const chosen = manifest.features.filter(feature => selection.includes(feature.id));
  const identity = {manifestSha256,targets:Object.fromEntries(Object.entries(targets).sort(([a],[b]) => a.localeCompare(b,"en"))),
    features:selection,inputVersions:Object.fromEntries(Object.entries(inputVersions).sort(([a],[b]) => a.localeCompare(b,"en")))};
  return {...identity,identity:fingerprint(identity),features:chosen,
    inputsRequired:manifest.inputs ?? [],...(manifest.toolchain?{toolchain:manifest.toolchain}:{}),
    checks:manifest.checks.filter(check => chosen.some(feature => feature.checks.includes(check.id))).map(check => ({...check,
      reason:chosen.filter(feature => feature.checks.includes(check.id)).map(feature => feature.id)})),
    selectionReason:features ? "explicit_features" : "all_features_conservative_default",
    instructions:"Read feature documentation and assess new acceptance obligations. Run every listed check on these exact versions. Missing, skipped and neutral checks are incomplete. CI provenance alone does not establish acceptance. Report observations; the service never executes repository commands."};
}

export function validateExecution(execution) {
  if (execution === undefined) return;
  keys(execution,["identity","checks"]);
  requireValue(digest.test(execution.identity) && Array.isArray(execution.checks) && execution.checks.length <= 40,"Invalid execution evidence identity.");
  const seen = new Set();
  for (const result of execution.checks) {
    keys(result,["check","status","source","sourceReference","command","environment","exitCode","failureType","assertions","artifacts"]);
    requireValue(id.test(result.check) && !seen.has(result.check) && ["passed","failed","incomplete","not_applicable"].includes(result.status) &&
      ["caller_reported","ci"].includes(result.source) && strings(result.command,40) && result.command.length > 0 &&
      typeof result.environment === "string" && result.environment.trim().length > 0 && result.environment.length <= 1000 &&
      (result.exitCode === null || Number.isSafeInteger(result.exitCode)) && (result.failureType === undefined || ["product","environment","not_run"].includes(result.failureType)) &&
      (result.sourceReference === undefined || typeof result.sourceReference === "string" && result.sourceReference.length <= 500) &&
      (result.source !== "ci" || /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/[1-9]\d*(?:\/job\/[1-9]\d*)?$/.test(result.sourceReference ?? "")) &&
      strings(result.artifacts,4) && Array.isArray(result.assertions) && result.assertions.length <= 30,"Invalid project execution result.");
    seen.add(result.check);
    const properties = new Set();
    for (const assertion of result.assertions) {
      keys(assertion,["property","status","evidence","coverage"]);
      requireValue(id.test(assertion.property) && !properties.has(assertion.property) && ["passed","failed","incomplete","not_applicable"].includes(assertion.status) &&
        strings(assertion.evidence,4) && assertion.evidence.length > 0,"Invalid property assertion.");
      properties.add(assertion.property);
      if(assertion.coverage!==undefined) {
        keys(assertion.coverage,["method","evidence"]);
        requireValue(["import_trace","mutation"].includes(assertion.coverage.method) && strings(assertion.coverage.evidence,4) && assertion.coverage.evidence.length>0,
          "Consumer coverage requires import_trace or mutation evidence.");
      }
    }
  }
}

export function executionCoverage(plan, execution) {
  validateExecution(execution);
  const missing = [], failed = [];
  if (!plan) {
    requireValue(execution === undefined,"Execution evidence requires a repository governance.json.");
    return undefined;
  }
  if (plan.required === false && execution === undefined) return {status:"not_required",missing:[],failed:[],source:"caller_reported",executionVerified:false,provenanceVerified:false,independentlyVerified:false};
  if (execution && execution.identity !== plan.identity) missing.push({reason:"execution_identity_changed"});
  for (const name of plan.inputsRequired) if (!plan.inputVersions[name]) missing.push({reason:"input_version_missing",input:name});
  for (const expected of plan.checks) {
    const result = execution?.identity === plan.identity ? execution.checks.find(item => item.check === expected.id) : undefined;
    if (!result) { missing.push({check:expected.id,reason:"check_not_reported"}); continue; }
    requireValue(JSON.stringify(result.command) === JSON.stringify(expected.command),"Report the exact command from the project plan.");
    requireValue(result.assertions.every(item => expected.properties.includes(item.property)),"Report only properties assigned to this check.");
    for(const binding of expected.coverage??[]) if(!result.assertions.some(item=>item.property===binding.property && item.coverage))
      missing.push({check:expected.id,property:binding.property,reason:"consumer_coverage_not_reported"});
    if (result.status === "failed" || result.exitCode !== null && result.exitCode !== 0 || result.assertions.some(item => item.status === "failed")) {
      (result.failureType === "environment" ? missing : failed).push({check:expected.id,reason:result.failureType === "environment" ? "environment_failure" : "check_failed"});
    } else if (result.status !== "passed" || result.exitCode !== 0 || result.failureType || !result.artifacts.length ||
      expected.properties.some(name => !result.assertions.some(item => item.property === name && item.status === "passed"))) {
      missing.push({check:expected.id,reason:"check_or_assertions_incomplete"});
    }
  }
  requireValue(!execution || execution.checks.every(item => plan.checks.some(check => check.id === item.check)),"Report only planned project checks.");
  return {status:failed.length ? "failed" : missing.length ? "incomplete" : "complete",missing,failed,source:"caller_reported",executionVerified:false,
    provenanceVerified:false,independentlyVerified:false};
}
