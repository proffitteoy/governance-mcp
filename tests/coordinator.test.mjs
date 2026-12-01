import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { verifyPilot as govern, policy } from "../src/legacy.mjs";
import { githubClient } from "../src/coordinator.mjs";

const runnerSha = "a".repeat(40);
const target = {repository:policy.repository,pullRequest:231,revision:policy.revision,baseRevision:policy.baseRevision,
  app:"bd36d78e4c9442de04a063e4c5fe7895a991dfdd",storage:"2efa72322fe8111fd5ed3b1935609632ecb344d8",
  check:policy.checker,baseApp:"1e1dad7629afdb7f44c82bb1f9084a977f817a6c",baseStorage:"2efa72322fe8111fd5ed3b1935609632ecb344d8"};
const input = {repository:policy.repository,pullRequest:231,action:"status"};
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function fixture() {
  const receipt = {operation:policy.operation,commitment:policy.commitment,target,
    evidence:{operation:policy.operation,target,positive:"passed",negative:"rejected"}};
  const raw = Buffer.from(JSON.stringify(receipt,null,2)+"\n");
  assert.equal(hash(raw),policy.receiptSha256);
  const proof = {repository:policy.runner.repository,runId:9,runnerSha,receiptSha256:hash(raw)};
  const state = {pr:{number:231,state:"open",merged:false,head:{repo:{full_name:policy.repository},sha:target.revision},
    base:{repo:{full_name:policy.repository},sha:target.baseRevision}},
    run:{id:9,repository:{full_name:policy.runner.repository},head_sha:runnerSha,
      path:`.github/workflows/${policy.runner.workflow}`,event:"workflow_dispatch",status:"completed",conclusion:"success"},
    zip:zipSync({"receipt.json":raw,"provenance.json":Buffer.from(JSON.stringify(proof))}),reads:0,calls:[]};
  state.get = async (path,body) => {
    state.calls.push([path,body]);
    if (path === "user") return {login:state.actor ?? policy.runner.actor};
    if (path.endsWith("pulls/231")) {
      state.reads++;
      const pr = structuredClone(state.pr);
      if (state.move && state.reads > 1) pr.head.sha = "b".repeat(40);
      return pr;
    }
    if (path.startsWith(`repos/${policy.repository}/actions/runs?`)) return {workflow_runs:[]};
    if (path.includes("/contents/")) {
      const [name,ref] = path.split("/contents/")[1].split("?ref=");
      const key = Object.entries(policy.paths).find(([,p])=>p===name)?.[0];
      const baseKey = key === "app" ? "baseApp" : "baseStorage";
      return {type:"file",path:name,sha:ref===target.revision ? target[key] : target[baseKey]};
    }
    if (path.includes("/artifacts?")) return {artifacts:state.expired ? [] : [
      {name:policy.runner.artifact,id:11,digest:state.badDigest ? `sha256:${"0".repeat(64)}` : `sha256:${hash(state.zip)}`,size_in_bytes:state.zip.length}]};
    if (path.endsWith("/zip")) return state.zip;
    if (path.includes("/runs?")) return {workflow_runs:state.noRun ? [] : [state.run]};
    if (path.endsWith("/runs/9")) return state.run;
    if (path.includes("/commits/")) return {sha:state.refMoved ? "f".repeat(40) : runnerSha};
    if (path.endsWith("/dispatches")) return null;
    if (path.endsWith(policy.runner.workflow)) return {path:state.run.path,state:"active"};
    throw Error(`Unexpected fixture request: ${path}`);
  };
  return state;
}
const call = (state,request=input) => govern(request,{github:state.get,runnerSha});

test("a retained paired receipt advances to human review, never to merge", async () => {
  const state = fixture();
  const result = await call(state);
  assert.equal(result.status,"awaiting_review");
  assert.equal(result.independentlyVerified,true);
  assert.equal(result.mergeAllowed,false);
  assert.equal(result.evidence.receiptSha256,policy.receiptSha256);
  assert.equal(state.reads,2);
  // Restarting the coordinator reconstructs state from GitHub, with no process memory.
  assert.deepEqual(await call(state),result);
});

test("state distinguishes missing configuration, queue, execution failure and expired evidence", async () => {
  const state = fixture();
  assert.equal((await govern(input,{github:state.get,runnerSha:""})).status,"configuration_required");
  state.noRun = true;
  assert.equal((await call(state)).status,"not_started");
  state.noRun = false;
  state.run.status = "in_progress";
  assert.equal((await call(state)).status,"running");
  state.run.status = "completed";
  state.run.conclusion = "failure";
  assert.equal((await call(state)).status,"execution_failed");
  state.run.conclusion = "success";
  state.expired = true;
  assert.equal((await call(state)).status,"evidence_unavailable");
});

test("changed PRs invalidate prior coverage, including during collection and after merge", async () => {
  const state = fixture();
  state.move = true;
  assert.equal((await call(state)).status,"stale");
  state.move = false;
  state.pr.head.sha = "b".repeat(40);
  assert.equal((await call(state)).status,"stale");
  state.pr.merged = true;
  assert.equal((await call(state)).status,"post_merge_unverified");
});

test("caller claims, unrelated runners, tampered receipts and oversized ZIP entries cannot pass", async () => {
  for (const request of [{...input,positive:"passed"},{...input,pullRequest:232},{...input,runId:0}]) {
    await assert.rejects(call(fixture(),request));
  }
  for (const field of ["head_sha","event","path"]) {
    const state = fixture();
    state.run[field] = "untrusted";
    await assert.rejects(call(state),/reviewed executor/);
  }
  const state = fixture();
  state.badDigest = true;
  await assert.rejects(call(state),/digest mismatch/);
  state.badDigest = false;
  for (const files of [{"receipt.json":Buffer.from("{}"),"provenance.json":Buffer.from("{}")},
    {"receipt.json":new Uint8Array(8193)}, {"../receipt.json":Buffer.from("{}")}, {"receipt.json":Buffer.from("{}")}]) {
    state.zip = zipSync(files);
    await assert.rejects(call(state));
  }
});

test("legacy lookup cannot dispatch execution", async () => {
  const state=fixture();
  await assert.rejects(call(state,{...input,action:"start"}),/caller evidence is not accepted/);
  assert.equal(state.calls.length,0);
});

test("artifact redirects never receive GitHub credentials; other redirects are refused", async () => {
  const requests = [];
  const fetcher = async (url,options) => {
    requests.push([String(url),options]);
    return requests.length===1 ? new Response(null,{status:302,headers:{location:"https://evidence.blob.core.windows.net/receipt"}}) : new Response("zip");
  };
  assert.equal((await githubClient("synthetic",fetcher)("repos/owner/repo/actions/artifacts/1/zip")).toString(),"zip");
  assert.equal(requests[0][1].headers.authorization,"Bearer synthetic");
  assert.equal(requests[1][1].headers,undefined);
  await assert.rejects(githubClient("synthetic",async()=>new Response(null,{status:302,headers:{location:"https://example.com/steal"}}))(
    "repos/owner/repo/actions/artifacts/1/zip"),/Unexpected artifact host/);
});

test("the service GitHub client refuses writes before contacting GitHub", async () => {
  let contacted=false;
  const client=githubClient("synthetic",async()=>{contacted=true;return new Response(null,{status:204});});
  await assert.rejects(client("repos/owner/repo/actions/workflows/example.yml/dispatches",{ref:"main"}),/read-only/);
  assert.equal(contacted,false);
});

test("anonymous fixed content is coalesced across callers, copied and expired without sharing credentials",async t => {
  const originalNow = Date.now;
  let now = originalNow(), calls = 0;
  Date.now = () => now;
  t.after(() => {Date.now = originalNow;});
  const fetcher = async (url,options) => Response.json({calls:++calls,authorization:options.headers.authorization ?? null,nested:{value:"original"}});
  const first = githubClient(null,fetcher), second = githubClient(null,fetcher);
  const path = `repos/public/project/contents/README.md?ref=${"a".repeat(40)}`;
  const [a,b] = await Promise.all([first(path),second(path)]);
  assert.equal(calls,1);
  a.nested.value = "changed";
  assert.equal(b.nested.value,"original");
  assert.equal((await second(path)).nested.value,"original");
  assert.equal(calls,1);
  const signed = githubClient("caller-private-token",fetcher);
  assert.equal((await signed(path)).authorization,"Bearer caller-private-token");
  await signed(path);
  assert.equal(calls,3,"Authenticated reads must bypass the shared public cache");
  assert.equal((await first(path)).authorization,null);
  now += 60001;
  assert.equal((await second(path)).calls,4);
});

test("anonymous caching keeps PR refs, branch content, discussions and CI live, and retries failures",async () => {
  let calls = 0;
  const fetcher = async () => Response.json({version:++calls});
  const client = githubClient(null,fetcher), prefix = "repos/public/project", sha = "a".repeat(40);
  for (const path of [prefix,`${prefix}/pulls/1`,`${prefix}/pulls/1/files?per_page=10`,`${prefix}/commits/main`,
    `${prefix}/contents/README.md?ref=main`,`${prefix}/commits/${sha}/check-runs`,`${prefix}/commits/${sha}/statuses`,
    `${prefix}/issues/1/comments`,`${prefix}/contents/README.md?ref=${sha}&ref=main`]) {
    const first = await client(path), second = await client(path);
    assert.notEqual(first.version,second.version,path);
  }
  let attempts = 0;
  const retry = githubClient(null,async () => ++attempts===1 ? Response.json({message:"Not Found"},{status:404}) : Response.json({ok:true}));
  const path = `${prefix}/contents/private.txt?ref=${sha}`;
  await assert.rejects(retry(path),error => error.status===404);
  assert.equal((await retry(path)).ok,true,"Errors must not poison future public reads");
  assert.equal(attempts,2);
});

test("public GitHub throttling pauses other anonymous reads until reset and leaves caller credentials independent",async t => {
  const originalNow = Date.now;
  let now = originalNow(), calls = 0;
  Date.now = () => now;
  t.after(() => {Date.now = originalNow;});
  const fetcher = async () => ++calls===1 ? Response.json({message:"Rate limit exceeded"},{status:403,
    headers:{"x-ratelimit-remaining":"0","x-ratelimit-reset":String(Math.ceil(now/1000)+120)}}) : Response.json({ok:true});
  const path = "repos/public/project";
  await assert.rejects(githubClient(null,fetcher)(path),error => error.status===429 && error.diagnostics.upstreamStatus===403);
  await assert.rejects(githubClient(null,fetcher)("repos/public/other"),error =>
    error.status===429 && error.diagnostics.retryAfterSeconds>=120 && error.diagnostics.authentication==="not_provided");
  assert.equal(calls,1,"No anonymous traffic during the upstream cooldown");
  assert.equal((await githubClient("caller-private-token",fetcher)(path)).ok,true);
  now += 122000;
  assert.equal((await githubClient(null,fetcher)(path)).ok,true);
  assert.equal(calls,3);
  const secondary = githubClient(null,async () => Response.json({}, {status:403,headers:{"retry-after":"30"}}));
  await assert.rejects(secondary(path),error => error.diagnostics.code==="github_rate_limited" && error.diagnostics.retryAfterSeconds===30);
});

test("public GitHub concurrency is bounded and recovers after in-flight requests settle",async t => {
  let release, calls = 0;
  const barrier = new Promise(resolve => {release = resolve;});
  t.after(release);
  const fetcher = async () => {calls++;await barrier;return Response.json({ok:true});};
  const client = githubClient(null,fetcher);
  const pending = Array.from({length:16},(_,index) => client(`repos/public/project/pulls/${index+1}`));
  const duplicate = githubClient(null,fetcher)("repos/public/project/pulls/1");
  await assert.rejects(client("repos/public/project/pulls/17"),error => error.status===429 && error.diagnostics.code==="github_concurrency_limited");
  assert.equal(calls,16);
  release();
  assert.ok((await Promise.all([...pending,duplicate])).every(value => value.ok));
  assert.equal((await client("repos/public/project/pulls/17")).ok,true);
});
