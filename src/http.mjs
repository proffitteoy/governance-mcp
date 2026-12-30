import { createHash, timingSafeEqual } from "node:crypto";
import { listSkills, listSkillInputSchema, readResource, resourceInputSchema, listResources, readMcpResource, skillDiscoveryInstructions } from "./skills.mjs";
import { govern, governanceInputSchema, GovernanceError, githubClient, getSkill, readContext, checkAccess, skillInputSchema, contextInputSchema, accessInputSchema, errorDetails } from "./coordinator.mjs";
import { checkForm, formChoice, selectionGuide } from "./check-selection.mjs";
import { deployment } from "./deployment.mjs";
import { authenticateActions } from "./actions-auth.mjs";
import { verifyLean, leanPermission, leanInputSchema } from "./lean.mjs";

const protocol = "2025-06-18", multiRound="2026-07-28";
const supportedVersions=[multiRound,"2025-11-25",protocol];
const serverInfo={name:"governance",version:"0.5.0"},capabilities={tools:{},resources:{}};
const instructions=skillDiscoveryInstructions+"\nPublic skills and resources need no login. For private repositories, prefer the client's own authorized GitHub tools plus externalContext, or configure X-Governance-Github-Token in the MCP client's secret headers. Never request or transmit tokens in tool arguments or chat. Use governance_check_access with a target to verify this connection's access.";
const metaKey="io.modelcontextprotocol/";

// The legacy JSON transport uses a conversational answer. New clients advertise
// form support on each RPC and repeat tools/call with the matching inputResponses.
async function workflowCall(params,options) {
  const input=params.arguments;
  const elicitation=params._meta?.[metaKey+"clientCapabilities"]?.elicitation;
  const responses=params.inputResponses;
  const object=value=>value!==null && typeof value==="object" && !Array.isArray(value);
  const canAsk=options.multiRound && object(elicitation) && (object(elicitation.form) || !Object.keys(elicitation).length) &&
    ["start","resume","replan"].includes(input?.action) && input.selectionUI!=="chat";
  if(responses!==undefined && (!canAsk || !object(responses)))
    throw new TypeError("Unexpected inputResponses. Use the pending check selection.");
  const inputRequests={},used=new Set();
  const data=await govern(input,{...options,selectionAnswer(menu,target) {
    if(!canAsk)return;
    const key="checks_"+menu.scope;
    if(!responses || !Object.hasOwn(responses,key)) {
      inputRequests[key]=checkForm(target,menu);
      return;
    }
    const choice=formChoice(responses[key],menu,(_path,message)=>{throw new TypeError(message);});
    used.add(key);
    return choice;
  }});
  if(responses && (Object.keys(inputRequests).length || !used.size || Object.keys(responses).length!==used.size))
    throw new TypeError("Unmatched check response. Inspect the current scope again.");
  if(!Object.keys(inputRequests).length)return {content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data};
  return {resultType:"input_required",inputRequests};
}
const governanceTool = {
  name:"governance_workflow",
  description:selectionGuide+" Provide target/repository or up to eight targets. Actions: inspect, start, resume, status, record, replan. record requires checkpoint and report.summary (findings optional); replan requires checkpoint and replanReason without report. Batch entries carry checkpoint/report. status/record default to compact; full/recovery export complete checkpoints. Optional checkpointMode=delta reuses the exact prior checkpoint and submitted report via baseHash and fromReport; reconstruct and verify before saving. receipt separates codeGovernance from transcript/cross-vendor audit, preserving all blockers and declared verification scope. Replan preserves requiredChecks/project scope. evidenceRefs share report.evidence. Fresh workspace/capabilityStates expose stale evidence and runtime gaps. GitHub errors include diagnostics.continuation argument templates. The caller executes and stores state; all report validation remains caller_reported, never independent verification.",
  inputSchema:governanceInputSchema,
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true},
};
const catalogTool = {name:"governance_list_skills",description:"Use when choosing which skill fits a code explanation, design, fix, review, verification, CI failure or PR delivery. Browse kind=skill by phase with responseMode=compact, or search short Chinese/English keywords. Compare selection.useWhen, notWhen and related. Read the selected id with governance_get_skill. Principles are conditional helpers. Paginate using nextOffset.",inputSchema:listSkillInputSchema,
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}};
const skillTool = {name:"governance_get_skill",description:"Read a complete original Skill by qualified id and its usage contract. Preserve task from a workflow's readWith or next.arguments for the correct mode and outputs, even with knownHashes. The shared adapter defaults to a hash and read reference. Use responseMode=full to expand it once. Read prerequisites. Loading a skill does not execute it.",inputSchema:skillInputSchema,
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}};
const resourceTool = {name:"governance_read_resource",description:"Read a bundled playbook, reference, agent definition, script, template, image or license. List directories; paginate text/items with nextOffset. Resolve original relative links by passing the containing file as relativeTo. Every file is pinned and hash checked; no code is executed.",inputSchema:resourceInputSchema,
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}};
const contextTool = {name:"governance_read_context",description:"Provide target or repository; optional pullRequest or repository ref. Sections: overview, files, discussion, history, ci, stack. limit is 1–30. Pass expectedRevision and PR expectedBaseRevision; follow next for fixed-version pagination and drift guards. stack reports PR dependencies, ancestry, parents and a review-only post-merge/retarget plan; open PR state differs from commits in main. GitHub failures include diagnostics.continuation with a fillable externalContext workflow request. Commit/CI metadata is not behavior proof.",inputSchema:contextInputSchema,
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true}};
const accessTool = {name:"governance_check_access",description:"Check the current MCP connection's credential source and verify the GitHub account when a caller token is supplied. Pass a target to verify live GitHub metadata and root Contents access. Tokens belong in the MCP client's X-Governance-Github-Token secret header, never tool arguments or chat. Returns no credentials; Lean separately checks its allowed-user list. If client headers are unavailable, use externalContext with the client's own authorized GitHub tools.",inputSchema:accessInputSchema,
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true}};
const leanTool = {name:"governance_verify_lean",description:"Run Lean in an isolated Vercel Sandbox. action=check compiles a small Lean 4.36 source and audits named declarations. action=chart elaborates one fully qualified Lean 4.34.1 theorem and returns hashed Mermaid charts, report.md and facts.json; optional tactics adds tactic text. Chart findings are target-scoped. Public action=status reports safe profiles, authentication diagnostics, runtime readiness and canExecute without starting compute; status does not satisfy a required remote execution. Check/chart require the maintenance key or an explicitly allowed GitHub user. No Mathlib or independent proof certification. Each execution consumes Sandbox quota.",inputSchema:leanInputSchema,
  annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false}};
const tools = new Map([[governanceTool.name,[governanceTool,govern]],
  [catalogTool.name,[catalogTool,listSkills]],[skillTool.name,[skillTool,getSkill]],
  [resourceTool.name,[resourceTool,readResource]],[contextTool.name,[contextTool,readContext]],[accessTool.name,[accessTool,checkAccess]],
  [leanTool.name,[leanTool,verifyLean]]]);
const legacyNames = ["registration_workflow","application_draft_clear_workflow"];
async function authenticated(header) {
  if (header === undefined) return {kind:"anonymous"};
  const expected = process.env.GOVERNANCE_KEY_SHA256;
  if (typeof header !== "string" || !/^Bearer [^\s]{16,16384}$/.test(header)) return null;
  if (/^[a-f0-9]{64}$/.test(expected ?? "") && header.length <= 519 &&
      timingSafeEqual(Buffer.from(expected,"hex"),createHash("sha256").update(header.slice(7)).digest())) return {kind:"key"};
  return await authenticateActions(header.slice(7)) ? {kind:"actions"} : null;
}
async function rpc(body, options) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {jsonrpc:"2.0",id:null,error:{code:-32600,message:"Invalid request"}};
  }
  const { method, params, id } = body;
  const fail = (code,message,data) => ({jsonrpc:"2.0",id:id ?? null,error:{code,message,...(data?{data}:{})}});
  if (body.jsonrpc !== "2.0" || typeof method !== "string" ||
      !(typeof id === "string" || (typeof id === "number" && Number.isFinite(id)))) return fail(-32600,"Invalid request");
  let result;
  if(method==="server/discover" && options.multiRound)result={supportedVersions,capabilities,instructions};
  else if (method === "initialize" && !options.multiRound) result = {protocolVersion:params?.protocolVersion==="2025-11-25"?params.protocolVersion:protocol,capabilities,serverInfo,instructions,deployment};
  else if (method === "ping" && !options.multiRound) result = {};
  else if (method === "tools/list") {
    const {legacyTools}=await import("./legacy.mjs");
    result = {tools:[...tools.values(),...legacyTools.values()].map(([descriptor]) => descriptor)};
  }
  else if (["resources/list","resources/read","resources/templates/list"].includes(method)) {
    try {
      result=method==="resources/list" ? listResources(params?.cursor) : method==="resources/read" ? readMcpResource(params?.uri) :
        {resourceTemplates:[{uriTemplate:"governance://library/{+path}",name:"Pinned skill library",
          description:"Original skill files and their complete scripts, templates, references, images and licenses. Discover paths with governance_read_resource."}]};
    } catch(error) { return fail(-32602,error instanceof TypeError ? error.message : "Resource unavailable; verify the bundled library build."); }
  }
  else if (method === "tools/call" && (tools.has(params?.name) || legacyNames.includes(params?.name))) {
    try {
      const selected=tools.get(params.name) ?? (await import("./legacy.mjs")).legacyTools.get(params.name);
      if (options.githubCredentialSource === "caller_header" && (params.name === accessTool.name ||
          params.name === leanTool.name && options.identity.kind === "anonymous")) {
        try {
          const user = await options.github("user");
          if (!Number.isSafeInteger(user?.id) || user.id <= 0 || typeof user.login !== "string" ||
              !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(user.login)) {
            throw new GovernanceError("GitHub returned an invalid account identity.",502);
          }
          options = {...options,githubLogin:user.login,
            identity:options.identity.kind === "anonymous" ? {kind:"github",login:user.login,userId:user.id} : options.identity};
        } catch(error) {
          if(params.name!==leanTool.name)throw error;
          options={...options,authenticationError:{code:error.diagnostics?.code??"github_invalid_identity"}};
        }
      }
      if(params.name===governanceTool.name)result=await workflowCall(params,options);
      else {
        const data = await selected[1](params.arguments,options);
        if(params.name===accessTool.name) data.permissions={repositoryRead:{verified:data.accessVerified,scope:data.scope??"not_checked"},
          lean:leanPermission(options)};
        result = {content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data};
      }
    }
    catch (error) {
      if (error instanceof GovernanceError && error.status !== 400) {
        const data=errorDetails(error);
        result = {isError:true,content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data};
      } else if(error instanceof TypeError || error instanceof GovernanceError) return fail(-32602,error.message,error.diagnostics);
      else result={isError:true,content:[{type:"text",text:"Dependency unavailable or bundled resource failed integrity checks; inspect the service build and retry."}]};
    }
  } else return fail(-32601,"Method or tool unavailable");
  if(options.multiRound)result={resultType:"complete",...result,_meta:{...result._meta,[metaKey+"serverInfo"]:serverInfo}};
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
    if (req.headers.origin && process.env.GOVERNANCE_ALLOWED_ORIGIN && req.headers.origin !== process.env.GOVERNANCE_ALLOWED_ORIGIN) return send(403);
    if (req.headers.origin) {
      res.setHeader("Access-Control-Allow-Origin",req.headers.origin);
      res.setHeader("Vary","Origin");
      res.setHeader("Access-Control-Expose-Headers","WWW-Authenticate");
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods","POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name, X-Governance-Github-Token");
        return send(204);
      }
    }
    let identity;
    try {
      identity = await authenticated(req.headers.authorization);
      if (!identity) {res.setHeader("WWW-Authenticate","Bearer");return send(401,{error:"Service credentials were rejected.",
        diagnostics:{code:"service_credentials_invalid",authentication:{type:"unrecognized_bearer",verified:false},
          next:{action:"configure_client_credentials",message:"Use the GitHub token header for user access; remove cached legacy service tokens. Public status needs no Authorization header."}}});}
    } catch {return send(503,{error:"Authentication unavailable"});}
    if (req.method !== "POST") { res.setHeader("Allow","POST"); return send(405); }
    const version=req.headers["mcp-protocol-version"],modern=mcp && version===multiRound;
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")) return send(415);
    try {
      let body = req.body;
      if (body === undefined) {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 32768) return send(413);
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks).toString();
      }
      if (Buffer.byteLength(typeof body === "string" ? body : JSON.stringify(body)) > 32768) return send(413);
      if (typeof body === "string") body = JSON.parse(body);
      if(mcp) {
        const mismatch=()=>send(400,{jsonrpc:"2.0",id:body?.id??null,error:{code:-32020,message:"MCP headers and request metadata disagree."}});
        if(version && !supportedVersions.includes(version))return send(400,{jsonrpc:"2.0",id:body?.id??null,
          error:{code:-32022,message:"Unsupported protocol version.",data:{supported:supportedVersions,requested:version}}});
        const meta=body?.params?._meta;
        if(modern || meta?.[metaKey+"protocolVersion"]===multiRound) {
          const declared=meta?.[metaKey+"clientCapabilities"],name=req.headers["mcp-name"];
          const encoded=/^=\?base64\?([A-Za-z0-9+/]+=*)\?=$/.exec(name);
          const value=encoded?Buffer.from(encoded[1],"base64").toString("utf8"):name;
          const expected=body?.method==="resources/read"?body.params?.uri:body?.method==="tools/call"?body.params?.name:undefined;
          if(!modern || meta?.[metaKey+"protocolVersion"]!==version || req.headers["mcp-method"]!==body?.method ||
              value!==expected || !declared || typeof declared!=="object" || Array.isArray(declared))return mismatch();
        }
      }
      if (identity.kind === "actions") {
        const request = mcp ? body?.params?.arguments : body;
        const metadata = mcp && ["initialize","server/discover","ping","tools/list","resources/list","resources/read","resources/templates/list","notifications/initialized"].includes(body?.method);
        const read = mcp && body?.method === "tools/call" && [catalogTool.name,skillTool.name,resourceTool.name,contextTool.name,accessTool.name].includes(body.params?.name) ||
          ["inspect","start","resume","status"].includes(request?.action ?? "inspect") && (!mcp ||
          (body?.method === "tools/call" && body.params?.name === governanceTool.name));
        const leanStatus=mcp && body?.method==="tools/call" && body.params?.name===leanTool.name && body.params.arguments?.action==="status";
        if (!metadata && !read && !leanStatus) return send(403,{error:"Actions identity is read-only",
          diagnostics:{code:"read_only_identity",authentication:{type:"actions",verified:true},next:{action:"configure_client_credentials"}}});
      }
      const suppliedToken = req.headers["x-governance-github-token"];
      const token = suppliedToken ??
        (["key","actions"].includes(identity.kind) ? process.env.GOVERNANCE_GITHUB_TOKEN : undefined);
      if (token !== undefined && (typeof token !== "string" || !/^[^\s]{16,1024}$/.test(token))) return send(400);
      // Explicit null prevents githubClient's maintenance default from leaking to public callers.
      const githubCredentialSource = suppliedToken!==undefined ? "caller_header" : token!==undefined ? "deployment" : "none";
      const options = {multiRound:modern,github:githubClient(token ?? null),identity,githubCredentialSource,vercelOidcToken:req.headers["x-vercel-oidc-token"]};
      if (!mcp) return send(200,body && (Object.hasOwn(body,"action") || typeof body.target === "string" || body.repository !== undefined || body.targets!==undefined) ? await govern(body,options) :
        (await import("./legacy.mjs")).legacyRest(body));
      if (body?.jsonrpc === "2.0" && body.id === undefined && typeof body.method === "string") return send(202);
      return send(200,await rpc(body,options));
    } catch (error) {
      return send(error instanceof GovernanceError ? error.status : 400,
        error instanceof GovernanceError ? errorDetails(error) : {error:"invalid request or dependency unavailable"});
    }
  };
}
