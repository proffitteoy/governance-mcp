import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { serviceIdentity } from "./deployment.mjs";

const scope = "governance";
const accessTokenLifetime = 7*24*60*60;
const csrfCookie = "__Host-governance-csrf";
const stateCookie = "__Host-governance-oauth";
const hash = value => createHash("sha256").update(value).digest("base64url");
const equal = (a,b) => typeof a === "string" && typeof b === "string" &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const now = () => Math.floor(Date.now()/1000);

function requireValue(condition, error = "invalid_request", status = 400) {
  if (!condition) throw Object.assign(Error(error),{status});
}

export function oauthConfiguration() {
  const clientId = process.env.GOVERNANCE_GITHUB_CLIENT_ID;
  const clientSecret = process.env.GOVERNANCE_GITHUB_CLIENT_SECRET;
  const secret = process.env.GOVERNANCE_OAUTH_SECRET;
  if (![clientId,clientSecret,secret].some(value => value !== undefined)) return null;
  requireValue(clientId && clientSecret && /^[a-f0-9]{64}$/.test(secret ?? ""),"OAuth configuration unavailable",503);
  let url;
  try {url = new URL(process.env.GOVERNANCE_PUBLIC_URL ?? serviceIdentity.audience);}
  catch {throw Object.assign(Error("OAuth configuration unavailable"),{status:503});}
  requireValue(url.protocol === "https:" && !url.username && !url.password && url.pathname === "/" &&
    !url.search && !url.hash,"OAuth configuration unavailable",503);
  const users = process.env.GOVERNANCE_GITHUB_ALLOWED_USERS;
  const allowedUsers = users === undefined ? null : users.split(",").map(user => user.trim().toLowerCase());
  requireValue(!allowedUsers || allowedUsers.every(user => /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/.test(user)),
    "OAuth configuration unavailable",503);
  return {origin:url.origin,clientId,clientSecret,key:Buffer.from(secret,"hex"),allowedUsers};
}

// Different purposes cannot be substituted. The configured issuer and GitHub app
// also bind every encrypted value, including public-client registrations.
function seal(config, purpose, data, lifetime) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",config.key,iv);
  cipher.setAAD(Buffer.from(`${config.origin}\n${config.clientId}\n${purpose}`));
  const payload = {...data,iat:now(),...(lifetime === undefined ? {} : {exp:now()+lifetime})};
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)),cipher.final()]);
  return `gov1.${Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString("base64url")}`;
}

function open(config, purpose, value) {
  try {
    requireValue(typeof value === "string" && /^gov1\.[\w-]{40,16000}$/.test(value));
    const bytes = Buffer.from(value.slice(5),"base64url");
    const decipher = createDecipheriv("aes-256-gcm",config.key,bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(`${config.origin}\n${config.clientId}\n${purpose}`));
    decipher.setAuthTag(bytes.subarray(12,28));
    const data = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]));
    requireValue(Number.isSafeInteger(data.iat) && data.iat <= now()+30 &&
      (purpose === "client" || Number.isSafeInteger(data.exp) && data.exp > now()));
    return data;
  } catch { throw Object.assign(Error("invalid_request"),{status:400}); }
}

function resource(config, value) {
  requireValue([`${config.origin}/api/mcp`,`${config.origin}/api/workflow`].includes(value),"invalid_target");
  return value;
}

function redirectUri(value) {
  requireValue(typeof value === "string" && value.length <= 512 && !/[\s\\#]/.test(value),"invalid_redirect_uri");
  const url = new URL(value);
  requireValue(!url.username && !url.password && (url.protocol === "https:" ||
    url.protocol === "http:" && ["127.0.0.1","[::1]","localhost"].includes(url.hostname)),"invalid_redirect_uri");
  requireValue(!["code","state","error","error_description"].some(key => url.searchParams.has(key)),"invalid_redirect_uri");
  return value;
}

function cookie(req, name) {
  const values = (req.headers.cookie ?? "").split(";").map(part => part.trim()).filter(part => part.startsWith(`${name}=`));
  requireValue(values.length === 1);
  return values[0].slice(name.length+1);
}

function setCookie(name,value,lifetime = 600) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${lifetime}`;
}

function clientRedirect(request, parameters) {
  const url = new URL(request.redirectUri);
  for (const [key,value] of Object.entries(parameters)) url.searchParams.set(key,value);
  if (request.state !== undefined) url.searchParams.set("state",request.state);
  return url.href;
}

async function body(req, json = false) {
  requireValue(new RegExp(json ? "^application/json(?:;|$)" : "^application/x-www-form-urlencoded(?:;|$)","i")
    .test(req.headers["content-type"] ?? ""),"invalid_request",415);
  let value = req.body;
  if (value === undefined) {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      requireValue(size <= 32768,"invalid_request",413);
      chunks.push(chunk);
    }
    value = Buffer.concat(chunks).toString();
  }
  requireValue(Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value)) <= 32768,"invalid_request",413);
  if (json) {
    value = typeof value === "string" ? JSON.parse(value) : value;
    requireValue(value && typeof value === "object" && !Array.isArray(value));
    return value;
  }
  return parameters(new URLSearchParams(value));
}

function parameters(params) {
  requireValue(new Set(params.keys()).size === [...params.keys()].length);
  return Object.fromEntries(params);
}

async function githubJson(url, options) {
  try {
    const response = await fetch(url,{...options,redirect:"error",signal:AbortSignal.timeout(10000)});
    requireValue(response.ok,"GitHub authorization unavailable",response.status === 401 ? 401 : 502);
    const chunks = []; let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      requireValue(size <= 65536,"GitHub authorization unavailable",502);
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(Error("GitHub authorization unavailable"),{status:502});
  }
}

async function githubUser(config, token) {
  const user = await githubJson("https://api.github.com/user",{headers:{authorization:`Bearer ${token}`,
    accept:"application/vnd.github+json","x-github-api-version":"2022-11-28","user-agent":"governance-mcp"}});
  requireValue(Number.isSafeInteger(user.id) && user.id > 0 && typeof user.login === "string" &&
    /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(user.login),"access_denied",403);
  requireValue(!config.allowedUsers || config.allowedUsers.includes(user.login.toLowerCase()),"access_denied",403);
  return user;
}

export async function authenticateGithub(token, path) {
  const config = oauthConfiguration();
  if (!config || !token.startsWith("gov1.")) return null;
  try {
    const access = open(config,"access",token);
    requireValue(access.resource === resource(config,`${config.origin}${path}`));
    // Revalidate the upstream grant and the current allowlist on each request.
    const user = await githubUser(config,access.githubToken);
    requireValue(user.id === access.userId);
    return {kind:"github",login:user.login,userId:user.id,githubToken:access.githubToken};
  } catch (error) {if (error.status === 502) throw error;return null;}
}

export function oauthChallenge(path) {
  const config = oauthConfiguration();
  return config ? `Bearer resource_metadata="${config.origin}/.well-known/oauth-protected-resource${path}", scope="${scope}"` : "Bearer";
}

const escapeHtml = value => String(value).replace(/[&<>"']/g,char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);

export default async function oauth(req,res) {
  const send = (status,data) => {
    res.statusCode = status;
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("X-Content-Type-Options","nosniff");
    if (data !== undefined) res.setHeader("Content-Type","application/json");
    res.end(data === undefined ? undefined : JSON.stringify(data));
  };
  const redirect = location => {res.setHeader("Location",location);return send(302);};
  try {
    const config = oauthConfiguration();
    requireValue(config,"OAuth configuration unavailable",503);
    const url = new URL(req.url,config.origin);
    const route = req.query?.route ?? url.searchParams.get("route") ??
      (url.pathname.startsWith("/.well-known/oauth-protected-resource") ? "resource" :
        url.pathname === "/.well-known/oauth-authorization-server" ? "metadata" : url.pathname.split("/").at(-1));
    if (["resource","metadata","register","token"].includes(route)) {
      res.setHeader("Access-Control-Allow-Origin","*");
      res.setHeader("Access-Control-Allow-Headers","Content-Type");
      res.setHeader("Access-Control-Allow-Methods","GET, POST, OPTIONS");
      if (req.method === "OPTIONS") return send(204);
    }
    const allowed = route === "authorize" ? ["GET","POST"] : ["register","token"].includes(route) ? ["POST"] : ["GET"];
    if (!allowed.includes(req.method)) {res.setHeader("Allow",allowed.join(", "));return send(405);}
    if (route === "resource") {
      const target = req.query?.target || url.searchParams.get("target") || (url.pathname.endsWith("/workflow") ? "workflow" : "mcp");
      return send(200,{resource:resource(config,`${config.origin}/api/${target}`),authorization_servers:[config.origin],
        bearer_methods_supported:["header"],scopes_supported:[scope]});
    }
    if (route === "metadata") return send(200,{issuer:config.origin,authorization_endpoint:`${config.origin}/oauth/authorize`,
      token_endpoint:`${config.origin}/oauth/token`,registration_endpoint:`${config.origin}/oauth/register`,
      response_types_supported:["code"],grant_types_supported:["authorization_code"],token_endpoint_auth_methods_supported:["none"],
      code_challenge_methods_supported:["S256"],scopes_supported:[scope]});
    if (route === "register") {
      const input = await body(req,true);
      requireValue(Array.isArray(input.redirect_uris) && input.redirect_uris.length > 0 && input.redirect_uris.length <= 3,"invalid_client_metadata");
      const uris = [...new Set(input.redirect_uris.map(redirectUri))];
      const grants = input.grant_types ?? ["authorization_code"], responses = input.response_types ?? ["code"];
      requireValue((input.token_endpoint_auth_method ?? "none") === "none" &&
        Array.isArray(grants) && grants.includes("authorization_code") && new Set(grants).size === grants.length &&
        grants.every(grant => grant === "authorization_code" || grant === "refresh_token") &&
        Array.isArray(responses) && responses.length === 1 && responses[0] === "code","invalid_client_metadata");
      requireValue(input.client_name === undefined || typeof input.client_name === "string" && input.client_name.length > 0 &&
        input.client_name.length <= 128 && !/[\x00-\x1f\x7f]/.test(input.client_name),"invalid_client_metadata");
      // Negotiate Codex's optional refresh_token request down to the supported grant.
      const metadata = {redirect_uris:uris,client_name:input.client_name ?? "MCP client",token_endpoint_auth_method:"none",
        grant_types:["authorization_code"],response_types:["code"]};
      return send(201,{...metadata,client_id:seal(config,"client",metadata),client_id_issued_at:now()});
    }
    if (route === "authorize" && req.method === "GET") {
      const input = parameters(url.searchParams);
      const client = open(config,"client",input.client_id);
      requireValue(input.response_type === "code","unsupported_response_type");
      requireValue(client.redirect_uris.includes(input.redirect_uri),"invalid_redirect_uri");
      requireValue(input.code_challenge_method === "S256" && /^[\w-]{43}$/.test(input.code_challenge ?? ""));
      requireValue(input.scope === undefined || input.scope === scope,"invalid_scope");
      requireValue(input.state === undefined || input.state.length <= 2048);
      const csrf = seal(config,"csrf",{nonce:randomBytes(32).toString("base64url")},600);
      const request = seal(config,"consent",{clientId:input.client_id,redirectUri:input.redirect_uri,
        resource:resource(config,input.resource),challenge:input.code_challenge,state:input.state,csrf:hash(csrf)},600);
      res.setHeader("Set-Cookie",setCookie(csrfCookie,csrf));
      res.setHeader("Content-Security-Policy",`default-src 'none'; form-action 'self' https://github.com ${new URL(input.redirect_uri).origin}; frame-ancestors 'none'; base-uri 'none'`);
      res.setHeader("X-Frame-Options","DENY");
      res.setHeader("Cache-Control","no-store");
      // no-referrer turns Origin into null on browser form POSTs.
      res.setHeader("Referrer-Policy","same-origin");
      res.setHeader("Content-Type","text/html; charset=utf-8");
      res.statusCode = 200;
      return res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>连接 GitHub · Governance MCP</title>
<h1>连接 Governance MCP</h1><p>客户端：<strong>${escapeHtml(client.client_name)}</strong>（名称由客户端自行提供）</p>
<p>仅在你正在连接此客户端时继续。登录后，它可以读取治理技能并代表你查询仓库上下文、提交任务报告。部署方另行允许你的账号时，它还可以提交 Lean 小文件到 Vercel 的隔离环境检查，消耗部署方的 Sandbox 额度。</p>
<p>GitHub 授权范围：公开身份及公开仓库。此次登录不申请私有仓库、邮箱或写权限。</p>
<p>授权结果将发回：<code>${escapeHtml(input.redirect_uri)}</code></p>
<form method="post" action="/oauth/authorize"><input type="hidden" name="request" value="${escapeHtml(request)}">
<button name="decision" value="approve">使用 GitHub 继续</button> <button name="decision" value="deny">取消</button></form></html>`);
    }
    if (route === "authorize") {
      requireValue(req.headers.origin === config.origin,"access_denied",403);
      const input = await body(req);
      const request = open(config,"consent",input.request);
      const csrf = cookie(req,csrfCookie);
      open(config,"csrf",csrf);
      requireValue(equal(request.csrf,hash(csrf)),"access_denied",403);
      requireValue(["approve","deny"].includes(input.decision));
      if (input.decision === "deny") {
        res.setHeader("Set-Cookie",setCookie(csrfCookie,"",0));
        return redirect(clientRedirect(request,{error:"access_denied"}));
      }
      const state = seal(config,"github-state",request,600);
      // The callback cookie exists only after this specific client was approved.
      res.setHeader("Set-Cookie",[setCookie(csrfCookie,"",0),setCookie(stateCookie,seal(config,"callback-cookie",{state:hash(state)},600))]);
      const github = new URL("https://github.com/login/oauth/authorize");
      for (const [key,value] of Object.entries({client_id:config.clientId,redirect_uri:`${config.origin}/oauth/callback`,
        state,scope:"",code_challenge:request.challenge,code_challenge_method:"S256"})) github.searchParams.set(key,value);
      return redirect(github.href);
    }
    if (route === "callback") {
      const input = parameters(url.searchParams);
      const request = open(config,"github-state",input.state);
      const tracked = open(config,"callback-cookie",cookie(req,stateCookie));
      requireValue(equal(tracked.state,hash(input.state)),"access_denied",403);
      res.setHeader("Set-Cookie",setCookie(stateCookie,"",0));
      if (input.error) return redirect(clientRedirect(request,{error:"access_denied"}));
      requireValue(typeof input.code === "string" && /^[\w-]{1,512}$/.test(input.code));
      const code = seal(config,"code",{...request,githubCode:input.code},120);
      return redirect(clientRedirect(request,{code}));
    }
    if (route === "token") {
      const input = await body(req);
      requireValue(input.grant_type === "authorization_code","unsupported_grant_type");
      let code;
      try {code = open(config,"code",input.code);} catch {throw Object.assign(Error("invalid_grant"),{status:400});}
      requireValue(input.client_id === code.clientId && input.redirect_uri === code.redirectUri && input.resource === code.resource,"invalid_grant");
      requireValue(/^[\w.~-]{43,128}$/.test(input.code_verifier ?? "") && equal(hash(input.code_verifier),code.challenge),"invalid_grant");
      // GitHub consumes its code atomically. Passing PKCE through preserves
      // single-use grants across independent serverless instances without a DB.
      const upstream = await githubJson("https://github.com/login/oauth/access_token",{method:"POST",
        headers:{accept:"application/json","content-type":"application/x-www-form-urlencoded"},
        body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,code:code.githubCode,
          redirect_uri:`${config.origin}/oauth/callback`,code_verifier:input.code_verifier})});
      if (typeof upstream.error === "string") {
        const descriptions = {
          incorrect_client_credentials:"GitHub OAuth app credentials are incorrect. Contact the service administrator.",
          redirect_uri_mismatch:"The GitHub OAuth app callback URL does not match this service. Contact the service administrator.",
          bad_verification_code:"The GitHub authorization code is invalid or expired. Sign in again.",
          unverified_user_email:"Verify your primary email address on GitHub and sign in again.",
        };
        throw Object.assign(Error("invalid_grant"),{status:400,description:Object.hasOwn(descriptions,upstream.error)
          ? descriptions[upstream.error] : "GitHub rejected the authorization request. Sign in again."});
      }
      requireValue(!upstream.error && typeof upstream.access_token === "string" && /^[^\s]{16,1024}$/.test(upstream.access_token) &&
        upstream.token_type?.toLowerCase() === "bearer","invalid_grant");
      const user = await githubUser(config,upstream.access_token);
      const lifetime = upstream.expires_in === undefined ? accessTokenLifetime : Math.min(accessTokenLifetime,upstream.expires_in);
      requireValue(Number.isSafeInteger(lifetime) && lifetime > 0,"invalid_grant");
      return send(200,{access_token:seal(config,"access",{resource:code.resource,clientId:code.clientId,
        userId:user.id,githubToken:upstream.access_token},lifetime),token_type:"Bearer",expires_in:lifetime,scope});
    }
    return send(404);
  } catch (error) {return send(error.status ?? 400,{error:error.status ? error.message : "invalid_request",
    ...(error.description ? {error_description:error.description} : {})});}
}
