import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { matchesNode, plannedTestFiles } from "../scripts/verify-project.mjs";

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
const digestMapSchema={type:"object",maxProperties:1000,additionalProperties:{type:"string",pattern:digest.source}};
export const workspaceSchema={type:"object",additionalProperties:false,required:["source","capturedAt","workspaces","discovery","toolchain"],properties:{
  source:{const:"caller_reported"},capturedAt:{type:"string",format:"date-time"},
  workspaces:{type:"object",maxProperties:7,additionalProperties:{type:"object",additionalProperties:false,
    required:["revision","dirty","patchSha256","statusSha256","locks","toolchainFiles","gitlinks","remotes"],properties:{
      revision:{type:"string",pattern:"^[a-f0-9]{40}$"},dirty:{type:"boolean"},patchSha256:{type:"string",pattern:digest.source},statusSha256:{type:"string",pattern:digest.source},
      locks:digestMapSchema,toolchainFiles:digestMapSchema,gitlinks:{type:"object",maxProperties:1000,additionalProperties:{type:"string",pattern:"^[a-f0-9]{40}$"}},
      submodules:{type:"object",maxProperties:1000,additionalProperties:{type:"string",maxLength:500}},
      remotes:{type:"array",maxItems:5,items:{type:"object",additionalProperties:false,required:["url","revision","status","source","observedAt"],properties:{
        url:{type:"string",maxLength:500},revision:{type:"string",pattern:"^[a-f0-9]{40}$"},status:{enum:["fetchable","unavailable","not_probed"]},source:{const:"caller_reported"},
        observedAt:{type:"string",format:"date-time"},merged:{type:"boolean"},mergeRef:{type:"string",maxLength:200},reason:{type:"string",maxLength:500}}}}}}},
  discovery:{type:"object",maxProperties:40,additionalProperties:{type:"object",additionalProperties:false,required:["count","sha256","commandSha256"],properties:{
    count:{type:"integer",minimum:0},sha256:{type:"string",pattern:digest.source},commandSha256:{type:"string",pattern:digest.source}}}},
  toolchain:{type:"object",maxProperties:20,additionalProperties:{type:"string",maxLength:500}},
}};
export function validateWorkspace(workspace) {
  if(workspace===undefined)return;
  keys(workspace,["source","capturedAt","workspaces","discovery","toolchain"]);
  requireValue(workspace.source==="caller_reported" && Number.isFinite(Date.parse(workspace.capturedAt)) && object(workspace.workspaces) &&
    Object.keys(workspace.workspaces).length<=7 && object(workspace.discovery) && Object.keys(workspace.discovery).length<=40 &&
    object(workspace.toolchain) && Object.keys(workspace.toolchain).length<=20 && Object.values(workspace.toolchain).every(value=>typeof value==="string" && value.length<=500),"Invalid local workspace collection.");
  for(const [name,entry] of Object.entries(workspace.workspaces)) {
    keys(entry,["revision","dirty","patchSha256","statusSha256","locks","toolchainFiles","gitlinks","submodules","remotes"]);
    requireValue(id.test(name) && /^[a-f0-9]{40}$/.test(entry.revision) && typeof entry.dirty==="boolean" && digest.test(entry.patchSha256) && digest.test(entry.statusSha256),"Invalid workspace binding.");
    for(const field of ["locks","toolchainFiles","gitlinks","submodules"]) {
      if(field==="submodules" && entry[field]===undefined)continue;
      requireValue(object(entry[field]) && Object.keys(entry[field]).length<=1000 && Object.entries(entry[field]).every(([path,value])=>relativePath(path) &&
        (field==="gitlinks"?/^[a-f0-9]{40}$/.test(value):field==="submodules"?typeof value==="string" && value.length<=500:digest.test(value))),"Invalid workspace file fingerprints.");
    }
    requireValue(Array.isArray(entry.remotes) && entry.remotes.length<=5 && new Set(entry.remotes.map(remote=>remote.url)).size===entry.remotes.length,"Invalid remote observations.");
    for(const remote of entry.remotes) {
      keys(remote,["url","revision","status","source","observedAt","merged","mergeRef","reason"]);
      requireValue(remoteUrl(remote.url) && /^[a-f0-9]{40}$/.test(remote.revision) && ["fetchable","unavailable","not_probed"].includes(remote.status) &&
        remote.source==="caller_reported" && Number.isFinite(Date.parse(remote.observedAt)) && (remote.merged===undefined || typeof remote.merged==="boolean") &&
        (remote.mergeRef===undefined || typeof remote.mergeRef==="string" && /^refs\/heads\/[\w./-]{1,180}$/.test(remote.mergeRef)) &&
        (remote.reason===undefined || typeof remote.reason==="string" && remote.reason.length<=500),"Invalid remote observation.");
    }
  }
  for(const [name,entry] of Object.entries(workspace.discovery)) {
    keys(entry,["count","sha256","commandSha256"]);
    requireValue(id.test(name) && Number.isSafeInteger(entry.count) && entry.count>=0 && digest.test(entry.sha256) && digest.test(entry.commandSha256),"Invalid discovered test fingerprint.");
  }
}
const remoteUrl=value=> {
  if(typeof value!=="string" || value.length>500)return false;
  try {const url=new URL(value);return url.protocol==="https:" && !url.username && !url.password && !url.search && !url.hash && url.pathname!=="/";}
  catch {return false;}
};
const runnerSha256=fingerprint(readFileSync(new URL("../scripts/verify-project.mjs",import.meta.url),"utf8").replaceAll("\r\n","\n"));
const preflightSchema={type:"object",additionalProperties:false,required:["node","requirements","testFiles","command","issues"],properties:{
  node:{type:["string","null"],pattern:"^v?[0-9]+\\.[0-9]+\\.[0-9]+$"},
  requirements:{type:"array",maxItems:40,items:{type:"object",additionalProperties:false,required:["source","required"],properties:{source:{type:"string",minLength:1,maxLength:500},required:{type:"string",minLength:1,maxLength:200}}}},
  testFiles:{type:"array",maxItems:1000,items:{type:"object",additionalProperties:false,required:["pattern","files"],properties:{pattern:{type:"string",minLength:1,maxLength:500},files:{type:"array",maxItems:1000,items:{type:"string",minLength:1,maxLength:500}}}}},
  command:{type:"array",minItems:1,maxItems:2000,items:{type:"string",minLength:1,maxLength:500}},issues:{type:"array",maxItems:100,items:{type:"string",minLength:1,maxLength:500}},
}};
export const projectFeaturesSchema = {type:"array",minItems:1,maxItems:30,uniqueItems:true,items:{type:"string",pattern:id.source}};
export const projectComponentsSchema = {type:"object",maxProperties:6,additionalProperties:{type:"object",additionalProperties:false,required:["repository","ref"],properties:{
  repository:{type:"string",pattern:repo.source},ref:{type:"string",maxLength:200},
  dependsOn:{type:"array",maxItems:5,uniqueItems:true,items:{type:"string",pattern:id.source}},
  authoritativeRemote:{type:"string",maxLength:500},mirrors:{type:"array",maxItems:4,uniqueItems:true,items:{type:"string",maxLength:500}},
  gitlink:{type:"string",maxLength:500},parent:{type:"string",pattern:id.source},mergeRef:{type:"string",maxLength:200}}}};
export const inputVersionsSchema = {type:"object",maxProperties:20,additionalProperties:{type:"string",minLength:1,maxLength:200}};
const pythonSchema={type:"object",additionalProperties:false,required:["version","executable","modules","subprocess","requirements","issues"],properties:{
  version:{type:["string","null"],pattern:"^[0-9]+\\.[0-9]+\\.[0-9]+$"},executable:{type:["string","null"],maxLength:1000},
  modules:{type:"object",maxProperties:40,additionalProperties:{type:"object",additionalProperties:false,required:["available","version"],properties:{available:{type:"boolean"},version:{type:["string","null"],maxLength:200}}}},
  subprocess:{type:["object","null"],additionalProperties:false,required:["version","executable"],properties:{version:{type:"string",pattern:"^[0-9]+\\.[0-9]+\\.[0-9]+$"},executable:{type:"string",maxLength:1000}}},
  requirements:preflightSchema.properties.requirements,issues:preflightSchema.properties.issues,
}};
export const executionSchema = {type:"object",additionalProperties:false,required:["identity","checks"],properties:{
  identity:{type:"string",pattern:digest.source},
  runnerSha256:{type:"string",pattern:digest.source},
  workspace:workspaceSchema,python:pythonSchema,
  checks:{type:"array",maxItems:40,items:{type:"object",additionalProperties:false,required:["check","status","source","command","environment","exitCode","assertions","artifacts"],properties:{
    check:{type:"string",pattern:id.source},status:{enum:["passed","failed","incomplete","not_applicable"]},
    source:{enum:["caller_reported","ci"]},sourceReference:{type:"string",maxLength:500},
    command:{type:"array",minItems:1,maxItems:40,items:{type:"string",maxLength:500}},environment:{type:"string",minLength:1,maxLength:1000},
    exitCode:{type:["integer","null"]},failureType:{enum:["product","environment","not_run"]},preflight:preflightSchema,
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
    keys(manifest.toolchain,["node","python","pythonModules"]);
    requireValue(["node","python"].some(name=>manifest.toolchain[name]!==undefined) && ["node","python"].every(name=>manifest.toolchain[name]===undefined ||
      typeof manifest.toolchain[name]==="string" && manifest.toolchain[name].trim().length>0 && manifest.toolchain[name].length<=200),"Declare Node/Python version constraints.");
    requireValue(manifest.toolchain.pythonModules===undefined || manifest.toolchain.python && strings(manifest.toolchain.pythonModules,40) &&
      new Set(manifest.toolchain.pythonModules).size===manifest.toolchain.pythonModules.length && manifest.toolchain.pythonModules.every(name=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)),"Declare distinct root Python module names with toolchain.python.");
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
    keys(selection,["repository","ref","dependsOn","authoritativeRemote","mirrors","gitlink","parent","mergeRef"]);
    requireValue(id.test(name) && name !== "target" && repo.test(selection.repository) && !selection.repository.includes("..") &&
      typeof selection.ref === "string" && /^[\w./-]{1,200}$/.test(selection.ref) && !selection.ref.includes(".."),"Use a repository and ref for each companion component.");
    requireValue(selection.dependsOn===undefined || strings(selection.dependsOn,5) && new Set(selection.dependsOn).size===selection.dependsOn.length &&
      selection.dependsOn.every(dependency=>dependency!==name && Object.hasOwn(components,dependency)),"Use existing, distinct component dependencies.");
    requireValue((selection.authoritativeRemote===undefined || remoteUrl(selection.authoritativeRemote)) &&
      (selection.mirrors===undefined || strings(selection.mirrors,4) && new Set(selection.mirrors).size===selection.mirrors.length && selection.mirrors.every(remoteUrl)) &&
      (selection.gitlink===undefined || relativePath(selection.gitlink) && selection.authoritativeRemote) &&
      (selection.mergeRef===undefined || /^refs\/heads\/[\w./-]{1,180}$/.test(selection.mergeRef) && !selection.mergeRef.includes("..") && selection.authoritativeRemote),
      "Declare credential-free HTTPS remotes; gitlinks and mergeRef require an authoritativeRemote.");
    requireValue(selection.parent===undefined || selection.parent==="target" || selection.parent!==name && Object.hasOwn(components,selection.parent) &&
      components[selection.parent].dependsOn?.includes(name),"A component parent must depend on that child (or be target).");
  }
  const visited=new Set(),visiting=new Set();
  const visit=name=>{requireValue(!visiting.has(name),"Component dependencies must be acyclic.");if(visited.has(name))return;
    visiting.add(name);for(const dependency of components[name].dependsOn??[])visit(dependency);visiting.delete(name);visited.add(name);};
  for(const name of Object.keys(components))visit(name);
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
  const identity = {manifestSha256,runnerSha256,targets:Object.fromEntries(Object.entries(targets).sort(([a],[b]) => a.localeCompare(b,"en"))),
    features:selection,inputVersions:Object.fromEntries(Object.entries(inputVersions).sort(([a],[b]) => a.localeCompare(b,"en")))};
  return {...identity,identity:fingerprint(identity),features:chosen,
    runner:{sha256:runnerSha256,readWith:{tool:"governance_read_resource",arguments:{path:"verify-project.mjs"}}},
    inputsRequired:manifest.inputs ?? [],...(manifest.toolchain?{toolchain:manifest.toolchain}:{}),
    composition:manifest.components??{},
    checks:manifest.checks.filter(check => chosen.some(feature => feature.checks.includes(check.id))).map(check => ({...check,
      reason:chosen.filter(feature => feature.checks.includes(check.id)).map(feature => feature.id)})),
    selectionReason:features ? "explicit_features" : "all_features_conservative_default",
    instructions:"Read feature documentation and assess new acceptance obligations. Run every listed check on these exact versions and report each check's preflight runtime requirements, resolved test files, command and issues. The shared runner can be read with runner.readWith; caller-owned tools may report the same evidence without claiming that runner. Missing, skipped and neutral checks are incomplete. CI provenance alone does not establish acceptance. The service never executes repository commands."};
}

export function validateExecution(execution) {
  if (execution === undefined) return;
  keys(execution,["identity","checks","runnerSha256","workspace","python"]);
  validateWorkspace(execution.workspace);
  if(execution.python!==undefined) {
    const python=execution.python;keys(python,["version","executable","modules","subprocess","requirements","issues"]);
    const version=value=>typeof value==="string" && /^\d+\.\d+\.\d+$/.test(value);
    requireValue((python.version===null || version(python.version)) && (python.executable===null || typeof python.executable==="string" && python.executable.length>0 && python.executable.length<=1000) &&
      object(python.modules) && Object.keys(python.modules).length<=40 && Array.isArray(python.requirements) && python.requirements.length<=40 && strings(python.issues,100),"Invalid Python preflight.");
    for(const [name,module] of Object.entries(python.modules)) {
      keys(module,["available","version"]);requireValue(/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && typeof module.available==="boolean" &&
        (module.version===null || typeof module.version==="string" && module.version.length<=200),"Invalid Python module observation.");
    }
    for(const requirement of python.requirements) {
      keys(requirement,["source","required"]);requireValue(typeof requirement.source==="string" && requirement.source.trim() && requirement.source.length<=500 &&
        typeof requirement.required==="string" && requirement.required.trim() && requirement.required.length<=200,"Invalid Python runtime requirement.");
    }
    if(python.subprocess!==null) {
      keys(python.subprocess,["version","executable"]);requireValue(version(python.subprocess.version) && typeof python.subprocess.executable==="string" && python.subprocess.executable.length>0 && python.subprocess.executable.length<=1000,"Invalid Python subprocess observation.");
    }
  }
  requireValue(execution.runnerSha256===undefined || digest.test(execution.runnerSha256),"Invalid shared runner version.");
  requireValue(digest.test(execution.identity) && Array.isArray(execution.checks) && execution.checks.length <= 40,"Invalid execution evidence identity.");
  const seen = new Set();
  for (const result of execution.checks) {
    keys(result,["check","status","source","sourceReference","command","environment","exitCode","failureType","assertions","artifacts","preflight"]);
    requireValue(id.test(result.check) && !seen.has(result.check) && ["passed","failed","incomplete","not_applicable"].includes(result.status) &&
      ["caller_reported","ci"].includes(result.source) && strings(result.command,40) && result.command.length > 0 &&
      typeof result.environment === "string" && result.environment.trim().length > 0 && result.environment.length <= 1000 &&
      (result.exitCode === null || Number.isSafeInteger(result.exitCode)) && (result.failureType === undefined || ["product","environment","not_run"].includes(result.failureType)) &&
      (result.sourceReference === undefined || typeof result.sourceReference === "string" && result.sourceReference.length <= 500) &&
      (result.source !== "ci" || /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/[1-9]\d*(?:\/job\/[1-9]\d*)?$/.test(result.sourceReference ?? "")) &&
      strings(result.artifacts,4) && Array.isArray(result.assertions) && result.assertions.length <= 30,"Invalid project execution result.");
    seen.add(result.check);
    if(result.preflight!==undefined) {
      const preflight=result.preflight;
      keys(preflight,["node","requirements","testFiles","command","issues"]);
      requireValue((preflight.node===null || typeof preflight.node==="string" && /^v?\d+\.\d+\.\d+$/.test(preflight.node)) && strings(preflight.command,2000) && preflight.command.length>0 &&
        strings(preflight.issues,100) && Array.isArray(preflight.requirements) && preflight.requirements.length<=40 && Array.isArray(preflight.testFiles) && preflight.testFiles.length<=1000,"Invalid preflight evidence.");
      for(const requirement of preflight.requirements) {
        keys(requirement,["source","required"]);
        requireValue(typeof requirement.source==="string" && requirement.source.trim().length>0 && requirement.source.length<=500 &&
          typeof requirement.required==="string" && requirement.required.trim().length>0 && requirement.required.length<=200,"Invalid preflight runtime requirement.");
      }
      const patterns=new Set();
      for(const entry of preflight.testFiles) {
        keys(entry,["pattern","files"]);
        requireValue(relativePath(entry.pattern) && !patterns.has(entry.pattern) && strings(entry.files,1000) && entry.files.every(relativePath),"Invalid or duplicate preflight test-file evidence.");
        patterns.add(entry.pattern);
      }
    }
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

export function compositionCoverage(plan,workspace) {
  const components=plan?.composition??{},order=[],seen=new Set(),missing=[],observations=[];
  const visit=name=>{if(seen.has(name))return;seen.add(name);for(const dependency of components[name].dependsOn??[])visit(dependency);order.push(name);};
  for(const name of Object.keys(components).sort())visit(name);
  for(const name of order) {
    const component=components[name],revision=plan.targets[name]?.revision,local=workspace?.workspaces[name];
    const remote=url=>local?.remotes.find(item=>item.url===url && item.revision===revision && Date.parse(item.observedAt)<=Date.now()+5000 && Date.now()-Date.parse(item.observedAt)<=300000);
    const authority=remote(component.authoritativeRemote);
    const entry={component:name,revision,dependsOn:component.dependsOn??[],
      authority:component.authoritativeRemote?{url:component.authoritativeRemote,status:authority?.status??"unreported"}:undefined,
      mirrors:(component.mirrors??[]).map(url=>({url,status:remote(url)?.status??"unreported"}))};
    if(component.authoritativeRemote && authority?.status!=="fetchable")missing.push({component:name,reason:"authoritative_revision_not_fetchable"});
    if(component.gitlink) {
      const parent=component.parent??"target";
      entry.gitlink={parent,path:component.gitlink,revision:workspace?.workspaces[parent]?.gitlinks[component.gitlink],url:workspace?.workspaces[parent]?.submodules?.[component.gitlink]};
      if(entry.gitlink.revision!==revision)missing.push({component:name,reason:"parent_gitlink_mismatch"});
      if(entry.gitlink.url!==component.authoritativeRemote)missing.push({component:name,reason:"gitmodules_authority_mismatch"});
    }
    if(component.mergeRef) {
      entry.merge={ref:component.mergeRef,status:authority?.status==="fetchable" && authority.mergeRef===component.mergeRef && authority.merged===true?"satisfied":"pending"};
      if(entry.merge.status!=="satisfied")missing.push({component:name,reason:"child_merge_required"});
    }
    observations.push(entry);
  }
  return {status:missing.length?"incomplete":order.length?"complete":"not_configured",order:[...order,"target"],components:observations,missing,
    source:"caller_reported",independentlyVerified:false};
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
  if(execution?.runnerSha256!==undefined && execution.runnerSha256!==plan.runner.sha256) missing.push({reason:"runner_version_changed",expected:plan.runner.sha256,readWith:plan.runner.readWith});
  if(plan.toolchain?.python || plan.checks.some(check=>["python","python3"].includes(check.command[0]))) {
    const python=execution?.python;
    if(!python)missing.push({reason:"python_preflight_not_reported"});
    else {
      const compatible=python.version && python.executable && python.subprocess?.version===python.version && python.subprocess.executable===python.executable && !python.issues.length &&
        python.requirements.every(requirement=>matchesNode(requirement.required.replaceAll(","," "),python.version)) &&
        (!plan.toolchain?.python || matchesNode(plan.toolchain.python.replaceAll(","," "),python.version) &&
          python.requirements.some(requirement=>requirement.source==="governance.json/toolchain.python" && requirement.required===plan.toolchain.python));
      if(!compatible)missing.push({reason:"python_environment_not_met"});
      for(const name of plan.toolchain?.pythonModules??[])if(!python.modules[name]?.available)missing.push({reason:"python_module_missing",module:name});
    }
  }
  if(execution?.workspace)for(const [name,target] of Object.entries(plan.targets)) {
    const workspace=execution.workspace.workspaces[name];
    if(!workspace || workspace.revision!==target.revision || workspace.dirty)missing.push({component:name,reason:"workspace_revision_or_patch_changed"});
  }
  const composition=compositionCoverage(plan,execution?.workspace);
  missing.push(...composition.missing);
  for (const name of plan.inputsRequired) if (!plan.inputVersions[name]) missing.push({reason:"input_version_missing",input:name});
  for (const expected of plan.checks) {
    const result = execution?.identity === plan.identity ? execution.checks.find(item => item.check === expected.id) : undefined;
    if (!result) { missing.push({check:expected.id,reason:"check_not_reported"}); continue; }
    requireValue(JSON.stringify(result.command) === JSON.stringify(expected.command),"Report the exact command from the project plan.");
    requireValue(result.assertions.every(item => expected.properties.includes(item.property)),"Report only properties assigned to this check.");
    const preflight=result.preflight;
    if(!preflight) missing.push({check:expected.id,reason:"preflight_not_reported",readWith:plan.runner.readWith});
    else {
      if(preflight.issues.length) missing.push({check:expected.id,reason:"preflight_blocked"});
      const nodeRequired=expected.command[0]==="node" || preflight.requirements.length>0 || Boolean(plan.toolchain?.node);
      const nodeCompatible=preflight.node===null?!nodeRequired:preflight.requirements.every(requirement=>matchesNode(requirement.required,preflight.node)) &&
        (!plan.toolchain?.node || matchesNode(plan.toolchain.node,preflight.node));
      const manifestRequirementReported=!plan.toolchain?.node || preflight.requirements.some(requirement=>
        requirement.source==="governance.json/toolchain.node" && requirement.required===plan.toolchain.node);
      if(!nodeCompatible || !manifestRequirementReported) missing.push({check:expected.id,reason:"node_requirement_not_met"});
      const patterns=plannedTestFiles(expected);
      if(preflight.testFiles.some(entry=>!patterns.includes(entry.pattern))) missing.push({check:expected.id,reason:"unplanned_test_files"});
      if(patterns.some(pattern=>!preflight.testFiles.some(entry=>entry.pattern===pattern && entry.files.length>0)))
        missing.push({check:expected.id,reason:"planned_test_files_missing"});
      const resolved=new Map(preflight.testFiles.map(entry=>[entry.pattern,entry.files]));
      const command=expected.command[0]==="node" && expected.command.includes("--test")?
        expected.command.flatMap((value,index)=>index>0 && resolved.has(value)?resolved.get(value):[value]):expected.command;
      if(JSON.stringify(command)!==JSON.stringify(preflight.command)) missing.push({check:expected.id,reason:"preflight_command_changed"});
    }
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
  return {status:failed.length ? "failed" : missing.length ? "incomplete" : "complete",missing,failed,source:"caller_reported",executionVerified:false,composition,
    provenanceVerified:false,independentlyVerified:false};
}
