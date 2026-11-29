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
    assert.equal((await fetch(base + "/api/" + path,{method:"POST"})).status,415);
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

test("public MCP needs no login and never inherits deployment credentials or compute permissions",async t => {
  const originalEnv = {...process.env}, nativeFetch = globalThis.fetch, upstream = [];
  for (const name of ["GOVERNANCE_GITHUB_CLIENT_ID","GOVERNANCE_GITHUB_CLIENT_SECRET","GOVERNANCE_OAUTH_SECRET","GOVERNANCE_ALLOWED_ORIGIN"]) delete process.env[name];
  process.env.GOVERNANCE_GITHUB_TOKEN = "deployment-private-credential";
  const key = randomBytes(32).toString("hex");
  process.env.GOVERNANCE_KEY_SHA256 = createHash("sha256").update(key).digest("hex");
  globalThis.fetch = async (url,options) => {
    if (!String(url).startsWith("https://api.github.com/")) return nativeFetch(url,options);
    upstream.push({url:String(url),authorization:options.headers.authorization});
    if (String(url).includes("/private/") && options.headers.authorization!=="Bearer caller-private-credential") {
      return Response.json({message:"Not Found"},{status:404});
    }
    if (/\/repos\/[^/]+\/[^/]+$/.test(String(url))) {
      return Response.json({full_name:new URL(url).pathname.slice(7),default_branch:"main"});
    }
    if (String(url).endsWith("/commits/main")) return Response.json({sha:"a".repeat(40)});
    if (String(url).includes("/contents/README.md")) return Response.json({type:"file",path:"README.md",sha:"b".repeat(40),
      encoding:"base64",content:Buffer.from("Fixed README").toString("base64")});
    return Response.json({message:"Not Found"},{status:404});
  };
  t.after(() => {
    globalThis.fetch = nativeFetch;
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
    Object.assign(process.env,originalEnv);
  });
  const [api,mcp] = await Promise.all(["workflow","mcp"].map(handler));
  const server = createServer((req,res) => (req.url==="/api/mcp" ? mcp : api)(req,res));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route,body,headers = {}) => nativeFetch(`${base}/api/${route}`,{method:"POST",
    headers:{"content-type":"application/json",...headers},body:JSON.stringify(body)});
  const rpc = async (method,params,headers) => {
    const response = await post("mcp",{jsonrpc:"2.0",id:1,method,params},headers);
    assert.equal(response.status,200);
    assert.equal(response.headers.get("www-authenticate"),null);
    return (await response.json()).result;
  };
  assert.equal((await rpc("initialize")).protocolVersion,"2025-06-18");
  assert.ok((await rpc("tools/list")).tools.some(tool => tool.name==="governance_list_skills"));
  assert.ok((await rpc("tools/call",{name:"governance_list_skills",arguments:{kind:"skill"}})).structuredContent);
  const skill = (await rpc("tools/call",{name:"governance_get_skill",arguments:{name:"pstack/how"}})).structuredContent;
  assert.match(skill.content,/# How/);
  assert.equal((await rpc("resources/read",{uri:skill.uri})).contents[0].text,skill.content);
  assert.ok((await rpc("resources/list")).resources.length);
  const resource = await rpc("tools/call",{name:"governance_read_resource",arguments:{path:"pstack/skills/how/SKILL.md"}});
  assert.ok(!resource.isError && resource.structuredContent,JSON.stringify(resource));
  assert.equal(upstream.length,0,"Bundled methods require no GitHub requests");
  const context = await rpc("tools/call",{name:"governance_read_context",arguments:{target:"public/project",path:"README.md"}});
  assert.ok(!context.isError,JSON.stringify(context));
  assert.ok(upstream.length>0);
  assert.ok(upstream.every(call => call.authorization===undefined));
  assert.equal((await post("workflow",{repository:"private/project",action:"start"})).status,404);
  const supplied = await rpc("tools/call",{name:"governance_read_context",arguments:{target:"private/project",path:"README.md"}},
    {"x-governance-github-token":"caller-private-credential"});
  assert.ok(!supplied.isError,JSON.stringify(supplied));
  assert.equal(upstream.at(-1).authorization,"Bearer caller-private-credential");
  assert.ok(upstream.every(call => call.authorization!=="Bearer deployment-private-credential"));
  const before = upstream.length;
  const input = {repository:"private/project",task:"explain",externalContext:{revision:"a".repeat(40),
    evidence:["local/fixed-checkout.json"],files:[{path:"README.md",content:"Caller-authorized private context"}]}};
  const start = await (await post("workflow",{...input,action:"start"})).json();
  assert.equal(start.context.source,"caller_reported");
  const recorded = (await rpc("tools/call",{name:"governance_workflow",arguments:{...input,action:"record",checkpoint:start.checkpoint,
    report:{summary:"Private source reviewed",steps:start.plan.steps.map(step => ({skill:step.skill,sha256:step.sha256,status:"completed",
      outputs:Object.keys(step.outputs).map(name => ({name,summary:"Fixed source traced",evidence:["local/review.md"]}))}))}}})).structuredContent;
  assert.equal(recorded.status,"caller_reported");
  assert.equal(recorded.independentlyVerified,false);
  assert.equal((await (await post("workflow",{...input,action:"resume",checkpoint:recorded.checkpoint})).json()).context.source,"caller_reported");
  const lean = await rpc("tools/call",{name:"governance_verify_lean",arguments:{action:"status"}});
  assert.equal(lean.isError,true);
  assert.match(lean.structuredContent.error,/maintenance key/);
  assert.equal(upstream.length,before,"External context and denied compute must not contact GitHub");
  assert.equal((await post("mcp",{}, {authorization:"Bearer invalid-credential"})).status,401);
  process.env.GOVERNANCE_OAUTH_SECRET = "incomplete-optional-config";
  assert.equal((await rpc("initialize")).protocolVersion,"2025-06-18","Optional OAuth configuration cannot block public access");
  const browser = await post("mcp",{jsonrpc:"2.0",id:1,method:"initialize"},{origin:"https://client.example"});
  assert.equal(browser.status,200);
  assert.equal(browser.headers.get("access-control-allow-origin"),"https://client.example");
  const preflight = await nativeFetch(`${base}/api/mcp`,{method:"OPTIONS",headers:{origin:"https://client.example"}});
  assert.equal(preflight.status,204);
  assert.equal((await post("mcp",{jsonrpc:"2.0",id:1,method:"initialize"},{authorization:`Bearer ${key}`})).status,200);
  const maintenance = await rpc("tools/call",{name:"governance_read_context",arguments:{target:"public/project",path:"README.md"}},
    {authorization:`Bearer ${key}`});
  assert.ok(!maintenance.isError,JSON.stringify(maintenance));
  assert.equal(upstream.at(-1).authorization,"Bearer deployment-private-credential");
});
