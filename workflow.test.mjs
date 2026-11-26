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
import { advance, baseline, commitment, operation } from "./workflow.mjs";
import { readFile } from "node:fs/promises";

test("HTTP API and MCP share the plan, evidence and iteration", async t => {
  const [api, mcp] = await Promise.all(["workflow", "mcp"].map(handler));
  const token = randomBytes(32).toString("hex");
  process.env.GOVERNANCE_KEY_SHA256 = createHash("sha256").update(token).digest("hex");
  const server = createServer((req,res) => (req.url === "/api/mcp" ? mcp : api)(req,res));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, data, key=token) => fetch(base + "/api/" + path,{method:"POST",headers:{
    authorization:"Bearer " + key,"content-type":"application/json",accept:"application/json, text/event-stream",
    "mcp-protocol-version":"2025-06-18"}, body:JSON.stringify(data)});
  const call = async (method, params) => (await post("mcp",{jsonrpc:"2.0",id:1,method,params})).json();
  assert.equal((await call("initialize",{protocolVersion:"2025-06-18"})).result.protocolVersion,"2025-06-18");
  assert.equal((await post("mcp",{jsonrpc:"2.0",method:"notifications/initialized"})).status,202);
  const name = (await call("tools/list",{})).result.tools[0].name;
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
});
