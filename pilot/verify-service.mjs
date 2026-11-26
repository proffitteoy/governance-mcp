// Trusted acceptance client: reads GitHub evidence, never executes product code.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { policy } from "../coordinator.mjs";
import { authenticateActions } from "../actions-auth.mjs";

if (process.argv[2] === "--wait-production") {
  const expected = process.env.GITHUB_SHA;
  assert.match(expected ?? "",/^[a-f0-9]{40}$/);
  let ready = false;
  for (let attempt=0;attempt<24;attempt++) {
    try {
      const response = await fetch(`${policy.runner.audience}/api/workflow?health=1`,{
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

const runId = Number(process.argv[2]);
assert.ok(Number.isSafeInteger(runId) && runId > 0, "Usage: node pilot/verify-service.mjs RUN_ID");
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
    url.searchParams.set("audience",policy.runner.audience);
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
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
}
