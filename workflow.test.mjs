import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function handler(route) {
  const entry = `api/${route}.mjs`;
  const path = process.env.PREVIEW_OUTPUT
    ? resolve(process.env.PREVIEW_OUTPUT, `functions/api/${route}.func`, entry)
    : resolve(entry);
  return (await import(pathToFileURL(path))).default;
}
import { advance, baseline, commitment, draftCommitment, draftOperation, operation } from "./workflow.mjs";
import { readFile } from "node:fs/promises";

test("HTTP API and MCP share the plan, evidence and iteration", async t => {
  const [api, mcp] = await Promise.all(["workflow", "mcp"].map(handler));
  const token = randomBytes(32).toString("hex");
  process.env.GOVERNANCE_KEY_SHA256 = createHash("sha256").update(token).digest("hex");
  const server = createServer((req,res) => (req.url === "/api/mcp" ? mcp : api)(req,res));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  const health = await fetch(base + "/api/workflow?health=1");
  assert.equal(health.status,200);
  assert.equal((await health.json()).status,"ready");
  const post = (path, data, key=token) => fetch(base + "/api/" + path,{method:"POST",headers:{
    authorization:"Bearer " + key,"content-type":"application/json",accept:"application/json, text/event-stream",
    "mcp-protocol-version":"2025-06-18"}, body:JSON.stringify(data)});
  const call = async (method, params) => (await post("mcp",{jsonrpc:"2.0",id:1,method,params})).json();
  for (const body of [null,[],false,{jsonrpc:"2.0",id:{},method:"ping"}]) {
    assert.equal((await (await post("mcp",body)).json()).error.code,-32600);
  }
  assert.equal((await call("initialize",{protocolVersion:"2025-06-18"})).result.protocolVersion,"2025-06-18");
  assert.equal((await post("mcp",{jsonrpc:"2.0",method:"notifications/initialized"})).status,202);
  const toolNames = (await call("tools/list",{})).result.tools.map(tool => tool.name);
  assert.deepEqual(toolNames, ["governance_workflow","governance_list_skills","governance_get_skill","governance_read_resource","governance_read_context","governance_verify_lean","registration_workflow","application_draft_clear_workflow"]);
  const [name,draftName] = ["registration_workflow","application_draft_clear_workflow"];
  const request = {target:baseline,commitment,operation};
  assert.equal((await post("workflow",request,"wrong")).status,401);
  assert.equal((await post("mcp",{},"wrong")).status,401);
  for (const path of ["workflow","mcp"]) {
    assert.equal((await fetch(base + "/api/" + path,{method:"POST"})).status,401);
  }
  const both = async (input,expected) => {
    const first = await (await post("workflow",input)).json();
    const second = JSON.parse((await call("tools/call",{name,arguments:input})).result.content[0].text);
    assert.deepEqual(first,second);
    assert.equal(first.status,expected);
    assert.match(first.methods.behavior,/Registration display acceptance/);
    assert.match(first.methods.maintain,/Compare the observed entry/);
  };
  await both(request,"unverified");
  const evidence = process.env.PILOT_RECEIPT ? JSON.parse(await readFile(process.env.PILOT_RECEIPT, 'utf8')) :
    {target:baseline,operation,positive:"passed",negative:"rejected"};
  await both({...request,evidence},"caller_reported_pass");
  await both({...request,evidence:{...evidence,negative:"accepted"}},"caller_reported_failure");
  for (const k of Object.keys(baseline)) {
    await both({...request,target:{...baseline,[k]:"f".repeat(40)},evidence},"unverified");
  }
  assert.throws(() => advance({...request,command:"anything"}));

  const oid = ch => ch.repeat(40);
  // Deliberately synthetic commit/blob and numeric IDs: these test the protocol, not GitHub.
  const target = {repository:"gduf-community/ai-data-competitions-ui",pullRequest:7,
    revision:oid("1"),baseRevision:oid("2"),app:oid("3"),storage:oid("4"),check:oid("5"),
    baseApp:oid("6"),baseStorage:oid("4")};
  const draft = {target,operation:draftOperation,commitment:draftCommitment};
  const receipt = {target,operation:draftOperation,positive:"passed",negative:"rejected",
    ci:{runId:77,headSha:target.revision,conclusion:"success"}};
  const draftBoth = async (input, status, next) => {
    const response = await post("workflow",input);
    assert.equal(response.status,200);
    const rest = await response.json();
    const mcp = await call("tools/call",{name:draftName,arguments:input});
    assert.deepEqual(JSON.parse(mcp.result.content[0].text),rest);
    assert.equal(rest.status,status);
    assert.equal(rest.next,next);
    assert.equal(rest.independentlyVerified,false);
    assert.equal(rest.pullRequestUrl,"https://github.com/gduf-community/ai-data-competitions-ui/pull/7");
    assert.equal(rest.stage,"application_draft_clear");
    assert.match(rest.methods.behavior,/Application draft acceptance/);
    assert.match(rest.methods.maintain,/same checklist|checker/);
    assert.doesNotMatch(rest.methods.behavior,/Registration display acceptance/);
    return rest;
  };
  await draftBoth(draft,"unverified","run_candidate_and_base_with_same_checker");
  const result = await draftBoth({...draft,evidence:receipt},"caller_reported_pass","retain_regression_and_recheck_on_change");
  assert.equal(result.ci.url,"https://github.com/gduf-community/ai-data-competitions-ui/actions/runs/77");
  assert.equal(result.ci.source,"caller_reported");
  await draftBoth({...draft,evidence:{...receipt,positive:"failed"}},"caller_reported_failure","inspect_contract_and_repeat");
  await draftBoth({...draft,evidence:{...receipt,negative:"accepted"}},"caller_reported_failure","inspect_contract_and_repeat");
  await draftBoth({...draft,evidence:{...receipt,positive:"unverified",negative:"unverified"}},"unverified","run_candidate_and_base_with_same_checker");
  const {ci:unneeded, ...receiptWithoutCI} = receipt;
  await draftBoth({...draft,evidence:receiptWithoutCI},"caller_reported_pass","retain_regression_and_recheck_on_change");
  for (const key of ["revision","baseRevision","app","storage","check","baseApp","baseStorage"]) {
    await draftBoth({...draft,evidence:{...receipt,target:{...target,[key]:oid("f")}}},"unverified","rerun_for_target");
  }
  await draftBoth({...draft,evidence:{...receipt,target:{...target,pullRequest:8}}},"unverified","rerun_for_target");
  await draftBoth({...draft,evidence:{...receipt,ci:{...receipt.ci,headSha:oid("a")}}},"unverified","rerun_for_target");
  const malformed = [
    {...draft,target:{...target,repository:"other/repo"}},
    {...draft,target:{...target,pullRequest:0}},
    {...draft,target:{...target,check:"HEAD"}},
    {...draft,target:{...target,baseRevision:target.revision}},
    {...draft,evidence:{...receipt,positive:"success"}},
    {...draft,evidence:{...receipt,ci:{...receipt.ci,runId:"77"}}},
    {...draft,evidence:{...receipt,ci:{...receipt.ci,url:"https://example.invalid"}}},
    {...draft,evidence:{operation:draftOperation,target,ci:receipt.ci}},
    {...draft,command:"anything"},
  ];
  for (const input of malformed) {
    assert.equal((await post("workflow",input)).status,400);
    assert.equal((await call("tools/call",{name:draftName,arguments:input})).error.code,-32602);
  }
  assert.equal((await call("tools/call",{name,arguments:draft})).error.code,-32602);
  assert.equal((await call("tools/call",{name:draftName,arguments:request})).error.code,-32602);
});
