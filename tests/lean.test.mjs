import test from "node:test";
import assert from "node:assert/strict";
import { createHash,randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyLean,analyzeLean,analyzeLeanChart,prepareLean,leanVersion,leanChartVersion } from "../src/lean.mjs";

const source = "theorem identity (p : Prop) : p → p := fun h => h";
const input = {source,theorems:["identity"]};
const env = {GOVERNANCE_LEAN_SNAPSHOT_ID:"snap_synthetic",GOVERNANCE_LEAN_ALLOWED_USERS:"proffitteoy"};
const version = `Lean (version ${leanVersion}, x86_64-unknown-linux-gnu, commit 611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9, Release)`;

function provider(result={exitCode:0,reason:null,stdout:"'identity' does not depend on any axioms\n",stderr:""},reportedVersion=version) {
  const state={created:[],commands:[],files:[],stops:0};
  state.create = async options => {
    state.created.push(options);
    return {
      runCommand:async command => {
        state.commands.push(command);
        if (state.fail) throw Error("synthetic provider token: never expose");
        return {exitCode:0,stdout:async()=>state.commands.length===1 ? reportedVersion : JSON.stringify(result)};
      },
      writeFiles:async files => {state.files=files;},
      stop:async()=>{state.stops++;if(state.failStop)throw Error("stop failed");},
    };
  };
  return state;
}

test("Lean authorization and input validation do not start provider compute",async()=> {
  const state=provider(),options={env,createSandbox:state.create};
  for (const identity of [undefined,{kind:"actions"},{kind:"github",login:"someone-else"}]) {
    await assert.rejects(verifyLean(input,{...options,identity}),error=>error.status===403);
    const status=await verifyLean({action:"status"},{...options,identity});
    assert.equal(status.authorization.authorized,false);
    assert.equal(status.canExecute,false);
    assert.equal(status.status,"available");
    assert.ok(!JSON.stringify(status).includes("snap_synthetic"));
  }
  const identity={kind:"key"};
  for (const value of [{...input,command:"anything"},{...input,source:"字".repeat(5000)},
    {...input,theorems:["identity","identity"]},{...input,theorems:["identity\n#eval 1"]},
    {...input,theorems:["_root_.identity"]},{action:"status",source}]) {
    await assert.rejects(verifyLean(value,{...options,identity}),TypeError);
  }
  assert.equal((await verifyLean({action:"status"},{...options,identity,env:{}})).status,"unavailable");
  assert.equal((await verifyLean({action:"status"},{...options,identity:{kind:"github",login:"Proffitteoy"}})).status,"available");
  assert.equal(state.created.length,0);
});

test("Lean output distinguishes extra axioms, unfinished proofs, errors and incomplete audits",()=> {
  const classify=(stdout,exitCode=0,reason=null)=>analyzeLean({stdout,exitCode,reason},["identity"]);
  assert.equal(classify("'identity' depends on axioms: [propext, Classical.choice, Quot.sound]\n").status,"checked");
  assert.equal(classify("'identity' depends on axioms: [sorryAx]\n").status,"rejected");
  assert.equal(classify("'identity' depends on axioms: [inventedAxiom]\n").status,"rejected");
  assert.equal(classify("Main.lean:1:0: error: proof failed",1).status,"rejected");
  assert.equal(classify("'identity' does not depend on any axioms\n",0,"timeout").status,"incomplete");
  assert.equal(classify("'identity' does not depend on any axioms\n",0,"output_limit").status,"incomplete");
  assert.equal(classify("").status,"incomplete");
  assert.equal(classify("'identity' does not depend on any axioms\n'identity' does not depend on any axioms\n").status,"incomplete");
});

const chartEnv={...env,GOVERNANCE_LEAN_CHART_SNAPSHOT_ID:"snap_chart_synthetic"};
const chartVersion=`Lean (version ${leanChartVersion}, x86_64-unknown-linux-gnu, commit 5045d0056413266e57c625dcd7c365b10e377c52, Release)`;
function chartResult(exitCode=0) {
  return {exitCode,reason:null,stderr:"",stdout:JSON.stringify({target:"identity",lean:`v${leanChartVersion}`,exitCode,
    artifacts:{"lemmas.mmd":"flowchart TD\n  identity[Identity]","proof.mmd":"flowchart TD\n  proof[Proven]",
      "report.md":exitCode?"Audit findings":"Closed proof",
      "facts.json":JSON.stringify({format:1,target:"identity",lean:`v${leanChartVersion}`,axioms:exitCode?["sorryAx"]:[]})}})};
}

test("remote Lean charts use a separate pinned VM and return hashed named artifacts",async()=> {
  const state=provider(chartResult(),chartVersion);
  const result=await verifyLean({...input,action:"chart",tactics:true},{env:chartEnv,identity:{kind:"key"},createSandbox:state.create});
  assert.equal(result.status,"checked");
  assert.equal(result.audit.status,"clean");
  assert.equal(result.profile.leanVersion,"4.34.1");
  assert.equal(result.profile.memoryMB,1536);
  assert.equal(result.profile.maxTheorems,1);
  assert.equal(result.evidence.executionVerified,true);
  assert.equal(result.evidence.independentlyVerified,false);
  assert.match(result.evidence.runtimeSha256,/^[a-f0-9]{64}$/);
  assert.equal(state.created[0].source.snapshotId,chartEnv.GOVERNANCE_LEAN_CHART_SNAPSHOT_ID);
  assert.equal(state.created[0].networkPolicy,"deny-all");
  assert.deepEqual(state.created[0].env,{});
  assert.equal(state.commands[0].cmd,"/opt/lean-chart/bin/lean");
  assert.deepEqual(state.commands[1].args,["/vercel/sandbox/lean-check.py","--chart","identity","--tactics"]);
  assert.equal(state.files[0].content.toString(),source,"chart the submitted file without appending diagnostic commands");
  assert.ok(state.files.some(file=>file.path.endsWith("/Extract.lean")));
  assert.ok(state.files.some(file=>file.path.endsWith("/pilot/lean-chart.mjs")));
  assert.equal(state.stops,1);
  for(const [name,artifact] of Object.entries(result.artifacts)) {
    assert.equal(artifact.sha256,createHash("sha256").update(artifact.content).digest("hex"),name);
  }
  const findings=provider(chartResult(1),chartVersion);
  const rejected=await verifyLean({...input,action:"chart"},{env:chartEnv,identity:{kind:"key"},createSandbox:findings.create});
  assert.equal(rejected.status,"rejected");
  assert.equal(rejected.audit.status,"findings");
  assert.ok(rejected.artifacts["report.md"]);
});

test("chart input, missing configuration, wrong runtime and corrupt artifacts cannot claim success",async()=> {
  const state=provider(chartResult(),chartVersion),options={env:chartEnv,identity:{kind:"key"},createSandbox:state.create};
  for(const value of [{...input,action:"chart",theorems:["a","b"]},{...input,tactics:true},
    {...input,action:"chart",tactics:"yes"},{...input,action:"chart",view:"arbitrary.mjs"}])
    await assert.rejects(verifyLean(value,options),TypeError);
  const status=await verifyLean({action:"status"},options);
  assert.equal(status.chart.status,"available");
  assert.equal(status.chart.profile.leanVersion,"4.34.1");
  assert.equal((await verifyLean({...input,action:"chart"},{...options,env})).status,"unavailable");
  assert.equal(state.created.length,0);
  const wrong=provider(chartResult());
  assert.equal((await verifyLean({...input,action:"chart"},{...options,createSandbox:wrong.create})).status,"incomplete");
  assert.equal(wrong.files.length,0);
  assert.equal(wrong.stops,1);
  const tampered=chartResult();
  const parsed=JSON.parse(tampered.stdout);delete parsed.artifacts["facts.json"];tampered.stdout=JSON.stringify(parsed);
  const broken=provider(tampered,chartVersion);
  const result=await verifyLean({...input,action:"chart"},{...options,createSandbox:broken.create});
  assert.equal(result.status,"incomplete");
  assert.equal(result.artifacts,undefined);
  assert.equal(broken.stops,1);
  for(const reason of ["timeout","output_limit","resource_limit"])
    assert.equal(analyzeLeanChart({...chartResult(),reason},"identity").status,"incomplete");
  assert.equal(analyzeLeanChart({...chartResult(),exitCode:2},"identity").status,"incomplete");
});

test("chart preparation pins its own archive and does not replace the checker runtime",async()=> {
  const calls=[],writes=[];
  const result=await prepareLean({chart:true,createSandbox:async options=>({
    runCommand:async command=>{calls.push(command);return {exitCode:0};},
    writeFiles:async files=>writes.push(...files),
    update:async options=>calls.push(options),snapshot:async()=>({snapshotId:"snap_chart"}),stop:async()=>calls.push("stop"),
  })});
  assert.equal(result.leanVersion,"4.34.1");
  assert.match(calls[0].args[1],/47bf4bbd78f70c2e9670598ab7124d92b6efb7330ff33e5fbb4030f6fd72e4e4/);
  assert.match(calls[0].args[1],/\/opt\/lean-chart/);
  assert.match(calls[1].args[1],/bin\/leanc/);
  assert.match(calls[1].args[1],/extractor\.sha256/);
  assert.ok(writes.some(file=>file.path==="/opt/lean-chart/Extract.lean"));
  assert.deepEqual(calls[2],{networkPolicy:"deny-all"});
});

test("Lean runs only inside a bounded credential-free Vercel VM and always stops it",async()=> {
  const state=provider();
  const result=await verifyLean(input,{env,identity:{kind:"key"},createSandbox:state.create});
  assert.equal(result.status,"checked");
  assert.equal(result.evidence.executionVerified,true);
  assert.equal(result.evidence.independentlyVerified,false);
  assert.equal(result.evidence.sourceSha256,createHash("sha256").update(source).digest("hex"));
  assert.equal(state.created[0].persistent,false);
  assert.equal(state.created[0].networkPolicy,"deny-all");
  assert.equal(state.created[0].resources.vcpus,1);
  assert.equal(state.created[0].timeout,45000);
  assert.deepEqual(state.created[0].env,{});
  assert.deepEqual(state.created[0].source,{type:"snapshot",snapshotId:env.GOVERNANCE_LEAN_SNAPSHOT_ID});
  assert.equal(state.commands[1].sudo,true);
  assert.equal(state.commands[1].cmd,"python3");
  assert.match(state.files[0].content.toString(),/#print axioms _root_\.identity/);
  assert.match(state.files[1].content.toString(),/os\.setuid\(65534\)/);
  assert.equal(state.stops,1);
  for (const failure of ["fail","failStop"]) {
    const broken=provider();broken[failure]=true;
    const result=await verifyLean(input,{env,identity:{kind:"key"},createSandbox:broken.create});
    assert.equal(result.status,"incomplete");
    assert.doesNotMatch(JSON.stringify(result),/synthetic provider token/);
    assert.equal(broken.stops,1);
  }
});

test("Lean preparation pins the archive, locks networking and snapshots only after success",async()=> {
  const calls=[];
  const result=await prepareLean({createSandbox:async options=>({
    runCommand:async command=>{calls.push(command);return {exitCode:0};},
    update:async options=>calls.push(options),
    snapshot:async()=>({snapshotId:"snap_prepared"}),
    stop:async()=>calls.push("stop"),
  })});
  assert.equal(result.snapshotId,"snap_prepared");
  assert.match(calls[0].args[1],/2b7ab1ed8b92d2e6abfaf41344823b510064dbc9c0260cac73eb496ab2dea6eb/);
  assert.match(calls[0].args[1],/sha256sum -c/);
  assert.deepEqual(calls[1],{networkPolicy:"deny-all"});
  assert.ok(!calls.includes("stop"),"snapshot itself stops the VM");
  let stopped=false;
  await assert.rejects(prepareLean({createSandbox:async()=>({runCommand:async()=>({exitCode:1}),stop:async()=>{stopped=true;}})}));
  assert.equal(stopped,true);
});

test("request workload identity is scoped to provider access and never enters the VM",async()=> {
  const state=provider(),claims={project_id:"prj_fixture",owner_id:"team_fixture"};
  const token=`e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.synthetic`;
  const result=await verifyLean(input,{env,identity:{kind:"key"},createSandbox:state.create,vercelOidcToken:token});
  assert.equal(result.status,"checked");
  assert.equal(state.created[0].token,token);
  assert.equal(state.created[0].projectId,"prj_fixture");
  assert.deepEqual(state.created[0].env,{});
  assert.ok(!JSON.stringify(result).includes(token));
  const mismatch=provider();
  const rejected=await verifyLean(input,{env:{...env,VERCEL_PROJECT_ID:"prj_different"},identity:{kind:"key"},
    createSandbox:mismatch.create,vercelOidcToken:token});
  assert.equal(rejected.status,"incomplete");
  assert.equal(rejected.environmentError.stage,"request_oidc");
  assert.equal(mismatch.created.length,0);
});

test("authenticated MCP exposes Lean configuration without executing a VM",async t=> {
  const key=randomBytes(32).toString("hex"),oldKey=process.env.GOVERNANCE_KEY_SHA256;
  const oldSnapshot=process.env.GOVERNANCE_LEAN_SNAPSHOT_ID;
  const oldChartSnapshot=process.env.GOVERNANCE_LEAN_CHART_SNAPSHOT_ID;
  process.env.GOVERNANCE_KEY_SHA256=createHash("sha256").update(key).digest("hex");
  process.env.GOVERNANCE_LEAN_SNAPSHOT_ID="snap_http_fixture";
  process.env.GOVERNANCE_LEAN_CHART_SNAPSHOT_ID="snap_http_chart_fixture";
  t.after(()=>{
    if(oldKey===undefined)delete process.env.GOVERNANCE_KEY_SHA256;else process.env.GOVERNANCE_KEY_SHA256=oldKey;
    if(oldSnapshot===undefined)delete process.env.GOVERNANCE_LEAN_SNAPSHOT_ID;else process.env.GOVERNANCE_LEAN_SNAPSHOT_ID=oldSnapshot;
    if(oldChartSnapshot===undefined)delete process.env.GOVERNANCE_LEAN_CHART_SNAPSHOT_ID;else process.env.GOVERNANCE_LEAN_CHART_SNAPSHOT_ID=oldChartSnapshot;
  });
  const path=process.env.PREVIEW_OUTPUT ? `${process.env.PREVIEW_OUTPUT}/functions/api/mcp.func/api/mcp.mjs` : "api/mcp.mjs";
  const handler=(await import(pathToFileURL(resolve(path)))).default;
  const server=createServer(handler);
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const rpc=async(method,params)=>(await fetch(`http://127.0.0.1:${server.address().port}/api/mcp`,{
    method:"POST",headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),
  })).json();
  const catalog=await rpc("tools/list",{});
  assert.equal(catalog.result.tools.find(tool=>tool.name==="governance_verify_lean").annotations.readOnlyHint,false);
  assert.ok(catalog.result.tools.find(tool=>tool.name==="governance_verify_lean").inputSchema.properties.action.enum.includes("chart"));
  const status=await rpc("tools/call",{name:"governance_verify_lean",arguments:{action:"status"}});
  assert.equal(status.result.structuredContent.status,"available");
  assert.equal(status.result.structuredContent.readiness,"configured_not_probed");
  assert.equal(status.result.structuredContent.chart.status,"available");
  assert.equal(status.result.structuredContent.chart.profile.leanVersion,"4.34.1");
});

test("caller headers verify fresh GitHub identities before Lean permission checks",async t=> {
  const originalEnv={...process.env},nativeFetch=globalThis.fetch;
  process.env.GOVERNANCE_LEAN_ALLOWED_USERS="Proffitteoy";
  process.env.GOVERNANCE_LEAN_SNAPSHOT_ID="snap_header_fixture";
  process.env.GOVERNANCE_GITHUB_TOKEN="deployment-credential-must-not-be-used";
  const token="caller-github-token-for-test",calls=[];
  let login="proffitteoy",revoked=false,malformed=false,network=false;
  globalThis.fetch=async(url,options)=> {
    if(String(url)==="https://api.github.com/user") {
      calls.push(options);
      assert.equal(options.headers.authorization,`Bearer ${token}`);
      assert.equal(options.redirect,"manual");
      if(network)throw Error("secret upstream details");
      if(revoked)return Response.json({message:"secret upstream details"},{status:401});
      return Response.json(malformed?{login}:{id:42,login});
    }
    if(String(url).startsWith("https://api.github.com/"))throw Error("Unexpected GitHub request");
    return nativeFetch(url,options);
  };
  t.after(()=> {
    globalThis.fetch=nativeFetch;
    for(const name of Object.keys(process.env))if(!(name in originalEnv))delete process.env[name];
    Object.assign(process.env,originalEnv);
  });
  const path=process.env.PREVIEW_OUTPUT?`${process.env.PREVIEW_OUTPUT}/functions/api/mcp.func/api/mcp.mjs`:"api/mcp.mjs";
  const server=createServer((await import(pathToFileURL(resolve(path)))).default);
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const call=async(name,args={},headers={"x-governance-github-token":token})=> {
    const response=await nativeFetch(`http://127.0.0.1:${server.address().port}/api/mcp`,{method:"POST",
      headers:{"content-type":"application/json",...headers},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})});
    assert.equal(response.status,200);
    const rpc=await response.json();
    assert.ok(!JSON.stringify(rpc).includes(token));
    assert.doesNotMatch(JSON.stringify(rpc),/secret upstream details|deployment-credential/);
    return rpc.result;
  };
  const access=await call("governance_check_access");
  assert.equal(access.structuredContent.githubLogin,"proffitteoy");
  assert.equal(access.structuredContent.githubIdentityVerified,true);
  assert.equal(access.structuredContent.serviceIdentity,"github");
  assert.equal(access.structuredContent.githubCredentialSource,"caller_header");
  assert.equal(access.structuredContent.accessVerified,false);
  assert.equal((await call("governance_verify_lean",{action:"status"})).structuredContent.status,"available");
  login="someone-else";
  assert.equal((await call("governance_verify_lean",{action:"status"})).structuredContent.authorization.code,"lean_user_not_allowed");
  login="proffitteoy";
  delete process.env.GOVERNANCE_LEAN_ALLOWED_USERS;
  assert.equal((await call("governance_verify_lean",{action:"status"})).structuredContent.canExecute,false);
  process.env.GOVERNANCE_LEAN_ALLOWED_USERS="proffitteoy";
  revoked=true;
  for(const name of ["governance_check_access","governance_verify_lean"]) {
    const rejected=await call(name,name==="governance_verify_lean"?{action:"status"}:{});
    if(name==="governance_verify_lean") {
      assert.ok(!rejected.isError);
      assert.equal(rejected.structuredContent.authorization.code,"lean_credentials_invalid");
    } else {
      assert.equal(rejected.isError,true);
      assert.equal(rejected.structuredContent.diagnostics.code,"github_authentication_failed");
    }
  }
  revoked=false;malformed=true;
  assert.equal((await call("governance_verify_lean",{action:"status"})).structuredContent.authorization.code,"lean_identity_unavailable");
  malformed=false;network=true;
  assert.equal((await call("governance_verify_lean",{action:"status"})).structuredContent.authorization.authentication.errorCode,"github_network_error");
  assert.equal(calls.length,8,"Each identity check must use the current token and permissions");
  assert.equal((await call("governance_verify_lean",{action:"status"},{})).structuredContent.authorization.code,"lean_authentication_required");
  assert.equal(calls.length,8,"Anonymous callers must not inherit the deployment token");
  const denied=await call("governance_verify_lean",input,{});
  assert.equal(denied.isError,true);
  assert.equal(denied.structuredContent.diagnostics.code,"lean_authentication_required");
  assert.equal(denied.structuredContent.diagnostics.authentication.type,"anonymous");
  assert.ok(denied.structuredContent.diagnostics.next.action);
});

test("Lean preflight distinguishes missing and invalid runtime configuration without starting compute",async()=> {
  const state=provider(),identity={kind:"key"};
  for(const [configuration,code] of [[{},"lean_runtime_not_configured"],[{GOVERNANCE_LEAN_SNAPSHOT_ID:"bad/secret-snapshot"},"lean_runtime_invalid"]]) {
    const status=await verifyLean({action:"status"},{identity,env:configuration,createSandbox:state.create});
    assert.equal(status.runtime.check.code,code);
    assert.equal(status.canExecute,false);
    const check=await verifyLean(input,{identity,env:configuration,createSandbox:state.create});
    assert.equal(check.status,"unavailable");
    assert.equal(check.diagnostics.code,code);
    assert.ok(!JSON.stringify(check).includes("bad/secret-snapshot"));
  }
  assert.equal(state.created.length,0);
});
