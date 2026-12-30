import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, mkdir, readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { validateManifest, projectPlan, fingerprint, executionCoverage, compositionCoverage, validateWorkspace } from "../src/project-verification.mjs";
import { governWithChecks as govern } from "./selection-fixture.mjs";
import { verifyProject, plannedTestFiles, collectWorkspace, compareCollections } from "../scripts/verify-project.mjs";

const revision = "1".repeat(40), companion = "2".repeat(40);

test("local collection detects changed locks, same-name test contents and discovery changes without serializing contents",async()=>{
  const root=await mkdtemp(join(tmpdir(),"governance-collection-"));
  const git=args=>execFileSync("git",args,{cwd:root,encoding:"utf8",stdio:["pipe","pipe","pipe"],
    env:{...process.env,GIT_AUTHOR_NAME:"Synthetic test",GIT_AUTHOR_EMAIL:"synthetic@example.invalid",GIT_COMMITTER_NAME:"Synthetic test",GIT_COMMITTER_EMAIL:"synthetic@example.invalid"}}).trim();
  git(["init"]);git(["remote","add","origin","https://github.com/example/api.git"]);
  await writeFile(join(root,"example.test.mjs"),"// baseline test contents\n");
  await writeFile(join(root,"package-lock.json"),"private-fixture-content-1");
  git(["add","."]);git(["commit","-m","synthetic collection baseline"]);
  const check={id:"unit",command:["node","--test","*.test.mjs"]};
  const before=await collectWorkspace(root,{checks:[check]});validateWorkspace(before);
  assert.equal(before.workspaces.target.dirty,false);assert.equal(before.discovery.unit.count,1);
  assert.equal(compareCollections(before,await collectWorkspace(root,{checks:[check]})).status,"reusable");
  assert.ok(!JSON.stringify(before).includes("private-fixture-content"));
  const input={repository:"example/api",task:"explain",capabilities:["subagents"],workspace:before,
    externalContext:{revision:before.workspaces.target.revision,evidence:["local/checkout"],files:[]}};
  const start=await govern(input),saved=await govern({...input,action:"record",checkpoint:start.checkpoint,report:{summary:"Source inspected",steps:steps(start)}});
  assert.equal(saved.reportValidation.status,"complete");
  const reordered=JSON.parse(JSON.stringify(before,(_,value)=>value && typeof value==="object" && !Array.isArray(value)?
    Object.fromEntries(Object.entries(value).reverse()):value));
  const unchanged=await govern({...input,action:"status",checkpoint:saved.checkpoint,workspace:reordered});
  assert.equal(unchanged.evidenceReuse.status,"reusable");
  assert.equal(unchanged.checkpointUnchanged,true);
  await writeFile(join(root,"example.test.mjs"),"// changed test content at the same path\n");
  await writeFile(join(root,"new.test.mjs"),"// newly discovered test\n");
  await writeFile(join(root,"package-lock.json"),"private-fixture-content-2");
  const after=await collectWorkspace(root,{checks:[check]}),comparison=compareCollections(before,after);
  assert.equal(after.discovery.unit.count,2);assert.equal(comparison.status,"stale");
  assert.ok(comparison.stale.includes("workspaces.target.locks"));assert.ok(comparison.stale.includes("discovery.unit"));
  const invalidated=await govern({...input,action:"status",checkpoint:saved.checkpoint,workspace:after});
  assert.equal(invalidated.status,"context_changed");assert.equal(invalidated.checkpoint.steps,undefined);
  assert.equal(invalidated.evidenceReuse.status,"stale");assert.deepEqual(invalidated.previousCheckpoint,saved.checkpoint);
  const cli=await verifyProject(["--collect"],root);assert.equal(cli.collection.source,"caller_reported");
  const rewrite=join(root,"rewrite.gitconfig"),priorConfig=process.env.GIT_CONFIG_GLOBAL;
  await writeFile(rewrite,'[url "https://credential-do-not-display@github.com/mirror/"]\n\tinsteadOf = https://gitea.example/team/\n');
  process.env.GIT_CONFIG_GLOBAL=rewrite;
  try {
    const redirected=await collectWorkspace(root,{components:{web:{directory:root,authoritativeRemote:"https://gitea.example/team/web.git"}},probeRemotes:true});
    assert.equal(redirected.workspaces.web.remotes[0].status,"unavailable");
    assert.equal(redirected.workspaces.web.remotes[0].reason,"remote_url_rewritten");
    assert.ok(!JSON.stringify(redirected).includes("credential-do-not-display"));
  }finally {if(priorConfig===undefined)delete process.env.GIT_CONFIG_GLOBAL;else process.env.GIT_CONFIG_GLOBAL=priorConfig;}
});

test("composition orders dependencies and requires authoritative fetch, correct gitmodules/gitlink and child merge",async()=>{
  const indexed=structuredClone(manifest),sdk="3".repeat(40),authority="https://gitea.example.test/team/web.git",mirror="https://github.com/example/web.git";
  indexed.components={sdk:{repository:"example/sdk",ref:"main"},web:{repository:"example/web",ref:"topic",dependsOn:["sdk"],
    authoritativeRemote:authority,mirrors:[mirror],gitlink:"clients/web",mergeRef:"refs/heads/main"}};
  const plan=projectPlan(indexed,fingerprint(JSON.stringify(indexed)),{target:{repository:"example/api",revision},sdk:{repository:"example/sdk",revision:sdk},web:{repository:"example/web",revision:companion}},undefined,{fixture:"v1"});
  const binding=sha=>({revision:sha,dirty:false,patchSha256:"a".repeat(64),statusSha256:"b".repeat(64),locks:{},toolchainFiles:{},gitlinks:{},submodules:{},remotes:[]});
  const workspace={source:"caller_reported",capturedAt:new Date().toISOString(),workspaces:{target:binding(revision),sdk:binding(sdk),web:binding(companion)},discovery:{},toolchain:{node:process.version}};
  workspace.workspaces.target.gitlinks["clients/web"]=companion;workspace.workspaces.target.submodules["clients/web"]=authority;
  workspace.workspaces.web.remotes=[{url:mirror,revision:companion,status:"fetchable",source:"caller_reported",observedAt:new Date().toISOString()}];
  validateWorkspace(workspace);
  const mirrored=compositionCoverage(plan,workspace);
  assert.deepEqual(mirrored.order,["sdk","web","target"]);
  assert.ok(mirrored.missing.some(item=>item.reason==="authoritative_revision_not_fetchable"));
  const remote={url:authority,revision:companion,status:"fetchable",source:"caller_reported",observedAt:new Date().toISOString(),mergeRef:"refs/heads/main",merged:false};
  workspace.workspaces.web.remotes.push(remote);
  assert.ok(compositionCoverage(plan,workspace).missing.some(item=>item.reason==="child_merge_required"));
  remote.merged=true;
  const proof=execution(plan);proof.workspace=workspace;
  assert.equal(executionCoverage(plan,proof).status,"complete");assert.equal(executionCoverage(plan,proof).independentlyVerified,false);
  workspace.workspaces.target.submodules["clients/web"]=mirror;
  assert.ok(compositionCoverage(plan,workspace).missing.some(item=>item.reason==="gitmodules_authority_mismatch"));
  workspace.workspaces.target.submodules["clients/web"]=authority;workspace.workspaces.target.gitlinks["clients/web"]=sdk;
  assert.ok(compositionCoverage(plan,workspace).missing.some(item=>item.reason==="parent_gitlink_mismatch"));
  workspace.workspaces.target.gitlinks["clients/web"]=companion;remote.observedAt=new Date(Date.now()-360000).toISOString();
  assert.ok(compositionCoverage(plan,workspace).missing.some(item=>item.reason==="authoritative_revision_not_fetchable"));
  remote.observedAt=new Date().toISOString();
  indexed.components.sdk={...indexed.components.sdk,parent:"web",gitlink:"vendor/sdk",authoritativeRemote:"https://github.com/example/sdk.git"};
  workspace.workspaces.web.gitlinks["vendor/sdk"]=sdk;workspace.workspaces.web.submodules["vendor/sdk"]="https://github.com/example/sdk.git";
  workspace.workspaces.sdk.remotes=[{url:"https://github.com/example/sdk.git",revision:sdk,status:"fetchable",source:"caller_reported",observedAt:new Date().toISOString()}];
  const nested=projectPlan(indexed,fingerprint(JSON.stringify(indexed)),plan.targets,undefined,{fixture:"v1"});
  assert.equal(compositionCoverage(nested,workspace).status,"complete");
  assert.equal(compositionCoverage(nested,workspace).components.find(item=>item.component==="sdk").gitlink.parent,"web");
  indexed.components.sdk.dependsOn=["web"];
  assert.throws(()=>validateManifest(indexed),/acyclic/);
  const state=fixture(),configured=structuredClone(manifest);configured.components.web.authoritativeRemote=authority;state.raw=JSON.stringify(configured);
  await assert.rejects(govern({repository:"example/api",components:{web:{repository:"example/web",ref:"topic",authoritativeRemote:mirror}}},{github:state.get}),/only its ref/);
});

test("replan cannot shrink an existing feature verification scope",async()=>{
  const state=fixture(),indexed=structuredClone(manifest);
  indexed.features.push({...indexed.features[0],id:"clubs.other"});state.raw=JSON.stringify(indexed);
  const start=await govern({repository:"example/api",task:"fix"},{github:state.get});
  await assert.rejects(govern({repository:"example/api",action:"replan",task:"refactor",checkpoint:start.checkpoint,
    features:[indexed.features[0].id],replanReason:"Change methods"},{github:state.get}),/cannot reduce/);
});
const manifest = {version:1,components:{web:{repository:"example/web",ref:"main"}},inputs:["fixture"],
  features:[{id:"clubs.publish",description:"Preserve edits on conflicts",documentation:["docs/clubs.md"],checks:["conflicts"]}],
  checks:[{id:"conflicts",kind:"command",command:["node","check.mjs"],properties:["clubs.preserves_input"],requires:[],timeoutSeconds:60}]};
function fixture() {
  const state={companion,raw:JSON.stringify(manifest),revision};
  const blob = content => createHash("sha1").update(`blob ${Buffer.byteLength(content)}\0${content}`).digest("hex");
  state.get = async path => {
    if (path === "repos/example/api" || path === "repos/example/web") return {full_name:path.slice(6),default_branch:"main"};
    if (path.startsWith("repos/example/web/commits/")) return {sha:state.companion};
    if (path.startsWith("repos/example/api/commits/")) return {sha:state.revision};
    if (path.includes("/contents?")) return [{name:"governance.json",path:"governance.json",type:"file",sha:blob(state.raw)}];
    if (path.includes("/contents/governance.json?")) return {type:"file",path:"governance.json",encoding:"base64",size:Buffer.byteLength(state.raw),sha:blob(state.raw),content:Buffer.from(state.raw).toString("base64")};
    throw Error(`Unexpected request: ${path}`);
  };
  return state;
}
function execution(plan) {
  return {identity:plan.identity,runnerSha256:plan.runner.sha256,checks:plan.checks.map(check => ({check:check.id,status:"passed",source:"caller_reported",command:check.command,
    environment:"Node in synthetic environment",exitCode:0,assertions:check.properties.map(property => ({property,status:"passed",evidence:["logs/conflict.log"]})),artifacts:["logs/conflict.log"],
    preflight:{node:process.version,requirements:[],testFiles:plannedTestFiles(check).map(pattern=>({pattern,files:[pattern]})),command:check.command,issues:[]}}))};
}
function steps(result) {
  return result.plan.steps.map(step => ({skill:step.skill,sha256:step.sha256,status:"completed",outputs:Object.keys(step.outputs).map(name => ({name,summary:"Observed execution",evidence:["logs/method.log"]}))}));
}

test("MCP refuses legacy passed reports without runner preflight evidence",async()=>{
  const state=fixture(),start=await govern({repository:"example/api",task:"review",inputVersions:{fixture:"v1"}},{github:state.get});
  const proof=execution(start.plan.verification);
  for(const result of proof.checks) delete result.preflight;
  delete proof.runnerSha256;
  const recorded=await govern({repository:"example/api",action:"record",checkpoint:start.checkpoint,
    report:{summary:"Legacy runner says passed",steps:steps(start),execution:proof}},{github:state.get});
  assert.equal(recorded.status,"report_incomplete");
  assert.ok(recorded.verificationValidation.missing.some(item=>item.reason==="preflight_not_reported"));
  assert.equal(recorded.independentlyVerified,false);
});

test("MCP checks reported runtime and planned files even when command and assertions claim passed",()=>{
  const indexed=structuredClone(manifest);
  indexed.checks[0].command=["node","--test","present.test.mjs","missing.test.mjs"];
  const plan=projectPlan(indexed,fingerprint(JSON.stringify(indexed)),{target:{repository:"example/api",revision}},undefined,{fixture:"v1"});
  const valid=execution(plan);
  assert.equal(executionCoverage(plan,valid).status,"complete");
  for(const mutate of [
    proof=>proof.checks[0].preflight.requirements=[{source:"target/.node-version",required:`${Number(process.versions.node.split(".")[0])+1}.0.0`}],
    proof=>proof.checks[0].preflight.testFiles=proof.checks[0].preflight.testFiles.slice(0,1),
    proof=>proof.checks[0].preflight.testFiles[1].files=[],
    proof=>proof.checks[0].preflight.command=["node","--test","present.test.mjs"],
    proof=>proof.checks[0].preflight.issues=["Unavailable test environment"],
    proof=>proof.checks[0].preflight.node=null,
    proof=>proof.runnerSha256="a".repeat(64),
  ]) {
    const proof=structuredClone(valid); mutate(proof);
    assert.equal(executionCoverage(plan,proof).status,"incomplete");
  }
  const custom=structuredClone(valid); delete custom.runnerSha256;
  assert.equal(executionCoverage(plan,custom).status,"complete","caller-owned execution is allowed with complete preflight evidence");
  assert.equal(executionCoverage(plan,custom).independentlyVerified,false);
  const nativeManifest=structuredClone(manifest);nativeManifest.checks[0].command=["cargo","test"];
  const nativePlan=projectPlan(nativeManifest,fingerprint(JSON.stringify(nativeManifest)),{target:{repository:"example/api",revision}},undefined,{fixture:"v1"});
  const nativeProof=execution(nativePlan);delete nativeProof.runnerSha256;nativeProof.checks[0].preflight.node=null;
  assert.equal(executionCoverage(nativePlan,nativeProof).status,"complete","caller-owned native tools do not acquire a Node dependency");
  const obsolete=structuredClone(valid);obsolete.runnerSha256="a".repeat(64);
  assert.equal(executionCoverage(plan,obsolete).missing.find(item=>item.reason==="runner_version_changed").readWith.arguments.path,"verify-project.mjs");
});

test("feedback: exit zero alone cannot discharge a declared consumer coverage obligation",()=> {
  const bound=structuredClone(manifest);
  bound.checks[0].coverage=[{property:"clubs.preserves_input",targets:["src/clubs.mjs#save"],tests:["tests/clubs.test.mjs"]}];
  const plan=projectPlan(bound,fingerprint(JSON.stringify(bound)),{target:{repository:"example/api",revision}},undefined,{fixture:"v1"});
  const proof=execution(plan);
  assert.equal(executionCoverage(plan,proof).status,"incomplete");
  proof.checks[0].assertions[0].coverage={method:"import_trace",evidence:["audit/import-trace.md"]};
  assert.equal(executionCoverage(plan,proof).status,"complete");
});

test("feedback: external project indexes bind companion revisions and retain the project execution/report loop",async()=> {
  const context={revision,baseRevision:"3".repeat(40),evidence:["audit/cli-snapshot.json"],
    files:[{path:"governance.json",content:JSON.stringify(manifest)}],components:{web:companion}};
  const input={repository:"example/api",pullRequest:221,task:"review",externalContext:context,inputVersions:{fixture:"v1"}};
  const options={github:async()=>{throw Error("No GitHub access in external mode");}};
  const audit=await govern({...input,task:"no_prose_audit",capabilities:[]},options);
  assert.equal(audit.verificationValidation.status,"not_required");
  assert.deepEqual(audit.execution.required,["repository_read"]);
  const enforce=await govern({...input,action:"replan",checkpoint:audit.checkpoint,task:"no_prose",replanReason:"Implement checks",capabilities:[]},options);
  assert.equal(enforce.plan.verification.required,true);
  assert.deepEqual(enforce.execution.missing,["command_execution"]);
  const start=await govern({...input,action:"start"},options);
  assert.equal(start.plan.verification.targets.web.revision,companion);
  const saved=await govern({...input,action:"record",checkpoint:start.checkpoint,
    report:{summary:"Caller execution",steps:steps(start),execution:execution(start.plan.verification)}},options);
  assert.equal(saved.verificationValidation.status,"complete");
  assert.equal(saved.status,"caller_reported");
  assert.equal(saved.context.repositoryVerified,false);
  assert.equal(saved.independentlyVerified,false);
  const changed=await govern({...input,action:"resume",checkpoint:saved.checkpoint,externalContext:{...context,components:{web:"4".repeat(40)}}},options);
  assert.equal(changed.status,"context_changed");
  assert.equal(changed.checkpoint.execution,undefined);
  await assert.rejects(govern({...input,externalContext:{...context,components:{}}},options),/fixed revision/);
  const maintenance=await govern({...input,task:"maintain"},options);
  assert.equal(maintenance.routing.primarySkill,"pstack/maintain-verification-skill");
  assert.equal(maintenance.verification.basis,"caller_supplied_project_index");
});

test("feedback: runner blocks version mismatches and missing planned test files before executing anything",async()=> {
  const root=await mkdtemp(join(tmpdir(),"governance-preflight-"));
  const git=args=>execFileSync("git",args,{cwd:root,stdio:["pipe","pipe","pipe"],env:{...process.env,GIT_AUTHOR_NAME:"Synthetic test",GIT_AUTHOR_EMAIL:"synthetic@example.invalid",GIT_COMMITTER_NAME:"Synthetic test",GIT_COMMITTER_EMAIL:"synthetic@example.invalid"}});
  git(["init"]);git(["remote","add","origin","https://github.com/example/api.git"]);
  const local={...manifest,components:{},inputs:[],checks:[{...manifest.checks[0],command:["node","--test","present.test.mjs","missing.test.mjs"]}]};
  await writeFile(join(root,"governance.json"),JSON.stringify(local));
  await writeFile(join(root,".gitignore"),".verification/\n");
  await writeFile(join(root,"present.test.mjs"),"import {writeFileSync} from 'node:fs'; writeFileSync('ran.txt','executed');\n");
  git(["add","."]);git(["commit","-m","synthetic preflight"]);
  const missing=await verifyProject([],root);
  assert.equal(missing.status,"incomplete");
  assert.equal(missing.report.execution.checks[0].exitCode,null);
  await assert.rejects(readFile(join(root,"ran.txt")),{code:"ENOENT"});
  assert.match(await readFile(join(root,".verification/feature/conflicts.log"),"utf8"),/missing.test.mjs/);
  local.checks[0].command=["node","present.test.mjs"];
  await writeFile(join(root,"governance.json"),JSON.stringify(local));
  await writeFile(join(root,".nvmrc"),"22.23.5\n");
  git(["add","."]);git(["commit","-m","synthetic toolchain"]);
  const mismatch=await verifyProject([],root);
  assert.equal(mismatch.status,"incomplete");
  assert.equal(mismatch.report.execution.checks[0].exitCode,null);
  await assert.rejects(readFile(join(root,"ran.txt")),{code:"ENOENT"});
  assert.match(await readFile(join(root,".verification/feature/conflicts.log"),"utf8"),/22.23.5/);
});

test("feedback: preflight accepts the declared runtime, freezes matching test files and blocks conflicting requirements",async()=> {
  const root=await mkdtemp(join(tmpdir(),"governance-runtime-"));
  const git=args=>execFileSync("git",args,{cwd:root,stdio:["pipe","pipe","pipe"],env:{...process.env,GIT_AUTHOR_NAME:"Synthetic test",GIT_AUTHOR_EMAIL:"synthetic@example.invalid",GIT_COMMITTER_NAME:"Synthetic test",GIT_COMMITTER_EMAIL:"synthetic@example.invalid"}});
  git(["init"]);git(["remote","add","origin","https://github.com/example/api.git"]);
  const major=Number(process.versions.node.split(".")[0]);
  const local={...manifest,components:{},inputs:[],toolchain:{node:`^${process.versions.node}`},
    checks:[{...manifest.checks[0],command:["node","--test","tests/*.test.mjs"],category:"synthetic"}]};
  await mkdir(join(root,"tests"));
  for(const name of ["a","b"]) await writeFile(join(root,`tests/${name}.test.mjs`),"import test from 'node:test'; import assert from 'node:assert/strict'; test('actual behavior',()=>assert.equal(1+1,2));\n");
  await writeFile(join(root,"governance.json"),JSON.stringify(local));
  await writeFile(join(root,".gitignore"),".verification/\n");
  await writeFile(join(root,".nvmrc"),process.versions.node);
  await writeFile(join(root,".node-version"),process.versions.node);
  await writeFile(join(root,"package.json"),JSON.stringify({engines:{node:`>=${major}.0.0 <${major+1}.0.0`}}));
  git(["add","."]);git(["commit","-m","synthetic matching runtime"]);
  const matched=await verifyProject([],root);
  assert.equal(matched.status,"passed");
  assert.deepEqual(matched.plan.preflight.checks[0].command,["node","--test","tests/a.test.mjs","tests/b.test.mjs"]);
  assert.equal(matched.plan.preflight.requirements.length,4);
  assert.equal(matched.report.coverage[0].category,"synthetic");
  await writeFile(join(root,".node-version"),`${major+1}.0.0`);
  git(["add","."]);git(["commit","-m","synthetic conflicting runtime"]);
  const conflict=await verifyProject([],root);
  assert.equal(conflict.report.execution.checks[0].exitCode,null);
  assert.ok(conflict.plan.issues.some(issue=>issue.includes(".node-version")));
  await writeFile(join(root,".node-version"),process.versions.node);
  await writeFile(join(root,".nvmrc"),"lts/*");
  git(["add","."]);git(["commit","-m","synthetic unsupported alias"]);
  assert.equal((await verifyProject([],root)).status,"incomplete");
  await writeFile(join(root,".nvmrc"),process.versions.node);
  await mkdir(join(root,"src"));
  await writeFile(join(root,"src/clubs.mjs"),"export const save = () => 7;\n");
  local.checks[0].coverage=[{property:"clubs.preserves_input",targets:["src/clubs.mjs#save"],tests:["tests/a.test.mjs"]}];
  await writeFile(join(root,"governance.json"),JSON.stringify(local));
  git(["add","."]);git(["commit","-m","synthetic unrelated consumer test"]);
  const unproven=await verifyProject([],root);
  assert.equal(unproven.report.execution.checks[0].exitCode,0,"unrelated tests really passed");
  assert.equal(unproven.status,"incomplete","successful unrelated tests cannot establish declared consumer coverage");
  assert.equal(unproven.report.execution.checks[0].assertions[0].status,"incomplete");
  assert.equal(unproven.report.execution.checks[0].failureType,"not_run");
});

test("repository project plans bind features, all companions, exact rules and non-secret inputs",async()=>{
  const state=fixture(), start=await govern({repository:"example/api",task:"review",action:"start",inputVersions:{fixture:"v1"}},{github:state.get});
  assert.equal(start.plan.verification.targets.web.revision,companion);
  assert.equal(start.plan.verification.selectionReason,"all_features_conservative_default");
  const report={summary:"Observed checks",steps:steps(start),execution:execution(start.plan.verification)};
  const saved=await govern({repository:"example/api",action:"record",checkpoint:start.checkpoint,report},{github:state.get});
  assert.equal(saved.status,"caller_reported");
  assert.equal(saved.verificationValidation.status,"complete");
  assert.equal(saved.independentlyVerified,false);
  assert.equal(saved.next,null);
  const resumed=await govern({repository:"example/api",action:"resume",checkpoint:saved.checkpoint},{github:state.get});
  assert.equal(resumed.verificationValidation.status,"complete");
  for(const mutate of [() => state.companion="3".repeat(40), () => state.raw=JSON.stringify({...manifest,inputs:["fixture","migration"]}), () => state.revision="4".repeat(40)]) {
    mutate();
    const stale=await govern({repository:"example/api",action:"record",checkpoint:saved.checkpoint,report},{github:state.get});
    assert.equal(stale.status,"context_changed");
    assert.equal(stale.checkpoint.execution,undefined);
    assert.equal(stale.previousCoverage,"unverified");
  }
});

test("complete method reports cannot hide missing feature obligations or input versions",async()=>{
  const state=fixture(), start=await govern({repository:"example/api",task:"review"},{github:state.get});
  const result=await govern({repository:"example/api",action:"record",checkpoint:start.checkpoint,
    report:{summary:"CI green",steps:steps(start)}},{github:state.get});
  assert.equal(result.status,"report_incomplete");
  assert.equal(result.next.action,"execute_project_verification");
  assert.ok(result.verificationValidation.missing.some(item=>item.input==="fixture"));
  assert.ok(result.verificationValidation.missing.some(item=>item.check==="conflicts"));
});

test("skipped, neutral-equivalent, failed, environmental and wrong-version evidence stays distinct",()=>{
  const plan=projectPlan(manifest,fingerprint(JSON.stringify(manifest)),{target:{repository:"example/api",revision},web:{repository:"example/web",revision:companion}},undefined,{fixture:"v1"});
  assert.equal(executionCoverage(plan,execution(plan)).status,"complete");
  for (const mutation of [
    report=>report.identity="a".repeat(64),report=>report.checks=[],report=>report.checks[0].status="not_applicable",
    report=>report.checks[0].status="incomplete",report=>report.checks[0].exitCode=null,
    report=>report.checks[0].assertions=[],report=>report.checks[0].artifacts=[],
  ]) {
    const report=execution(plan); mutation(report);
    assert.equal(executionCoverage(plan,report).status,"incomplete");
  }
  const failed=execution(plan); failed.checks[0].exitCode=1;
  assert.equal(executionCoverage(plan,failed).status,"failed");
  failed.checks[0].failureType="environment";
  assert.equal(executionCoverage(plan,failed).status,"incomplete");
  const ci=execution(plan); ci.checks[0].source="ci";ci.checks[0].sourceReference="https://github.com/example/api/actions/runs/42/job/8";
  assert.equal(executionCoverage(plan,ci).executionVerified,false);
  assert.equal(executionCoverage(plan,ci).provenanceVerified,false);
  const wrongCommand=execution(plan); wrongCommand.checks[0].command=["node","--version"];
  assert.throws(()=>executionCoverage(plan,wrongCommand),/exact command/);
  const unknown=execution(plan); unknown.checks[0].assertions[0].property="unrelated.property";
  assert.throws(()=>executionCoverage(plan,unknown),/assigned/);
});

test("project configuration cannot drop companions or substitute an unrelated repository",async()=>{
  const state=fixture();
  for (const components of [{},{web:{repository:"attacker/web",ref:"main"}},{extra:{repository:"example/web",ref:"main"}}]) {
    await assert.rejects(govern({repository:"example/api",components},{github:state.get}),/companion/);
  }
  await assert.rejects(govern({repository:"example/api",features:["unregistered"]},{github:state.get}),/Unknown feature/);
  assert.throws(()=>validateManifest({...manifest,checks:[{...manifest.checks[0],properties:[]}]}),/Invalid project check/);
});

test("read-only explanations do not acquire mandatory execution obligations",async()=>{
  const state=fixture(), start=await govern({repository:"example/api",task:"explain"},{github:state.get});
  assert.equal(start.plan.verification.required,false);
  const saved=await govern({repository:"example/api",action:"record",checkpoint:start.checkpoint,
    report:{summary:"Source-grounded explanation",steps:steps(start)}},{github:state.get});
  assert.equal(saved.status,"caller_reported");
  assert.equal(saved.verificationValidation.status,"not_required");
  assert.equal(saved.next,null);
});

test("product failures remain visible on record and resume",async()=>{
  const state=fixture(), start=await govern({repository:"example/api",task:"review",inputVersions:{fixture:"v1"}},{github:state.get});
  const proof=execution(start.plan.verification); proof.checks[0].status="failed"; proof.checks[0].exitCode=1;proof.checks[0].failureType="product";
  const saved=await govern({repository:"example/api",action:"record",checkpoint:start.checkpoint,
    report:{summary:"Observed product failure",steps:steps(start),execution:proof}},{github:state.get});
  assert.equal(saved.status,"verification_failed");
  assert.equal((await govern({repository:"example/api",action:"status",checkpoint:saved.checkpoint},{github:state.get})).status,"verification_failed");
});

test("Python preflight pins the interpreter and child, discovers dependencies and blocks checks before missing imports",async()=>{
  const root=await mkdtemp(join(tmpdir(),"governance-python-"));
  const git=args=>execFileSync("git",args,{cwd:root,encoding:"utf8",stdio:["pipe","pipe","pipe"],env:{...process.env,GIT_AUTHOR_NAME:"Synthetic test",GIT_AUTHOR_EMAIL:"synthetic@example.invalid",GIT_COMMITTER_NAME:"Synthetic test",GIT_COMMITTER_EMAIL:"synthetic@example.invalid"}}).trim();
  git(["init"]);git(["remote","add","origin","https://github.com/example/api.git"]);
  const local=structuredClone(manifest);local.components={};local.inputs=[];local.toolchain={python:">=3.11",pythonModules:["json"]};
  local.checks[0].command=["python3","check.py"];local.checks[0].testFiles=["check.py"];
  await writeFile(join(root,"governance.json"),JSON.stringify(local));await writeFile(join(root,".gitignore"),".verification/\n");
  await writeFile(join(root,"pyproject.toml"),'[project]\nrequires-python = ">=3.11"\n');
  await writeFile(join(root,"check.py"),'import os,sys,subprocess\nassert os.path.samefile(sys.executable,os.environ["PYTHON"])\nchild=subprocess.check_output([os.environ["PYTHON"],"-c","import sys; print(sys.executable)"],text=True).strip()\nassert os.path.samefile(child,sys.executable)\nprint("python-property-observed")\n');
  git(["add","."]);git(["commit","-m","synthetic Python environment"]);
  const result=await verifyProject([],root);
  assert.equal(result.status,"passed");assert.equal(result.report.execution.python.modules.json.available,true);
  assert.equal(result.report.execution.python.executable,result.report.execution.python.subprocess.executable);
  const plan=projectPlan(local,fingerprint(JSON.stringify(local)),{target:{repository:"example/api",revision:git(["rev-parse","HEAD"])}});
  assert.equal(executionCoverage(plan,result.report.execution).status,"complete");
  const mismatched=structuredClone(result.report.execution);mismatched.python.subprocess.executable="different-python";
  assert.ok(executionCoverage(plan,mismatched).missing.some(item=>item.reason==="python_environment_not_met"));
  const omitted=structuredClone(result.report.execution);delete omitted.python;
  assert.ok(executionCoverage(plan,omitted).missing.some(item=>item.reason==="python_preflight_not_reported"));
  local.toolchain.pythonModules.push("governance_missing_fixture_module");await writeFile(join(root,"governance.json"),JSON.stringify(local));
  git(["add","."]);git(["commit","-m","synthetic missing dependency"]);
  const blocked=await verifyProject([],root);assert.equal(blocked.status,"incomplete");assert.equal(blocked.report.execution.checks[0].exitCode,null);
  const log=await readFile(blocked.report.execution.checks[0].artifacts[0],"utf8");
  assert.match(log,/Python module unavailable/);assert.ok(!log.includes("python-property-observed"));
});

test("caller runner executes real commands, records failures, rejects dirty coverage and never treats skips as a pass",async()=>{
  const root=await mkdtemp(join(tmpdir(),"governance-runner-"));
  const git=args=>execFileSync("git",args,{cwd:root,stdio:["pipe","pipe","pipe"],env:{...process.env,GIT_AUTHOR_NAME:"Synthetic test",GIT_AUTHOR_EMAIL:"synthetic@example.invalid",GIT_COMMITTER_NAME:"Synthetic test",GIT_COMMITTER_EMAIL:"synthetic@example.invalid"}});
  git(["init"]);git(["remote","add","origin","https://github.com/example/api.git"]);
  const local={...manifest,components:{},inputs:[]};
  await writeFile(join(root,"governance.json"),JSON.stringify(local));
  await writeFile(join(root,".gitignore"),".verification/\n");
  await writeFile(join(root,"check.mjs"),"console.log('Observed property assertion');\n");
  git(["add","."]);git(["commit","-m","synthetic fixture"]);
  const result=await verifyProject([],root);
  assert.equal(result.status,"passed");
  const plan=projectPlan(local,fingerprint(JSON.stringify(local)),{target:{repository:"example/api",revision:git(["rev-parse","HEAD"]).toString().trim()}});
  assert.equal(result.report.execution.identity,plan.identity);
  assert.equal(executionCoverage(plan,result.report.execution).status,"complete");
  local.checks[0].platforms=[process.platform === "win32" ? "linux" : "win32"];
  await writeFile(join(root,"governance.json"),JSON.stringify(local));
  git(["add","."]);git(["commit","-m","synthetic platform requirement"]);
  const unsupported=await verifyProject([],root);
  assert.equal(unsupported.status,"incomplete");
  assert.equal(unsupported.report.execution.checks[0].failureType,"environment");
  delete local.checks[0].platforms;
  await writeFile(join(root,"governance.json"),JSON.stringify(local));
  await writeFile(join(root,"check.mjs"),"console.log('# tests 1\\n# skipped 1');\n");
  git(["add","."]);git(["commit","-m","synthetic skipped fixture"]);
  assert.equal((await verifyProject([],root)).status,"incomplete");
  await writeFile(join(root,"check.mjs"),"process.exit(3);\n");
  git(["add","."]);git(["commit","-m","synthetic failed fixture"]);
  assert.equal((await verifyProject([],root)).status,"failed");
  await writeFile(join(root,"new-source.txt"),"dirty");
  const dirty=await verifyProject([],root);
  assert.equal(dirty.status,"incomplete");
  assert.ok(dirty.plan.issues.length);
  assert.ok(JSON.parse(await readFile(join(root,".verification/feature/execution.json"),"utf8")));
});

async function runnerRepository(local, files = {}, repository = "example/api") {
  const root=await mkdtemp(join(tmpdir(),"governance-self-"));
  const git=args=>execFileSync("git",["-c","core.autocrlf=false",...args],{cwd:root,stdio:["pipe","pipe","pipe"],
    env:{...process.env,GIT_AUTHOR_NAME:"Synthetic test",GIT_AUTHOR_EMAIL:"synthetic@example.invalid",GIT_COMMITTER_NAME:"Synthetic test",GIT_COMMITTER_EMAIL:"synthetic@example.invalid"}});
  git(["init"]);git(["remote","add","origin",`https://github.com/${repository}.git`]);
  for(const [path,content] of Object.entries({".gitignore":".verification/\n",".gitattributes":"* -text\n",
    "governance.json":JSON.stringify(local),"check.mjs":"import assert from 'node:assert/strict'; assert.equal(2 + 2, 4);\n",...files}))
    await writeFile(join(root,path),content);
  git(["add","."]);git(["commit","-m","synthetic self-governance fixture"]);
  return {root,git};
}

function standaloneNodeTests(t) {
  const inherited=process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  t.after(()=>{if(inherited!==undefined) process.env.NODE_TEST_CONTEXT=inherited;});
}

test("self-governance: project indexes reject an empty execution command",()=>{
  assert.throws(()=>validateManifest({...manifest,checks:[{...manifest.checks[0],command:[]}]}),TypeError);
});

for(const mode of ["CRLF checkout from an LF blob","committed CRLF blob with trailing newlines"]) {
  test(`self-governance: runner round-trips a clean ${mode}`,async()=>{
    const local={...manifest,components:{},inputs:[]};
    const lf=JSON.stringify(local,null,2)+"\n\n";
    const checkout=mode.startsWith("CRLF checkout");
    const {root,git}=await runnerRepository(local,{"governance.json":checkout?lf:lf.replaceAll("\n","\r\n"),
      ".gitattributes":checkout?"* -text\ngovernance.json text eol=crlf\n":"* -text\n"});
    if(checkout) {
      await unlink(join(root,"governance.json"));git(["checkout-index","--force","--","governance.json"]);
      git(["add","--","governance.json"]);
      assert.equal(git(["diff","--cached","--numstat"]).toString(),"");
    }
    const committed=git(["show","HEAD:governance.json"]).toString("utf8");
    assert.equal(committed,checkout?lf:lf.replaceAll("\n","\r\n"));
    assert.match(await readFile(join(root,"governance.json"),"utf8"),/\r\n/);
    assert.equal(git(["status","--porcelain"]).toString().trim(),"");
    const result=await verifyProject([],root);
    assert.equal(result.status,"passed");
    assert.equal(result.plan.manifestSha256,fingerprint(committed));
    const plan=projectPlan(local,fingerprint(committed),{target:{repository:"example/api",revision:git(["rev-parse","HEAD"]).toString().trim()}});
    assert.equal(result.report.execution.identity,plan.identity);
    assert.equal(executionCoverage(plan,result.report.execution).status,"complete");
  });
}

test("self-governance: a new uncommitted project index can execute without claiming fixed coverage",async()=>{
  const local={...manifest,components:{},inputs:[]};
  const {root,git}=await runnerRepository(local);
  git(["rm","--cached","governance.json"]);git(["commit","-m","synthetic checkout before adding an index"]);
  const result=await verifyProject([],root);
  assert.equal(result.report.execution.checks[0].exitCode,0);
  assert.equal(result.status,"incomplete");
  assert.ok(result.plan.issues.some(issue=>issue.includes("Uncommitted target workspace")));
});

for(const option of ["--test-name-pattern","--test-skip-pattern"]) for(const equals of [false,true]) {
  test(`self-governance: Node ${option} ${equals?"equal":"split"} values are not planned files`,async t=>{
    standaloneNodeTests(t);
    const command=["node","--test",...(equals?[`${option}=user.js`]:[option,"user.js"]),"unit.test.mjs"];
    const local={...manifest,components:{},inputs:[],checks:[{...manifest.checks[0],command}]};
    const name=option==="--test-name-pattern"?"validates user.js":"keeps the observable behavior";
    const {root,git}=await runnerRepository(local,{"unit.test.mjs":`import test from 'node:test'; import assert from 'node:assert/strict'; test('${name}',()=>assert.equal(2 + 2, 4));\n`});
    assert.match(execFileSync(process.execPath,command.slice(1),{cwd:root,encoding:"utf8"}),/(?:#|ℹ)\s*pass\s+1/);
    const result=await verifyProject([],root);
    assert.deepEqual(result.plan.preflight.checks[0].testFiles,[{pattern:"unit.test.mjs",files:["unit.test.mjs"]}]);
    assert.deepEqual(result.plan.preflight.checks[0].command,command);
    assert.equal(result.status,"passed");
    const plan=projectPlan(local,fingerprint(git(["show","HEAD:governance.json"]).toString("utf8")),
      {target:{repository:"example/api",revision:git(["rev-parse","HEAD"]).toString().trim()}});
    assert.equal(executionCoverage(plan,result.report.execution).status,"complete");
  });
}

test("self-governance: runner expands test globs without rewriting an equal name pattern",async t=>{
  standaloneNodeTests(t);
  const command=["node","--test","--test-name-pattern","smoke.*.mjs","smoke.*.mjs"];
  const local={...manifest,components:{},inputs:[],checks:[{...manifest.checks[0],command}]};
  const files=Object.fromEntries(["a","b"].map(name=>[`smoke.${name}.mjs`,
    `import test from 'node:test'; import assert from 'node:assert/strict'; test('smoke.${name}.mjs',()=>assert.equal(2 + 2, 4));\n`]));
  const {root,git}=await runnerRepository(local,files);
  const result=await verifyProject([],root);
  assert.deepEqual(result.plan.preflight.checks[0].command,
    ["node","--test","--test-name-pattern","smoke.*.mjs","smoke.a.mjs","smoke.b.mjs"]);
  assert.deepEqual(result.plan.preflight.checks[0].testFiles,[{pattern:"smoke.*.mjs",files:["smoke.a.mjs","smoke.b.mjs"]}]);
  assert.equal(result.status,"passed");
  const plan=projectPlan(local,fingerprint(git(["show","HEAD:governance.json"]).toString("utf8")),
    {target:{repository:"example/api",revision:git(["rev-parse","HEAD"]).toString().trim()}});
  assert.equal(executionCoverage(plan,result.report.execution).status,"complete");
});

test("self-governance: service validates expanded file positions while preserving equal option values",()=>{
  const command=["node","--test","--test-name-pattern","smoke.*.mjs","smoke.*.mjs"];
  const local={...manifest,components:{},inputs:[],checks:[{...manifest.checks[0],command}]};
  const plan=projectPlan(local,fingerprint(JSON.stringify(local)),{target:{repository:"example/api",revision}});
  const proof=execution(plan);
  proof.checks[0].preflight.testFiles=[{pattern:"smoke.*.mjs",files:["smoke.a.mjs","smoke.b.mjs"]}];
  proof.checks[0].preflight.command=["node","--test","--test-name-pattern","smoke.*.mjs","smoke.a.mjs","smoke.b.mjs"];
  assert.equal(executionCoverage(plan,proof).status,"complete");
});

test("self-governance: declared test and consumer files do not make option values expandable",async()=>{
  const command=["node","--test","--test-name-pattern","smoke.*.mjs","unit.test.mjs"];
  const check={...manifest.checks[0],command,testFiles:["smoke.*.mjs"],
    coverage:[{property:"clubs.preserves_input",targets:["unit.test.mjs"],tests:["smoke.*.mjs"]}]};
  const local={...manifest,components:{},inputs:[],checks:[check]};
  const {root}=await runnerRepository(local,{"unit.test.mjs":"import test from 'node:test'; test('smoke.a.mjs',()=>{});\n",
    "smoke.a.mjs":"export const fixture = 1;\n","smoke.b.mjs":"export const fixture = 2;\n"});
  const {plan}=await verifyProject(["--plan"],root);
  assert.deepEqual(plan.preflight.checks[0].command,command);
  assert.deepEqual(plan.preflight.checks[0].testFiles,
    [{pattern:"smoke.*.mjs",files:["smoke.a.mjs","smoke.b.mjs"]},{pattern:"unit.test.mjs",files:["unit.test.mjs"]}]);
});

test("self-governance: a fork checkout can bind the upstream repository and exact PR base",async()=>{
  const local={...manifest,components:{},inputs:[]};
  const {root,git}=await runnerRepository(local,{},"example/fork");
  const baseRevision=git(["rev-parse","HEAD"]).toString().trim();
  await writeFile(join(root,"fork-change.mjs"),"export const changed = 1;\n");
  git(["add","."]);git(["commit","-m","synthetic fork head"]);
  assert.equal((await verifyProject(["--plan"],root)).plan.targets.target.repository,"example/fork");
  const result=await verifyProject(["--repository","example/upstream","--base",baseRevision],root);
  assert.equal(result.plan.sourceRepository,"example/fork");
  assert.equal(result.plan.targets.target.repository,"example/upstream");
  assert.equal(result.status,"passed");
  const plan=projectPlan(local,fingerprint(git(["show","HEAD:governance.json"]).toString("utf8")),
    {target:{repository:"example/upstream",revision:git(["rev-parse","HEAD"]).toString().trim(),baseRevision}});
  assert.equal(result.report.execution.identity,plan.identity);
  assert.equal(executionCoverage(plan,result.report.execution).status,"complete");
});

test("self-governance: repository overrides reject missing, invalid and duplicate identities",async()=>{
  const local={...manifest,components:{},inputs:[]};
  const {root}=await runnerRepository(local,{"check.mjs":"import {writeFileSync} from 'node:fs'; writeFileSync('executed.txt','unexpected execution');\n"});
  for(const args of [["--repository"],["--repository","https://github.com/example/upstream"],
    ["--repository","--plan"],["--repository","example/upstream","--repository","example/other"]])
    await assert.rejects(verifyProject(args,root),/--repository owner\/repo|duplicate.*repository/i);
  await assert.rejects(readFile(join(root,"executed.txt")),{code:"ENOENT"});
});
