import test from "node:test";
import assert from "node:assert/strict";
import { createHash,randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyLean,analyzeLean,prepareLean,leanVersion } from "./lean.mjs";

const source = "theorem identity (p : Prop) : p → p := fun h => h";
const input = {source,theorems:["identity"]};
const env = {GOVERNANCE_LEAN_SNAPSHOT_ID:"snap_synthetic",GOVERNANCE_LEAN_ALLOWED_USERS:"proffitteoy"};
const version = `Lean (version ${leanVersion}, x86_64-unknown-linux-gnu, commit 611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9, Release)`;

function provider(result={exitCode:0,reason:null,stdout:"'identity' does not depend on any axioms\n",stderr:""}) {
  const state={created:[],commands:[],files:[],stops:0};
  state.create = async options => {
    state.created.push(options);
    return {
      runCommand:async command => {
        state.commands.push(command);
        if (state.fail) throw Error("synthetic provider token: never expose");
        return {exitCode:0,stdout:async()=>state.commands.length===1 ? version : JSON.stringify(result)};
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
  process.env.GOVERNANCE_KEY_SHA256=createHash("sha256").update(key).digest("hex");
  process.env.GOVERNANCE_LEAN_SNAPSHOT_ID="snap_http_fixture";
  t.after(()=>{
    if(oldKey===undefined)delete process.env.GOVERNANCE_KEY_SHA256;else process.env.GOVERNANCE_KEY_SHA256=oldKey;
    if(oldSnapshot===undefined)delete process.env.GOVERNANCE_LEAN_SNAPSHOT_ID;else process.env.GOVERNANCE_LEAN_SNAPSHOT_ID=oldSnapshot;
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
  const status=await rpc("tools/call",{name:"governance_verify_lean",arguments:{action:"status"}});
  assert.equal(status.result.structuredContent.status,"available");
  assert.equal(status.result.structuredContent.readiness,"configured_not_probed");
});
