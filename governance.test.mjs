import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { govern,readContext,getSkill,normalizeTarget } from "./coordinator.mjs";

function fixture(repository="another/project",pullRequest=37) {
  const state={repository,pullRequest,revision:"1".repeat(40),calls:[]};
  state.get=async(path,body)=> {
    assert.equal(body,undefined,"normal governance must not mutate GitHub");
    state.calls.push(path);
    const prefix=`repos/${repository}`;
    if(path===prefix) return {full_name:repository,default_branch:"main",description:"Example repository"};
    if(path.startsWith(`${prefix}/commits/`)) return {sha:state.revision};
    if(path===`${prefix}/pulls/${pullRequest}`) return {number:pullRequest,title:"A user-selected change",body:"Review the actual behavior.",
      state:"open",head:{sha:state.revision,ref:"feature",repo:{full_name:repository}},
      base:{sha:"2".repeat(40),ref:"main",repo:{full_name:repository,default_branch:"main"}},changed_files:1};
    if(path===`${prefix}/contents?ref=${state.revision}`) return [{name:"AGENTS.md",path:"AGENTS.md",type:"file",sha:"3".repeat(40)},
      {name:"README.md",path:"README.md",type:"file",sha:"4".repeat(40)},{name:"docs",path:"docs",type:"dir",sha:"5".repeat(40)}];
    if(path.includes("/contents/")) {
      const name=decodeURIComponent(path.split("/contents/")[1].split("?ref=")[0]);
      return {path:name,type:"file",sha:"3".repeat(40),size:50,encoding:"base64",
        content:Buffer.from(name==="AGENTS.md" ? "Read project docs before making changes." : "export const value = 7;").toString("base64")};
    }
    if(path.includes("/files?")) return [{filename:"src/value.ts",status:"modified",sha:"3".repeat(40),patch:"@@ -1 +1 @@\n-export const value = 6;\n+export const value = 7;"}];
    if(path.includes("/comments?")) return [{id:1,user:{login:"reviewer"},body:"Preserve the observable contract.",html_url:"https://github.com/another/project/pull/37#issuecomment-1"}];
    if(path.includes("/reviews?")) return [{id:2,user:{login:"reviewer"},state:"COMMENTED",body:"Review the caller as well."}];
    if(path.includes("/actions/runs?")) return {workflow_runs:[{id:5,name:"CI",head_sha:state.revision,status:"completed",conclusion:"success"}]};
    throw Error(`Unexpected GitHub request: ${path}`);
  };
  return state;
}

test("a caller can supply an arbitrary PR URL or repository without a pilot registration",async()=> {
  for(const [repository,pr] of [["another/project",37],["second/repository",991]]) {
    const state=fixture(repository,pr);
    const result=await govern({target:`https://github.com/${repository}/pull/${pr}`,action:"start"},{github:state.get});
    assert.equal(result.status,"in_progress");
    assert.equal(result.target.repository,repository);
    assert.equal(result.target.pullRequest,pr);
    assert.equal(result.executor,"calling_ai");
    assert.equal(result.next.tool,"governance_get_skill");
    assert.equal(result.instructions[0].path,"AGENTS.md");
    assert.ok(state.calls.every(path=>!path.includes("dispatches")));
  }
  const state=fixture();
  const result=await govern({target:state.repository},{github:state.get});
  assert.equal(result.target.ref,"main");
  assert.equal(result.next.arguments.name,"maintain-verification-skill");
});

test("complete Skills are reusable across targets and contain no fixed registration instructions",()=> {
  for(const name of ["correct","principle-test-behavior-not-implementation","maintain-verification-skill"]) {
    const result=getSkill({name,target:"https://github.com/another/project/pull/37"});
    assert.equal(result.target.pullRequest,37);
    assert.match(result.sha256,/^[a-f0-9]{64}$/);
    assert.match(result.content,/AGENT|repository instructions/);
    assert.ok(result.content.length>1000);
    assert.doesNotMatch(result.content,/registration-window\/v2|registration display adapter|governance review branch/);
  }
});

test("the calling AI can read actual instructions, patches, conversation and CI",async()=> {
  const state=fixture();
  const input={target:`https://github.com/${state.repository}/pull/37`};
  const options={github:state.get};
  assert.match((await readContext({...input,path:"AGENTS.md"},options)).content,/Read project docs/);
  assert.match((await readContext({...input,section:"files",page:2,limit:1},options)).files[0].patch,/value = 7/);
  assert.ok(state.calls.at(-1).endsWith("per_page=1&page=2"));
  assert.equal((await readContext({...input,path:"src/value.ts",side:"base"},options)).revision,"2".repeat(40));
  assert.match((await readContext({...input,section:"discussion"},options)).comments[0].body,/observable contract/);
  assert.equal((await readContext({...input,section:"ci"},options)).runs[0].scope,"ci_only");
});

test("long-term checkpoints retain caller findings and invalidate coverage on changes",async()=> {
  const state=fixture(),options={github:state.get},input={target:state.repository,action:"start"};
  const initial=await govern(input,options);
  const saved=await govern({...input,action:"record",checkpoint:initial.checkpoint,
    report:{summary:"Reviewed behavior; one follow-up remains.",findings:["Add a denial-path check."]}},options);
  assert.equal(saved.reportSource,"caller_reported");
  assert.equal(saved.independentlyVerified,false);
  const resumed=await govern({...input,action:"resume",checkpoint:saved.checkpoint},options);
  assert.deepEqual(resumed.checkpoint.findings,["Add a denial-path check."]);
  state.revision="9".repeat(40);
  const changed=await govern({...input,action:"resume",checkpoint:saved.checkpoint},options);
  assert.equal(changed.status,"context_changed");
  assert.equal(changed.previousCoverage,"unverified");
  assert.equal(changed.checkpoint.findings,undefined);
  assert.deepEqual(changed.previousCheckpoint.findings,saved.checkpoint.findings);
});

test("invalid targets, conflicting identities and traversal are rejected before file access",async()=> {
  for(const target of ["https://example.com/a/b","https://github.com/a/b/pull/0","https://user:pass@github.com/a/b","a/../b"]) {
    assert.throws(()=>normalizeTarget({target}));
  }
  assert.throws(()=>normalizeTarget({target:"https://github.com/a/b/pull/1",pullRequest:2}));
  assert.throws(()=>normalizeTarget({target:"a/b",repository:"c/d"}));
  const state=fixture();
  await assert.rejects(readContext({target:state.repository,path:"../secret"},{github:state.get}));
  assert.ok(state.calls.every(path=>!path.includes("secret")));
  await assert.rejects(govern({target:state.repository,command:"anything"},{github:state.get}));
});

test("key-authenticated MCP and REST expose generic targets, complete Skills and context",async t=> {
  const state=fixture(),nativeFetch=globalThis.fetch;
  globalThis.fetch=async(url,options)=> {
    if(String(url).startsWith("https://api.github.com/")) return Response.json(await state.get(String(url).slice("https://api.github.com/".length)));
    return nativeFetch(url,options);
  };
  t.after(()=>{globalThis.fetch=nativeFetch;});
  const handler=async route=>(await import(pathToFileURL(resolve(process.env.PREVIEW_OUTPUT
    ? `${process.env.PREVIEW_OUTPUT}/functions/api/${route}.func/api/${route}.mjs` : `api/${route}.mjs`)))).default;
  const [rest,mcp]=await Promise.all(["workflow","mcp"].map(handler));
  const token=randomBytes(32).toString("hex");
  process.env.GOVERNANCE_KEY_SHA256=createHash("sha256").update(token).digest("hex");
  const server=createServer((req,res)=>(req.url==="/api/mcp"?mcp:rest)(req,res));
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const post=(path,data,key=token)=>nativeFetch(`http://127.0.0.1:${server.address().port}/api/${path}`,{method:"POST",
    headers:{authorization:`Bearer ${key}`,"content-type":"application/json"},body:JSON.stringify(data)});
  const rpc=async(method,params)=>(await post("mcp",{jsonrpc:"2.0",id:1,method,params})).json();
  assert.equal((await post("mcp",{},"incorrect")).status,401);
  const request={target:"https://github.com/another/project/pull/37",action:"start"};
  const first=await (await post("workflow",request)).json();
  const second=(await rpc("tools/call",{name:"governance_workflow",arguments:request})).result.structuredContent;
  assert.deepEqual(first,second);
  assert.equal(first.status,"in_progress");
  const skill=(await rpc("tools/call",{name:"governance_get_skill",arguments:{name:"correct",target:request.target}})).result.structuredContent;
  assert.match(skill.content,/# Correct/);
  const resource=(await rpc("resources/read",{uri:skill.uri})).result.contents[0];
  assert.equal(resource.text,skill.content);
  const file=(await rpc("tools/call",{name:"governance_read_context",arguments:{target:request.target,path:"AGENTS.md"}})).result.structuredContent;
  assert.match(file.content,/Read project docs/);
});
