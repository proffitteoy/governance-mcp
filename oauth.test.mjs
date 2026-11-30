import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const issuer = "https://governance.example";
const callback = "http://127.0.0.1:4567/callback";
const verifier = "v".repeat(64);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const githubToken = "gho_"+"synthetic".repeat(8);
const cookieHeader = response => response.headers.getSetCookie().filter(value => !value.includes("Max-Age=0"))
  .map(value => value.split(";")[0]).join("; ");

test("GitHub OAuth discovery, consent, PKCE, serverless grants and caller permission isolation",async t => {
  const originalEnv = {...process.env}, nativeFetch = globalThis.fetch, originalNow = Date.now;
  const issuedAt = originalNow();
  Date.now = () => issuedAt;
  process.env.GOVERNANCE_PUBLIC_URL = issuer;
  process.env.GOVERNANCE_GITHUB_CLIENT_ID = "synthetic-client";
  process.env.GOVERNANCE_GITHUB_CLIENT_SECRET = "synthetic-secret";
  process.env.GOVERNANCE_OAUTH_SECRET = randomBytes(32).toString("hex");
  process.env.GOVERNANCE_GITHUB_TOKEN = "deployment-private-credential";
  process.env.GOVERNANCE_GITHUB_ALLOWED_USERS = "test-user";
  const key = randomBytes(32).toString("hex");
  process.env.GOVERNANCE_KEY_SHA256 = createHash("sha256").update(key).digest("hex");
  t.after(()=> {
    globalThis.fetch = nativeFetch; Date.now = originalNow;
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
    Object.assign(process.env,originalEnv);
  });
  const upstreamCalls = [], contextCalls = [], usedCodes = new Set();
  let revoked = false, unavailable = false, upstreamError, upstreamExpiresIn;
  globalThis.fetch = async (url,options) => {
    if (String(url) === "https://github.com/login/oauth/access_token") {
      const input = Object.fromEntries(options.body);
      upstreamCalls.push(input);
      assert.equal(options.redirect,"error");
      assert.equal(input.client_secret,"synthetic-secret");
      assert.equal(input.code_verifier,verifier);
      assert.equal(input.redirect_uri,issuer+"/oauth/callback");
      if (upstreamError) return Response.json({error:upstreamError,error_description:"synthetic upstream credential: never echo"});
      if (usedCodes.has(input.code)) return Response.json({error:"bad_verification_code"});
      usedCodes.add(input.code);
      return Response.json({access_token:githubToken,token_type:"bearer",scope:"",expires_in:upstreamExpiresIn});
    }
    if (String(url) === "https://api.github.com/user") {
      if(options.headers.authorization==="Bearer separate-private-read-token")return Response.json({id:43,login:"private-user"});
      assert.equal(options.headers.authorization,`Bearer ${githubToken}`);
      if (unavailable) return Response.json({message:"Unavailable"},{status:502});
      return revoked ? Response.json({message:"Bad credentials"},{status:401}) : Response.json({id:42,login:"test-user"});
    }
    if (String(url).startsWith("https://api.github.com/")) {
      const headers = options.headers;
      // A signed-in caller must never inherit the deployment's private token.
      assert.notEqual(headers.authorization,"Bearer deployment-private-credential");
      assert.equal(headers.authorization,`Bearer ${githubToken}`);
      contextCalls.push(String(url));
      if (String(url) === "https://api.github.com/repos/public/project") return Response.json({full_name:"public/project",default_branch:"main"});
      if (String(url).endsWith("/commits/main")) return Response.json({sha:"a".repeat(40)});
      return Response.json({type:"file",path:"README.md",sha:"a".repeat(40),encoding:"base64",content:Buffer.from("Public README").toString("base64")});
    }
    return nativeFetch(url,options);
  };
  const load = async route => (await import(pathToFileURL(resolve(process.env.PREVIEW_OUTPUT
    ? `${process.env.PREVIEW_OUTPUT}/functions/api/${route}.func/api/${route}.mjs` : `api/${route}.mjs`)))).default;
  const [oauth,mcp,workflow] = await Promise.all(["oauth","mcp","workflow"].map(load));
  const buildConfig = process.env.PREVIEW_OUTPUT ? JSON.parse(readFileSync(resolve(process.env.PREVIEW_OUTPUT,"config.json"))) : null;
  const server = createServer((req,res) => {
    const url = new URL(req.url,issuer);
    if (buildConfig) {
      for (const route of buildConfig.routes.filter(route => route.src)) {
        const match = new RegExp(`^${route.src}$`).exec(url.pathname);
        if (match) {
          const target = new URL(route.dest.replace(/\$(\d)/g,(_,index) => match[Number(index)] ?? ""),issuer);
          target.searchParams.forEach((value,name) => url.searchParams.set(name,value));
          // Model the rewrite URL received by a Vercel Function, retaining query.
          req.url = target.pathname+"?"+url.searchParams;
          req.query = Object.fromEntries(url.searchParams);
          break;
        }
      }
    }
    return (url.pathname === "/api/mcp" ? mcp : url.pathname === "/api/workflow" ? workflow : oauth)(req,res);
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path,options = {}) => nativeFetch(base+path,{...options,redirect:"manual"});
  const form = (path,data,headers = {}) => request(path,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",...headers},body:new URLSearchParams(data)});
  const register = data => request("/oauth/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)});
  const rpc = (token,path="mcp",extra = {}) => request(`/api/${path}`,{method:"POST",headers:{authorization:`Bearer ${token}`,"content-type":"application/json",...extra},
    body:JSON.stringify(path === "mcp" ? {jsonrpc:"2.0",id:1,method:"initialize"} : {})});

  const anonymous = await request("/api/mcp");
  assert.equal(anonymous.status,405);
  assert.equal(anonymous.headers.get("www-authenticate"),null);
  const invalid = await rpc("invalid-credential");
  assert.equal(invalid.status,401);
  assert.equal(invalid.headers.get("www-authenticate"),`Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/api/mcp", scope="governance"`);
  for (const [path,target] of [["/.well-known/oauth-protected-resource","mcp"],["/.well-known/oauth-protected-resource/api/mcp","mcp"],
    ["/.well-known/oauth-protected-resource/api/workflow","workflow"]]) {
    const response = await request(path);
    assert.equal(response.status,200);
    assert.equal((await response.json()).resource,`${issuer}/api/${target}`);
    assert.equal(response.headers.get("access-control-allow-origin"),"*");
  }
  const metadata = await (await request("/.well-known/oauth-authorization-server")).json();
  assert.deepEqual(metadata.code_challenge_methods_supported,["S256"]);
  assert.equal(metadata.registration_endpoint,issuer+"/oauth/register");
  assert.deepEqual(metadata.grant_types_supported,["authorization_code"]);
  assert.equal((await request("/oauth/token",{method:"OPTIONS"})).status,204);
  assert.equal((await request("/oauth/token")).status,405);

  for (const uri of ["https://example.com/#fragment","javascript:alert(1)","http://example.com/cb","https://user:pass@example.com/cb",
    "https://example.com/cb?code=existing","https://example.com\\@attacker.com/cb"]) {
    assert.equal((await register({redirect_uris:[uri]})).status,400,uri);
  }
  assert.equal((await register({redirect_uris:[callback],token_endpoint_auth_method:"client_secret_post"})).status,400);
  for (const grants of [[],["refresh_token"],["authorization_code","password"],["authorization_code","authorization_code"]]) {
    assert.equal((await register({redirect_uris:[callback],grant_types:grants})).status,400);
  }
  // Codex requests both grants even when discovery advertises authorization_code only.
  const codexRegistration = await register({client_name:"Codex",redirect_uris:[callback],
    grant_types:["authorization_code","refresh_token"],token_endpoint_auth_method:"none",
    response_types:["code"],scope:"governance",application_type:"native"});
  assert.equal(codexRegistration.status,201);
  assert.deepEqual((await codexRegistration.json()).grant_types,["authorization_code"]);
  assert.equal((await form("/oauth/token",{grant_type:"refresh_token",refresh_token:"not-issued"})).status,400);
  const registration = await register({client_name:"Test <client>",redirect_uris:[callback]});
  assert.equal(registration.status,201);
  const client = await registration.json();
  assert.ok(client.client_id.startsWith("gov1."));
  assert.equal(client.client_secret,undefined);
  const authorization = {response_type:"code",client_id:client.client_id,redirect_uri:callback,resource:issuer+"/api/mcp",
    code_challenge:challenge,code_challenge_method:"S256",state:"client-state"};
  const authorize = data => request("/oauth/authorize?"+new URLSearchParams({...authorization,...data}));
  for (const bad of [{redirect_uri:"https://attacker.example/callback"},{resource:"https://other.example/api/mcp"},
    {code_challenge_method:"plain"},{scope:"repo"},{client_id:client.client_id.slice(0,-4)+"AAAA"}]) {
    assert.equal((await authorize(bad)).status,400);
  }
  const consent = await authorize();
  assert.equal(consent.status,200);
  assert.equal(consent.headers.get("referrer-policy"),"same-origin","HTML form navigation must preserve Origin for the consent POST");
  assert.equal(consent.headers.get("location"),null);
  assert.match(consent.headers.get("content-security-policy"),/frame-ancestors 'none'/);
  const cookies = cookieHeader(consent), html = await consent.text();
  assert.ok(!cookies.includes("__Host-governance-oauth="),"No callback cookie before consent");
  assert.match(cookies,/__Host-governance-csrf=/);
  assert.match(html,/Test &lt;client&gt;/);
  assert.ok(html.includes(callback));
  const pending = /name="request" value="([^"]+)"/.exec(html)[1];
  const approve = (headers = {}) => form("/oauth/authorize",{request:pending,decision:"approve"},{origin:issuer,cookie:cookies,...headers});
  assert.equal((await approve({origin:"https://attacker.example"})).status,403);
  assert.equal((await approve({origin:"null"})).status,403);
  assert.equal((await approve({cookie:""})).status,400);
  assert.equal((await form("/oauth/authorize",{request:pending,decision:"approve",csrf:"wrong"},{origin:issuer,cookie:"__Host-governance-csrf=wrong"})).status,400);
  const denied = await form("/oauth/authorize",{request:pending,decision:"deny"},{origin:issuer,cookie:cookies});
  assert.equal(new URL(denied.headers.get("location")).searchParams.get("error"),"access_denied");
  const approved = await approve();
  assert.equal(approved.status,302);
  const githubUrl = new URL(approved.headers.get("location"));
  assert.equal(githubUrl.origin,"https://github.com");
  assert.equal(githubUrl.searchParams.get("code_challenge"),challenge);
  assert.equal(githubUrl.searchParams.get("scope"),"");
  assert.equal(githubUrl.searchParams.get("redirect_uri"),issuer+"/oauth/callback");
  const state = githubUrl.searchParams.get("state"), callbackCookies = cookieHeader(approved);
  const finish = (stateValue = state,cookieValue = callbackCookies,code = "upstream-code") =>
    request("/oauth/callback?"+new URLSearchParams({state:stateValue,code}),{headers:{cookie:cookieValue}});
  assert.equal((await finish(state,"")).status,400);
  assert.equal((await finish(state.slice(0,-4)+"AAAA")).status,400);
  assert.equal((await finish(pending)).status,400,"Consent token cannot substitute for approved GitHub state");
  const returned = await finish();
  assert.equal(returned.status,302);
  assert.match(returned.headers.get("set-cookie"),/Max-Age=0/);
  const result = new URL(returned.headers.get("location"));
  assert.equal(result.origin,new URL(callback).origin);
  assert.equal(result.searchParams.get("state"),"client-state");
  const code = result.searchParams.get("code");
  assert.notEqual(code,"upstream-code");
  const tokenInput = {grant_type:"authorization_code",client_id:client.client_id,redirect_uri:callback,
    resource:authorization.resource,code,code_verifier:verifier};
  for (const bad of [{code_verifier:"z".repeat(64)},{redirect_uri:"https://attacker.example"},{resource:issuer+"/api/workflow"},
    {client_id:"wrong"},{code:pending},{code:code.slice(0,-4)+"AAAA"}]) {
    assert.equal((await form("/oauth/token",{...tokenInput,...bad})).status,400);
  }
  assert.equal(upstreamCalls.length,0,"Reject invalid grants before contacting GitHub");
  const returnedToken = await form("/oauth/token",tokenInput);
  assert.equal(returnedToken.status,200);
  const access = await returnedToken.json();
  assert.equal(access.token_type,"Bearer");
  assert.equal(access.expires_in,604800);
  assert.equal(access.refresh_token,undefined);
  assert.ok(!JSON.stringify(access).includes(githubToken));
  assert.equal((await form("/oauth/token",tokenInput)).status,400,"GitHub consumes the code once");
  assert.equal((await rpc(access.access_token)).status,200);
  assert.equal((await rpc(githubToken)).status,401,"GitHub bearer tokens are not MCP access tokens");
  assert.equal((await rpc(access.access_token,"workflow")).status,401,"Access tokens are bound to one resource");
  assert.equal((await rpc(access.access_token.slice(0,-4)+"AAAA")).status,401);
  assert.equal((await rpc(key)).status,200,"Existing service automation keys remain optional");
  process.env.GOVERNANCE_ALLOWED_ORIGIN = "https://mcp-client.example";
  const preflight = await request("/api/mcp",{method:"OPTIONS",headers:{origin:process.env.GOVERNANCE_ALLOWED_ORIGIN}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get("access-control-allow-origin"),process.env.GOVERNANCE_ALLOWED_ORIGIN);
  assert.match(preflight.headers.get("access-control-allow-headers"),/Authorization/);
  const browserAnonymous = await request("/api/mcp",{headers:{origin:process.env.GOVERNANCE_ALLOWED_ORIGIN}});
  assert.equal(browserAnonymous.status,405);
  assert.equal(browserAnonymous.headers.get("access-control-expose-headers"),"WWW-Authenticate");
  assert.equal((await rpc(access.access_token,"mcp",{origin:"https://attacker.example"})).status,403);
  const context = await request("/api/mcp",{method:"POST",headers:{authorization:`Bearer ${access.access_token}`,"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"governance_read_context",arguments:{
      target:"public/project",path:"README.md",expectedRevision:"a".repeat(40)}}})});
  assert.equal(context.status,200);
  const contextResult = await context.json();
  assert.ok(!contextResult.error && !contextResult.result?.isError,JSON.stringify(contextResult));
  assert.ok(contextCalls.some(url => url.includes("/contents/README.md")));
  assert.ok(!JSON.stringify(contextResult).includes("deployment-private-credential"));
  const checkConnection = async headers => {
    const response = await request("/api/mcp",{method:"POST",headers:{authorization:`Bearer ${access.access_token}`,"content-type":"application/json",...headers},
      body:JSON.stringify({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"governance_check_access",arguments:{}}})});
    assert.equal(response.status,200);
    return (await response.json()).result.structuredContent;
  };
  const oauthConnection = await checkConnection();
  assert.equal(oauthConnection.serviceIdentity,"github");
  assert.equal(oauthConnection.githubCredentialSource,"github_oauth");
  assert.equal(oauthConnection.accessVerified,false);
  const overridden = await checkConnection({"x-governance-github-token":"separate-private-read-token"});
  assert.equal(overridden.githubCredentialSource,"caller_header");
  assert.equal(overridden.serviceIdentity,"github","A repository credential must not replace the service identity");
  delete process.env.GOVERNANCE_GITHUB_ALLOWED_USERS;
  assert.equal((await rpc(access.access_token)).status,200,"Without an allowlist, every GitHub user may sign in");
  process.env.GOVERNANCE_GITHUB_ALLOWED_USERS = "another-user";
  assert.equal((await rpc(access.access_token)).status,401);
  process.env.GOVERNANCE_GITHUB_ALLOWED_USERS = "TEST-USER";
  assert.equal((await rpc(access.access_token)).status,200);
  revoked = true;
  assert.equal((await rpc(access.access_token)).status,401,"Revoked GitHub grants stop service access");
  revoked = false;
  unavailable = true;
  assert.equal((await rpc(access.access_token)).status,503,"Upstream outages must not restart the login flow");
  unavailable = false;
  Date.now = () => issuedAt+3601000;
  assert.equal((await rpc(access.access_token)).status,200,"Service tokens remain valid after one hour");
  Date.now = () => issuedAt+604799000;
  assert.equal((await rpc(access.access_token)).status,200,"Service tokens remain valid until seven days");
  Date.now = () => issuedAt+604800000;
  assert.equal((await rpc(access.access_token)).status,401,"Expired service tokens are rejected");
  assert.equal((await form("/oauth/token",tokenInput)).status,400);
  Date.now = () => issuedAt;
  for (const [upstreamLifetime,expectedLifetime] of [[1200,1200],[1209600,604800]]) {
    upstreamExpiresIn = upstreamLifetime;
    const freshCallback = await finish(state,callbackCookies,"lifetime-"+upstreamLifetime);
    const freshCode = new URL(freshCallback.headers.get("location")).searchParams.get("code");
    const exchange = await form("/oauth/token",{...tokenInput,code:freshCode});
    assert.equal(exchange.status,200);
    const limitedAccess = await exchange.json();
    assert.equal(limitedAccess.expires_in,expectedLifetime);
    Date.now = () => issuedAt+(expectedLifetime-1)*1000;
    assert.equal((await rpc(limitedAccess.access_token)).status,200);
    Date.now = () => issuedAt+expectedLifetime*1000;
    assert.equal((await rpc(limitedAccess.access_token)).status,401,"Service lifetime respects both GitHub expiry and the seven-day cap");
    Date.now = () => issuedAt;
  }
  upstreamExpiresIn = undefined;
  process.env.GOVERNANCE_PUBLIC_URL = "https://another-service.example";
  assert.equal((await rpc(access.access_token)).status,401,"Issuer changes invalidate encrypted credentials");
  process.env.GOVERNANCE_PUBLIC_URL = issuer;
  for (const [reason,message] of [["incorrect_client_credentials",/credentials/i],["redirect_uri_mismatch",/callback/i],
    ["bad_verification_code",/expired/i],["unverified_user_email",/email/i],["unknown_upstream_error",/rejected/i]]) {
    upstreamError = reason;
    const failedCallback = await finish(state,callbackCookies,"rejected-"+reason);
    const failedCode = new URL(failedCallback.headers.get("location")).searchParams.get("code");
    const failedExchange = await form("/oauth/token",{...tokenInput,code:failedCode});
    assert.equal(failedExchange.status,400);
    const failure = await failedExchange.json();
    assert.equal(failure.error,"invalid_grant");
    assert.match(failure.error_description,message);
    assert.ok(!JSON.stringify(failure).includes("synthetic upstream credential"));
  }
  upstreamError = undefined;
  process.env.GOVERNANCE_OAUTH_SECRET = "invalid";
  assert.equal((await request("/oauth/register",{method:"POST"})).status,503);
  assert.equal((await request("/api/mcp")).status,405,"Public access is independent of optional OAuth configuration");
  for (const name of ["GOVERNANCE_GITHUB_CLIENT_ID","GOVERNANCE_GITHUB_CLIENT_SECRET","GOVERNANCE_OAUTH_SECRET"]) delete process.env[name];
  assert.equal((await request("/.well-known/oauth-authorization-server")).status,503);
  assert.equal((await rpc(key)).status,200,"Key-only installations still work");
});
