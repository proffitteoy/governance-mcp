// Trusted acceptance client: reads GitHub evidence, never executes product code.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { policy } from "../coordinator.mjs";

const runId = Number(process.argv[2]);
assert.ok(Number.isSafeInteger(runId) && runId > 0, "Usage: node pilot/verify-service.mjs RUN_ID");
let endpoint = process.env.GOVERNANCE_ENDPOINT;
let key = process.env.GOVERNANCE_KEY;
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
  assert.ok(key,"Set GOVERNANCE_KEY for the deployed endpoint");
}
try {
  const mcpUrl = new URL("mcp",endpoint);
  const post = async (url,body) => {
    const response = await fetch(url,{method:"POST",redirect:"error",headers:{authorization:`Bearer ${key}`,
      "content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify(body),
      signal:AbortSignal.timeout(90000)});
    assert.equal(response.status,200,`Endpoint returned HTTP ${response.status}`);
    return response.json();
  };
  const init = await post(mcpUrl,{jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18"}});
  assert.equal(init.result.protocolVersion,"2025-06-18");
  const request = {action:"status",repository:policy.repository,pullRequest:policy.pullRequest,runId};
  const rest = await post(endpoint,request);
  const rpc = await post(mcpUrl,{jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"governance_workflow",arguments:request}});
  assert.deepEqual(rpc.result.structuredContent,rest);
  assert.equal(rest.status,"awaiting_review");
  assert.equal(rest.independentlyVerified,true);
  assert.equal(rest.mergeAllowed,false);
  console.log(JSON.stringify({transport:server ? "local_packaged_functions" : "deployed_functions",restMcpMatch:true,...rest},null,2));
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
}
