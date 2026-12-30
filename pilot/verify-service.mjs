// Trusted acceptance client: reads GitHub evidence, never executes product code.
import assert from "node:assert/strict";
import { assertPstackRevision } from "./assert-pstack-revision.mjs";
import { randomBytes, createHash } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { serviceIdentity } from "../src/deployment.mjs";
import { authenticateActions } from "../src/actions-auth.mjs";
import { execFileSync } from "node:child_process";

// Read-only local/bundled MCP acceptance using an existing client credential.
// The credential stays in memory and is sent only to loopback and api.github.com.
if (process.argv[2] === "--private") {
  const originalEnv = {...process.env};
  let credential = process.env.GOVERNANCE_TEST_GITHUB_TOKEN;
  if (credential===undefined) {
    try {credential=execFileSync("gh",["auth","token"],{encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:10000}).trim();}
    catch {throw Error("No existing gh credential is available; set GOVERNANCE_TEST_GITHUB_TOKEN in the test process.");}
  }
  assert.ok(typeof credential==="string" && /^[^\s]{16,1024}$/.test(credential),"A valid client GitHub credential is required");
  const github = async path => {
    const response = await fetch(`https://api.github.com/${path}`,{headers:{authorization:`Bearer ${credential}`,
      accept:"application/vnd.github+json","x-github-api-version":"2022-11-28"},redirect:"error",signal:AbortSignal.timeout(15000)});
    assert.equal(response.status,200,`GitHub read probe returned HTTP ${response.status}`);
    return response.json();
  };
  let privateServer;
  try {
    const user = await github("user");
    if (process.env.GOVERNANCE_EXPECTED_LOGIN) assert.equal(user.login,process.env.GOVERNANCE_EXPECTED_LOGIN);
    let repository = process.argv[3];
    if (!repository) {
      const repositories = await github("user/repos?visibility=private&affiliation=owner&per_page=100&sort=updated");
      repository = repositories.find(repo => repo.private && repo.size>0)?.full_name;
    }
    assert.match(repository ?? "",/^[\w.-]+\/[\w.-]+$/,"Provide an accessible private repository");
    const metadata = await github(`repos/${repository}`);
    assert.equal(metadata.private,true,"This acceptance requires a real private repository");
    delete process.env.GOVERNANCE_ALLOWED_ORIGIN;
    process.env.GOVERNANCE_GITHUB_TOKEN = "deployment-sentinel-must-not-be-used";
    process.env.GOVERNANCE_LEAN_ALLOWED_USERS = "";
    const route = process.env.PREVIEW_OUTPUT
      ? resolve(process.env.PREVIEW_OUTPUT,"functions/api/mcp.func/api/mcp.mjs") : resolve("api/mcp.mjs");
    const handler = (await import(pathToFileURL(route))).default;
    privateServer = createServer(handler);
    await new Promise(resolve => privateServer.listen(0,"127.0.0.1",resolve));
    const url = `http://127.0.0.1:${privateServer.address().port}/api/mcp`;
    const request = async (method,params,token) => {
      const response = await fetch(url,{method:"POST",headers:{"content-type":"application/json",
        ...(token ? {"x-governance-github-token":token} : {})},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),signal:AbortSignal.timeout(60000)});
      assert.equal(response.status,200);
      const rpc = await response.json();
      assert.ok(!JSON.stringify(rpc).includes(credential),"MCP must never return credentials");
      assert.ok(!rpc.error,"The MCP request must be valid");
      return rpc.result;
    };
    const call = (name,args,token) => request("tools/call",{name,arguments:args},token);
    assert.equal((await request("initialize")).protocolVersion,"2025-06-18");
    assert.ok((await request("tools/list")).tools.some(tool => tool.name==="governance_check_access"));
    assert.ok(!(await call("governance_get_skill",{name:"pstack/how"})).isError);
    const configuration = await call("governance_check_access",{},credential);
    assert.equal(configuration.structuredContent.githubCredentialSource,"caller_header");
    assert.equal(configuration.structuredContent.githubLogin,user.login);
    assert.equal(configuration.structuredContent.githubIdentityVerified,true);
    assert.equal(configuration.structuredContent.accessVerified,false);
    const access = await call("governance_check_access",{target:repository},credential);
    assert.ok(!access.isError,JSON.stringify(access.structuredContent));
    assert.equal(access.structuredContent.accessVerified,true);
    const context = await call("governance_read_context",access.structuredContent.next.arguments,credential);
    assert.ok(!context.isError,JSON.stringify(context.structuredContent));
    const readme = context.structuredContent.instructions.find(file => file.type==="file" && /^README(?:\.|$)/i.test(file.path));
    assert.ok(readme,"Private repository must contain a README for this read acceptance");
    const file = await call("governance_read_context",{repository,path:readme.path,
      ref:access.structuredContent.target.revision,expectedRevision:access.structuredContent.target.revision},credential);
    assert.ok(!file.isError,JSON.stringify(file.structuredContent));
    assert.equal(typeof file.structuredContent.content,"string");
    const anonymous = await call("governance_check_access",{target:repository});
    assert.equal(anonymous.isError,true);
    const anonymousCode = anonymous.structuredContent.diagnostics.code;
    assert.ok(["github_not_found_or_inaccessible","github_rate_limited"].includes(anonymousCode));
    const anonymousDenied = anonymousCode === "github_not_found_or_inaccessible";
    const invalid = await call("governance_check_access",{target:repository},"invalid-private-token-for-acceptance");
    assert.equal(invalid.isError,true);
    assert.equal(invalid.structuredContent.diagnostics.code,"github_authentication_failed");
    const lean = await call("governance_verify_lean",{action:"status"},credential);
    assert.ok(!lean.isError);
    assert.equal(lean.structuredContent.authorization.authorized,false);
    process.env.GOVERNANCE_LEAN_ALLOWED_USERS = user.login;
    const permitted = await call("governance_verify_lean",{action:"status"},credential);
    assert.ok(!permitted.isError,JSON.stringify(permitted.structuredContent));
    assert.equal(permitted.structuredContent.authorization.authorized,true);
    assert.ok(["available","unavailable"].includes(permitted.structuredContent.status));
    console.log(JSON.stringify({status:anonymousDenied?"passed":"passed_with_blocked_probe",surface:process.env.PREVIEW_OUTPUT?"local_build_output":"local_source",githubLogin:user.login,
      privateRepository:repository,revision:access.structuredContent.target.revision,readmeRead:true,
      anonymousDenied,anonymousProbe:anonymousDenied?"private_access_denied":"blocked_by_github_rate_limit",
      invalidTokenDenied:true,unlistedComputeDenied:true,listedLeanStatusChecked:true,
      githubIdentityVerified:true,computeStarted:false,credentialReturned:false,githubWrites:0}));
  } finally {
    if (privateServer) await new Promise(resolve => privateServer.close(resolve));
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
    Object.assign(process.env,originalEnv);
  }
  process.exit(0);
}

if (process.argv[2] === "--wait-production") {
  const expected = process.env.GITHUB_SHA;
  assert.match(expected ?? "",/^[a-f0-9]{40}$/);
  let ready = false;
  for (let attempt=0;attempt<24;attempt++) {
    try {
      const response = await fetch(`${serviceIdentity.audience}/api/workflow?health=1`,{
        redirect:"error",signal:AbortSignal.timeout(15000)});
      if (response.ok) {
        const state = await response.json();
        if (state.deployment?.revision === expected && state.deployment?.environment === "production") {
          ready = true;
          break;
        }
      }
    } catch { /* Production may still be switching to this commit. */ }
    await new Promise(resolve => setTimeout(resolve,10000));
  }
  assert.ok(ready,"Expected production revision did not become ready");
  console.log(`Production ready at ${expected}`);
  process.exit(0);
}

const serviceMode=process.argv[2] === "--service";
const runId = serviceMode ? undefined : Number(process.argv[2]);
assert.ok(serviceMode || Number.isSafeInteger(runId) && runId > 0, "Usage: node pilot/verify-service.mjs --service [TARGET] | LEGACY_RUN_ID");
let endpoint = process.env.GOVERNANCE_ENDPOINT;
let key = process.env.GOVERNANCE_KEY;
let actionsIdentity = false;
let server;
if (!endpoint) {
  key = randomBytes(32).toString("hex");
  process.env.GOVERNANCE_KEY_SHA256 = createHash("sha256").update(key).digest("hex");
  const handler = async route => (await import(pathToFileURL(resolve(process.env.PREVIEW_OUTPUT
    ? `${process.env.PREVIEW_OUTPUT}/functions/api/${route}.func/api/${route}.mjs` : `api/${route}.mjs`)))).default;
  const [rest,mcp] = await Promise.all(["workflow","mcp"].map(handler));
  server = createServer((req,res) => (req.url === "/api/mcp" ? mcp : rest)(req,res));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  endpoint = `http://127.0.0.1:${server.address().port}/api/workflow`;
} else {
  assert.equal(new URL(endpoint).protocol,"https:","Remote evidence submission requires HTTPS");
  if (!key && process.env.GITHUB_ACTIONS === "true") {
    const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
    assert.ok(url.protocol === "https:" && url.hostname.endsWith(".actions.githubusercontent.com"));
    url.searchParams.set("audience",serviceIdentity.audience);
    const identity = await fetch(url,{headers:{authorization:`Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`},
      redirect:"error",signal:AbortSignal.timeout(15000)});
    assert.equal(identity.status,200,"GitHub could not issue the production identity");
    key = (await identity.json()).value;
    assert.ok(typeof key === "string");
    const claim = JSON.parse(Buffer.from(key.split(".")[1],"base64url"));
    console.error("Production identity metadata:",JSON.stringify(Object.fromEntries(
      ["iss","aud","repository_id","repository_owner_id","ref","sub","workflow_ref","workflow_sha","sha","event_name"]
        .map(name => [name,claim[name]]))));
    assert.ok(await authenticateActions(key,{released:{revision:process.env.GITHUB_SHA,environment:"production"}}),
      "GitHub issued an identity outside the deployed workflow policy");
    actionsIdentity = true;
  }
  assert.ok(key,"Set GOVERNANCE_KEY for the deployed endpoint");
}
try {
  const mcpUrl = new URL("mcp",endpoint);
  const send = async (url,body) => {
    const headers = {authorization:`Bearer ${key}`,
      "content-type":"application/json",accept:"application/json, text/event-stream"};
    if (process.env.GOVERNANCE_GITHUB_TOKEN) headers["x-governance-github-token"] = process.env.GOVERNANCE_GITHUB_TOKEN;
    return fetch(url,{method:"POST",redirect:"error",headers,body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  };
  const post = async (url,body) => {
    const response = await send(url,body);
    assert.equal(response.status,200,`Endpoint returned HTTP ${response.status}`);
    return response.json();
  };
  let init;
  for (let attempt=0;attempt<18;attempt++) {
    try {
      init = await post(mcpUrl,{jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18"}});
      if (actionsIdentity) assert.equal(init.result.deployment.revision,process.env.GITHUB_SHA);
      break;
    } catch (error) {
      if (!actionsIdentity || attempt===17) throw error;
      await new Promise(resolve => setTimeout(resolve,10000));
    }
  }
  assert.equal(init.result.protocolVersion,"2025-06-18");
  if (serviceMode) {
    const tools=await post(mcpUrl,{jsonrpc:"2.0",id:2,method:"tools/list"});
    for(const name of ["governance_workflow","governance_list_skills","governance_get_skill","governance_read_resource","governance_read_context","governance_check_access"]) {
      assert.ok(tools.result.tools.some(tool=>tool.name===name));
    }
    const call=async(name,args)=> {
      const rpc=await post(mcpUrl,{jsonrpc:"2.0",id:3,method:"tools/call",params:{name,arguments:args}});
      const data=rpc.result?.structuredContent??JSON.parse(rpc.result?.content?.find(block=>block.type==="text")?.text??"null");
      assert.ok(!rpc.error && !rpc.result?.isError,`MCP ${name} failed: ${JSON.stringify(rpc.error??data)}`);
      return data;
    };
    const results=[];
    const catalog=[];
    let offset=0,library;
    do {
      const page=await call("governance_list_skills",{offset,limit:30});
      catalog.push(...page.skills);library=page.library;offset=page.nextOffset;
    } while(offset!==null);
    assert.equal(catalog.length,67);
    assert.equal(new Set(catalog.map(s=>s.id)).size,catalog.length);
    assert.equal(library.skills,catalog.length);assert.equal(library.automations,0);
    assert.equal(catalog.find(s=>s.id==="pstack/no-prose")?.invocation,"explicit");
    assert.equal(library.plugins.length,5);
    const web=await call("governance_get_skill",{name:"governance/web-performance-regression"});
    assert.equal(web.sha256,catalog.find(skill=>skill.id===web.id)?.sha256);
    assert.equal(createHash("sha256").update(web.content).digest("hex"),web.sha256);
    assert.equal((await call("governance_read_resource",{path:web.path})).content,web.content);
    const checkSelection={mode:"required",policy:"pilot/verify-service.mjs mandatory-only protocol probe"};
    const audit=await call("governance_workflow",{target:serviceIdentity.repository,task:"no_prose_audit",capabilities:[],checkSelection});
    assert.equal(audit.plan.instructionDiscovery.source,"github_tree");
    assert.equal((await call("governance_get_skill",audit.next.arguments)).mode,"read_only");
    const ablation=await call("governance_workflow",{target:serviceIdentity.repository,task:"no_prose_eval",capabilities:["command_execution"],checkSelection});
    assert.equal(ablation.status,"capability_required");
    assert.ok(ablation.execution.missing.includes("cross_vendor_models"));
    assert.equal(ablation.plan.steps[0].trials.replicates,3);
    const router=await call("governance_get_skill",{name:"pstack/poteto-mode"});
    const playbook=await call("governance_read_resource",{path:"playbooks/bug-fix.md",relativeTo:router.path});
    assert.match(playbook.content,/Reproduce it yourself/);
    const standard=await post(mcpUrl,{jsonrpc:"2.0",id:4,method:"resources/read",params:{uri:playbook.uri}});
    assert.equal(standard.result.contents[0].text,playbook.content);
    const template=await call("governance_read_resource",{path:"pstack/skills/create-verification-skill/references/feature-map-example/search.md"});
    assert.ok(template.content.length>0);
    const image=await call("governance_read_resource",{path:"pstack/assets/logo.png"});
    assert.equal(createHash("sha256").update(Buffer.from(image.content,"base64")).digest("hex"),image.sha256);
    const original=await call("governance_get_skill",{name:"pstack/maintain-verification-skill"});
    assert.match(original.content,/0\. \*\*Locate the target/);
    assert.match(original.content,/4\. \*\*Live pass/);
    assertPstackRevision(original.source.revision);
    const html=await call("governance_get_skill",{name:"cursor-team-kit/pr-review-canvas"});
    assert.match(html.content,/template\.html/);
    assert.ok(!catalog.some(skill=>skill.id==="pr-review-canvas/pr-review-canvas"));
    assert.ok(catalog.every(skill=>skill.requiredOutputs.length>0));
    const fixPlan=await call("governance_workflow",{target:serviceIdentity.repository,task:"fix",capabilities:[],checkSelection});
    assert.equal(fixPlan.status,"capability_required");
    assert.ok(fixPlan.execution.missing.includes("command_execution"));
    assert.ok(fixPlan.execution.missing.includes("subagents"));
    assert.deepEqual(fixPlan.plan.steps.map(step=>step.skill),["pstack/how","pstack/poteto-mode","cursor-team-kit/verify-this"]);
    const targets=[process.argv[3] ?? "https://github.com/gduf-community/ai-data-competitions-ui/pull/231",serviceIdentity.repository];
    for(const target of targets) {
      const preview=await call("governance_workflow",{target,action:"inspect"});
      assert.equal(preview.selection.status,"defaulted");
      assert.deepEqual(preview.selection.ids,preview.selection.mandatory);
      assert.equal(preview.next.action,"ask_user");
      assert.equal(preview.selection.menu.groups.length,8);
      const request={target,action:"start",checkSelection:{...checkSelection,scope:preview.next.scope}};
      const rest=await post(endpoint,request),mcp=await call("governance_workflow",request);
      assert.deepEqual(rest,mcp);
      assert.equal(rest.status,"in_progress");
      assert.equal(rest.executor,"calling_ai");
      const loaded=[];
      for(const descriptor of rest.skills) {
        const skill=await call("governance_get_skill",{name:descriptor.id,target});
        assert.ok(skill.content.length>1000);
        assert.equal(createHash("sha256").update(skill.content).digest("hex"),descriptor.sha256);
        loaded.push({name:skill.name,sha256:skill.sha256});
      }
      const document=rest.instructions.find(file=>file.path==="README.md") ?? rest.instructions.find(file=>file.type==="file");
      assert.ok(document,"Target instructions are unavailable");
      const file=await call("governance_read_context",document.readWith.arguments);
      assert.ok(typeof file.content === "string" && file.content.length>0);
      if(!actionsIdentity) {
        const incomplete=await call("governance_workflow",{target,action:"record",checkpoint:rest.checkpoint,
          report:{summary:"Acceptance probe has not executed the required skills."}});
        assert.equal(incomplete.status,"report_incomplete");
        assert.equal(incomplete.reportValidation.executionVerified,false);
      }
      const resumed=await call("governance_workflow",{target,action:"resume",checkpoint:rest.checkpoint});
      assert.equal(resumed.status,"in_progress");
      const patches=rest.target.pullRequest ? await call("governance_read_context",{target,section:"files",limit:5}) : null;
      const history=await call("governance_read_context",{target,section:"history",limit:1});
      assert.ok(history.commits.length>0);
      const ci=await call("governance_read_context",{target,section:"ci",limit:5});
      assert.ok(Array.isArray(ci.runs)&&Array.isArray(ci.checks)&&Array.isArray(ci.statuses));
      assert.ok([...ci.runs,...ci.checks,...ci.statuses].every(item=>item.scope==="ci_only"));
      results.push({target:rest.target,status:rest.status,executor:rest.executor,skills:loaded,
        instructionFile:{path:file.path,sha:file.sha},changedFiles:patches?.files.map(file=>file.path),
        historyCommit:history.commits[0].sha,
        ciMetadata:{runs:ci.runs.length,checks:ci.checks.length,statuses:ci.statuses.length,scope:"ci_only"},
        checkpointStorage:resumed.checkpointStorage,restMcpMatch:true});
    }
    const verification=await call("governance_workflow",{target:serviceIdentity.repository,action:"start",task:"verify"});
    assert.equal(verification.verification.status,"complete");
    assert.equal(verification.routing.primarySkill,"pstack/create-verification-skill");
    if(actionsIdentity) {
      assert.equal((await send(endpoint,{target:targets[0],action:"record",report:{summary:"not permitted for CI identity"}})).status,403);
    }
    console.log(JSON.stringify({transport:server ? "local_packaged_functions" : "deployed_functions",
      productionRevision:init.result.deployment?.revision,service:"skills_governance",restMcpMatch:true,
      actionsReadOnly:actionsIdentity,library:{...library,catalog:undefined},
      resourceChecks:[playbook,template,image].map(r=>({path:r.path,sha256:r.sha256})),
      instructionAudit:audit.plan.instructionDiscovery,ablationMissing:ablation.execution.missing,
      verificationRouting:verification.routing.primarySkill,targets:results},null,2));
  } else {
  const {policy}=await import("../src/legacy.mjs");
  const request = {action:"status",repository:policy.repository,pullRequest:policy.pullRequest,runId};
  const rest = await post(endpoint,request);
  const rpc = await post(mcpUrl,{jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"governance_workflow",arguments:request}});
  assert.deepEqual(rpc.result.structuredContent,rest);
  assert.equal(rest.status,"awaiting_review");
  assert.equal(rest.independentlyVerified,true);
  assert.equal(rest.mergeAllowed,false);
  if (actionsIdentity) {
    const denied = await send(endpoint,{...request,action:"start"});
    assert.equal(denied.status,403,"Production Actions identity must not dispatch jobs");
  }
  console.log(JSON.stringify({transport:server ? "local_packaged_functions" : "deployed_functions",restMcpMatch:true,
    productionRevision:init.result.deployment?.revision,actionsReadOnly:actionsIdentity,...rest},null,2));
  }
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
}
