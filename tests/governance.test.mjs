import test from "node:test";
import assert from "node:assert/strict";
import { assertPstackRevision } from "../pilot/assert-pstack-revision.mjs";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { governWithChecks as govern, testChoice, observedChecks } from "./selection-fixture.mjs";
import { readContext,getSkill,normalizeTarget,githubClient,governanceInputSchema,contextInputSchema } from "../src/coordinator.mjs";
import { listSkills, readResource, readMcpResource, listResources, libraryVersion, librarySummary, skillCatalog, listSkillInputSchema } from "../src/skills.mjs";
import { verifyProject, makeRecoveryPackage, applyCheckpointDelta } from "../scripts/verify-project.mjs";

test("self-review: continuation uses the requested fixed ref and discards stale branch revisions",async()=>{
  const repository="example/private",first="a".repeat(40),second="b".repeat(40);
  const start=await govern({repository,ref:first,task:"explain",externalContext:{revision:first,evidence:["audit/first.json"],files:[]}});
  const github=githubClient(null,async()=>new Response(null,{status:404}));
  for(const ref of [second,"feature/new"])await assert.rejects(govern({repository,ref,action:"resume",checkpoint:start.checkpoint},{github}),error=>{
    const next=error.diagnostics.continuation;
    assert.equal(next.arguments.ref,ref);
    if(ref===second)assert.equal(next.arguments.externalContext.revision,second);
    else {
      assert.equal(next.revisionSource,"not_resolved");
      assert.ok(next.requiredMaterials.includes("externalContext.revision"));
    }
    return true;
  });
});

test("self-review: private commit 404 retains access ambiguity after metadata succeeds",async()=>{
  const repository="example/metadata-only";
  const github=githubClient("synthetic-credential",async url=>String(url).endsWith(repository)?
    Response.json({full_name:repository,default_branch:"main"}):new Response(null,{status:404}));
  await assert.rejects(govern({repository,ref:"main"},{github}),error=>{
    assert.equal(error.diagnostics.authentication,"provided");
    assert.ok(error.diagnostics.possibleCauses.includes("credential_repository_access"));
    assert.equal(error.diagnostics.repositoryMetadataReadable,true);
    assert.equal(error.diagnostics.repositoryReadable,undefined);
    return true;
  });
});

const reorder=value=>Array.isArray(value)?value.map(reorder):value && typeof value==="object"?
  Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reorder(item)])):value;

test("self-review: delta survives independent JSON key ordering of checkpoint and report",async()=>{
  const repository="example/reordered",revision="c".repeat(40),input={repository,task:"explain",capabilities:["subagents"],externalContext:{revision,evidence:["audit/source.json"],files:[]}};
  const start=await govern(input),report={checkResults:observedChecks(start.checkpoint),summary:"Observed fixed source",steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Observed "+name,evidence:["audit/source.md"]}))}))};
  const normal=await govern({...input,action:"record",checkpoint:start.checkpoint,report});
  for(const [checkpoint,submitted] of [[reorder(start.checkpoint),report],[start.checkpoint,reorder(report)],[reorder(start.checkpoint),reorder(report)]]) {
    const receipt=await govern({...input,action:"record",checkpoint,report:submitted,checkpointMode:"delta"});
    assert.deepEqual(applyCheckpointDelta(start.checkpoint,receipt.checkpointDelta,report,receipt.checkpointSha256),normal.checkpoint);
  }
  const status=await govern({...input,action:"status",checkpoint:reorder(normal.checkpoint)});
  assert.equal(status.checkpointUnchanged,true);
  assert.deepEqual(status.changes,{updated:[],removed:[]});
});

test("self-review: delta references a saved previous checkpoint during drift and replan",async()=>{
  const repository="example/drift",input={repository,task:"explain",capabilities:["subagents"],externalContext:{revision:"d".repeat(40),evidence:["audit/source.json"],files:[]}};
  const start=await govern(input),report={checkResults:observedChecks(start.checkpoint),summary:"S".repeat(2000),steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"O".repeat(1000),evidence:["audit/source.md"]}))}))};
  const saved=await govern({...input,action:"record",checkpoint:start.checkpoint,report});
  const variants=[{...input,action:"status",externalContext:{...input.externalContext,revision:"e".repeat(40)}},
    {...input,action:"replan",task:"investigate",replanReason:"Use the investigation playbook for the same source",responseMode:"compact"}];
  for(const variant of variants) {
    const request={...variant,checkpoint:saved.checkpoint},full=await govern(request),delta=await govern({...request,checkpointMode:"delta"});
    assert.equal(delta.previousCheckpoint,undefined);
    assert.equal(delta.previousCheckpointHash,delta.checkpointDelta.baseHash);
    assert.ok(!JSON.stringify(delta).includes(report.steps[0].outputs[0].summary));
    assert.ok(JSON.stringify(delta).length<JSON.stringify(full).length*0.7);
    const recovered=makeRecoveryPackage(delta,{checkpoint:saved.checkpoint});
    assert.deepEqual(recovered.previousCheckpoint,saved.checkpoint);
    assert.deepEqual(recovered.request.checkpoint,full.checkpoint);
    for(const previousCheckpointHash of ["0".repeat(64),"",null,false,0])
      assert.throws(()=>makeRecoveryPackage({...delta,previousCheckpointHash},{checkpoint:saved.checkpoint}),/previous checkpoint hash/);
    const recovery=await govern({...request,responseMode:"recovery"});
    assert.deepEqual(recovery.previousCheckpoint,saved.checkpoint);
  }
});

test("self-review: pure audit requirements cannot block code or falsely complete audit",async()=>{
  const input={repository:"example/audit",task:"govern",additionalSkills:["pstack/show-me-your-work"],requiredChecks:["source"],
    capabilities:["current_session_transcript","cross_vendor_models"],externalContext:{revision:"f".repeat(40),evidence:["audit/source.json"],files:[]}};
  const start=await govern(input),report={summary:"Source done; audit execution remains unavailable",steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Observed "+name,evidence:["audit/observation.md"]}))})),
    coverage:[{category:"source",status:"passed",summary:"Source read",evidence:["audit/source.md"]}]};
  for(const blocked of [false,true]) {
    const steps=structuredClone(report.steps);
    if(blocked)Object.assign(steps.find(step=>step.skill==="pstack/show-me-your-work"),{status:"blocked",blockedOn:"audit"});
    const result=await govern({...input,action:"record",checkpoint:start.checkpoint,report:{...report,steps}});
    assert.equal(result.status,"capability_required");
    assert.deepEqual(result.execution.missing,["command_execution","subagents"]);
    assert.equal(result.receipt.codeGovernance.status,"complete");
    assert.equal(result.receipt.audit.status,"blocked");
    assert.equal(result.completion.status,blocked?"methods_pending":"capability_required");
    assert.deepEqual(result.receipt.audit.missingCapabilities,["command_execution","subagents"]);
  }
  const expired=new Date(Date.now()-600000).toISOString();
  const states=["command_execution","subagents"].map(capability=>({capability,supported:true,available:true,observed:true,observedAt:expired,source:"test expired observation"}));
  const result=await govern({...input,action:"record",checkpoint:start.checkpoint,capabilityStates:states,report});
  assert.equal(result.receipt.codeGovernance.status,"complete");
  assert.equal(result.receipt.audit.status,"blocked");
});

async function sourceReport() {
  const target={repository:"example/replan",externalContext:{revision:"a".repeat(40),evidence:["audit/source"],files:[]}};
  const start=await govern({...target,task:"explain",capabilities:["subagents"],requiredChecks:["source"]});
  const report={summary:"Source mapped",steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Observed "+name,evidence:["audit/source"]}))})),
    coverage:[{category:"source",status:"passed",summary:"Read source",evidence:["audit/source"]}]};
  return {...target,checkpoint:start.checkpoint,report};
}

test("replanning cannot turn reusable investigation evidence into completed verification without context",async()=>{
  const {checkpoint,report,...target}=await sourceReport(),capabilities=["subagents","command_execution"];
  const saved=await govern({...target,action:"record",checkpoint,capabilities,report});
  assert.equal(saved.completion.status,"complete");
  const batch=await govern({action:"replan",task:"verify",replanReason:"Verify the project",capabilities,
    targets:[{...target,checkpoint:saved.checkpoint}]});
  const [replanned]=batch.results;
  assert.equal(replanned.status,"replanned");
  assert.deepEqual(replanned.replan.reused,["pstack/how"]);
  const status=await govern({...target,action:"status",checkpoint:replanned.checkpoint,capabilities});
  assert.equal(status.status,"context_required");
  for(const result of [replanned,status]) {
    assert.equal(result.reportValidation.status,"complete");
    assert.equal(result.completion.status,"unverified");
    assert.equal(result.receipt.codeGovernance.status,"unverified");
    assert.equal(result.next.action,"resolve_verification_context");
    assert.equal(result.next.reason,"external_verification_discovery_unavailable");
  }
  assert.equal(batch.summary.methodsComplete,1);
  assert.equal(batch.summary.userVerificationComplete,0);
  assert.equal(batch.summary.codeGovernanceComplete,0);
});

test("a missing capability keeps a complete method report out of batch verification totals",async()=>{
  const batch=await govern({action:"record",capabilities:[],targets:[await sourceReport()]});
  const [result]=batch.results;
  assert.equal(result.status,"capability_required");
  assert.equal(result.completion.status,"capability_required");
  assert.equal(result.receipt.codeGovernance.status,"capability_required");
  assert.equal(result.next.action,"resolve_capabilities");
  assert.deepEqual(result.next.missing,["subagents"]);
  assert.equal(batch.summary.userVerificationComplete,0);
  assert.equal(batch.summary.codeGovernanceComplete,0);
});

test("discoverable field schemas reject invalid arguments with paths before GitHub access",async()=>{
  const options={github:async()=>{throw Error("Invalid arguments must not contact GitHub");}};
  for(const schema of [governanceInputSchema,contextInputSchema]) {
    assert.equal(schema.type,"object");
    for(const key of ["oneOf","anyOf","allOf"])assert.equal(schema[key],undefined);
  }
  assert.ok(governanceInputSchema.$defs.record.required.includes("report"));
  assert.ok(governanceInputSchema.$defs.replan.required.includes("replanReason"));
  assert.deepEqual(governanceInputSchema.properties.report.required,["summary"]);
  assert.deepEqual(governanceInputSchema.properties.externalContext.required,["revision","evidence","files"]);
  for(const [input,path] of [
    [{repository:"example/private",action:"record",report:{steps:[],coverage:[]}},"report.summary"],
    [{repository:"example/private",report:{summary:"Done",findings:[42]}},"report.findings[0]"],
    [{repository:"example/private",action:"invented"},"action"],
    [{repository:"example/private",action:"record"},"checkpoint"],
    [{targets:[{repository:"example/private",report:{steps:[]}}]},"targets[0].report.summary"],
  ])await assert.rejects(govern(input,options),error=>{
    assert.equal(error.status,400);assert.equal(error.diagnostics.code,"invalid_arguments");
    assert.equal(error.diagnostics.issues[0].path,path);return true;
  });
  for(const [extra,path] of [[{section:"invented"},"section"],[{limit:100},"limit"]])
    await assert.rejects(readContext({repository:"example/private",...extra},options),error=>error.diagnostics?.issues[0].path===path);
});

test("private context failures provide fillable workflow arguments and preserve available head/base",async()=>{
  const denied=githubClient(null,async()=>new Response(null,{status:404}));
  const input={repository:"example/private",pullRequest:221,task:"explain",action:"start",requiredChecks:["ci"]};
  let continuation;
  await assert.rejects(govern(input,{github:denied}),error=>{
    assert.equal(error.diagnostics.authentication,"not_provided");
    assert.equal(error.diagnostics.code,"github_not_found_or_inaccessible");
    continuation=error.diagnostics.continuation;
    assert.equal(continuation.arguments.repository,input.repository);assert.equal(continuation.arguments.pullRequest,221);
    assert.equal(continuation.revisionSource,"not_resolved");
    assert.ok(continuation.requiredMaterials.includes("externalContext.baseRevision"));return true;
  });
  const filled={...continuation.arguments,externalContext:{revision:"a".repeat(40),baseRevision:"b".repeat(40),evidence:["audit/fixed-diff.patch"],files:[]}};
  const resumed=await govern(filled,{github:async()=>{throw Error("External mode must stay offline");}});
  assert.equal(resumed.context.source,"caller_reported");assert.equal(resumed.context.repositoryVerified,false);
  assert.deepEqual(resumed.checkpoint.requiredChecks,["ci"]);
  const expected={expectedRevision:"c".repeat(40),expectedBaseRevision:"d".repeat(40)};
  await assert.rejects(readContext({repository:input.repository,pullRequest:221,...expected},{github:denied}),error=>{
    assert.equal(error.diagnostics.continuation.arguments.externalContext.revision,expected.expectedRevision);
    assert.equal(error.diagnostics.continuation.arguments.externalContext.baseRevision,expected.expectedBaseRevision);
    assert.equal(error.diagnostics.continuation.revisionSource,"caller_supplied");return true;
  });
  const state=fixture();
  const unrelated=await govern({repository:state.repository},{github:state.get});
  await assert.rejects(govern({...input,action:"resume",checkpoint:unrelated.checkpoint},{github:denied}),error=>
    error.diagnostics.continuation.revisionSource==="not_resolved");
  await assert.rejects(govern({repository:state.repository,pullRequest:state.pullRequest},{github:path=>path.includes("/contents")?denied(path):state.get(path)}),error=>{
    const next=error.diagnostics.continuation;
    assert.equal(next.arguments.externalContext.revision,state.revision);assert.equal(next.arguments.externalContext.baseRevision,state.baseRevision);
    assert.equal(next.revisionSource,"server_resolved");return true;
  });
  let requests=0;
  const shared=githubClient(null,async()=>{requests++;return new Response(null,{status:404});});
  const batch=await govern({targets:[{repository:input.repository,ref:"first"},{repository:input.repository,ref:"second"}]},{github:shared});
  assert.equal(requests,1,"anonymous callers coalesce identical in-flight reads");
  assert.deepEqual(batch.results.map(item=>item.diagnostics.continuation.arguments.ref),["first","second"],"each continuation must remain bound to its own request");
});

test("an unresolved remote ref is distinct from denied access and transport failure",async()=>{
  const repository="example/local",input={repository,ref:"feature/unpushed",action:"start"};
  for(const [status,code] of [[422,"github_ref_unavailable"],[404,"github_ref_unavailable"],[401,"github_authentication_failed"],[403,"github_access_forbidden"]]) {
    const client=githubClient(null,async url=>String(url).endsWith(repository)?Response.json({full_name:repository,default_branch:"main"}):new Response(null,{status}));
    await assert.rejects(govern(input,{github:client}),error=>{
      assert.equal(error.diagnostics.code,code);
      if(status===404 || status===422) {
        assert.equal(error.status,404);
        assert.equal(error.diagnostics.repositoryMetadataReadable,true);
        assert.equal(error.diagnostics.fixedBaseline.arguments.ref,"main");
        assert.equal(error.diagnostics.continuation.arguments.ref,input.ref);
      }return true;
    });
  }
  await assert.rejects(govern(input,{github:githubClient(null,async()=>{throw Error("offline");})}),error=>error.diagnostics.code==="github_network_error");
});

test("compact deltas reuse submitted reports and safely reconstruct recovery state",async t=>{
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"explain",capabilities:["subagents"]};
  const start=await govern(input,options),report={checkResults:observedChecks(start.checkpoint),summary:"Source reviewed",findings:[],steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Observed source. ".repeat(50),evidence:["audit/repeated-evidence.md"]}))}))};
  const request={...input,action:"record",checkpoint:start.checkpoint,report};
  const full=await govern(request,options),delta=await govern({...request,checkpointMode:"delta"},options);
  assert.equal(delta.checkpoint,undefined);assert.ok(delta.checkpointDelta.fromReport.includes("steps"));
  assert.ok(!JSON.stringify(delta).includes(report.steps[0].outputs[0].summary));
  assert.ok(JSON.stringify(delta).length<JSON.stringify(full).length*0.65);
  const rebuilt=applyCheckpointDelta(start.checkpoint,delta.checkpointDelta,report,delta.checkpointSha256);
  assert.deepEqual(rebuilt,full.checkpoint);
  assert.throws(()=>applyCheckpointDelta({...start.checkpoint,summary:"Wrong base"},delta.checkpointDelta,report,delta.checkpointSha256),/baseHash mismatch/);
  assert.throws(()=>applyCheckpointDelta(start.checkpoint,delta.checkpointDelta,undefined,delta.checkpointSha256),/requires submitted report/);
  assert.throws(()=>applyCheckpointDelta(start.checkpoint,delta.checkpointDelta,{...report,summary:"Changed"},delta.checkpointSha256),/result hash mismatch/);
  assert.equal((await govern({...input,action:"resume",checkpoint:rebuilt},options)).status,"in_progress");
  for(const responseMode of ["full","recovery"]) {
    const result=await govern({...request,checkpointMode:"delta",responseMode},options);
    assert.deepEqual(result.checkpoint??result.request.checkpoint,full.checkpoint);assert.equal(result.checkpointDelta,undefined);
  }
  const root=mkdtempSync(resolve(tmpdir(),"governance-delta-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
  for(const [name,data] of [["response",{result:{structuredContent:delta,content:[{type:"text",text:JSON.stringify(delta)}]}}],["base",start.checkpoint],["report",report]])
    writeFileSync(resolve(root,name+".json"),JSON.stringify(data));
  const destination=resolve(root,"recovery.json");
  await verifyProject(["--save-recovery",destination,"--receipt",resolve(root,"response.json"),"--base-checkpoint",resolve(root,"base.json"),"--report",resolve(root,"report.json")]);
  assert.deepEqual((await verifyProject(["--recover",destination])).resumeRequest.checkpoint,full.checkpoint);
  state.revision="f".repeat(40);
  const changed=await govern({...input,action:"status",checkpointMode:"delta",checkpoint:rebuilt},options);
  assert.ok(changed.checkpointDelta.removed.includes("steps"));
  assert.equal(applyCheckpointDelta(rebuilt,changed.checkpointDelta,undefined,changed.checkpointSha256).steps,undefined);
});

test("code governance and complete audit remain distinct without bypassing missing code outputs",async()=>{
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"repository_cleanup",requiredChecks:["ci","synthetic"],capabilities:["command_execution","subagents"]};
  const start=await govern(input,options),report={summary:"Code and CI finished; transcript/cross-vendor audit unavailable",steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,
    status:step.skill==="pstack/figure-it-out"?"blocked":"completed",...(step.skill==="pstack/figure-it-out"?{blockedOn:"audit"}:{}),
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Actual result for "+name,evidence:["audit/"+name+".md"]}))})),
    coverage:input.requiredChecks.map(category=>({category,status:"passed",summary:"Actual checks passed",evidence:["audit/"+category+".log"]}))};
  const record=report=>govern({...input,action:"record",checkpoint:start.checkpoint,report},options);
  const saved=await record(report);
  assert.equal(saved.status,"capability_required");assert.equal(saved.reportValidation.status,"incomplete");
  assert.equal(saved.receipt.codeGovernance.status,"complete");assert.equal(saved.receipt.audit.status,"blocked");
  assert.deepEqual(saved.receipt.audit.missingCapabilities,["current_session_transcript","cross_vendor_models"]);
  assert.equal(saved.independentlyVerified,false);
  const missing=structuredClone(report);missing.steps.find(step=>step.blockedOn==="audit").outputs.pop();
  assert.equal((await record(missing)).receipt.codeGovernance.status,"methods_pending");
  const unspecified=structuredClone(report);delete unspecified.steps.find(step=>step.blockedOn==="audit").blockedOn;
  assert.equal((await record(unspecified)).receipt.codeGovernance.status,"methods_pending");
  const invalid=structuredClone(report);invalid.steps[0].status="blocked";invalid.steps[0].blockedOn="audit";
  await assert.rejects(record(invalid),/requires a planned/);
  const failed=structuredClone(report);failed.coverage[0].status="failed";
  assert.equal((await record(failed)).receipt.codeGovernance.status,"failed");
  const noCi=structuredClone(report);noCi.coverage=[];
  assert.equal((await record(noCi)).receipt.codeGovernance.status,"verification_pending");
  state.revision="e".repeat(40);
  const stale=await govern({...input,action:"resume",checkpoint:saved.checkpoint},options);
  assert.equal(stale.receipt.codeGovernance.status,"unverified");assert.equal(stale.receipt.audit.status,"unverified");
});

test("task aliases and exact ids are searchable and empty results offer usable next calls",()=>{
  for(const query of ["repository_cleanup","repository_cleanup figure-it-out","pstack/figure-it-out"])
    assert.equal(listSkills({query}).skills[0].id,"pstack/figure-it-out");
  const empty=listSkills({query:"no-matching-skill-12345"});assert.equal(empty.total,0);
  assert.ok(listSkills(empty.suggestions[0].arguments).skills.length);
  const filtered=listSkills({query:"pstack/figure-it-out",phase:"verify"});
  assert.equal(filtered.suggestions[0].arguments.name,"pstack/figure-it-out");
  assert.equal(listSkillInputSchema.properties.limit.maximum,50);assert.equal(contextInputSchema.properties.limit.maximum,30);
  assert.throws(()=>listSkills({limit:100}),/1 and 50/);
});

test("discovery distinguishes technical terms from fragments of unrelated words",()=>{
  const ids=query=>listSkills({query,limit:50}).skills.map(skill=>skill.id);
  assert.deepEqual(ids("ＣＩ"),["cursor-team-kit/fix-ci","cursor-team-kit/loop-on-ci"]);
  assert.deepEqual(ids("Lean"),["pstack/statechart"]);
  assert.ok(!ids("cleanup").includes("pstack/statechart"),"keyword bonuses must respect word boundaries too");
  assert.ok(!ids("UI").includes("cursor-team-kit/control-cli"));
  assert.ok(ids("UI").includes("cursor-team-kit/control-ui"));
  assert.ok(!ids("PR").includes("pstack/typescript-best-practices"));
  assert.ok(ids("PR").includes("pstack/technical-writing"),"PR next to Chinese text is a whole term");
  assert.equal(ids("帮我看看 CI 失败")[0],"cursor-team-kit/fix-ci");
  assert.equal(ids("fix-merge-conflicts")[0],"cursor-team-kit/fix-merge-conflicts");
});

test("mistyped skill ids suggest retained names without silently loading a different skill",()=>{
  for(const [name,id] of [["pstack/type-system-discipline","pstack/principle-type-system-discipline"],
      ["pstack/verify-this","cursor-team-kit/verify-this"]]) {
    assert.throws(()=>getSkill({name}),error=>{
      assert.ok(error.message.includes(id));
      const [next]=error.diagnostics.suggestions;
      assert.equal(next.tool,"governance_get_skill");
      assert.equal(getSkill(next.arguments).id,id);
      return true;
    });
    const empty=listSkills({query:name,kind:"skill"});
    assert.equal(empty.total,0);
    assert.equal(empty.suggestions[0].arguments.name,id);
  }
  assert.throws(()=>getSkill({name:"PSTACK/WHY"}),/pstack\/why/);
  assert.throws(()=>getSkill({name:"pr-review-canvas/pr-review-canvas"}),/removed/);
  assert.throws(()=>getSkill({name:"unlisted/secret-value"}),error=>/Unknown skill/.test(error.message)&&!error.message.includes("secret-value"));
  const [browse]=listSkills({kind:"automation"}).suggestions;
  assert.ok(listSkills(browse.arguments).total>0);
});

test("qualified ids resolve only their entry and every catalog keyword finds its owner",()=>{
  for(const {id,selection} of skillCatalog) {
    assert.deepEqual(listSkills({query:id}).skills.map(skill=>skill.id),[id]);
    for(const query of selection.keywords)
      assert.ok(listSkills({query,limit:50}).skills.some(skill=>skill.id===id),`${query} → ${id}`);
  }
});

test("compact discovery preserves selection, ranking and pagination without source metadata",()=>{
  for(const request of [{kind:"skill",phase:"review"},{query:"review",offset:1,limit:3},{kind:"principle"}]) {
    const full=listSkills(request),compact=listSkills({...request,responseMode:"compact"});
    assert.deepEqual(listSkills({...request,responseMode:"full"}),full);
    assert.deepEqual({...compact,skills:full.skills},full);
    assert.equal(compact.skills.length,full.skills.length);
    for(const [index,skill] of compact.skills.entries()) {
      for(const key of ["id","kind","mode","invocation","inputs","requirements","selection","match"])
        assert.deepEqual(skill[key],full.skills[index][key],key);
      assert.equal(skill.source,undefined);
      assert.equal(skill.description,undefined);
      assert.ok(full.skills[index].source);
    }
    if(request.phase)assert.ok(Buffer.byteLength(JSON.stringify(compact))<Buffer.byteLength(JSON.stringify(full))*0.55);
  }
  assert.throws(()=>listSkills({responseMode:"recovery"}),/responseMode/);
});

test("compact receipts preserve resumability, show scope and avoid repeating unchanged checkpoints",async()=>{
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"explain",capabilities:["subagents"]};
  const start=await govern({...input,action:"start"},options);
  const report={summary:"Source mapped",steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Observed source",evidence:["audit/source.md"]}))}))};
  const request={...input,action:"record",checkpoint:start.checkpoint,report};
  const compact=await govern(request,options),full=await govern({...request,responseMode:"full"},options);
  assert.deepEqual(compact.checkpoint,full.checkpoint);
  assert.equal(compact.plan,undefined);assert.equal(compact.skills,undefined);
  assert.equal(compact.receipt.methods,"complete");assert.equal(compact.receipt.evidenceSource,"caller_reported");
  assert.ok(compact.receipt.unconfigured.includes("project_verification"));
  assert.equal(compact.completion.status,"methods_only");assert.equal(compact.independentlyVerified,false);
  assert.ok(JSON.stringify(compact).length<JSON.stringify(full).length*0.5);
  const status=await govern({...input,action:"status",checkpoint:compact.checkpoint},options);
  assert.equal(status.checkpointUnchanged,true);assert.equal(status.checkpoint,undefined);
  assert.deepEqual(status.changes,{updated:[],removed:[]});
  assert.equal(status.resourceHashes.library,start.checkpoint.libraryVersion);
  const details=await govern({...status.details.arguments,checkpoint:compact.checkpoint,capabilities:input.capabilities},options);
  assert.deepEqual(details.plan,start.plan);
});

test("shared observations replace repetitive output prose while dangling or duplicated evidence is rejected",async()=>{
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"explain",capabilities:["subagents"]};
  const start=await govern(input,options);
  const evidence=[{id:"source",kind:"observation",summary:"Source map and ownership inspected",reference:"src/module.mjs:12"},
    {id:"test",kind:"command",summary:"Same summary is allowed",reference:"audit/test.log",command:["node","--test"],exitCode:0}];
  const report={summary:"Shared observations",evidence,steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map((name,index)=>({name,evidenceRefs:[index%2?"test":"source"]}))}))};
  const record=patch=>govern({...input,action:"record",checkpoint:start.checkpoint,report:{...report,...patch}},options);
  const saved=await record({});
  assert.equal(saved.reportValidation.status,"complete");assert.deepEqual(saved.checkpoint.evidence,evidence);
  assert.equal(saved.checkpoint.steps[0].outputs[0].summary,undefined);
  await assert.rejects(record({evidence:evidence.slice(1)}),/Unknown shared evidence/);
  await assert.rejects(record({evidence:[...evidence,evidence[0]]}),/duplicate shared evidence/);
  await assert.rejects(record({evidence:[{...evidence[0],independentlyVerified:true},evidence[1]]}),/Unexpected/);
});

test("replan audits fix-to-refactor changes, reuses stable methods and preserves user checks",async()=>{
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"fix",capabilities:["subagents","command_execution"],requiredChecks:["http"]};
  const start=await govern(input,options),report={summary:"Prior execution",steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Observed phase",evidence:["audit/phase.md"]}))}))};
  const saved=await govern({...input,action:"record",checkpoint:start.checkpoint,report},options);
  const request={repository:state.repository,action:"replan",task:"refactor",checkpoint:saved.checkpoint,replanReason:"Behavior-preserving refactor; no bug was established"};
  const replanned=await govern(request,options);
  assert.equal(replanned.status,"replanned");assert.equal(replanned.checkpoint.task,"refactor");
  assert.deepEqual(replanned.checkpoint.requiredChecks,["http"]);
  assert.ok(replanned.replan.reused.includes("pstack/how"));
  assert.ok(replanned.replan.invalidated.some(item=>item.skill==="pstack/poteto-mode"));
  assert.ok(!replanned.checkpoint.steps.some(item=>item.skill==="pstack/poteto-mode"));
  assert.deepEqual(replanned.previousCheckpoint,saved.checkpoint);
  assert.match(replanned.replan.previousCheckpointSha256,/^[a-f0-9]{64}$/);
  assert.equal(replanned.completion.status,"methods_pending");
  await assert.rejects(govern({...request,requiredChecks:[]},options),/Preserve all user-required/);
  await assert.rejects(govern({...request,replanReason:""},options),/replanReason/);
  state.revision="e".repeat(40);
  const drift=await govern(request,options);assert.deepEqual(drift.replan.reused,[]);
});

test("current capability observations override static support and do not imply cross-vendor or transcript access",async()=>{
  const old=getSkill({name:"pstack/show-me-your-work",capabilities:["command_execution","subagents","multiple_models","session_history"]});
  assert.ok(old.execution.missing.includes("cross_vendor_models"));assert.ok(old.execution.missing.includes("current_session_transcript"));
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"explain",capabilities:["subagents"]};
  const observation={capability:"subagents",supported:true,available:false,observed:true,observedAt:new Date().toISOString(),source:"host quota check",reason:"thread quota exhausted"};
  const blocked=await govern({...input,capabilityStates:[observation]},options);
  assert.equal(blocked.status,"capability_required");assert.equal(blocked.execution.details.find(item=>item.capability==="subagents").available,false);
  assert.ok(blocked.receipt.blockers.some(item=>item.capability==="subagents"));
  const stale=await govern({...input,capabilityStates:[{...observation,available:true,observedAt:new Date(Date.now()-360000).toISOString()}]},options);
  assert.equal(stale.status,"capability_required");assert.ok(stale.execution.details.some(item=>item.reason==="capability_observation_expired"));
  const resumed=await govern({repository:state.repository,action:"resume",checkpoint:blocked.checkpoint},options);
  assert.equal(resumed.status,"capability_required");
  const current=await govern({...input,capabilityStates:[{...observation,available:true}]},options);
  assert.equal(current.execution.status,"reported_available");assert.equal(current.independentlyVerified,false);
  await assert.rejects(govern({...input,capabilityStates:[{...observation,supported:false,available:true}]},options),/Capability state/);
});

test("known hashes omit only retained matching skill and adapter originals",()=>{
  const compact=getSkill({name:"pstack/architect"});assert.ok(compact.content);assert.equal(compact.adapter.content,undefined);
  assert.equal(compact.adapter.readWith.arguments.path,"governance/client.md");
  const initial=getSkill({name:"pstack/architect",responseMode:"full"});assert.ok(initial.content);assert.ok(initial.adapter.content);
  const repeated=getSkill({name:"pstack/architect",knownHashes:[initial.sha256,initial.adapter.sha256]});
  assert.equal(repeated.content,undefined);assert.equal(repeated.contentUnchanged,true);assert.equal(repeated.adapter.content,undefined);
  const different=getSkill({name:"pstack/how",knownHashes:[initial.sha256,initial.adapter.sha256]});
  assert.ok(different.content);assert.equal(different.adapter.content,undefined);
});

test("recovery packages save one checkpoint, restore completed steps and require fresh external context",async()=>{
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"explain",capabilities:["subagents"],requiredChecks:["http"]};
  const start=await govern(input,options),report={summary:"Methods completed; HTTP remains",steps:start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Observed fixed source",evidence:["audit/source.md"]}))}))};
  const pack=await govern({...input,action:"record",responseMode:"recovery",checkpoint:start.checkpoint,report},options);
  assert.equal(pack.format,"governance-recovery/1");assert.equal(pack.checkpoint,undefined);
  assert.equal(pack.request.checkpoint.steps[0].status,"completed");
  assert.deepEqual(pack.evidencePaths,["audit/source.md",...observedChecks(start.checkpoint).flatMap(item=>item.evidence)]);
  assert.equal(pack.next.check,"http");assert.equal(pack.independentlyVerified,false);
  const root=mkdtempSync(resolve(tmpdir(),"governance-recovery-")),path=resolve(root,"recovery.json"),raw=resolve(root,"response.json");
  const {sha256,...payload}=pack;
  const legacyDigest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
  assert.equal(sha256,legacyDigest(payload),"old readers can still verify the emitted package");
  const legacy=reorder(payload);
  assert.deepEqual(makeRecoveryPackage({...legacy,sha256:legacyDigest(legacy)}).request,pack.request);
  const reorderedOutputs=reorder(pack);
  reorderedOutputs.request.checkpoint.steps[0].outputs.reverse();
  assert.throws(()=>makeRecoveryPackage(reorderedOutputs),/checksum/);
  writeFileSync(raw,JSON.stringify({result:{content:[{type:"text",text:JSON.stringify(pack)}],structuredContent:reorder(pack)}}));
  assert.equal((await verifyProject(["--save-recovery",path,"--receipt",raw])).recoveryFile,path);
  writeFileSync(path,JSON.stringify(reorder(pack)));
  const restored=await verifyProject(["--recover",path]);
  const resumed=await govern({...restored.resumeRequest,capabilities:input.capabilities},options);
  assert.equal(resumed.reportValidation.status,"complete");assert.equal(resumed.next.check,"http");
  const tampered=JSON.parse(readFileSync(path,"utf8"));tampered.request.checkpoint.requiredChecks=[];
  writeFileSync(path,JSON.stringify(tampered));await assert.rejects(verifyProject(["--recover",path]),/checksum/);
  assert.throws(()=>makeRecoveryPackage({error:{message:"RPC failed"}}),/failed MCP/);
  const external={repository:"example/private",task:"explain",externalContext:{revision:"a".repeat(40),evidence:["audit/local.json"],files:[]}};
  const externalPack=await govern({...external,responseMode:"recovery"});
  writeFileSync(path,JSON.stringify(externalPack));
  await assert.rejects(verifyProject(["--recover",path]),/freshly read fixed context/);
  const contextFile=resolve(root,"fresh-context.json");writeFileSync(contextFile,JSON.stringify(external.externalContext));
  assert.deepEqual((await verifyProject(["--recover",path,"--external-context",contextFile])).resumeRequest.externalContext,external.externalContext);
});

test("stack analysis identifies 15 open PRs on a merged parent without treating ancestry as closed PR state",async()=>{
  const repository="example/stack",main="9".repeat(40),parentRevision="a".repeat(40),calls=[];
  const repo={full_name:repository,default_branch:"main"};
  const parent={number:10,state:"closed",merged_at:"2026-12-01T00:00:00Z",merge_commit_sha:main,
    head:{ref:"feature/root",sha:parentRevision,repo},base:{ref:"main",sha:main,repo}};
  const children=Array.from({length:15},(_,index)=>({number:11+index,state:"open",merged_at:null,
    head:{ref:"feature/child-"+index,sha:(index+1).toString(16).padStart(40,"0"),repo},base:{ref:"feature/root",sha:parentRevision,repo}}));
  let moved=false,failComparison=false;
  const get=async(path,body)=>{
    assert.equal(body,undefined);calls.push(path);
    if(path===`repos/${repository}`)return repo;
    if(path===`repos/${repository}/commits/main`)return {sha:moved?"8".repeat(40):main};
    if(path.includes("/pulls?state=open")) {const query=new URLSearchParams(path.split("?")[1]),limit=Number(query.get("per_page")),page=Number(query.get("page"));return children.slice((page-1)*limit,page*limit);}
    if(path.includes("/pulls?state=closed"))return [parent];
    const match=path.match(/\/compare\/([a-f0-9]{40})\.\.\.([a-f0-9]{40})/);
    if(match) {
      if(failComparison)throw Error("Do not leak this upstream text");
      return {status:match[1]===main?(match[2]===children[0].head.sha?"behind":"ahead"):
        match[2]===children.at(-1).head.sha?"diverged":"ahead"};
    }
    throw Error("Unexpected fixture path "+path);
  };
  const result=await readContext({repository,section:"stack"},{github:get});
  assert.equal(result.summary.open,15);assert.equal(result.summary.stillTargetsMergedParent,15);assert.equal(result.summary.openHeadsInDefault,1);
  assert.equal(result.edges.length,15);assert.equal(result.order[0],10);
  assert.equal(result.nodes.filter(node=>node.state==="open").length,15);assert.equal(result.afterMerge[0].action,"review_already_covered");
  assert.equal(result.afterMerge[1].action,"review_retarget");assert.equal(result.afterMerge[1].suggestedBase,"main");
  assert.equal(result.edges.find(edge=>edge.child===25).parentHeadIncluded,false);assert.deepEqual(result.missing,[]);
  const drifting=async path=>{
    if(path.endsWith("/pulls/11"))return children[0];
    if(path.includes("/pulls?state=open"))return [{...children[0],head:{...children[0].head,sha:"f".repeat(40)}}];
    return get(path);
  };
  await assert.rejects(readContext({repository,pullRequest:11,section:"stack"},{github:drifting}),error=>error.status===409);
  const first=await readContext({repository,section:"stack",limit:1},{github:get});assert.equal(first.hasMore,true);assert.equal(first.next.arguments.stackRevision,main);
  moved=true;await assert.rejects(readContext(first.next.arguments,{github:get}),error=>error.status===409);moved=false;
  failComparison=true;const partial=await readContext({repository,section:"stack"},{github:get});
  assert.ok(partial.missing.some(item=>item.reason==="commit_comparison_unavailable"));assert.ok(!JSON.stringify(partial).includes("upstream text"));
});

test("feedback: GitHub failures identify the failed stage without guessing the cause of a 404 or leaking upstream text",async()=> {
  const client=githubClient("synthetic-secret",async()=>new Response("synthetic-secret upstream body",{status:404,headers:{"x-github-request-id":"ABCD:1234"}}));
  await assert.rejects(client("repos/example/private/pulls/221"),error=> {
    assert.equal(error.status,404);
    assert.equal(error.diagnostics.code,"github_not_found_or_inaccessible");
    assert.equal(error.diagnostics.stage,"pull_request");
    assert.equal(error.diagnostics.repository,"example/private");
    assert.equal(error.diagnostics.authentication,"provided");
    assert.equal(error.diagnostics.requestId,"ABCD:1234");
    assert.ok(error.diagnostics.possibleCauses.includes("credential_repository_access"));
    assert.ok(error.diagnostics.nextActions.some(action=>action.includes("externalContext")));
    assert.ok(!JSON.stringify(error).includes("synthetic-secret"));
    return true;
  });
});

test("feedback: external snapshots continue checkpoints offline and invalidate reports when provenance or base changes",async()=> {
  const options={github:async()=>{throw Error("External mode must not contact GitHub");}};
  const input={repository:"example/private",pullRequest:221,task:"explain",externalContext:{revision:"a".repeat(40),baseRevision:"b".repeat(40),
    evidence:["audit/pr-221.json"],files:[{path:"README.md",content:"Local fixed checkout"}]}};
  const start=await govern({...input,action:"start"},options);
  assert.equal(start.context.source,"caller_reported");
  assert.equal(start.context.repositoryVerified,false);
  const steps=start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",outputs:Object.keys(step.outputs).map(name=>({name,summary:"Source traced",evidence:["audit/source.md"]}))}));
  const saved=await govern({...input,action:"record",responseMode:"full",checkpoint:start.checkpoint,report:{summary:"Source reviewed",steps,
    coverage:[{category:"source",status:"passed",summary:"Fixed source reviewed",evidence:["audit/source.md"]},
      {category:"database",status:"blocked",summary:"No local DB",evidence:[]}] }},options);
  assert.equal(saved.status,"caller_reported");
  assert.equal(saved.coverage.categories.source.status,"passed");
  assert.equal(saved.coverage.categories.database.status,"blocked");
  assert.equal(saved.coverage.categories.browser.status,"unreported");
  assert.equal(saved.coverage.projectVerification,"unavailable");
  const resumed=await govern({...input,action:"resume",checkpoint:saved.checkpoint},options);
  assert.deepEqual(resumed.coverage,saved.coverage);
  const status=await govern({...reorder(input),action:"status",checkpoint:saved.checkpoint},options);
  assert.equal(status.status,"ready");
  assert.equal(status.checkpointUnchanged,true);
  assert.equal(status.coverage.categories.source.status,"passed");
  for(const change of [{baseRevision:"c".repeat(40)},{files:[{path:"README.md",content:"Changed context"}]}]) {
    const changed=await govern({...input,externalContext:{...input.externalContext,...change},action:"resume",checkpoint:saved.checkpoint},options);
    assert.equal(changed.status,"context_changed");
    assert.equal(changed.checkpoint.coverage,undefined);
    assert.equal(changed.coverage.categories.source.status,"unreported");
  }
  await assert.rejects(govern({...input,externalContext:{...input.externalContext,baseRevision:undefined}},options),/baseRevision/);
});

test("feedback: batch review keeps per-PR versions, errors and source coverage separate from verification",async()=> {
  const first=fixture("example/api",221), second=fixture("example/web",234);
  second.baseRevision="3".repeat(40);
  const get=path=>path.startsWith("repos/example/api")?first.get(path):second.get(path);
  const result=await govern({task:"review",action:"start",targets:[{repository:first.repository,pullRequest:221},{repository:second.repository,pullRequest:234}]},{github:get});
  assert.equal(result.results.length,2);
  assert.equal(result.results[0].checkpoint.target.baseRevision,first.baseRevision);
  assert.equal(result.results[1].checkpoint.target.baseRevision,second.baseRevision);
  assert.equal(result.summary.sourceReviewed,0);
  assert.equal(result.summary.projectVerificationComplete,0);
  const targets=result.results.map(item=>({repository:item.target.repository,pullRequest:item.target.pullRequest,checkpoint:item.checkpoint,
    report:{summary:"Only source inspected",coverage:[{category:"source",status:"passed",summary:"Read source",evidence:["audit/source.md"]}]}}));
  const saved=await govern({action:"record",targets},{github:get});
  assert.equal(saved.summary.sourceReviewed,2);
  assert.equal(saved.summary.methodsComplete,0);
  assert.equal(saved.summary.projectVerificationComplete,0);
  assert.equal(saved.summary.categories.browser.unreported,2);
  first.baseRevision="4".repeat(40);
  const changed=await govern({action:"resume",targets:saved.results.map(item=>({repository:item.target.repository,pullRequest:item.target.pullRequest,checkpoint:item.checkpoint}))},{github:get});
  assert.equal(changed.results[0].status,"context_changed");
  assert.equal(changed.summary.sourceReviewed,1);
  await assert.rejects(govern({targets:[targets[0],targets[0]]},{github:get}),/distinct/);
});

test("feedback: batch context failure preserves other checkpoints and never counts CI metadata as browser verification",async()=> {
  const state=fixture("example/web",234);
  const denied=githubClient(undefined,async()=>new Response(null,{status:404}));
  const get=path=>path.startsWith("repos/example/web")?state.get(path):denied(path);
  const result=await govern({task:"review",targets:[{repository:state.repository,pullRequest:234},{repository:"example/private",pullRequest:221}]},{github:get});
  assert.equal(result.status,"partial");
  assert.equal(result.summary.contextUnavailable,1);
  assert.ok(result.results[0].checkpoint);
  assert.equal(result.results[1].diagnostics.stage,"pull_request");
  assert.equal(result.summary.sourceReviewed,0);
  const saved=await govern({repository:state.repository,pullRequest:234,action:"record",checkpoint:result.results[0].checkpoint,
    report:{summary:"Only CI metadata",coverage:[{category:"ci",status:"passed",summary:"CI check metadata",evidence:["audit/ci.json"]}]}},{github:state.get});
  assert.equal(saved.coverage.categories.browser.status,"unreported");
  assert.equal(saved.coverage.categories.source.status,"unreported");
  assert.equal(saved.reportValidation.status,"incomplete");
});

test("feedback: structured GitHub diagnostics distinguish rejected credentials, access, throttling, timeout and invalid response",async()=> {
  for(const [status,headers,code] of [[401,{},"github_authentication_failed"],[403,{},"github_access_forbidden"],
    [403,{"x-ratelimit-remaining":"0"},"github_rate_limited"],[429,{},"github_rate_limited"],[503,{},"github_unavailable"]]) {
    await assert.rejects(githubClient("synthetic",async()=>new Response(null,{status,headers}))("repos/example/api/contents?ref=main"),error=>{
      assert.equal(error.diagnostics.code,code);
      assert.equal(error.diagnostics.stage,"repository_content");
      return true;
    });
  }
  await assert.rejects(githubClient("synthetic",async()=>{throw new DOMException("secret URL","TimeoutError");})("repos/example/api"),error=>{
    assert.equal(error.diagnostics.code,"github_timeout");
    assert.ok(!JSON.stringify(error).includes("secret URL")); return true;
  });
  await assert.rejects(githubClient("synthetic",async()=>new Response("not JSON"))("repos/example/api"),error=>error.diagnostics.code==="github_invalid_response");
});

function fixture(repository="another/project",pullRequest=37) {
  const state={repository,pullRequest,revision:"1".repeat(40),baseRevision:"2".repeat(40),calls:[],projectSkills:{},truncated:false};
  state.get=async(path,body)=> {
    assert.equal(body,undefined,"normal governance must not mutate GitHub");
    state.calls.push(path);
    const prefix=`repos/${repository}`;
    if(path===prefix) return {full_name:repository,default_branch:"main",description:"Example repository"};
    if(path.startsWith(`${prefix}/git/trees/`)) return {truncated:state.truncated,tree:Object.entries(state.projectSkills).map(([path,content])=>({path,type:"blob",
      sha:createHash("sha1").update(`blob ${Buffer.byteLength(content)}\0${content}`).digest("hex")}))};
    if(path.includes("/check-runs?")) return {check_runs:[{id:7,name:"External checker",status:"completed",conclusion:"success",head_sha:state.revision}]};
    if(path.includes("/statuses?")) return [{id:8,context:"External CI",state:"success",target_url:"https://ci.example.invalid/8"}];
    if(path.startsWith(`${prefix}/commits?`)) return [{sha:state.revision,commit:{message:"Explain the original design",author:{name:"Maintainer"}},parents:[]}];
    if(path.startsWith(`${prefix}/commits/`)) return {sha:state.revision};
    if(path===`${prefix}/pulls/${pullRequest}`) return {number:pullRequest,title:"A user-selected change",body:"Review the actual behavior.",
      state:"open",head:{sha:state.revision,ref:"feature",repo:{full_name:repository}},
      base:{sha:state.baseRevision,ref:"main",repo:{full_name:repository,default_branch:"main"}},changed_files:1};
    if(path===`${prefix}/contents?ref=${state.revision}`) return [{name:"AGENTS.md",path:"AGENTS.md",type:"file",sha:"3".repeat(40)},
      {name:"README.md",path:"README.md",type:"file",sha:"4".repeat(40)},{name:"docs",path:"docs",type:"dir",sha:"5".repeat(40)}];
    if(path.includes("/contents/")) {
      const name=decodeURIComponent(path.split("/contents/")[1].split("?ref=")[0]);
      if(name.endsWith("/features")) return Object.keys(state.projectSkills).filter(p=>p.startsWith(name+"/")).map(path=>({path,type:"file",sha:"3".repeat(40)}));
      if(Object.hasOwn(state.projectSkills,name)){
        const content=state.projectSkills[name];
        return {path:name,type:"file",sha:createHash("sha1").update(`blob ${Buffer.byteLength(content)}\0${content}`).digest("hex"),
          size:Buffer.byteLength(content),encoding:"base64",content:Buffer.from(content).toString("base64")};
      }
      return {path:name,type:"file",sha:"3".repeat(40),size:50,encoding:"base64",
        content:Buffer.from(name==="AGENTS.md" ? "Read project docs before making changes." : "export const value = 7;").toString("base64")};
    }
    if(path.includes("/files?")) return [{filename:"src/value.ts",status:"modified",sha:"3".repeat(40),patch:"@@ -1 +1 @@\n-export const value = 6;\n+export const value = 7;"}];
    if(path.includes("/comments?")) return [{id:1,user:{login:"reviewer"},body:"Preserve the observable contract.",html_url:"https://github.com/another/project/pull/37#issuecomment-1"}];
    if(path.includes("/reviews?")) return [{id:2,user:{login:"reviewer"},state:"COMMENTED",body:"Review the caller as well."}];
    if(path.includes("/actions/runs?")) return {workflow_runs:[{id:5,name:"CI",head_sha:state.revision,status:"completed",conclusion:"success"}]};
    throw Error(`Unexpected GitHub request: ${path}`);
  };
  return state;
}

test("a caller can supply an arbitrary PR URL or repository without a pilot registration",async()=> {
  for(const [repository,pr] of [["another/project",37],["second/repository",991]]) {
    const state=fixture(repository,pr);
    const result=await govern({target:`https://github.com/${repository}/pull/${pr}`,action:"start"},{github:state.get});
    assert.equal(result.status,"in_progress");
    assert.equal(result.target.repository,repository);
    assert.equal(result.target.pullRequest,pr);
    assert.equal(result.executor,"calling_ai");
    assert.equal(result.next.tool,"governance_get_skill");
    assert.equal(result.instructions[0].path,"AGENTS.md");
    assert.ok(state.calls.every(path=>!path.includes("dispatches")));
  }
  const state=fixture();
  const result=await govern({target:state.repository},{github:state.get});
  assert.equal(result.target.ref,"main");
  assert.equal(result.next.arguments.name,"pstack/poteto-mode");
  assert.ok(!state.calls.some(p=>p.includes("/git/trees/")),"a generic target alone must not imply verification maintenance");
});

test("complete Skills are reusable across targets and contain no fixed registration instructions",()=> {
  for(const name of ["correct","principle-test-behavior-not-implementation","maintain-verification-skill"]) {
    const result=getSkill({name,target:"https://github.com/another/project/pull/37",responseMode:"full"});
    assert.equal(result.target.pullRequest,37);
    assert.match(result.sha256,/^[a-f0-9]{64}$/);
    assert.match(result.adapter.content,/AGENT|仓库/);
    assert.equal(result.content,readFileSync(result.path,"utf8"));
    assert.ok(result.content.length>1000);
    assert.doesNotMatch(result.content,/registration-window\/v2|registration display adapter|governance review branch/);
  }
});

test("the calling AI can read actual instructions, patches, conversation and CI",async()=> {
  const state=fixture();
  const input={target:`https://github.com/${state.repository}/pull/37`};
  const options={github:state.get};
  assert.match((await readContext({...input,path:"AGENTS.md"},options)).content,/Read project docs/);
  const firstPage=await readContext({...input,section:"files",limit:1},options);
  assert.match((await readContext(firstPage.next.arguments,options)).files[0].patch,/value = 7/);
  assert.ok(state.calls.some(path=>path.endsWith("per_page=1&page=2")));
  assert.equal((await readContext({...input,path:"src/value.ts",side:"base"},options)).revision,"2".repeat(40));
  assert.match((await readContext({...input,section:"discussion"},options)).comments[0].body,/observable contract/);
  const ci=await readContext({...input,section:"ci"},options);
  assert.equal(ci.runs[0].scope,"ci_only");
  assert.equal(ci.checks[0].name,"External checker");
  assert.equal(ci.statuses[0].name,"External CI");
  assert.equal(ci.statuses[0].scope,"ci_only");
  const history=await readContext({...input,section:"history",historyPath:"src/value.ts"},options);
  assert.match(history.commits[0].message,/original design/);
  assert.match(state.calls.at(-1),/&path=src%2Fvalue.ts$/);
});

test("PR patch reads reject head/base changes during collection and across pages",async()=> {
  for(const field of ["revision","baseRevision"]) {
    const state=fixture(),request={repository:state.repository,pullRequest:state.pullRequest,section:"files",limit:1};
    const moving=async path=>{
      const result=await state.get(path);
      if(path.includes("/files?")) state[field]="9".repeat(40);
      return result;
    };
    await assert.rejects(readContext(request,{github:moving}),error=>error.status===409 && /changed/.test(error.message));
    state[field]=field==="revision" ? "1".repeat(40) : "2".repeat(40);
    const page=await readContext(request,{github:state.get});
    assert.equal(page.next.arguments.expectedRevision,state.revision);
    assert.equal(page.next.arguments.expectedBaseRevision,state.baseRevision);
    state[field]="8".repeat(40);state.calls=[];
    await assert.rejects(readContext(page.next.arguments,{github:state.get}),error=>error.status===409);
    assert.ok(!state.calls.some(path=>path.includes("/files?")),"stale pagination must fail before collecting patches");
  }
  const state=fixture();
  await assert.rejects(readContext({repository:state.repository,pullRequest:state.pullRequest,section:"files",page:2},{github:state.get}),/expectedRevision/);
});

test("generic HTTP, coordinator and authentication load without legacy modules",()=> {
  const child=spawnSync(process.execPath,["--input-type=module","-e",`
    import {registerHooks} from "node:module";
    registerHooks({load(url,context,next){
      if(["/workflow.mjs","/legacy.mjs"].some(path=>url.endsWith(path)) || url.includes("/fflate/"))
        throw Error("Unexpected legacy dependency: "+url);
      return next(url,context);
    }});
    const {getSkill}=await import("./src/coordinator.mjs");
    await import("./src/http.mjs");
    await import("./src/actions-auth.mjs");
    if(getSkill({name:"pstack/how"}).name!=="how") throw Error("Generic skill read failed");
  `],{encoding:"utf8"});
  assert.equal(child.status,0,child.stderr);
});

test("long-term checkpoints retain caller findings and invalidate coverage on changes",async()=> {
  const state=fixture(),options={github:state.get},input={target:state.repository,action:"start"};
  const initial=await govern(input,options);
  const saved=await govern({...input,action:"record",checkpoint:initial.checkpoint,
    report:{summary:"Reviewed behavior; one follow-up remains.",findings:["Add a denial-path check."]}},options);
  assert.equal(saved.reportSource,"caller_reported");
  assert.equal(saved.independentlyVerified,false);
  const resumed=await govern({...input,action:"resume",checkpoint:saved.checkpoint},options);
  assert.deepEqual(resumed.checkpoint.findings,["Add a denial-path check."]);
  state.revision="9".repeat(40);
  const changed=await govern({...input,action:"resume",checkpoint:saved.checkpoint},options);
  assert.equal(changed.status,"context_changed");
  assert.equal(changed.previousCoverage,"unverified");
  assert.equal(changed.checkpoint.findings,undefined);
  assert.deepEqual(changed.previousCheckpoint.findings,saved.checkpoint.findings);
});

test("checkpoint capability gaps survive omissions without claiming historical availability is current",async()=> {
  const state=fixture(),options={github:state.get},input={target:state.repository,task:"review"};
  const capabilities=["command_execution","subagents"];
  const initial=await govern({...input,action:"start",capabilities},options);
  assert.deepEqual(initial.checkpoint.capabilities,capabilities);
  const report={summary:"Local review completed; another model remains unavailable."};
  for(const action of ["resume","status","record"]) {
    const resumed=await govern({...input,action,checkpoint:initial.checkpoint,...(action==="record"?{report}:{})},options);
    assert.equal(resumed.status,"capability_required",action);
    assert.deepEqual(resumed.execution.missing,["multiple_models"],action);
    assert.equal(resumed.execution.evidence,"checkpoint_capabilities",action);
    assert.deepEqual((resumed.checkpoint??initial.checkpoint).capabilities,capabilities,action);
    if(action==="status")assert.equal(resumed.checkpointUnchanged,true);
    assert.equal(resumed.independentlyVerified,false);
    assert.equal(resumed.next.arguments.capabilities,undefined,"historical declarations must not be forwarded as current");
    if(action==="record") assert.equal(resumed.checkpoint.summary,report.summary);
  }
  const updated=await govern({...input,action:"resume",checkpoint:initial.checkpoint,
    capabilities:[...capabilities,"multiple_models"]},options);
  assert.equal(updated.execution.status,"reported_available");
  assert.equal(updated.execution.evidence,"caller_reported_capabilities");
  const historical=await govern({...input,action:"resume",checkpoint:updated.checkpoint},options);
  assert.equal(historical.execution.status,"unreported","previous availability does not prove current availability");
  assert.equal(historical.execution.evidence,"checkpoint_capabilities");
  const revoked=await govern({...input,action:"resume",checkpoint:updated.checkpoint,capabilities:[]},options);
  assert.deepEqual(revoked.checkpoint.capabilities,[]);
  assert.deepEqual(revoked.execution.missing,["subagents","multiple_models","command_execution"]);
  const legacy={...initial.checkpoint};delete legacy.capabilities;
  assert.equal((await govern({...input,action:"resume",checkpoint:legacy},options)).execution.status,"unreported");
  for(const capabilities of [null,["unknown"],["subagents","subagents"]])
    await assert.rejects(govern({...input,action:"resume",checkpoint:{...initial.checkpoint,capabilities}},options));
});

test("reports require a checkpoint and cannot transfer coverage to a changed PR revision",async()=> {
  const state=fixture(),options={github:state.get},input={target:`https://github.com/${state.repository}/pull/${state.pullRequest}`};
  const report={summary:"Reviewed the original revision.",findings:["Follow up on the original behavior."]};
  for(const action of ["record","start","resume","status","inspect"])
    await assert.rejects(govern({...input,action,report},options),/checkpoint/i,action);
  assert.deepEqual(state.calls,[],"unbound reports must be rejected before reading a moving target");
  const initial=await govern({...input,action:"start"},options);
  await assert.rejects(govern({...input,action:"record",checkpoint:initial.checkpoint},options),/report/i);
  const saved=await govern({...input,action:"record",checkpoint:initial.checkpoint,report},options);
  assert.equal(saved.status,"report_incomplete");
  assert.equal(saved.reportValidation.status,"incomplete");
  assert.equal(saved.reportSource,"caller_reported");
  assert.equal(saved.independentlyVerified,false);
  state.revision="9".repeat(40);
  const changed=await govern({...input,action:"record",checkpoint:saved.checkpoint,report},options);
  assert.equal(changed.status,"context_changed");
  assert.equal(changed.previousCoverage,"unverified");
  assert.equal(changed.previousCheckpoint.summary,report.summary);
  assert.equal(changed.checkpoint.summary,undefined);
  assert.equal(changed.checkpoint.findings,undefined);
});

test("the curated source pack retains selected original bytes, licenses and verification gates",()=> {
  const manifest=JSON.parse(readFileSync("skill-library.json","utf8"));
  assert.equal(Object.keys(manifest.sources).length,4);
  assert.equal(Object.keys(manifest.files).length,656);
  for(const [path,record] of Object.entries(manifest.files)) {
    const plugin=path.split("/")[0],local=`${manifest.sources[plugin].directory}/${path.slice(plugin.length+1)}`;
    const bytes=readFileSync(local);
    assert.equal(createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`),bytes])).digest("hex"),record.blob,path);
    assert.equal(createHash("sha256").update(bytes).digest("hex"),record.sha256,path);
  }
  for(const plugin of Object.keys(manifest.sources)) assert.ok(readResource({path:`${plugin}/LICENSE`}).content.includes("MIT"));
  assert.equal(librarySummary.skills,67);
  assert.equal(librarySummary.automations,0);
  assert.equal(skillCatalog.filter(s=>s.plugin==="pstack"&&s.kind!=="automation").length,48);
  assert.match(getSkill({name:"correct"}).content,/## Fix and prove/);
  assert.match(getSkill({name:"correct"}).content,/## Keep the rule table/);
  const maintain=getSkill({name:"maintain-verification-skill"});
  assert.match(maintain.content,/0\. \*\*Locate the target/);
  assert.match(maintain.content,/4\. \*\*Live pass/);
  assert.match(maintain.content,/6\. \*\*Ship or stop/);
  assert.doesNotMatch(maintain.content,/Apply to ongoing repository governance/);
  assertPstackRevision(maintain.source.revision);
  assert.throws(() => assertPstackRevision("b1fbf4b60ac6813b4583ccc356850dafcf492665"),
    /pstack source revision differs from the checkout manifest/);
});

test("discovery is searchable, paginated, qualified and keeps runtime setup distinct",()=> {
  const ids=[];
  for(let offset=0;;){
    const page=listSkills({offset,limit:7});
    assert.ok(page.skills.length<=7);
    ids.push(...page.skills.map(s=>s.id));
    if(!page.hasMore) break;
    offset=page.nextOffset;
  }
  assert.equal(ids.length,new Set(ids).size);
  assert.equal(ids.length,librarySummary.skills);
  assert.ok(listSkills({query:"cli flags"}).skills.some(s=>s.id==="cli-for-agent/cli-for-agents"),"folded YAML descriptions must remain searchable");
  assert.equal(listSkills({plugin:"thermos"}).total,3);
  assert.equal(listSkills({kind:"automation"}).total,0);
  assert.equal(getSkill({name:"pr-review-canvas"}).id,"cursor-team-kit/pr-review-canvas");
  assert.match(getSkill({name:"cursor-team-kit/pr-review-canvas"}).content,/template\.html/);
  for(const name of ["orchestrate/orchestrate","pr-review-canvas/pr-review-canvas","pstack/setup-pstack"])
    assert.throws(()=>getSkill({name}),/removed/);
  assert.equal(getSkill({name:"statechart"}).execution.status,"unreported");
});

test("selection conditions and neighbouring methods are visible before loading originals",()=> {
  const all=[];
  for(let offset=0;;) {
    const page=listSkills({offset,limit:50});all.push(...page.skills);
    if(!page.hasMore) break;
    offset=page.nextOffset;
  }
  assert.equal(all.filter(s=>s.kind==="skill").length,43);
  assert.equal(all.filter(s=>s.kind==="principle").length,24);
  for(const skill of all) {
    assert.ok(skill.selection.useWhen && skill.selection.notWhen,skill.id);
    assert.ok(skill.selection.phases.length && skill.selection.keywords.length,skill.id);
    assert.ok(skill.inputs.length && skill.mode,skill.id);
    assert.equal(skill.content,undefined,"discovery must not preload the original workflow");
    const original=getSkill({name:skill.id});
    assert.deepEqual(skill.selection,original.usage.selection,skill.id);
    assert.equal(skill.description,original.description,"keep the upstream description independent");
    for(const neighbour of skill.selection.related) {
      assert.ok(neighbour.when,skill.id);
      assert.notEqual(neighbour.skill,skill.id);
      assert.ok(all.some(candidate=>candidate.id===neighbour.skill),neighbour.skill);
    }
  }
  assert.ok(all.find(s=>s.id==="pstack/how").selection.related.some(s=>s.skill==="pstack/why"));
  assert.ok(all.find(s=>s.id==="pstack/arena").selection.related.some(s=>s.skill==="pstack/swarm"));
});

test("situation discovery separates neighbouring methods in Chinese and English",()=> {
  const cases=[
    ["为什么","understand","pstack/why"],
    ["架构","understand","pstack/how"],
    ["架构设计","design","pstack/architect"],
    ["架构重构","design","pstack/figure-it-out"],
    ["架构迁移","design","pstack/figure-it-out"],
    ["architectural refactor","implement","pstack/figure-it-out"],
    ["全面治理","understand","pstack/poteto-mode"],
    ["全面治理","design","pstack/figure-it-out"],
    ["全仓清理","implement","pstack/figure-it-out"],
    ["repository cleanup","design","pstack/figure-it-out"],
    ["design rationale","understand","pstack/why"],
    ["review","review","pstack/interrogate"],
    ["代码质量审查","review","thermos/thermo-nuclear-code-quality-review"],
    ["正确性审查","review","thermos/thermo-nuclear-review"],
    ["综合审查","review","thermos/thermos"],
    ["对比多种方案","design","pstack/arena"],
    ["并行切片","implement","pstack/swarm"],
    ["核验改动","verify","cursor-team-kit/verify-this"],
    ["建立验证技能","verify","pstack/create-verification-skill"],
    ["已有验证","verify","pstack/maintain-verification-skill"],
    ["建立形式验证","verify","pstack/create-formal-verification-skill"],
    ["模型漂移","verify","pstack/maintain-formal-verification-skill"],
    ["证明树","verify","pstack/statechart"],
    ["lemma dependencies","verify","pstack/statechart"],
    ["TLC","verify","pstack/statechart"],
    ["CI失败","implement","cursor-team-kit/fix-ci"],
    ["帮我看看CI失败","implement","cursor-team-kit/fix-ci"],
    ["CI 失败","implement","cursor-team-kit/fix-ci"],
    ["等待CI","verify","cursor-team-kit/loop-on-ci"],
    ["合并冲突","implement","cursor-team-kit/fix-merge-conflicts"],
    ["类型检查","implement","cursor-team-kit/check-compiler-errors"],
    ["冒烟测试","verify","cursor-team-kit/run-smoke-tests"],
    ["debug","implement","pstack/poteto-mode"],
    ["排查故障","understand","pstack/poteto-mode"],
    ["整理commits","deliver","cursor-team-kit/make-pr-easy-to-review"],
    ["开PR","deliver","cursor-team-kit/new-branch-and-pr"],
    ["创建草稿 PR","deliver","cursor-team-kit/new-branch-and-pr"],
    ["draft PR","deliver","cursor-team-kit/new-branch-and-pr"],
    ["PR delivery","deliver","cursor-team-kit/new-branch-and-pr"],
    ["审查并交付","deliver","cursor-team-kit/review-and-ship"],
    ["技术文档","deliver","pstack/technical-writing"],
    ["精简代理指令","implement","pstack/no-prose"],
    ["指令审计","understand","pstack/no-prose"],
    ["no_prose_eval","verify","pstack/no-prose"],
    ["AGENTS.md","implement","pstack/no-prose"],
    ["blinded ablation","verify","pstack/no-prose"],
    ["技能评测","verify","pstack/poteto-mode"],
    ["重复错误","implement","pstack/correct"],
    ["性能返修","understand","governance/web-performance-regression"],
    ["首帧","design","governance/web-performance-regression"],
    ["WebGL 静置","review","governance/web-performance-regression"],
    ["重复下载","implement","governance/web-performance-regression"],
    ["idle rendering","verify","governance/web-performance-regression"],
    ["benchmark","verify","pstack/benchmark-checklist"],
    ["整理注释","implement","pstack/no-comments"],
    ["去AI腔","deliver","pstack/unslop"],
    ["清理代码噪声","implement","cursor-team-kit/deslop"],
    ["cli flags","design","cli-for-agent/cli-for-agents"]
  ];
  for(const [query,phase,expected] of cases) {
    const page=listSkills({query,phase,kind:"skill"});
    assert.equal(page.skills[0]?.id,expected,`${query} (${phase})`);
    assert.ok(page.skills[0].match.score>0 && page.skills[0].match.terms.length,query);
  }
  for(const id of ["pstack/no-comments","pstack/no-prose","cursor-team-kit/review-and-ship","cursor-team-kit/new-branch-and-pr"])
    assert.ok(!listSkills({phase:"review",kind:"skill",limit:50}).skills.some(s=>s.id===id),id);
  assert.equal(listSkills({query:"核验改动",phase:"design"}).total,0,"a known claim does not turn into a design method");
  assert.equal(listSkills({query:"对比多种方案",phase:"verify"}).total,0,"candidate competition is not verification");
  const missing=listSkills({query:"unrelated-astronomy-example",kind:"skill"});
  assert.equal(missing.total,0);
  assert.match(missing.guidance,/Omit query/);
  assert.ok(listSkills({kind:"skill"}).total>0,"an empty search is recoverable by browsing");
});

test("web performance checks have a single owned source and join only selected workflows",async()=> {
  const id="governance/web-performance-regression",path="docs/skills/web-performance-regression/SKILL.md";
  const skill=getSkill({name:id}),content=readFileSync(path,"utf8").replaceAll("\r\n","\n");
  assert.equal(skill.source.path,path);
  assert.equal(skill.invocation,"task_matched");
  assert.equal(skill.mode,"read_only");
  assert.equal(skill.content,content);
  assert.equal(skill.sha256,createHash("sha256").update(content).digest("hex"));
  assert.equal(readResource({path:skill.path}).source,"governance-mcp");
  assert.equal(readMcpResource(skill.uri).contents[0].text,content);
  assert.deepEqual(listSkills({plugin:"governance",query:id}).skills.map(s=>s.id),[id]);
  assert.ok(listSkillInputSchema.properties.plugin.enum.includes("governance"));
  const state=fixture(),options={github:state.get};
  for(const task of ["investigate","feature","fix","refactor","review","performance"]) {
    const input={repository:state.repository,task};
    const {plan}=await govern(input,options);
    assert.ok(plan.conditional.some(rule=>rule.skill===id),task);
    assert.ok(!plan.steps.some(step=>step.skill===id),task);
    const selected=await govern({...input,additionalSkills:[id]},options);
    const steps=selected.plan.steps,position=steps.findIndex(step=>step.skill===id);
    assert.ok(position>=0 && position<steps.findIndex(step=>step.skill===plan.primarySkill),task);
    assert.deepEqual(Object.keys(steps[position].outputs),["affected_paths","lifecycle_evidence","regression_checks"]);
    assert.equal(selected.checkpoint.skillVersions[id],skill.sha256);
    assert.ok(selected.plan.execution.dependencies.some(d=>d.path===skill.path && d.sha256===skill.sha256));
  }
});

test("ranked search remains deterministic, paginated and validates phase filters",()=> {
  const ids=[];
  for(let offset=0;;) {
    const page=listSkills({query:"review",limit:3,offset});
    ids.push(...page.skills.map(s=>s.id));
    if(!page.hasMore) break;
    offset=page.nextOffset;
  }
  assert.deepEqual(ids,listSkills({query:"review",limit:50}).skills.map(s=>s.id));
  assert.equal(ids.length,new Set(ids).size);
  assert.equal(listSkills({query:"review",kind:"skill"}).skills[0].id,"pstack/interrogate","a broad review query must not rank shipping first");
  assert.equal(listSkills({query:"PSTACK/WHY"}).skills[0].id,"pstack/why");
  assert.ok(listSkills({query:"verify",kind:"skill"}).skills.some(s=>s.id==="pstack/create-verification-skill"));
  assert.ok(listSkills({query:"browser_control",kind:"skill"}).skills.some(s=>s.id==="cursor-team-kit/control-ui"));
  assert.ok(listSkills({query:"　",phase:"design"}).skills.every(s=>s.selection.phases.includes("design")));
  assert.ok(skillCatalog.every(s=>!Object.hasOwn(s,"match")),"query scores must not mutate the shared catalog");
  assert.throws(()=>listSkills({phase:"unknown"}));
  assert.throws(()=>listSkills({phase:["review"]}));
});

test("no-prose separates enforcement and an evidenced early stop from the blinded evaluation",async()=> {
  const id="pstack/no-prose",skill=getSkill({name:id,capabilities:[]});
  assert.equal(skill.invocation,"explicit");
  assert.equal(skill.mode,"workspace_write");
  assert.deepEqual(skill.execution.missing,["command_execution"]);
  assert.deepEqual(skill.requiredOutputs,["claim_inventory","enforcement_evidence","early_stop"]);
  const state=fixture(),options={github:state.get},input={repository:state.repository,additionalSkills:[id]};
  await assert.rejects(govern({...input,task:"review"},options),/Read-only/);
  const {plan}=await govern({...input,task:"correct"},options);
  const dependencies=plan.execution.dependencies.filter(d=>d.requiredBy.includes(id));
  const principle=dependencies.find(d=>d.path==="pstack/skills/principle-encode-lessons-in-structure/SKILL.md");
  assert.equal(principle.readWith.tool,"governance_get_skill");
  assert.ok(!dependencies.some(d=>d.path.endsWith("/eval.md")));
  const target={repository:state.repository,capabilities:["command_execution"]};
  const start=await govern({...target,task:"no_prose"},options);
  const outputs=skill.requiredOutputs.map(name=>({name,summary:"Only short operational rules remain",evidence:["audit/"+name]}));
  const record=outputs=>govern({...target,action:"record",checkpoint:start.checkpoint,
    report:{summary:"Structural checks",steps:[{skill:id,sha256:skill.sha256,status:"completed",outputs}]}},options);
  assert.deepEqual((await record(outputs.slice(0,2))).reportValidation.missing[0].outputs,["early_stop"]);
  const saved=await record(outputs);
  assert.equal(saved.status,"caller_reported");
  const change=await govern({...target,action:"replan",task:"no_prose_eval",checkpoint:saved.checkpoint,
    replanReason:"Remaining prose needs a blinded comparison"},options);
  assert.deepEqual(change.replan.modified,[id]);
  assert.deepEqual(change.replan.reused,[]);
  assert.equal(change.execution.status,"capability_required");
  assert.equal(change.next.arguments.task,"no_prose_eval");
});

test("instruction audits bind nested rules to the target and stay read-only through skill lookup and resume",async()=> {
  const state=fixture(),options={github:state.get},task="no_prose_audit";
  const paths=["CLAUDE.md","lib/AGENTS.md",".cursor/rules/ui.mdc",".codex/skills/style/SKILL.md",".agents/skills/build/SKILL.md"];
  for(const path of [...paths,".cursor/agent-transcripts/private.json","src/main.js"])state.projectSkills[path]="fixture";
  const input={repository:state.repository,task,capabilities:[],pullRequest:state.pullRequest};
  const start=await govern({...input,action:"start"},options);
  const [step]=start.plan.steps;
  assert.equal(step.mode,"read_only");
  assert.equal(start.skills[0].mode,"read_only");
  assert.deepEqual(start.execution.required,["repository_read"]);
  assert.deepEqual(getSkill(start.next.arguments).usage.outputs,step.outputs);
  assert.equal(getSkill(step.readWith.arguments).mode,"read_only");
  assert.deepEqual(Object.keys(step.outputs),["claim_inventory","audit_findings"]);
  assert.ok(state.calls.includes(`repos/${state.repository}/git/trees/${state.revision}?recursive=1`));
  assert.equal(start.plan.instructionDiscovery.matches,paths.length);
  for(const path of paths) {
    const args=start.instructions.find(file=>file.path===path).readWith.arguments;
    assert.equal(args.expectedRevision,state.revision);
    assert.equal(args.expectedBaseRevision,state.baseRevision);
    assert.equal((await readContext(args,options)).content,"fixture");
  }
  assert.ok(!start.instructions.some(file=>file.path.includes("private.json")));
  state.truncated=true;
  const resumed=await govern({repository:state.repository,pullRequest:state.pullRequest,action:"resume",checkpoint:start.checkpoint},options);
  assert.equal(resumed.plan.instructionDiscovery.truncated,true);
  assert.deepEqual(resumed.next.arguments.task,task);
  state.calls.length=0;
  const recorded=await govern({...input,action:"record",checkpoint:start.checkpoint,report:{summary:"Partial inventory"}},options);
  assert.equal(recorded.status,"report_incomplete");
  assert.ok(!state.calls.some(path=>path.includes("/git/trees/")));
  state.truncated=false;
  for(let i=0;i<100;i++)state.projectSkills["pkg"+i+"/AGENTS.md"]="nested";
  const bounded=await govern(input,options);
  assert.equal(bounded.plan.instructionDiscovery.truncated,true);
  assert.equal(bounded.plan.instructionDiscovery.matches,paths.length+100);
  assert.equal(bounded.instructions.length,103);
  await assert.rejects(govern({...input,additionalSkills:["pstack/no-comments"]},options),/Read-only/);
  assert.throws(()=>getSkill({name:"pstack/correct",task}),/primary skill/);
});

test("Eval uses host evidence and no-prose requires distinct trial references across all three arms",async()=> {
  const input={repository:"example/eval",externalContext:{revision:"9".repeat(40),evidence:["local/list"],
    files:[{path:".claude/skills/dev/SKILL.md",content:"project rules"}]}};
  const capabilities=["command_execution","subagents","multiple_models","current_session_transcript"];
  const paired=await govern({...input,task:"eval",capabilities});
  assert.equal(paired.execution.status,"reported_available");
  assert.equal(paired.plan.execution.dependencies.find(d=>d.path==="pstack/skills/poteto-mode/SKILL.md").readWith.arguments.task,"eval");
  assert.equal(paired.routing.playbook.arguments.path,"pstack/skills/poteto-mode/playbooks/eval.md");
  assert.deepEqual(getSkill(paired.next.arguments).usage.outputs,paired.plan.steps[0].outputs);
  const start=await govern({...input,task:"no_prose_eval",capabilities});
  assert.equal(start.status,"capability_required");
  assert.deepEqual(start.execution.missing,["cross_vendor_models"]);
  assert.equal(start.instructions[0].readWith.action,"read_local_fixed_context");
  assert.equal(start.plan.instructionDiscovery.source,"caller_files");
  assert.ok(start.plan.execution.mappings.some(m=>m.capability==="cross_vendor_models" && m.required && m.status==="unavailable"));
  const [step]=start.plan.steps,skill=getSkill(step.readWith.arguments);
  assert.deepEqual(skill.requiredOutputs,Object.keys(step.outputs));
  assert.deepEqual(skill.requirements,start.execution.required);
  const book=start.plan.execution.dependencies.find(d=>d.path===start.routing.playbook.arguments.path);
  assert.equal(book.sha256,readResource(book.readWith.arguments).sha256);
  assert.ok(start.plan.execution.dependencies.some(d=>d.path==="pstack/skills/arena/SKILL.md"));
  const outputs=skill.requiredOutputs.map(name=>({name,summary:name,evidence:step.trials.arms.includes(name)?
    [1,2,3].map(i=>"trace/"+name+"#"+i):["audit/"+name]}));
  const report={summary:"Blinded comparison",steps:[{skill:step.skill,sha256:step.sha256,status:"completed",outputs}]};
  const request={...input,action:"record",checkpoint:start.checkpoint,report};
  const unavailable=await govern({...request,capabilities});
  assert.equal(unavailable.status,"capability_required");
  assert.equal(unavailable.receipt.audit.status,"blocked");
  assert.equal(unavailable.reportValidation.status,"incomplete");
  assert.equal(unavailable.completion.status,"methods_pending");
  assert.equal(unavailable.next.arguments.task,"no_prose_eval");
  assert.match(unavailable.next.instructions,/resubmit/);
  capabilities.push("cross_vendor_models");
  const refreshed=await govern({...input,capabilities,action:"status",checkpoint:unavailable.checkpoint});
  assert.equal(refreshed.reportValidation.status,"incomplete");
  const complete=await govern({...request,capabilities});
  assert.equal(complete.status,"caller_reported");
  assert.equal(complete.receipt.audit.status,"complete");
  assert.equal(complete.independentlyVerified,false);
  const undeclared=await govern({...request,checkpoint:complete.checkpoint});
  assert.equal(undeclared.status,"capability_required");
  assert.equal(undeclared.receipt.codeGovernance.status,"methods_pending");
  assert.equal(report.steps[0].status,"completed");
  const explicitlyBlocked=structuredClone(report);
  Object.assign(explicitlyBlocked.steps[0],{status:"blocked",blockedOn:"audit"});
  const held=await govern({...request,capabilities,report:explicitlyBlocked});
  assert.equal(held.receipt.codeGovernance.status,"methods_pending");
  const third=outputs.find(out=>out.name==="minimal_root");
  delete third.evidence;
  third.evidenceRefs=["r1","r2","r3"];
  report.evidence=third.evidenceRefs.map(id=>({id,reference:"trace/"+id,summary:id,kind:"result"}));
  assert.equal((await govern({...request,capabilities})).status,"caller_reported");
  report.evidence[2].reference="trace/full_instructions#1";
  const reused=await govern({...request,capabilities});
  assert.equal(reused.status,"report_incomplete");
  assert.equal(reused.reportValidation.missing[0].reason,"insufficient_distinct_trials");
  assert.deepEqual(reused.reportValidation.missing[0].outputs,["minimal_root"]);
  assert.equal(reused.next.arguments.task,"no_prose_eval");
  outputs.splice(outputs.findIndex(out=>out.name==="blind_judgment"),1);
  assert.ok((await govern({...request,capabilities})).reportValidation.missing[0].outputs.includes("blind_judgment"));
});

test("Lean statechart discovery exposes its complete interpreter pack and separate verification boundary",()=> {
  const skill=getSkill({name:"pstack/statechart"});
  assert.equal(skill.source.version,"0.15.51");
  assert.match(skill.content,/Copy the Lake package into a temporary folder/);
  assert.match(skill.usage.caveats.join("\n"),/复制到临时目录/);
  assert.match(skill.usage.caveats.join("\n"),/<style>.*<svg>/);
  assert.match(readResource({path:"references/render.md",relativeTo:skill.path}).content,/first inside the root .*<svg>/);
  assert.match(skill.content,/FILE\.lean THEOREM/);
  assert.match(skill.usage.caveats.join("\n"),/4\.34\.1.*4\.36\.0/);
  assert.match(skill.usage.caveats.join("\n"),/STATECHART_LEAN_REPLAY.*STATECHART_LEAN_EXTRACT_CMD/);
  assert.match(skill.usage.outputs.real_code_replay,/Lean不产生状态反例/);
  for(const path of ["scripts/lean/Extract.lean","scripts/lean/run.ts","scripts/lean/toolchain.ts",
    "scripts/lean/pipeline.ts","scripts/lean/frontends/facts.ts","scripts/lean/passes/check.ts",
    "scripts/test/lean-corpus/WithSorry/facts.json"]) {
    const resource=readResource({path,relativeTo:skill.path,limit:997});
    assert.equal(resource.type,"file",path);
    assert.ok(resource.sha256 && resource.content,path);
  }
});

test("relative playbooks, templates, scripts, images and long resources are readable without executing them",()=> {
  const mode=getSkill({name:"pstack/poteto-mode"});
  const book=readResource({path:"playbooks/bug-fix.md",relativeTo:mode.path});
  assert.match(book.content,/Reproduce it yourself/);
  const creator=getSkill({name:"pstack/create-verification-skill"});
  const directory=readResource({path:"references/feature-map-example",relativeTo:creator.path,limit:1});
  assert.equal(directory.type,"directory");
  assert.equal(directory.hasMore,true);
  assert.equal(readResource({path:directory.path,offset:directory.nextOffset,limit:1}).offset,1);
  assert.match(readResource({path:"pstack/skills/create-verification-skill/references/feature-map-example/search.md"}).content,/search/i);
  const path="pstack/skills/statechart/scripts/run.ts";
  const chunks=[];
  for(let offset=0;;){
    const page=readResource({path,offset,limit:997});chunks.push(page.content);
    if(!page.hasMore) break;
    offset=page.nextOffset;
  }
  assert.equal(createHash("sha256").update(chunks.join("")).digest("hex"),readResource({path}).sha256);
  assert.equal(readMcpResource(readResource({path}).uri).contents[0].text,chunks.join(""));
  const image=readResource({path:"pstack/assets/logo.png"});
  assert.equal(image.mimeType,"image/png");
  assert.equal(createHash("sha256").update(Buffer.from(image.content,"base64")).digest("hex"),image.sha256);
  assert.equal(readMcpResource(image.uri).contents[0].blob,image.content);
  assert.match(readResource({path:"pstack/skills/statechart/scripts/run.ts"}).content,/tla2tools.*1\.7\.4/);
  assert.equal(readResource({path:"pstack/skills/poteto-mode/scripts/watch-pr/watch-pr"}).mode,"100755");
});

test("client documentation links resolve through the same paginated and hashed resource API",()=> {
  const client=readResource({path:"governance/client.md"});
  const links=[...client.content.matchAll(/\]\(([^)]+)\)/g)].map(match=>match[1]).filter(path=>!/^https?:/.test(path));
  assert.ok(links.includes("governance-workflow.md#上下文失败与外部续接"));
  for(const path of [...links,"project-verification.md","README.md","development.md","deployment.md"]) {
    let offset=0,resource; const chunks=[];
    do {
      resource=readResource({path,relativeTo:client.path,offset,limit:997}); chunks.push(resource.content); offset=resource.nextOffset;
    } while(resource.hasMore);
    const content=chunks.join("");
    assert.equal(createHash("sha256").update(content).digest("hex"),resource.sha256);
    assert.equal(resource.source,"governance-mcp");
    assert.equal(readMcpResource(resource.uri).contents[0].text,content);
  }
  const workflow=readResource({path:"governance-workflow.md",relativeTo:client.path});
  assert.equal(readResource({path:"skill-client.md",relativeTo:workflow.path}).sha256,client.sha256);
  const runner=readResource({path:"verify-project.mjs"});
  assert.equal(readResource({path:"../scripts/verify-project.mjs",relativeTo:"governance/project-verification.md"}).sha256,runner.sha256);
  assert.equal(readMcpResource(runner.uri).contents[0].text,readFileSync("scripts/verify-project.mjs","utf8").replaceAll("\r\n","\n"));
  const first=readResource({path:"governance",limit:1});
  assert.equal(first.entries[0].type,"file");
  assert.match(first.entries[0].sha256,/^[a-f0-9]{64}$/);
  assert.ok(first.entries[0].bytes>0);
  assert.ok(readResource({path:"governance",offset:first.nextOffset,limit:50}).entries.some(entry=>entry.path.endsWith("project-verification.md")));
});

test("standard resources paginate completely, preserve legacy URIs and refuse invalid paths and cursors",()=> {
  const seen=[];let cursor;
  do {const page=listResources(cursor);seen.push(...page.resources.map(r=>r.uri));cursor=page.nextCursor;} while(cursor);
  assert.equal(seen.length,librarySummary.skills+13);
  assert.equal(new Set(seen).size,seen.length);
  assert.equal(readMcpResource("governance://skills/correct").contents[0].text,getSkill({name:"correct"}).content);
  assert.throws(()=>listResources(Buffer.from(JSON.stringify({version:"0".repeat(64),offset:30})).toString("base64url")),/Stale/);
  assert.throws(()=>listResources(Buffer.from("null").toString("base64url")),/invalid resource cursor/);
  assert.throws(()=>readMcpResource("governance://library/%invalid"),/Malformed resource URI/);
  for(const path of ["../policy.json","pstack/../../.env","C:/secret","pstack\\README.md","constructor","__proto__",".git/config"])
    assert.throws(()=>readResource({path}),undefined,path);
  assert.throws(()=>readResource({path:"../../../policy.json",relativeTo:"pstack/skills/correct/SKILL.md"}));
  assert.throws(()=>readResource({path:"README.md",relativeTo:".git/config"}));
  assert.throws(()=>listSkills({limit:0}));
  assert.throws(()=>getSkill({name:"correct",capabilities:["command_execution","command_execution"]}));
});

test("verification routes are based on project evidence, with safe handling of incomplete discovery",async()=> {
  const empty=fixture(),input={target:empty.repository,action:"start",task:"verify"};
  const create=await govern(input,{github:empty.get});
  assert.equal(create.routing.primarySkill,"pstack/create-verification-skill");
  assert.equal(create.verification.status,"complete");
  assert.deepEqual(create.verification.candidates,[]);
  const state=fixture();
  state.projectSkills={".agents/skills/control-app/SKILL.md":"---\nname: control-app\n---\n## Launch\nnode app.mjs\n## Drive\nUse the documented commands.",
    ".agents/skills/control-app/features/README.md":"Feature map"};
  const maintain=await govern({...input,task:"maintain"},{github:state.get});
  assert.equal(maintain.routing.primarySkill,"pstack/maintain-verification-skill");
  assert.equal(maintain.verification.candidates[0].path,".agents/skills/control-app/SKILL.md");
  assert.equal(maintain.verification.candidates[0].executionVerified,false);
  state.projectSkills={".codex/skills/check-lease/SKILL.md":"# Check lease\nCovered code and invariant; sync commit.\n```sh\njava tlc2.TLC Lease.tla\n```"};
  const formal=await govern({...input,task:"formal_verify"},{github:state.get});
  assert.equal(formal.routing.primarySkill,"pstack/maintain-formal-verification-skill");
  assert.equal((await govern({...input,task:"formal_verify"},{github:empty.get})).routing.primarySkill,"pstack/create-formal-verification-skill");
  state.truncated=true;
  const incomplete=await govern(input,{github:state.get});
  assert.equal(incomplete.status,"context_required");
  assert.equal(incomplete.routing.primarySkill,"pstack/how");
  assert.equal(incomplete.verification.reason,"github_tree_truncated");
  state.truncated=false;
  state.projectSkills={".agents/skills/核验/SKILL.md":"## 启动\n启动真实应用。\n## 驱动\n核对界面。",
    ".agents/skills/核验/features/README.md":"现有功能地图"};
  const uncertain=await govern(input,{github:state.get});
  assert.equal(uncertain.status,"context_required","an unrecognized project skill must not be treated as proof of absence");
  assert.equal(uncertain.verification.reason,"project_skills_need_client_classification");
  assert.equal(uncertain.verification.inspected[0].path,".agents/skills/核验/SKILL.md");
  state.truncated=true;
  state.projectSkills={"custom/check-app/SKILL.md":"## Launch\nRun app.\n## Drive\nExercise feature.","custom/check-app/features/README.md":"Map"};
  state.calls=[];
  const direct=await govern({...input,verificationPath:"custom/check-app/SKILL.md"},{github:state.get});
  assert.equal(direct.routing.primarySkill,"pstack/maintain-verification-skill");
  assert.ok(!state.calls.some(p=>p.includes("/git/trees/")),"an explicit path must not depend on a complete giant repository tree");
});

test("review, fix and resume keep their intended workflow and report unavailable capabilities",async()=> {
  const state=fixture(),base={target:state.repository,action:"start"},options={github:state.get};
  const review=await govern({...base,task:"review",capabilities:[]},options);
  assert.equal(review.routing.primarySkill,"pstack/interrogate");
  assert.equal(review.status,"capability_required");
  assert.ok(review.execution.missing.includes("multiple_models"));
  assert.match(getSkill({name:review.routing.primarySkill}).content,/Do not apply fixes/);
  const fix=await govern({...base,task:"fix"},options);
  assert.match(readResource(fix.routing.playbook.arguments).content,/Reproduce it yourself/);
  assert.equal(fix.checkpoint.task,"fix");
  const resumed=await govern({...base,action:"resume",checkpoint:fix.checkpoint},options);
  assert.equal(resumed.task,"fix");
  assert.equal(resumed.status,"in_progress");
  assert.equal(resumed.routing.playbook.arguments.path,fix.routing.playbook.arguments.path);
  assert.ok(state.calls.every(p=>!p.includes("dispatches")));
});

test("changing a referenced resource invalidates coverage while the selected Skill and target stay identical",async t=> {
  const scratch=mkdtempSync(resolve(tmpdir(),"governance-library-release-"));
  assert.ok(scratch.startsWith(resolve(tmpdir(),"governance-library-release-")));
  t.after(()=>rmSync(scratch,{recursive:true,force:true}));
  for(const file of ["skill-library.json","skill-contracts.json","README.md"]) cpSync(file,resolve(scratch,file));
  for(const dir of ["pstack","plugins","src","scripts"]) cpSync(dir,resolve(scratch,dir),{recursive:true});
  cpSync("docs",resolve(scratch,"docs"),{recursive:true});
  const dependency="pstack/skills/create-verification-skill/references/feature-map-example/search.md";
  const updated=Buffer.concat([readFileSync(resolve(scratch,dependency)),Buffer.from("\nFixture release changes this example.\n")]);
  writeFileSync(resolve(scratch,dependency),updated);
  const manifest=JSON.parse(readFileSync(resolve(scratch,"skill-library.json"),"utf8"));
  manifest.files[dependency]={...manifest.files[dependency],bytes:updated.length,sha256:createHash("sha256").update(updated).digest("hex"),
    blob:createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${updated.length}\0`),updated])).digest("hex")};
  writeFileSync(resolve(scratch,"skill-library.json"),JSON.stringify(manifest));
  const child=spawnSync(process.execPath,["--input-type=module","-e",`import{libraryVersion,readGovernanceSkill}from${JSON.stringify(pathToFileURL(resolve(scratch,"src/skills.mjs")).href)};console.log(JSON.stringify({version:libraryVersion,sha:readGovernanceSkill("poteto-mode").sha256}));`],{encoding:"utf8"});
  assert.equal(child.status,0,child.stderr);
  const release=JSON.parse(child.stdout);
  assert.notEqual(release.version,libraryVersion);
  assert.equal(release.sha,getSkill({name:"poteto-mode"}).sha256);
  const documentPath=resolve(scratch,"docs/governance-workflow.md");
  const documentText=readFileSync(documentPath,"utf8");
  writeFileSync(documentPath,documentText.replace(/\r?\n/g,"\r\n"));
  const windowsChild=spawnSync(process.execPath,["--input-type=module","-e",`import{libraryVersion}from${JSON.stringify(pathToFileURL(resolve(scratch,"src/skills.mjs")).href)};console.log(libraryVersion);`],{encoding:"utf8"});
  assert.equal(windowsChild.status,0,windowsChild.stderr);
  assert.equal(windowsChild.stdout.trim(),release.version,"line endings alone must not change the owned-resource identity");
  writeFileSync(documentPath,readFileSync(documentPath,"utf8")+"\nFixture changes only the service-owned workflow documentation.\n");
  const documentChild=spawnSync(process.execPath,["--input-type=module","-e",`import{libraryVersion,readGovernanceSkill}from${JSON.stringify(pathToFileURL(resolve(scratch,"src/skills.mjs")).href)};console.log(JSON.stringify({version:libraryVersion,sha:readGovernanceSkill("poteto-mode").sha256}));`],{encoding:"utf8"});
  assert.equal(documentChild.status,0,documentChild.stderr);
  const documentRelease=JSON.parse(documentChild.stdout);
  assert.notEqual(documentRelease.version,release.version,"changing only owned documentation must invalidate the library identity");
  assert.equal(documentRelease.sha,release.sha);
  const state=fixture(),input={target:state.repository,action:"start"},options={github:state.get};
  const first=await govern(input,options);
  const previous={...first.checkpoint,libraryVersion:release.version,summary:"Prior coverage"};
  const resumed=await govern({...input,action:"resume",checkpoint:previous},options);
  assert.equal(resumed.status,"context_changed");
  assert.equal(resumed.previousCoverage,"unverified");
  assert.equal(resumed.previousCheckpoint.summary,"Prior coverage");
  assert.equal(resumed.checkpoint.summary,undefined);
  const {govern:updatedWorkflow}=await import(pathToFileURL(resolve(scratch,"src/coordinator.mjs")));
  const explicit=await govern({...input,checkSelection:{mode:"custom",scope:first.selection.scope,items:["B7"]}},options);
  const observed=await govern({...input,action:"record",checkpoint:explicit.checkpoint,
    report:{summary:"Observed original checks",checkResults:observedChecks(explicit.checkpoint)}},options);
  assert.equal(observed.checkValidation.status,"complete");
  const renewed=await updatedWorkflow({...input,action:"resume",checkpoint:observed.checkpoint},options);
  assert.equal(renewed.status,"context_changed");
  assert.equal(renewed.selection.status,"confirmed");
  assert.deepEqual(renewed.selection.ids,explicit.selection.ids);
  assert.equal(renewed.next.tool,"governance_get_skill");
  assert.equal(renewed.checkValidation.passed,0);
});

test("invalid targets, conflicting identities and traversal are rejected before file access",async()=> {
  for(const target of ["https://example.com/a/b","https://github.com/a/b/pull/0","https://user:pass@github.com/a/b","a/../b"]) {
    assert.throws(()=>normalizeTarget({target}));
  }
  assert.throws(()=>normalizeTarget({target:"https://github.com/a/b/pull/1",pullRequest:2}));
  assert.throws(()=>normalizeTarget({target:"a/b",repository:"c/d"}));
  const state=fixture();
  await assert.rejects(readContext({target:state.repository,path:"../secret"},{github:state.get}));
  assert.ok(state.calls.every(path=>!path.includes("secret")));
  await assert.rejects(govern({target:state.repository,command:"anything"},{github:state.get}));
});

test("key-authenticated MCP and REST expose generic targets, complete Skills and context",async t=> {
  const state=fixture(),nativeFetch=globalThis.fetch;
  globalThis.fetch=async(url,options)=> {
    if(String(url).startsWith("https://api.github.com/")) return Response.json(await state.get(String(url).slice("https://api.github.com/".length)));
    return nativeFetch(url,options);
  };
  t.after(()=>{globalThis.fetch=nativeFetch;});
  const handler=async route=>(await import(pathToFileURL(resolve(process.env.PREVIEW_OUTPUT
    ? `${process.env.PREVIEW_OUTPUT}/functions/api/${route}.func/api/${route}.mjs` : `api/${route}.mjs`)))).default;
  const [rest,mcp]=await Promise.all(["workflow","mcp"].map(handler));
  const token=randomBytes(32).toString("hex");
  process.env.GOVERNANCE_KEY_SHA256=createHash("sha256").update(token).digest("hex");
  const server=createServer((req,res)=>(req.url==="/api/mcp"?mcp:rest)(req,res));
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const post=(path,data,key=token)=>nativeFetch(`http://127.0.0.1:${server.address().port}/api/${path}`,{method:"POST",
    headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},body:JSON.stringify(data)});
  const rpc=async(method,params)=>(await post("mcp",{jsonrpc:"2.0",id:1,method,params})).json();
  assert.equal((await post("mcp",{},"incorrect")).status,401);
  const initialization=(await rpc("initialize",{})).result;
  assert.match(initialization.instructions,/governance_list_skills/);
  assert.match(initialization.instructions,/selection\.useWhen/);
  const descriptors=(await rpc("tools/list",{})).result.tools;
  for(const name of ["governance_workflow","governance_read_context"]) {
    const schema=descriptors.find(tool=>tool.name===name).inputSchema;
    assert.equal(schema.type,"object");assert.ok(schema.properties.repository);
    for(const key of ["oneOf","anyOf","allOf"])assert.equal(schema[key],undefined);
  }
  const workflowSchema=descriptors.find(tool=>tool.name==="governance_workflow").inputSchema;
  assert.ok(workflowSchema.properties.action.enum.includes("record"));
  assert.deepEqual(workflowSchema.properties.report.required,["summary"]);
  assert.ok(workflowSchema.properties.externalContext.properties.baseRevision.pattern);
  assert.ok(descriptors.find(tool=>tool.name==="governance_read_context").inputSchema.properties.section.enum.includes("ci"));
  const discovery=descriptors.find(tool=>tool.name==="governance_list_skills");
  assert.match(discovery.description,/Use when choosing/);
  assert.ok(discovery.inputSchema.properties.phase.enum.includes("review"));
  assert.equal(discovery.inputSchema.properties.responseMode.default,"full");
  assert.match(initialization.instructions,/responseMode=compact/);
  const small=await rpc("tools/call",{name:"governance_list_skills",arguments:{query:"CI",responseMode:"compact"}});
  assert.deepEqual(JSON.parse(small.result.content[0].text),small.result.structuredContent);
  assert.equal(small.result.structuredContent.total,2);
  assert.equal(small.result.structuredContent.skills[0].source,undefined);
  const typo=await rpc("tools/call",{name:"governance_get_skill",arguments:{name:"pstack/verify-this"}});
  assert.equal(typo.error.code,-32602);
  assert.equal(typo.error.data.suggestions[0].arguments.name,"cursor-team-kit/verify-this");
  const request={target:"https://github.com/another/project/pull/37",action:"start",checkSelection:testChoice};
  const first=await (await post("workflow",request)).json();
  const second=(await rpc("tools/call",{name:"governance_workflow",arguments:request})).result.structuredContent;
  assert.deepEqual(first,second);
  assert.equal(first.status,"in_progress");
  const skill=(await rpc("tools/call",{name:"governance_get_skill",arguments:{name:"correct",target:request.target}})).result.structuredContent;
  assert.match(skill.content,/# Correct/);
  const resource=(await rpc("resources/read",{uri:skill.uri})).result.contents[0];
  assert.equal(resource.text,skill.content);
  const call=async(name,args)=>{
    const result=await rpc("tools/call",{name,arguments:args});
    assert.ok(!result.error&&!result.result?.isError,JSON.stringify(result));
    return result.result.structuredContent;
  };
  const review=await call("governance_workflow",{...request,task:"review",capabilities:["subagents","command_execution"]});
  const architectureRequest={...request,task:"architecture_refactor",capabilities:["command_execution","subagents","current_session_transcript","cross_vendor_models"]};
  const architecture=await call("governance_workflow",architectureRequest);
  assert.deepEqual(architecture,await (await post("workflow",architectureRequest)).json());
  assert.equal(architecture.routing.primarySkill,"pstack/figure-it-out");
  assert.ok(architecture.plan.steps.find(step=>step.skill==="pstack/figure-it-out").outputs.architecture_acceptance);
  const cleanupRequest={...architectureRequest,task:"repository_cleanup"};
  const cleanup=await call("governance_workflow",cleanupRequest);
  assert.deepEqual(cleanup,await (await post("workflow",cleanupRequest)).json());
  assert.equal(cleanup.routing.primarySkill,"pstack/figure-it-out");
  assert.ok(cleanup.plan.steps.find(step=>step.skill==="pstack/figure-it-out").outputs.coverage_matrix);
  const report={summary:"Reviewed the fixed target; another model is still unavailable."};
  const recording={target:request.target,action:"record",checkpoint:review.checkpoint,report};
  const recorded=await (await post("workflow",recording)).json();
  assert.deepEqual(await call("governance_workflow",recording),recorded);
  assert.equal(recorded.status,"capability_required");
  assert.deepEqual(recorded.execution.missing,["multiple_models"]);
  assert.equal(recorded.reportSource,"caller_reported");
  assert.equal(recorded.checkpoint.summary,report.summary);
  assert.equal(recorded.responseMode,"compact");assert.equal(recorded.plan,undefined);
  assert.ok(recorded.receipt.blockers.some(item=>item.capability==="multiple_models"));
  const compactStatus=await call("governance_workflow",{target:request.target,action:"status",checkpoint:recorded.checkpoint});
  assert.equal(compactStatus.checkpointUnchanged,true);assert.equal(compactStatus.checkpoint,undefined);
  const fullStatus=await call("governance_workflow",{target:request.target,action:"status",responseMode:"full",checkpoint:recorded.checkpoint});
  assert.ok(fullStatus.plan.steps.length);
  const replanned=await call("governance_workflow",{target:request.target,action:"replan",task:"refactor",checkSelection:testChoice,checkpoint:recorded.checkpoint,replanReason:"Change the method scope explicitly"});
  assert.equal(replanned.status,"replanned");assert.equal(replanned.checkpoint.task,"refactor");
  const sharedStart=await call("governance_workflow",{target:request.target,action:"start",task:"explain",capabilities:["subagents"],checkSelection:testChoice});
  const sharedReport={summary:"Transport fixture",evidence:[{id:"entry",kind:"observation",summary:"Observed entry",reference:"fixture/entry.mjs:1"}],
    steps:sharedStart.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",outputs:Object.keys(step.outputs).map(name=>({name,evidenceRefs:["entry"]}))}))};
  const sharedRecorded=await call("governance_workflow",{target:request.target,action:"record",capabilities:["subagents"],checkpoint:sharedStart.checkpoint,report:sharedReport});
  assert.equal(sharedRecorded.reportValidation.status,"complete");assert.equal(sharedRecorded.independentlyVerified,false);
  const recovery=await call("governance_workflow",{target:request.target,action:"status",responseMode:"recovery",checkpoint:sharedRecorded.checkpoint});
  assert.equal(recovery.format,"governance-recovery/1");assert.equal(recovery.request.checkpoint.steps[0].status,"completed");
  const unbound={target:request.target,action:"record",report};
  assert.equal((await post("workflow",unbound)).status,400);
  const rejected=await rpc("tools/call",{name:"governance_workflow",arguments:unbound});
  assert.equal(rejected.error.code,-32602);
  assert.match(rejected.error.message,/checkpoint/i);
  assert.equal(rejected.error.data.issues[0].path,"checkpoint");
  const missingSummary={...recording,report:{steps:[],coverage:[]}};
  const restArgumentError=await (await post("workflow",missingSummary)).json();
  const mcpArgumentError=await rpc("tools/call",{name:"governance_workflow",arguments:missingSummary});
  assert.equal(mcpArgumentError.error.message,"report.summary: required");
  assert.deepEqual(mcpArgumentError.error.data,restArgumentError.diagnostics);
  const ids=[];
  for(let offset=0;;){
    const page=await call("governance_list_skills",{offset,limit:11});ids.push(...page.skills.map(s=>s.id));
    if(!page.hasMore) break;
    offset=page.nextOffset;
  }
  assert.equal(ids.length,librarySummary.skills);
  assert.ok(ids.includes("pstack/create-verification-skill"));
  assert.ok(ids.includes("cursor-team-kit/control-ui"));
  const web=await call("governance_get_skill",{name:"governance/web-performance-regression"});
  assert.equal(web.content,getSkill({name:web.id}).content);
  assert.equal((await rpc("resources/read",{uri:web.uri})).result.contents[0].text,web.content);
  assert.ok(!ids.includes("orchestrate/orchestrate"));
  const candidates=await call("governance_list_skills",{query:"代码质量审查",kind:"skill",phase:"review"});
  assert.ok(initialization.instructions.startsWith(candidates.guidance));
  assert.match(initialization.instructions,/governance_check_access/);
  assert.equal(candidates.skills[0].id,"thermos/thermo-nuclear-code-quality-review");
  assert.ok(candidates.skills[0].selection.notWhen && candidates.skills[0].selection.related.length);
  assert.equal(candidates.skills[0].content,undefined);
  const router=await call("governance_get_skill",{name:"pstack/poteto-mode"});
  const book=await call("governance_read_resource",{path:"playbooks/bug-fix.md",relativeTo:router.path});
  assert.match(book.content,/Reproduce it yourself/);
  assert.equal((await rpc("resources/read",{uri:book.uri})).result.contents[0].text,book.content);
  const prose=await call("governance_get_skill",{name:"pstack/no-prose"});
  assert.equal(prose.invocation,"explicit");
  const skillSchema=descriptors.find(tool=>tool.name==="governance_get_skill").inputSchema;
  for(const task of ["no_prose_audit","no_prose","no_prose_eval","eval"]) {
    assert.ok(skillSchema.properties.task.enum.includes(task));
    assert.ok(workflowSchema.properties.task.enum.includes(task));
    const args={...request,task,capabilities:["command_execution"]};
    const run=await call("governance_workflow",args);
    assert.deepEqual(run,await (await post("workflow",args)).json());
    const scoped=await call("governance_get_skill",{...run.next.arguments,knownHashes:[prose.sha256]});
    assert.equal(scoped.mode,task==="no_prose_audit"?"read_only":"workspace_write");
    assert.equal(scoped.contentUnchanged,task==="eval"?undefined:true);
    assert.deepEqual(scoped.usage.outputs,run.plan.steps[0].outputs);
    assert.deepEqual(scoped.execution.missing,run.execution.missing);
  }
  const evaluation=await call("governance_read_resource",{path:"../poteto-mode/playbooks/eval.md",relativeTo:prose.path});
  assert.equal(evaluation.source.revision,prose.source.revision);
  assert.match(evaluation.content,/negative-control task/);
  assert.match(evaluation.content,/intention-to-treat/);
  const template=await call("governance_read_resource",{path:"pstack/skills/create-verification-skill/references/feature-map-example/search.md"});
  assert.match(template.content,/search/i);
  const image=await call("governance_read_resource",{path:"pstack/assets/logo.png"});
  assert.equal((await rpc("resources/read",{uri:image.uri})).result.contents[0].blob,image.content);
  const allResources=[];let cursor;
  do {const page=(await rpc("resources/list",cursor?{cursor}:{})).result;allResources.push(...page.resources);cursor=page.nextCursor;} while(cursor);
  assert.equal(allResources.length,librarySummary.skills+13);
  assert.ok(allResources.some(resource=>resource.uri===prose.uri));
  for(const uri of ["governance://library/governance/client.md","governance://library/governance/governance-workflow.md","governance://library/governance/project-verification.md"])
    assert.ok(allResources.some(resource=>resource.uri===uri),uri);
  const owned=await call("governance_read_resource",{path:"governance-workflow.md#上下文失败与外部续接",relativeTo:"governance/client.md",limit:997});
  assert.equal(owned.source,"governance-mcp");
  assert.equal(owned.hasMore,true);
  assert.ok((await rpc("resources/read",{uri:owned.uri})).result.contents[0].text.startsWith(owned.content));
  assert.equal((await rpc("resources/templates/list",{})).result.resourceTemplates[0].uriTemplate,"governance://library/{+path}");
  const removed=await rpc("tools/call",{name:"governance_get_skill",arguments:{name:"pr-review-canvas/pr-review-canvas"}});
  assert.equal(removed.error.code,-32602);
  assert.match(removed.error.message,/removed/);
  assert.equal((await rpc("tools/call",{name:"governance_read_resource",arguments:{path:"../policy.json"}})).error.code,-32602);
  const fresh=await call("governance_workflow",{target:state.repository,action:"start",task:"verify",checkSelection:testChoice});
  assert.equal(fresh.routing.primarySkill,"pstack/create-verification-skill");
  assert.equal(fresh.next.arguments.name,"pstack/how");
  assert.match((await call("governance_get_skill",{name:fresh.routing.primarySkill})).content,/Prove the generated skill/);
  const file=(await rpc("tools/call",{name:"governance_read_context",arguments:{target:request.target,path:"AGENTS.md"}})).result.structuredContent;
  assert.match(file.content,/Read project docs/);
  assert.equal((await call("governance_read_context",{target:request.target,section:"ci"})).statuses[0].name,"External CI");
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async(url,options)=>String(url).startsWith("https://api.github.com/repos/example/private")?
    new Response("Never forward upstream response text",{status:404,headers:{"x-github-request-id":"TEST:404"}}):previousFetch(url,options);
  const unavailable={repository:"example/private",pullRequest:221,action:"start",task:"explain"};
  const restFailure=await post("workflow",unavailable);
  assert.equal(restFailure.status,404);
  const diagnostics=await restFailure.json();
  assert.equal(diagnostics.diagnostics.stage,"pull_request");
  const mcpFailure=(await rpc("tools/call",{name:"governance_workflow",arguments:unavailable})).result;
  assert.equal(mcpFailure.isError,true);
  assert.deepEqual(mcpFailure.structuredContent,diagnostics);
  assert.deepEqual(JSON.parse(mcpFailure.content[0].text),diagnostics,"both MCP representations carry the same single payload");
  const offline={...unavailable,externalContext:{revision:"a".repeat(40),baseRevision:"b".repeat(40),evidence:["audit/cli.json"],files:[]}};
  assert.equal((await call("governance_workflow",offline)).context.source,"caller_reported");
  const {action:batchAction,task:batchTask,...offlineTarget}=offline;
  const batch=await (await post("workflow",{targets:[offlineTarget,{repository:state.repository}],action:batchAction,task:batchTask})).json();
  assert.equal(batch.results.length,2);
  assert.equal(batch.summary.contextUnavailable,0);
});


test("task plans require actual research and combine playbook capabilities",async()=> {
  const expected={
    explain:["pstack/how"],rationale:["pstack/why"],review:["pstack/how","pstack/interrogate"],
    fix:["pstack/how","pstack/poteto-mode","cursor-team-kit/verify-this"],
    feature:["pstack/how","pstack/architect","pstack/poteto-mode","cursor-team-kit/verify-this"],
    refactor:["pstack/how","pstack/poteto-mode","cursor-team-kit/verify-this"],
    architecture_refactor:["pstack/how","pstack/architect","pstack/figure-it-out","cursor-team-kit/verify-this"],
    repository_cleanup:["pstack/how","pstack/figure-it-out","thermos/thermos","cursor-team-kit/verify-this"],
    performance:["pstack/how","pstack/benchmark-checklist","pstack/poteto-mode","cursor-team-kit/verify-this"],
    verify:["pstack/how","pstack/create-verification-skill"],
    formal_verify:["pstack/how","pstack/create-formal-verification-skill"],
  };
  const state=fixture(),options={github:state.get};
  for(const [task,skills] of Object.entries(expected)) {
    const result=await govern({repository:state.repository,task,capabilities:[]},options);
    assert.deepEqual(result.plan.steps.map(step=>step.skill),skills,task);
    assert.equal(result.next.arguments.name,skills[0]);
    assert.deepEqual(Object.keys(result.checkpoint.skillVersions),skills);
    if(["fix","feature","refactor","performance"].includes(task)) {
      assert.equal(result.status,"capability_required");
      assert.ok(result.execution.missing.includes("command_execution"),task);
      assert.ok(result.execution.missing.includes("subagents"),task);
      const work=result.plan.steps.find(step=>step.skill==="pstack/poteto-mode");
      assert.ok(work.readBefore.some(resource=>resource.path===result.routing.playbook.arguments.path));
      assert.equal(work.mode,"workspace_write");
    }
  }
  const extra=await govern({repository:state.repository,task:"fix",additionalSkills:["pstack/why","pstack/architect"]},options);
  assert.ok(extra.plan.steps.findIndex(s=>s.skill==="pstack/architect")<extra.plan.steps.findIndex(s=>s.skill==="pstack/poteto-mode"));
  assert.ok(extra.checkpoint.skillVersions["pstack/why"]);
  assert.deepEqual((await govern({repository:state.repository,action:"resume",checkpoint:extra.checkpoint},options)).plan,extra.plan);
  await assert.rejects(govern({repository:state.repository,task:"review",additionalSkills:["pstack/no-comments"]},options),/Read-only/);
  await assert.rejects(govern({repository:state.repository,additionalSkills:null},options));
  assert.equal(getSkill({name:"pstack/architect",capabilities:[]}).execution.status,"reported_available");
});

test("architecture refactors require migration and structural evidence in addition to the original execution contract",async()=> {
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"architecture_refactor"};
  assert.ok(governanceInputSchema.properties.task.enum.includes(input.task));
  const unavailable=await govern({...input,capabilities:["command_execution","subagents"]},options);
  assert.equal(unavailable.routing.primarySkill,"pstack/figure-it-out");
  assert.equal(unavailable.status,"capability_required");
  assert.deepEqual(unavailable.execution.missing,["current_session_transcript","cross_vendor_models"]);
  const legacy=await govern({...input,capabilities:["command_execution","subagents","session_history","multiple_models"]},options);
  assert.deepEqual(legacy.execution.missing,["current_session_transcript","cross_vendor_models"]);
  const capabilities=["command_execution","subagents","current_session_transcript","cross_vendor_models"];
  const start=await govern({...input,action:"start",capabilities},options);
  const work=start.plan.steps.find(step=>step.skill==="pstack/figure-it-out");
  const originalOutputs=getSkill({name:work.skill}).usage.outputs;
  for(const name of Object.keys(originalOutputs)) assert.equal(work.outputs[name],originalOutputs[name],name);
  const architectureOutputs=["behavior_contract","target_architecture","migration_plan","consumer_migration","architecture_acceptance"];
  assert.equal(Object.keys(work.outputs).length,Object.keys(originalOutputs).length+architectureOutputs.length);
  assert.ok(work.readBefore.some(resource=>resource.readWith.arguments.name==="pstack/show-me-your-work"));
  const steps=start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Fixture architecture evidence for "+name,evidence:["fixture://architecture/"+name]}))}));
  const record=reported=>govern({...input,action:"record",capabilities,checkpoint:start.checkpoint,
    report:{summary:"Fixture migration report",steps:reported}},options);
  const generic=structuredClone(steps);
  generic.find(step=>step.skill===work.skill).outputs=generic.find(step=>step.skill===work.skill).outputs.filter(output=>!architectureOutputs.includes(output.name));
  const partial=await record(generic);
  assert.equal(partial.status,"report_incomplete");
  assert.deepEqual(partial.reportValidation.missing[0].outputs,architectureOutputs);
  assert.equal(partial.next.arguments.name,work.skill);
  for(const name of architectureOutputs) {
    const missing=structuredClone(steps);
    const reportedWork=missing.find(step=>step.skill===work.skill);
    reportedWork.outputs=reportedWork.outputs.filter(output=>output.name!==name);
    assert.deepEqual((await record(missing)).reportValidation.missing[0].outputs,[name]);
  }
  const complete=await record(steps);
  assert.equal(complete.status,"caller_reported");
  assert.equal(complete.reportValidation.executionVerified,false);
  assert.equal(complete.independentlyVerified,false);
  assert.equal(complete.next,null);
  const resumed=await govern({...input,action:"resume",capabilities,checkpoint:complete.checkpoint},options);
  assert.deepEqual(resumed.checkpoint.steps,steps);
  assert.deepEqual(resumed.plan,start.plan);
  const local=await govern({...input,task:"refactor",capabilities},options);
  const upgraded=await govern({...input,action:"resume",capabilities,checkpoint:local.checkpoint},options);
  assert.equal(upgraded.status,"context_changed");
  assert.equal(upgraded.previousCheckpoint.task,"refactor");
});

test("repository cleanup requires whole-scope evidence, dual review and declared checks beyond a complete method report",async()=> {
  const state=fixture(),options={github:state.get};
  const capabilities=["command_execution","subagents","current_session_transcript","cross_vendor_models"];
  const input={repository:state.repository,task:"repository_cleanup",capabilities};
  assert.ok(governanceInputSchema.properties.task.enum.includes(input.task));
  const unavailable=await govern({...input,capabilities:["command_execution","subagents"]},options);
  assert.deepEqual(unavailable.execution.missing,["current_session_transcript","cross_vendor_models"]);
  const start=await govern({...input,action:"start"},options);
  assert.equal(start.routing.primarySkill,"pstack/figure-it-out");
  const work=start.plan.steps.find(step=>step.skill===start.routing.primarySkill);
  const original=getSkill({name:work.skill}).usage.outputs;
  for(const [name,description] of Object.entries(original)) assert.equal(work.outputs[name],description);
  const required=["cleanup_inventory","cleanup_backlog","coverage_matrix","change_results","cleanup_acceptance"];
  assert.equal(Object.keys(work.outputs).length,Object.keys(original).length+required.length);
  const audit=start.plan.steps.find(step=>step.skill==="thermos/thermos");
  const auditOriginal=getSkill({name:audit.skill}).usage.outputs;
  for(const [name,description] of Object.entries(auditOriginal)) assert.equal(audit.outputs[name],description);
  const areas=["code_architecture_review","legacy_cleanup_review","engineering_review","reliability_review","verification_review","documentation_review"];
  assert.equal(Object.keys(audit.outputs).length,Object.keys(auditOriginal).length+areas.length);
  const steps=start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Fixture cleanup evidence for "+name,evidence:["fixture://cleanup/"+name]}))}));
  const record=reported=>govern({...input,action:"record",checkpoint:start.checkpoint,report:{summary:"Fixture cleanup",steps:reported}},options);
  for(const omitted of [required,...required.map(name=>[name])]) {
    const partial=structuredClone(steps);
    const reported=partial.find(step=>step.skill===work.skill);
    reported.outputs=reported.outputs.filter(output=>!omitted.includes(output.name));
    const result=await record(partial);
    assert.equal(result.status,"report_incomplete");
    assert.deepEqual(result.reportValidation.missing[0].outputs,omitted);
  }
  const unaudited=await record(steps.filter(step=>step.skill!=="thermos/thermos"));
  assert.equal(unaudited.status,"report_incomplete");
  assert.equal(unaudited.next.arguments.name,"thermos/thermos");
  for(const area of areas) {
    const partial=structuredClone(steps);
    const reportedAudit=partial.find(step=>step.skill===audit.skill);
    reportedAudit.outputs=reportedAudit.outputs.filter(output=>output.name!==area);
    const result=await record(partial);
    assert.equal(result.status,"report_incomplete");
    assert.deepEqual(result.reportValidation.missing[0].outputs,[area]);
  }
  const blocked=structuredClone(steps);blocked.find(step=>step.skill===work.skill).status="blocked";
  assert.equal((await record(blocked)).reportValidation.missing[0].reason,"step_blocked");
  const methodsOnly=await record(steps);
  assert.equal(methodsOnly.completion.status,"methods_only");
  assert.ok(methodsOnly.receipt.unconfigured.includes("project_verification"));
  assert.equal(methodsOnly.independentlyVerified,false);
  const checkedInput={...input,requiredChecks:["source","synthetic"]};
  const checkedStart=await govern({...checkedInput,action:"start"},options);
  const pending=await govern({...checkedInput,action:"record",checkpoint:checkedStart.checkpoint,report:{summary:"Methods only",steps}},options);
  assert.equal(pending.status,"verification_required");
  const coverage=["source","synthetic"].map(category=>({category,status:"passed",summary:"Fixture declared check",evidence:["fixture://cleanup/"+category]}));
  const complete=await govern({...checkedInput,action:"record",checkpoint:checkedStart.checkpoint,report:{summary:"Declared checks reported",steps,coverage}},options);
  assert.equal(complete.completion.status,"complete");
  assert.equal(complete.completion.scope,"declared_requirements_only");
  assert.equal(complete.independentlyVerified,false);
});

test("repository cleanup is explicit, keeps helper order and invalidates narrower architecture obligations on replan",async()=> {
  const state=fixture(),options={github:state.get};
  const firstUse=await govern({repository:state.repository,action:"start"},options);
  assert.equal(firstUse.task,"govern");
  assert.deepEqual(firstUse.plan.steps.map(step=>step.skill),["pstack/poteto-mode"]);
  const scan=await govern({repository:state.repository,task:"investigate"},options);
  assert.ok(scan.plan.steps.every(step=>step.mode==="read_only"));
  const additionalSkills=["cursor-team-kit/control-ui","pstack/architect","pstack/blast-radius","pstack/why"];
  const cleanupInput={repository:state.repository,task:"repository_cleanup",additionalSkills};
  const cleanup=await govern(cleanupInput,options);
  const ids=cleanup.plan.steps.map(step=>step.skill);
  for(const helper of ["pstack/why","pstack/blast-radius","pstack/architect"]) assert.ok(ids.indexOf(helper)<ids.indexOf("pstack/figure-it-out"));
  assert.ok(ids.indexOf("cursor-team-kit/control-ui")<ids.indexOf("cursor-team-kit/verify-this"));
  const resumed=await govern({...cleanupInput,action:"resume",checkpoint:cleanup.checkpoint,additionalSkills:[...additionalSkills].reverse()},options);
  assert.deepEqual(resumed.plan,cleanup.plan);
  const architectureInput={repository:state.repository,task:"architecture_refactor",requiredChecks:["http"],
    capabilities:["command_execution","subagents","current_session_transcript","cross_vendor_models"]};
  const architecture=await govern(architectureInput,options);
  const steps=architecture.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Fixture architecture evidence",evidence:["fixture://architecture/"+name]}))}));
  const saved=await govern({...architectureInput,action:"record",checkpoint:architecture.checkpoint,report:{summary:"Architecture work reported",steps}},options);
  const replanned=await govern({repository:state.repository,task:"repository_cleanup",action:"replan",checkpoint:saved.checkpoint,
    replanReason:"User explicitly requested whole-repository cleanup, including engineering, reliability, verification and documentation"},options);
  assert.equal(replanned.status,"replanned");
  assert.deepEqual(replanned.checkpoint.requiredChecks,["http"]);
  assert.ok(replanned.replan.invalidated.some(step=>step.skill==="pstack/figure-it-out"));
  assert.ok(!replanned.checkpoint.steps.some(step=>step.skill==="pstack/figure-it-out"));
});

test("architecture helpers follow design and verification boundaries without upgrading read-only analysis to migration",async()=> {
  const state=fixture(),options={github:state.get};
  const additionalSkills=["cursor-team-kit/control-ui","pstack/arena","pstack/blast-radius","pstack/why"];
  const input={repository:state.repository,task:"architecture_refactor",additionalSkills};
  const start=await govern(input,options);
  const ids=start.plan.steps.map(step=>step.skill);
  for(const helper of ["pstack/why","pstack/blast-radius"]) assert.ok(ids.indexOf(helper)<ids.indexOf("pstack/architect"));
  assert.ok(ids.indexOf("pstack/architect")<ids.indexOf("pstack/arena"));
  assert.ok(ids.indexOf("pstack/arena")<ids.indexOf("pstack/figure-it-out"));
  assert.ok(ids.indexOf("cursor-team-kit/control-ui")<ids.indexOf("cursor-team-kit/verify-this"));
  const resumed=await govern({...input,action:"resume",checkpoint:start.checkpoint,additionalSkills:[...additionalSkills].reverse()},options);
  assert.deepEqual(resumed.plan,start.plan);
  const design=await govern({repository:state.repository,task:"explain",additionalSkills:["pstack/architect"]},options);
  assert.ok(design.plan.steps.every(step=>step.mode==="read_only"));
  await assert.rejects(govern({repository:state.repository,task:"explain",additionalSkills:["pstack/figure-it-out"]},options),/Read-only/);
});

test("recording checks named outputs, skill versions, blocked steps and evidence without claiming execution",async()=> {
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"explain",capabilities:["subagents"]};
  const start=await govern({...input,action:"start"},options);
  assert.deepEqual(Object.keys(start.plan.steps[0].outputs),["source_map","runtime_flow","boundaries","gaps"]);
  const report={summary:"Fixture source investigation",steps:[{skill:"pstack/how",sha256:start.checkpoint.skillVersions["pstack/how"],status:"completed",
    outputs:["source_map","runtime_flow","boundaries","gaps"].map(name=>({name,summary:"Fixture observation for "+name,evidence:["fixture://source/value.ts:1"]}))}]};
  const record=async patch=>govern({...input,action:"record",checkpoint:start.checkpoint,report:{...report,...patch}},options);
  assert.equal((await record({steps:undefined})).status,"report_incomplete");
  const missing=structuredClone(report.steps);missing[0].outputs.pop();
  const partial=await record({steps:missing});
  assert.equal(partial.status,"report_incomplete");
  assert.deepEqual(partial.reportValidation.missing[0].outputs,["gaps"]);
  const blocked=structuredClone(report.steps);blocked[0].status="blocked";
  assert.equal((await record({steps:blocked})).reportValidation.missing[0].reason,"step_blocked");
  const stale=structuredClone(report.steps);stale[0].sha256="0".repeat(64);
  assert.equal((await record({steps:stale})).reportValidation.missing[0].reason,"skill_version_changed");
  const empty=structuredClone(report.steps);empty[0].outputs[0].evidence=[];
  await assert.rejects(record({steps:empty}),/evidence/);
  await assert.rejects(record({steps:[...report.steps,...report.steps]}),/duplicate/);
  const complete=await record({});
  assert.equal(complete.status,"caller_reported");
  assert.equal(complete.reportValidation.status,"complete");
  assert.equal(complete.reportValidation.executionVerified,false);
  assert.equal(complete.independentlyVerified,false);
  assert.deepEqual(complete.checkpoint.steps,report.steps);
  assert.equal(complete.next,null);
  state.revision="9".repeat(40);
  const changed=await govern({...input,action:"resume",checkpoint:complete.checkpoint},options);
  assert.equal(changed.status,"context_changed");
  assert.equal(changed.checkpoint.steps,undefined);
  assert.deepEqual(changed.previousCheckpoint.steps,report.steps);
});

test("declared user verification remains pending after methods complete and survives resume",async()=> {
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"explain",capabilities:["subagents"],requiredChecks:["remote_lean","http"]};
  const start=await govern({...input,action:"start"},options);
  const methods=start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Observed fixed source",evidence:["audit/source.md"]}))}));
  const report={summary:"Methods ended; the required remote verification has not.",steps:methods,
    coverage:[{category:"http",status:"blocked",summary:"Remote transport unavailable",evidence:[]}]};
  const blocked=await govern({...input,action:"record",checkpoint:start.checkpoint,report},options);
  assert.equal(blocked.reportValidation.status,"complete");
  assert.equal(blocked.status,"verification_required");
  assert.equal(blocked.completion.status,"blocked");
  assert.equal(blocked.coverage.categories.http.status,"blocked");
  assert.equal(blocked.next.check,"http");
  const resumed=await govern({repository:state.repository,action:"resume",checkpoint:blocked.checkpoint},options);
  assert.deepEqual(resumed.checkpoint.requiredChecks,["http","remote_lean"]);
  assert.equal(resumed.completion.status,"blocked");
  const http={category:"http",status:"passed",summary:"Remote HTTP observed",evidence:["audit/http.json"]};
  const check={check:"remote_lean",status:"blocked",summary:"Lean access pending",evidence:[]};
  const pending=await govern({...input,action:"record",checkpoint:blocked.checkpoint,report:{...report,coverage:[http],checks:[check]}},options);
  assert.equal(pending.next.check,"remote_lean");
  assert.equal(pending.next.preflight.arguments.action,"status");
  assert.equal(pending.requiredVerification.executionVerified,false);
  const record=checks=>govern({...input,action:"record",checkpoint:pending.checkpoint,report:{...report,coverage:[http],checks}},options);
  await assert.rejects(record([{...check,status:"passed",evidence:["audit/status.json"]}]),/checked execution/);
  await assert.rejects(record([{...check,status:"passed",evidence:["audit/status.json"],result:{action:"status",status:"checked",executionVerified:true}}]),error=>
    error.diagnostics?.issues[0].path==="report.checks[0].result.action");
  const passed={...check,status:"passed",evidence:["audit/remote-lean-result.json"],
    result:{action:"check",status:"checked",executionVerified:true}};
  const complete=await record([passed]);
  assert.equal(complete.completion.status,"complete");
  assert.equal(complete.completion.scope,"declared_requirements_only");
  assert.equal(complete.reportSource,"caller_reported");
  assert.equal(complete.requiredVerification.source,"caller_reported");
  assert.equal(complete.independentlyVerified,false);
  assert.equal(complete.next,null);
  const failed=await record([{...passed,status:"failed",result:{...passed.result,status:"rejected"}}]);
  assert.equal(failed.status,"verification_failed");
  assert.equal(failed.completion.status,"failed");
  assert.equal(failed.next.check,"remote_lean");
  await assert.rejects(govern({...input,requiredChecks:[],action:"resume",checkpoint:complete.checkpoint},options),/Preserve all user-required checks/);
  state.revision="c".repeat(40);
  const changed=await govern({...input,action:"resume",checkpoint:complete.checkpoint},options);
  assert.equal(changed.status,"context_changed");
  assert.equal(changed.requiredVerification.status,"incomplete");
  assert.equal(changed.checkpoint.checks,undefined);
});

test("required verification is bounded, per target, and never inferred from a method report",async()=> {
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"explain"};
  for(const requiredChecks of [["remote_lean","remote_lean"],["invented"],"remote_lean",null])
    await assert.rejects(govern({...input,requiredChecks},options),/requiredChecks/);
  const batch=await govern({targets:[{repository:state.repository},{repository:state.repository,ref:"other",requiredChecks:["http"]}],
    task:"explain",requiredChecks:["remote_lean"]},options);
  assert.deepEqual(batch.results[0].checkpoint.requiredChecks,["remote_lean"]);
  assert.deepEqual(batch.results[1].checkpoint.requiredChecks,["http"]);
  assert.equal(batch.summary.userVerificationComplete,0);
});

test("workflow resolves one hashed host execution list without adding method steps or inventing capabilities",async()=> {
  const state=fixture(),options={github:state.get},input={repository:state.repository,task:"fix",capabilities:["command_execution","subagents"]};
  const first=await govern({...input,action:"start"},options),adapter=first.plan.execution;
  assert.equal(adapter.scope,"contract_dependencies_only");
  assert.equal(adapter.libraryVersion,first.library.version);
  assert.equal(new Set(adapter.dependencies.map(resource=>resource.path)).size,adapter.dependencies.length);
  const paths=new Set(adapter.dependencies.map(resource=>resource.path));
  for(const step of first.plan.steps) {
    assert.ok(paths.has(skillCatalog.find(skill=>skill.id===step.skill).path));
    assert.ok(step.readBefore.every(resource=>paths.has(resource.path)));
  }
  for(const resource of adapter.dependencies) {
    assert.equal(readResource({path:resource.path}).sha256,resource.sha256);
    assert.ok(resource.requiredBy.every(name=>first.plan.steps.some(step=>step.skill===name)));
    assert.ok(["governance_get_skill","governance_read_resource"].includes(resource.readWith.tool));
  }
  assert.equal(adapter.mappings.find(item=>item.capability==="subagents").status,"reported_available");
  const models=adapter.mappings.find(item=>item.capability==="multiple_models");
  assert.equal(models.status,"unavailable");
  assert.match(models.whenUnavailable,/one model/);
  assert.ok(adapter.unsupported.some(item=>item.original.includes("Cursor SDK")));
  const resumed=await govern({repository:state.repository,action:"resume",checkpoint:first.checkpoint},options);
  assert.deepEqual(resumed.plan.steps.map(step=>step.skill),first.plan.steps.map(step=>step.skill));
  assert.ok(resumed.plan.execution.mappings.every(item=>item.status==="unreported"),"Historical claims do not establish current host tools");
  assert.equal(resumed.plan.execution.dependencies.length,adapter.dependencies.length);
});

test("every retained skill has an audited callable contract and all prerequisites remain readable",()=> {
  const contracts=JSON.parse(readFileSync("skill-contracts.json","utf8"));
  assert.equal(Object.keys(contracts.skills).length,librarySummary.skills);
  assert.equal(Object.keys(contracts.removed).length,32);
  assert.equal(skillCatalog.filter(skill=>skill.kind==="principle").length,24);
  for(const skill of skillCatalog) {
    const loaded=getSkill({name:skill.id});
    assert.ok(loaded.usage.inputs.length && loaded.usage.procedure.length,skill.id);
    assert.ok(Object.keys(loaded.usage.outputs).length,skill.id);
    assert.ok(!loaded.usage.readBefore.some(resource=>resource.path===loaded.path),"loading a skill must not ask to load itself again");
    for(const resource of loaded.usage.readBefore) {
      if(resource.readWith.tool==="governance_get_skill") assert.ok(getSkill(resource.readWith.arguments).content.length>0,resource.path);
      else assert.ok(readResource(resource.readWith.arguments).content.length>0,resource.path);
    }
  }
  for(const id of Object.keys(contracts.removed)) {
    assert.ok(!skillCatalog.some(skill=>skill.id===id));
    assert.throws(()=>getSkill({name:id}),/removed/);
  }
});


test("verification scope changes invalidate completed reports and optional order stays stable",async()=> {
  const state=fixture(),options={github:state.get};
  for(const name of ["one","two"]) {
    state.projectSkills["skills/"+name+"/SKILL.md"]="## Launch\nRun app.\n## Drive\nExercise behavior.";
    state.projectSkills["skills/"+name+"/features/README.md"]="Feature map";
  }
  const input={repository:state.repository,task:"maintain",verificationPath:"skills/one/SKILL.md"};
  const start=await govern(input,options);
  const steps=start.plan.steps.map(step=>({skill:step.skill,sha256:step.sha256,status:"completed",
    outputs:Object.keys(step.outputs).map(name=>({name,summary:"Fixture evidence for one",evidence:["fixture://skills/one/"+name]}))}));
  const saved=await govern({...input,action:"record",checkpoint:start.checkpoint,report:{summary:"One reviewed",steps}},options);
  assert.equal(saved.reportValidation.status,"complete");
  const changed=await govern({...input,action:"resume",verificationPath:"skills/two/SKILL.md",checkpoint:saved.checkpoint},options);
  assert.equal(changed.status,"context_changed");
  assert.equal(changed.checkpoint.steps,undefined);
  assert.equal(changed.previousCheckpoint.summary,"One reviewed");
  assert.equal(changed.verification.candidates[0].path,"skills/two/SKILL.md");
  const first=await govern({repository:state.repository,task:"fix",additionalSkills:["pstack/tdd","pstack/architect"]},options);
  const resumed=await govern({repository:state.repository,action:"resume",checkpoint:first.checkpoint,
    additionalSkills:["pstack/architect","pstack/tdd"]},options);
  assert.deepEqual(resumed.plan,first.plan);
  assert.notEqual(resumed.status,"context_changed");
  const prEdit=getSkill({name:"cursor-team-kit/make-pr-easy-to-review",capabilities:[]});
  assert.equal(prEdit.execution.status,"capability_required");
  assert.ok(prEdit.execution.missing.includes("github_write"));
});
