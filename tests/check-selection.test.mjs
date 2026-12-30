import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { govern } from "../src/coordinator.mjs";
import { applyCheckpointDelta, checkpointHash, makeRecoveryPackage } from "../scripts/verify-project.mjs";
import { observedChecks } from "./selection-fixture.mjs";

const draft={repository:"example/ask",task:"review",action:"start",externalContext:{
  revision:"a".repeat(40),evidence:["fixture/repository"],files:[]}};
const answer=(preview,mode="required",items)=>({mode,scope:preview.next.scope,...(items?{items}:{})});
async function choose(input=draft,mode,items) {
  const preview=await govern(input);
  return govern({...input,checkpoint:preview.checkpoint,checkSelection:answer(preview,mode,items)});
}
function complete(run) {
  return {summary:"Synthetic observation",steps:run.plan.steps.map(step=>({
    skill:step.skill,sha256:step.sha256,status:"completed",outputs:Object.keys(step.outputs).map(name=>({
      name,summary:name,evidence:["fixture/steps"]}))})),checkResults:observedChecks(run.checkpoint)};
}

test("unanswered defaults to mandatory-only across actions, legacy checkpoints, compact and recovery",async()=>{
  const first=await govern({...draft,requiredChecks:[]});
  assert.equal(first.status,"in_progress");
  assert.deepEqual(first.next.defaultItems,[]);
  assert.equal(first.next.ifNoAnswer.tool,"governance_get_skill");
  assert.deepEqual(first.selection.ids,first.selection.mandatory);
  assert.equal(first.next.action,"ask_user");
  assert.equal(first.selection.status,"defaulted");
  assert.equal(first.selection.mandatory.length,16);
  const catalog=first.selection.menu.groups.flatMap(g=>g.checks);
  assert.equal(first.selection.menu.groups.length,8);
  assert.equal(new Set(catalog.map(c=>c.id)).size,65);
  assert.deepEqual(["base","impact","optional"].map(rule=>catalog.filter(c=>c.rule===rule).length),[16,18,31]);
  for(const action of ["inspect","start","resume","status","record"]) {
    const result=await govern({...draft,action,checkpoint:first.checkpoint,report:complete(first)});
    assert.equal(result.checkValidation.status,"complete");
    assert.equal(result.receipt.selection,"defaulted");
    assert.deepEqual(result.selection.ids,first.selection.mandatory);
    assert.equal(result.next,null);
  }
  const status=await govern({...draft,action:"status",checkpoint:first.checkpoint});
  assert.equal(status.receipt.selection,"defaulted");
  assert.equal(status.next.tool,"governance_get_skill");
  const explicit=await choose();
  assert.equal(explicit.selection.status,"confirmed");
  assert.deepEqual(explicit.selection.ids,status.selection.ids);
  const pack=await govern({...draft,responseMode:"recovery"});
  assert.equal(pack.selection.status,"defaulted");
  assert.equal(pack.next.action,"ask_user");
  const legacy=structuredClone(first.checkpoint);
  delete legacy.selection;
  const pending=await govern({...draft,checkpoint:legacy,action:"resume"});
  assert.equal(pending.next.action,"ask_user");
  await assert.rejects(govern({...draft,checkSelection:{mode:"required"}}),/scope/);
  const cancelled=await choose(draft,"cancel");
  assert.equal(cancelled.next.action,"stop");
  assert.equal((await govern({...draft,action:"resume",checkpoint:cancelled.checkpoint})).status,"cancelled");
  await assert.rejects(govern({...draft,checkpoint:cancelled.checkpoint,action:"record",report:complete(cancelled)}),/cancelled/);
});

test("replanning carries human choices, never superseded task defaults",async()=>{
  const performance={...draft,task:"performance"};
  const replan=(run,task)=>govern({...draft,task,action:"replan",checkpoint:run.checkpoint,replanReason:"Adjust task"});
  for(const run of [await govern(performance),await choose(performance)]) {
    assert.ok(run.selection.mandatory.includes("D8"));
    const review=await replan(run,"review");
    assert.deepEqual(review.selection.menu.retained,[]);
    assert.ok(!review.selection.ids.includes("D8"));
    const only=await govern({...draft,checkpoint:review.checkpoint,checkSelection:answer(review)});
    const result=await govern({...draft,action:"record",checkpoint:only.checkpoint,report:complete(only)});
    assert.equal(result.completion.status,"methods_only");
  }
  const custom=await choose({...draft,impactChecks:["C2"]},"custom",["B7","D8"]);
  const during=await replan(custom,"performance");
  assert.ok(during.selection.mandatory.includes("D8"));
  const after=await replan(during,"review");
  assert.deepEqual(after.selection.menu.retained,["B7","D8"]);
  assert.ok(after.selection.mandatory.includes("C2"));
  assert.equal(after.selection.status,"defaulted");

  // The previous checklist stored only the combined ids under this scope.
  const older=await choose(performance,"custom",["B7"]);
  const {target,context,selection}=older.checkpoint;
  delete selection.extras;
  selection.scope=checkpointHash({basis:selection.basis,target,context,ids:selection.ids});
  assert.deepEqual((await replan(older,"review")).selection.menu.retained,["B7"]);
});

test("cancelled checkpoints stay stopped after scope changes, stale replies and recovery",async()=>{
  const run=await choose(draft,"cancel");
  const resume={...draft,checkpoint:run.checkpoint,action:"resume"};
  for(const change of [{impactChecks:["C2"]},{action:"replan",task:"fix",replanReason:"Retry"},
    {checkSelection:{scope:run.selection.scope,mode:"required"}},{requiredChecks:["browser"]}]) {
    const result=await govern({...resume,...change});
    assert.equal(result.status,"cancelled");
    assert.equal(result.completion.status,"cancelled");
    assert.deepEqual(result.next,{action:"stop"});
    assert.equal(makeRecoveryPackage(result).request.checkpoint.selection.status,"cancelled");
  }
  const moved={...resume,externalContext:{...draft.externalContext,revision:"b".repeat(40)}};
  await assert.rejects(govern({...moved,action:"record",report:complete(run)}),/cancelled/);
  const native=await rpc({name:"governance_workflow",arguments:{...resume,impactChecks:["C2"]}});
  assert.equal(native.result.resultType,"complete");
  assert.equal(native.result.structuredContent.next.action,"stop");
});

test("status preserves a preview until native start presents the question",async()=>{
  const preview=await govern({...draft,action:"inspect"});
  const status=await govern({...draft,action:"status",checkpoint:preview.checkpoint});
  assert.equal(status.checkpointUnchanged,true);
  const start=await rpc({name:"governance_workflow",arguments:{...draft,checkpoint:status.checkpoint??preview.checkpoint}});
  assert.equal(start.result.resultType,"input_required");
  assert.ok(start.result.inputRequests["checks_"+preview.next.scope]);
});

test("explicit extras count as configured user checks in the receipt",async()=>{
  const run=await choose(draft,"custom",["D8"]);
  assert.ok(!run.receipt.unconfigured.includes("user_required_checks"));
  const perf=await govern({...draft,action:"replan",checkpoint:run.checkpoint,task:"performance",replanReason:"Measure the fix"});
  assert.ok(perf.selection.mandatory.includes("D8"));
  assert.ok(!perf.receipt.unconfigured.includes("user_required_checks"));
  const required=await choose();
  assert.ok(required.receipt.unconfigured.includes("user_required_checks"));
});

test("missing mandatory evidence stays incomplete even without a selection or on an old checkpoint",async()=>{
  const preview=await govern({...draft,action:"inspect"});
  const start=await govern({...draft,checkpoint:preview.checkpoint});
  assert.equal(start.next.tool,"governance_get_skill");
  const report=complete(start);
  const legacy={...start.checkpoint,...report};
  delete legacy.selection;
  const recovered=await govern({...draft,action:"resume",checkpoint:legacy});
  assert.equal(recovered.checkValidation.passed,0);
  assert.equal(recovered.next.ifNoAnswer.action,"complete_checks");
  delete report.checkResults;
  const incomplete=await govern({...draft,action:"record",checkpoint:start.checkpoint,report});
  assert.equal(incomplete.receipt.selection,"defaulted");
  assert.equal(incomplete.completion.status,"verification_pending");
  assert.equal(incomplete.next.items.length,16);
  assert.ok(incomplete.next.items.every(item=>item.status==="not_run"));
  const checkpoint=structuredClone(start.checkpoint);
  checkpoint.selection.ids.pop();
  await assert.rejects(govern({...draft,checkpoint}),/mandatory/);
  await assert.rejects(govern({...draft,impactChecks:["C6","C6"]}),/impactChecks/);
});

test("custom checks expand groups, keep impact obligations and require real evidence channels",async()=>{
  const request={...draft,impactChecks:["C1","C8"]};
  const preview=await govern(request);
  assert.ok(preview.selection.menu.recommended.includes("E7"));
  for(const bad of [[],["unknown"],["C6","C6"]])
    await assert.rejects(govern({...request,checkSelection:answer(preview,"custom",bad)}),/items/);
  const run=await choose(request,"custom",["G","G3","E9"]);
  assert.equal(run.selection.status,"confirmed");
  assert.ok(["G1","G2","G3","G4","G5","C1","C8","E9"].every(id=>run.selection.ids.includes(id)));
  assert.equal(run.selection.ids.length,24);
  assert.deepEqual(run.requiredVerification.checks.map(x=>x.check),["browser"]);
  const resume={...draft,action:"resume",checkpoint:run.checkpoint};
  const resumed=await govern(resume);
  assert.deepEqual(resumed.checkpoint.selection,run.checkpoint.selection);
  assert.equal(resumed.next.tool,"governance_get_skill");
  const truncated=structuredClone(run.checkpoint);
  truncated.selection.ids=truncated.selection.ids.filter(id=>id!=="G3");
  await assert.rejects(govern({...resume,checkpoint:truncated}),/saved scope/);
  await assert.rejects(govern({...resume,repository:"example/other"}),/checkpoint.target/);
  const missing=await govern({...resume,action:"record",report:complete(run)});
  assert.equal(missing.next.check,"browser");
  const added=await govern({...resume,impactChecks:["B5"]});
  assert.equal(added.next.action,"ask_user");
  assert.ok(added.selection.mandatory.includes("C8"));
  const unanswered=await govern({...resume,checkpoint:added.checkpoint});
  assert.deepEqual(new Set(unanswered.selection.ids),new Set([...run.selection.ids,"B5"]));
  assert.equal(unanswered.selection.status,"defaulted");
  const again=await govern({...resume,checkpoint:added.checkpoint,checkSelection:answer(added)});
  assert.ok(run.selection.ids.every(id=>again.selection.ids.includes(id)));
  const all=await choose(draft,"all");
  assert.equal(all.selection.ids.length,65);
  assert.equal(all.requiredVerification.checks.length,4);
  const recommended=await choose(draft,"recommended");
  assert.ok(recommended.selection.menu.recommended.every(id=>recommended.selection.ids.includes(id)));
  assert.ok((await choose({...draft,task:"performance"})).selection.ids.includes("D8"));
});

test("each check requires evidence, failed and blocked items persist without inflating completion",async()=>{
  const run=await choose(draft,"custom",["D3"]);
  const request={...draft,action:"record",checkpoint:run.checkpoint};
  const report=complete(run);
  const last=report.checkResults.pop();
  const missing=await govern({...request,report});
  assert.equal(missing.checkValidation.status,"incomplete");
  assert.equal(missing.next.action,"complete_checks");
  assert.equal(missing.completion.status,"verification_pending");
  for(const entry of [{...last,evidence:[]},{...last,id:"B7"},report.checkResults[0],{...last,evidenceRefs:["missing"]}])
    await assert.rejects(govern({...request,report:{...report,checkResults:[...report.checkResults,entry]}}),/checkResults/);
  for(const status of ["failed","blocked","not_run"]) {
    const res=await govern({...request,report:{...report,checkResults:[...report.checkResults,{...last,status}]}});
    assert.equal(res.completion.status,status==="not_run"?"verification_pending":status);
    assert.equal(res.receipt.codeGovernance.status,res.completion.status);
    assert.ok(res.receipt.blockers.some(item=>item.id===last.id));
  }
  report.checkResults.push({id:last.id,status:"passed",evidenceRefs:["trace"]});
  report.evidence=[{id:"trace",summary:"Frame times",kind:"result",reference:"audit/perf"}];
  report.coverage=[{category:"database",status:"failed",summary:"Separate failure",evidence:["audit/db"]}];
  const delta=await govern({...request,report,checkpointMode:"delta"});
  assert.equal(delta.completion.status,"complete");
  assert.deepEqual(delta.receipt.otherFailures,["database"]);
  const saved=applyCheckpointDelta(run.checkpoint,delta.checkpointDelta,report,delta.checkpointSha256);
  const pack=makeRecoveryPackage(delta,{checkpoint:run.checkpoint,report});
  assert.deepEqual(pack.request.checkpoint,saved);
  assert.ok(pack.evidencePaths.includes("audit/perf"));
  assert.equal((await govern({...pack.request,externalContext:draft.externalContext})).checkValidation.status,"complete");
  const moved=await govern({...draft,action:"resume",checkpoint:saved,externalContext:{...draft.externalContext,revision:"b".repeat(40)}});
  assert.equal(moved.status,"context_changed");
  assert.equal(moved.selection.status,"confirmed");
  assert.equal(moved.checkValidation.passed,0);
});

test("project preview does not lock all features, mandatory project checks remain after selection",async()=>{
  const ids=["create","remove"];
  const file={version:1,features:ids.map(id=>({id,description:id,documentation:["README.md"],checks:[id]})),
    checks:ids.map(id=>({id,kind:"command",command:["node",id+".js"],properties:[id+".ok"],category:"database",requires:[],timeoutSeconds:20}))};
  const input={...draft,externalContext:{...draft.externalContext,files:[{path:"governance.json",content:JSON.stringify(file)}]}};
  const all=await govern({...input,action:"inspect"});
  const committed=await govern({...input,checkpoint:all.checkpoint});
  await assert.rejects(govern({...input,checkpoint:committed.checkpoint,action:"resume",features:["create"]}),/cannot reduce/);
  const narrow=await govern({...input,checkpoint:all.checkpoint,action:"replan",replanReason:"Only create changed",features:["create"]});
  assert.deepEqual(narrow.selection.menu.projectChecks,["create"]);
  await assert.rejects(govern({...input,features:["create"],checkSelection:answer(all)}),/scope/);
  const confirmed=await govern({...input,checkpoint:narrow.checkpoint,checkSelection:answer(narrow)});
  assert.ok(confirmed.selection.ids.includes("E7"));
  const result=await govern({...input,checkpoint:confirmed.checkpoint,action:"record",report:complete(confirmed)});
  assert.equal(result.next.action,"execute_project_verification");
  assert.equal(result.completion.status,"verification_pending");
});

test("every batch target has independent mandatory checks and a scoped human answer",async()=>{
  const first={repository:draft.repository,externalContext:draft.externalContext},other={...first,repository:"example/web",requiredChecks:[]};
  const batch={task:"review",action:"start",requiredChecks:["http"],targets:[first,other]};
  const preview=await govern(batch);
  assert.equal(preview.summary.selectionDefaulted,2);
  assert.ok(preview.results.every(r=>r.selection.mandatory.length>=16));
  const choice=answer(preview.results[0],"custom",["D2"]);
  const result=await govern({...batch,targets:[{...first,checkSelection:choice},other]});
  assert.equal(result.summary.selectionDefaulted,1);
  assert.equal(result.summary.userVerificationComplete,0);
  assert.equal(result.results[0].selection.status,"confirmed");
  assert.equal(result.results[1].next.action,"ask_user");
  const wrong=await govern({...batch,targets:[first,{...other,checkSelection:choice}]});
  assert.equal(wrong.results[1].status,"invalid_request");
});

const endpoint=process.env.PREVIEW_OUTPUT?resolve(process.env.PREVIEW_OUTPUT,"functions/api/mcp.func/api/mcp.mjs"):resolve("api/mcp.mjs");
const {default:mcp}=await import(pathToFileURL(endpoint));
const version="2026-07-28";
function rpc(params={},method="tools/call",extraHeaders={},clientCapabilities={elicitation:{form:{}}}) {
  const body={jsonrpc:"2.0",id:params.inputResponses?2:1,method,params:{_meta:{
    "io.modelcontextprotocol/protocolVersion":version,"io.modelcontextprotocol/clientCapabilities":clientCapabilities},...params}};
  const headers={"mcp-protocol-version":version,"content-type":"application/json","mcp-method":method,
    ...(params.name?{"mcp-name":params.name}:{}),...extraHeaders};
  return new Promise((resolve,reject)=>mcp({body,method:"POST",headers},{setHeader(){},
    end(text){resolve({status:this.statusCode,...(text?JSON.parse(text):{})});}}).catch(reject));
}

test("stateless MCP discovery and native multi-select work without server sessions or method header ambiguity",async()=>{
  const discovery=await rpc({},"server/discover");
  assert.equal(discovery.result.resultType,"complete");
  assert.ok(discovery.result.supportedVersions.includes(version));
  const args={name:"governance_workflow",arguments:draft};
  assert.equal((await rpc(args,"tools/call",{"mcp-name":"other"})).error.code,-32020);
  const first=await rpc(args);
  assert.equal(first.result.resultType,"input_required");
  const [[key,form]]=Object.entries(first.result.inputRequests);
  assert.equal(form.method,"elicitation/create");
  assert.equal(form.params.requestedSchema.properties.D.type,"array");
  assert.ok(form.params.requestedSchema.properties.D.items.anyOf.some(v=>v.const==="D2"));
  const accept={action:"accept",content:{mode:"custom",D:["D2","D3"],C:["C"]}};
  const retry=response=>rpc({...args,inputResponses:{[key]:response}});
  const accepted=await retry(accept);
  assert.equal(accepted.result.resultType,"complete");
  const result=accepted.result.structuredContent;
  assert.equal(result.selection.status,"confirmed");
  assert.ok(["D2","D3","C1","C7"].every(id=>result.selection.ids.includes(id)));
  for(const action of ["decline","cancel"]) {
    const declined=(await retry({action})).result.structuredContent;
    assert.equal(declined.selection.status,"defaulted");
    assert.deepEqual(declined.selection.ids,declined.selection.mandatory);
    assert.equal(declined.next.tool,"governance_get_skill");
  }
  assert.equal((await retry({action:"accept",content:{mode:"cancel"}})).result.structuredContent.status,"cancelled");
  for(const content of [{},{mode:"custom",D:["Z"]},{mode:"all",D:["D2"]},{mode:"custom",C:["E9"]}])
    assert.equal((await retry({action:"accept",content})).error.code,-32602);
  const changed=await rpc({...args,arguments:{...draft,task:"fix"},inputResponses:{[key]:accept}});
  assert.equal(changed.error.code,-32602);
  for(const capabilities of [{},{elicitation:{url:{}}},{elicitation:{form:[]}}, {elicitation:{form:true}}]) {
    const fallback=await rpc(args,"tools/call",{},capabilities);
    assert.equal(fallback.result.structuredContent.next.action,"ask_user");
  }
  const chat=await rpc({...args,arguments:{...draft,selectionUI:"chat"}});
  assert.equal(chat.result.structuredContent.next.action,"ask_user");
  const resume=await rpc({...args,arguments:{...draft,action:"resume",checkpoint:result.checkpoint}});
  assert.equal(resume.result.resultType,"complete");
  assert.deepEqual(resume.result.structuredContent.selection.ids,result.selection.ids);
});

test("native start after inspect asks once, and every batch response matches one exact preview",async()=>{
  const args={name:"governance_workflow",arguments:{...draft,action:"inspect"}};
  const preview=(await rpc(args)).result.structuredContent;
  const start={...args,arguments:{...draft,checkpoint:preview.checkpoint}};
  const key="checks_"+preview.next.scope;
  assert.ok((await rpc(start)).result.inputRequests[key]);
  const proceed=(await rpc({...start,inputResponses:{[key]:{action:"decline"}}})).result.structuredContent;
  assert.deepEqual(proceed.selection.ids,preview.selection.mandatory);
  assert.equal((await rpc({...args,arguments:{...draft,checkpoint:proceed.checkpoint}})).result.resultType,"complete");
  const targets=["example/first","example/second"].map(repository=>({repository,externalContext:draft.externalContext}));
  const batch={...args,arguments:{task:"review",action:"start",targets}};
  const forms=(await rpc(batch)).result.inputRequests;
  assert.equal(Object.keys(forms).length,2);
  const [one,two]=Object.keys(forms).sort((a,b)=>forms[a].params.message.localeCompare(forms[b].params.message));
  const accept={action:"accept",content:{mode:"custom",D:["D2"]}},skip={action:"decline"};
  for(const inputResponses of [{[one]:accept},{[one]:accept,[key]:skip},{[one]:accept,[two]:skip,[key]:skip},
    {[one]:accept,[two]:{action:"accept",content:{mode:"custom",D:["C1"]}}}])
    assert.equal((await rpc({...batch,inputResponses})).error.code,-32602);
  const result=(await rpc({...batch,inputResponses:{[one]:accept,[two]:skip}})).result.structuredContent;
  assert.equal(result.summary.selectionDefaulted,1);
  assert.ok(result.results[0].selection.ids.includes("D2"));
  assert.deepEqual(result.results[1].selection.ids,result.results[1].selection.mandatory);
});
