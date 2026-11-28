import { createHash } from "node:crypto";
import { readFileSync,existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { GovernanceError } from "./coordinator.mjs";

export const leanVersion = "4.36.0";
const leanCommit = "611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9";
const allowedAxioms = new Set(["propext","Classical.choice","Quot.sound"]);
const identifier = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const sha256 = value => createHash("sha256").update(value).digest("hex");
const bundledSdk = new URL("./lean-sandbox-sdk.mjs",import.meta.url);
const sdkSource = existsSync(bundledSdk) ? bundledSdk.href : "@vercel/sandbox";
export const leanInputSchema = {type:"object",additionalProperties:false,properties:{
  action:{enum:["status","check"],default:"check"},
  source:{type:"string",minLength:1,maxLength:12288},
  theorems:{type:"array",minItems:1,maxItems:8,uniqueItems:true,items:{type:"string",pattern:identifier.source,maxLength:120}},
}};

function validate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["action","source","theorems"].includes(key)) ||
      !["check","status"].includes(input.action ?? "check")) throw new TypeError("Use action=status, or source and theorem names for action=check.");
  if (input.action === "status") {
    if (input.source !== undefined || input.theorems !== undefined) throw new TypeError("Status does not accept proof inputs.");
    return;
  }
  if (typeof input.source !== "string" || !input.source.trim() || Buffer.byteLength(input.source) > 12288 ||
      !Array.isArray(input.theorems) || input.theorems.length < 1 || input.theorems.length > 8 ||
      new Set(input.theorems).size !== input.theorems.length || input.theorems.some(name => typeof name !== "string" ||
        name.length > 120 || !identifier.test(name) || name.split(".").includes("_root_"))) {
    throw new TypeError("Use up to 12 KiB of Lean source and 1–8 distinct, fully qualified ASCII theorem names.");
  }
}

export function analyzeLean(result, theorems) {
  const audits = new Map(), repeated = new Set();
  const pattern = /^'([^'\r\n]+)'\s+(?:depends on axioms:\s*\[([^\]]*)\]|does not depend on any axioms)/gm;
  for (const match of result.stdout.matchAll(pattern)) {
    const name = match[1].replace(/^_root_\./,"");
    if (audits.has(name)) repeated.add(name);
    audits.set(name,(match[2] ?? "").split(",").map(value => value.trim()).filter(Boolean));
  }
  const checks = theorems.map(name => {
    const axioms = audits.get(name);
    return {name,axioms:axioms ?? [],status:!axioms || repeated.has(name) ? "incomplete" :
      axioms.some(axiom => !allowedAxioms.has(axiom)) ? "rejected" : "checked"};
  });
  const status = result.reason ? "incomplete" : result.exitCode !== 0 || /declaration uses [`']sorry[`']/.test(result.stdout) ||
    checks.some(check => check.status === "rejected") ? "rejected" : checks.some(check => check.status === "incomplete") ? "incomplete" : "checked";
  return {status,checks};
}

export async function verifyLean(input, {identity,vercelOidcToken,createSandbox,env=process.env} = {}) {
  const users = (env.GOVERNANCE_LEAN_ALLOWED_USERS ?? "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  if (identity?.kind !== "key" && !(identity?.kind === "github" && typeof identity.login === "string" && users.includes(identity.login.toLowerCase()))) {
    throw new GovernanceError("Lean execution is limited to the maintenance key and explicitly allowed GitHub users.",403);
  }
  validate(input);
  let snapshotId = env.GOVERNANCE_LEAN_SNAPSHOT_ID;
  if (snapshotId === undefined) {
    try {snapshotId=JSON.parse(readFileSync(new URL("./lean-runtime.json",import.meta.url),"utf8")).snapshotId;}
    catch (error) {if(error.code!=="ENOENT")throw new GovernanceError("Invalid bundled Lean configuration.",503);}
  }
  const profile = {provider:"vercel_sandbox",leanVersion,mathlib:false,maxSourceBytes:12288,maxTheorems:8,
    timeoutSeconds:25,memoryMB:768,allowedAxioms:[...allowedAxioms]};
  if (!snapshotId) return {status:"unavailable",profile,reason:"Prepare a Lean snapshot with node lean.mjs --prepare, then set GOVERNANCE_LEAN_SNAPSHOT_ID."};
  if (typeof snapshotId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(snapshotId)) throw new GovernanceError("Invalid server Lean snapshot configuration.",503);
  if (input.action === "status") return {status:"available",profile,readiness:"configured_not_probed"};
  const source = `${input.source}\n\n${input.theorems.map(name => `#print axioms _root_.${name}`).join("\n")}\n`;
  const evidence = {source:"service_executed",sourceSha256:sha256(input.source),compiledInputSha256:sha256(source),
    snapshotId,leanVersion,executionVerified:false,independentlyVerified:false,scope:"compiler_diagnostics_and_standard_axiom_audit"};
  const started = Date.now();
  let sandbox, stopped = false, response, stage="load_sdk";
  const signal = AbortSignal.timeout(48000);
  try {
    // Raw Node handlers carry workload identity on the request. Routing claims
    // are decoded here; the Sandbox API verifies the token, never this service.
    const credentials = {};
    if (vercelOidcToken !== undefined) {
      stage="request_oidc";
      if (typeof vercelOidcToken !== "string" || vercelOidcToken.length > 16384) throw Error("Invalid workload identity.");
      const claims=JSON.parse(Buffer.from(vercelOidcToken.split(".")[1] ?? "","base64url").toString("utf8"));
      if (![claims.project_id,claims.owner_id].every(value=>typeof value==="string" && /^[A-Za-z0-9_-]{1,200}$/.test(value)) ||
          env.VERCEL_PROJECT_ID && claims.project_id!==env.VERCEL_PROJECT_ID ||
          env.VERCEL_TEAM_ID && claims.owner_id!==env.VERCEL_TEAM_ID) throw Error("Workload identity does not match this deployment.");
      Object.assign(credentials,{token:vercelOidcToken,projectId:claims.project_id,teamId:claims.owner_id});
    }
    stage="load_sdk";
    let create = createSandbox;
    if (!create) {const {Sandbox}=await import(sdkSource);create=options=>Sandbox.create(options);}
    stage="create_sandbox";
    sandbox = await create({source:{type:"snapshot",snapshotId},resources:{vcpus:1},timeout:45000,
      persistent:false,networkPolicy:"deny-all",env:{},signal,...credentials});
    stage="check_version";
    const version = await sandbox.runCommand({cmd:"/opt/lean/bin/lean",args:["--version"],timeoutMs:5000,signal});
    const actualVersion = await version.stdout();
    if (version.exitCode !== 0 || !actualVersion.includes(`version ${leanVersion},`) || !actualVersion.includes(leanCommit)) {
      throw Error("Lean snapshot version does not match the pinned checker.");
    }
    stage="write_inputs";
    await sandbox.writeFiles([
      {path:"/vercel/sandbox/Main.lean",content:Buffer.from(source)},
      {path:"/vercel/sandbox/lean-check.py",content:readFileSync(new URL("./pilot/lean-check.py",import.meta.url))},
    ],{signal});
    stage="run_checker";
    const command = await sandbox.runCommand({cmd:"python3",args:["/vercel/sandbox/lean-check.py"],
      sudo:true,timeoutMs:32000,signal});
    if (command.exitCode !== 0) throw Error("Lean supervisor did not complete.");
    stage="read_result";
    const raw = await command.stdout();
    if (Buffer.byteLength(raw) > 150000) throw Error("Oversized Lean supervisor result.");
    const result = JSON.parse(raw);
    if (!result || !Number.isInteger(result.exitCode) || typeof result.stdout !== "string" || typeof result.stderr !== "string" ||
        Buffer.byteLength(result.stdout)+Buffer.byteLength(result.stderr) > 65536 ||
        ![null,"timeout","output_limit","resource_limit"].includes(result.reason)) throw Error("Invalid Lean supervisor result.");
    evidence.executionVerified = true;
    response = {...analyzeLean(result,input.theorems),profile,evidence,exitCode:result.exitCode,
      reason:result.reason,diagnostics:result.stdout,stderr:result.stderr};
  } catch (error) {
    const environmentError = {stage,name:/^[A-Za-z_]{1,80}$/.test(error?.name) ? error.name : "Error",
      ...(Number.isInteger(error?.status) ? {status:error.status} : {}),
      ...(/^[A-Z_]{1,80}$/.test(error?.code) ? {code:error.code} : {})};
    response = {status:"incomplete",profile,evidence,reason:"execution_unavailable",environmentError,
      message:"The isolated checker could not finish. Check snapshot access, Sandbox quota and runtime health; this is not a proof result."};
  } finally {
    if (sandbox) {
      try {await sandbox.stop({signal:AbortSignal.timeout(5000)});stopped=true;} catch { /* Provider timeout still bounds this VM. */ }
    }
  }
  if (!stopped && sandbox) {
    response.status="incomplete";
    response.cleanup="not_confirmed";
  }
  return {...response,durationMs:Date.now()-started};
}

// Administrative, one-time environment preparation. Never exposed as an MCP tool.
export async function prepareLean({createSandbox} = {}) {
  const create = createSandbox ?? (options => import(sdkSource).then(({Sandbox}) => Sandbox.create(options)));
  let sandbox, snapshotted = false;
  try {
    sandbox = await create({resources:{vcpus:1},timeout:600000,persistent:false,env:{}});
    const setup = await sandbox.runCommand({cmd:"bash",sudo:true,args:["-ec",`
apt-get update -qq
apt-get install -y --no-install-recommends curl ca-certificates zstd
mkdir -p /opt/lean
curl --fail --location --retry 2 https://github.com/leanprover/lean4/releases/download/v${leanVersion}/lean-${leanVersion}-linux.tar.zst -o /tmp/governance-lean.tar.zst
printf '%s  %s\\n' 2b7ab1ed8b92d2e6abfaf41344823b510064dbc9c0260cac73eb496ab2dea6eb /tmp/governance-lean.tar.zst | sha256sum -c -
tar --zstd -xf /tmp/governance-lean.tar.zst --strip-components=1 -C /opt/lean
chown -R 0:0 /opt/lean
chmod -R go-w /opt/lean
rm /tmp/governance-lean.tar.zst
/opt/lean/bin/lean --version
`],timeoutMs:540000});
    if (setup.exitCode !== 0) throw Error("Lean environment preparation failed; no snapshot was saved.");
    await sandbox.update({networkPolicy:"deny-all"});
    const snapshot = await sandbox.snapshot({expiration:30*24*60*60*1000});
    snapshotted = true;
    return {leanVersion,snapshotId:snapshot.snapshotId ?? snapshot.id};
  } finally {
    if (sandbox && !snapshotted) await sandbox.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] !== "--prepare" || process.argv.length !== 3) throw Error("Usage: node lean.mjs --prepare");
  try {console.log(JSON.stringify(await prepareLean()));}
  catch {
    console.error("Lean preparation failed. Check Vercel OIDC, Sandbox access, remaining quota and the pinned release download. No proof result was produced.");
    process.exitCode=1;
  }
}
