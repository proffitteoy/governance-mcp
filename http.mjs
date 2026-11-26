import { createHash, timingSafeEqual } from "node:crypto";
import { advance, advancePR, baseline, commitment, draftInputSchema, draftOperation, inputSchema, operation } from "./workflow.mjs";
import { govern, governanceInputSchema, GovernanceError, githubClient, deployment } from "./coordinator.mjs";
import { authenticateActions } from "./actions-auth.mjs";

const protocol = "2025-06-18";
const tool = { name:"registration_workflow", description:"Plan or report the pinned registration display contract. Read both files locally first. Baseline: " +
  JSON.stringify(baseline) + ". Commitment: " + commitment + ". Operation: " + operation, inputSchema };
const draftTool = {
  name:"application_draft_clear_workflow",
  description:"Plan or report application-draft removal feedback for Web #19. Bind caller-observed candidate and base checks to the exact pull request, commits and reviewed blobs. CI metadata is not behavioral evidence.",
  inputSchema:draftInputSchema,
};
for (const descriptor of [tool,draftTool]) descriptor.annotations = {
  readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false,
};
const governanceTool = {
  name:"governance_workflow",
  description:"Inspect, start or resume the reviewed PR governance lifecycle. Reads actual GitHub identities and retained Actions evidence; returns the next action. Does not accept caller pass/fail claims or merge PRs.",
  inputSchema:governanceInputSchema,
  annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true},
};
const tools = new Map([[tool.name,[tool,advance]],
  [draftTool.name,[draftTool,input => advancePR(input,draftOperation)]],
  [governanceTool.name,[governanceTool,govern]]]);
async function authenticated(header) {
  const expected = process.env.GOVERNANCE_KEY_SHA256;
  if (typeof header !== "string" || !/^Bearer [^\s]{16,16384}$/.test(header)) return null;
  if (/^[a-f0-9]{64}$/.test(expected ?? "") && header.length <= 519 &&
      timingSafeEqual(Buffer.from(expected,"hex"),createHash("sha256").update(header.slice(7)).digest())) return "key";
  return await authenticateActions(header.slice(7)) ? "actions" : null;
}
async function rpc(body, options) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {jsonrpc:"2.0",id:null,error:{code:-32600,message:"Invalid request"}};
  }
  const { method, params, id } = body;
  const fail = (code,message) => ({jsonrpc:"2.0",id:id ?? null,error:{code,message}});
  if (body.jsonrpc !== "2.0" || typeof method !== "string" ||
      !(typeof id === "string" || (typeof id === "number" && Number.isFinite(id)))) return fail(-32600,"Invalid request");
  let result;
  if (method === "initialize") result = {protocolVersion:protocol, capabilities:{tools:{}}, serverInfo:{name:"governance",version:"0.2.0"},deployment};
  else if (method === "ping") result = {};
  else if (method === "tools/list") result = {tools:[...tools.values()].map(([descriptor]) => descriptor)};
  else if (method === "tools/call" && tools.has(params?.name)) {
    try {
      const data = params.name === governanceTool.name ? await govern(params.arguments,options) :
        await tools.get(params.name)[1](params.arguments);
      result = {content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data};
    }
    catch (error) {
      if (error instanceof GovernanceError && error.status !== 400) {
        result = {isError:true,content:[{type:"text",text:error.message}]};
      } else return fail(-32602,"Invalid workflow input or dependency unavailable; inspect configuration and retry.");
    }
  } else return fail(-32601,"Method or tool unavailable");
  return {jsonrpc:"2.0", id, result};
}
export function endpoint(mcp) {
  return async function handle(req,res) {
    const send = (status, data) => {
      res.statusCode = status;
      res.setHeader("Cache-Control","no-store");
      if (data !== undefined) res.setHeader("Content-Type","application/json");
      res.end(data === undefined ? undefined : JSON.stringify(data));
    };
    if (!mcp && req.method === "GET" && req.url === "/api/workflow?health=1") {
      return send(200,{status:"ready",deployment});
    }
    if (req.headers.origin && req.headers.origin !== process.env.GOVERNANCE_ALLOWED_ORIGIN) return send(403);
    const identity = await authenticated(req.headers.authorization);
    if (!identity) return send(401);
    if (req.method !== "POST") { res.setHeader("Allow","POST"); return send(405); }
    if (mcp && req.headers["mcp-protocol-version"] && req.headers["mcp-protocol-version"] !== protocol) return send(400);
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")) return send(415);
    try {
      let body = req.body;
      if (body === undefined) {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8192) return send(413);
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks).toString();
      }
      if (Buffer.byteLength(typeof body === "string" ? body : JSON.stringify(body)) > 8192) return send(413);
      if (typeof body === "string") body = JSON.parse(body);
      if (identity === "actions") {
        const request = mcp ? body?.params?.arguments : body;
        const metadata = mcp && ["initialize","ping","tools/list","notifications/initialized"].includes(body?.method);
        const read = ["inspect","status"].includes(request?.action) && (!mcp ||
          (body?.method === "tools/call" && body.params?.name === governanceTool.name));
        if (!metadata && !read) return send(403,{error:"Actions identity is read-only"});
      }
      const token = req.headers["x-governance-github-token"] ?? process.env.GOVERNANCE_GITHUB_TOKEN;
      if (token !== undefined && (typeof token !== "string" || !/^[^\s]{16,1024}$/.test(token))) return send(400);
      const options = {github:githubClient(token)};
      if (!mcp) return send(200,body && Object.hasOwn(body,"action") ? await govern(body,options) :
        body?.operation === draftOperation ? advancePR(body,draftOperation) : advance(body));
      if (body?.jsonrpc === "2.0" && body.id === undefined && typeof body.method === "string") return send(202);
      return send(200,await rpc(body,options));
    } catch (error) {
      return send(error instanceof GovernanceError ? error.status : 400,
        {error:error instanceof GovernanceError ? error.message : "invalid request or dependency unavailable"});
    }
  };
}
