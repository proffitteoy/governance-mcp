import { createHash } from "node:crypto";
import { readFileSync,existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { GovernanceError } from "./coordinator.mjs";

export const leanVersion = "4.36.0";
const leanCommit = "611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9";
export const leanChartVersion = "4.34.1";
const leanChartCommit = "5045d0056413266e57c625dcd7c365b10e377c52";
const allowedAxioms = new Set(["propext","Classical.choice","Quot.sound"]);
const identifier = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const sha256 = value => createHash("sha256").update(value).digest("hex");
const bundledSdk = new URL("./lean-sandbox-sdk.mjs",import.meta.url);
const sdkSource = existsSync(bundledSdk) ? bundledSdk.href : "@vercel/sandbox";
export const leanInputSchema = {type:"object",additionalProperties:false,properties:{
  action:{enum:["status","check","chart"],default:"check"},
  source:{type:"string",minLength:1,maxLength:12288},
  theorems:{type:"array",minItems:1,maxItems:8,uniqueItems:true,items:{type:"string",pattern:identifier.source,maxLength:120}},
  tactics:{type:"boolean",description:"Only action=chart: include raw tactic lines in the proof tree."},
}};

function validate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["action","source","theorems","tactics"].includes(key)) ||
      !["check","status","chart"].includes(input.action ?? "check")) throw new TypeError("Use action=status, check, or chart with source and theorem names.");
  if (input.tactics !== undefined && (input.action !== "chart" || typeof input.tactics !== "boolean")) throw new TypeError("tactics is a boolean for action=chart only.");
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
  if (input.action === "chart" && input.theorems.length !== 1) throw new TypeError("Chart exactly one fully qualified theorem per call.");
}

function chartRuntimeFiles() {
  const manifest=JSON.parse(readFileSync(new URL("../skill-library.json",import.meta.url),"utf8"));
  const prefix="pstack/skills/statechart/scripts/lean/";
  const files=Object.entries(manifest.files).filter(([path])=>path.startsWith(prefix)).map(([path,record])=>{
    const content=readFileSync(new URL(`../${path}`,import.meta.url));
    if(content.length!==record.bytes || sha256(content)!==record.sha256) throw new GovernanceError("Pinned Lean chart runtime failed integrity checking.",503);
    return {path:`/vercel/sandbox/${path}`,content};
  });
  if(!files.some(file=>file.path.endsWith("/Extract.lean"))) throw new GovernanceError("Missing Lean chart extractor.",503);
  files.push({path:"/vercel/sandbox/pilot/lean-chart.mjs",content:readFileSync(new URL("../pilot/lean-chart.mjs",import.meta.url))});
  return {files,revision:manifest.sources.pstack.revision,sha256:sha256(Buffer.concat(files.flatMap(file=>[Buffer.from(file.path+"\0"),file.content])))};
}

export function analyzeLeanChart(result,theorem) {
  if(result.reason || ![0,1].includes(result.exitCode)) return {status:"incomplete",reason:result.reason??"chart_failed"};
  const chart=JSON.parse(result.stdout);
  const names=Object.keys(chart.artifacts??{}),required=["lemmas.mmd","report.md","facts.json"];
  if(chart.target!==theorem || chart.lean!==`v${leanChartVersion}` || chart.exitCode!==result.exitCode ||
      required.some(name=>!names.includes(name)) || names.some(name=>![...required,"proof.mmd"].includes(name)) ||
      names.some(name=>typeof chart.artifacts[name]!=="string" || !chart.artifacts[name].trim())) throw Error("Invalid chart artifacts.");
  const facts=JSON.parse(chart.artifacts["facts.json"]);
  if(facts.format!==1 || facts.target!==theorem || facts.lean!==chart.lean || !Array.isArray(facts.axioms) ||
      facts.axioms.some(name=>typeof name!=="string")) throw Error("Invalid chart facts.");
  return {status:result.exitCode===0?"checked":"rejected",audit:{status:result.exitCode===0?"clean":"findings",axioms:facts.axioms},
    artifacts:Object.fromEntries(names.map(name=>[name,{content:chart.artifacts[name],sha256:sha256(chart.artifacts[name]),
      mimeType:name.endsWith(".mmd")?"text/vnd.mermaid":name.endsWith(".json")?"application/json":"text/markdown"}]))};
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

export function leanPermission({identity,authenticationError,env=process.env} = {}) {
  const users = (env.GOVERNANCE_LEAN_ALLOWED_USERS ?? "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  const authorized = identity?.kind === "key" || identity?.kind === "github" && typeof identity.login === "string" && users.includes(identity.login.toLowerCase());
  const code = authorized ? "lean_authorized" : authenticationError ?
    authenticationError.code === "github_authentication_failed" ? "lean_credentials_invalid" : "lean_identity_unavailable" :
    identity?.kind === "github" ? "lean_user_not_allowed" : identity?.kind === "actions" ? "lean_read_only_identity" : "lean_authentication_required";
  return {authorized,code,authentication:{type:authenticationError?"github_token":identity?.kind??"anonymous",
    verified:["key","github","actions"].includes(identity?.kind),
    ...(identity?.kind === "github"?{githubLogin:identity.login}:{}),
    ...(authenticationError?{errorCode:authenticationError.code}: {})},
    next:authorized?null:{action:code === "lean_user_not_allowed"?"request_lean_access":
      code === "lean_identity_unavailable"?"retry_identity_check":"configure_client_credentials",
      message:code === "lean_user_not_allowed"?"Ask the deployment owner to add your GitHub login to GOVERNANCE_LEAN_ALLOWED_USERS; repository access is separate.":
        code === "lean_identity_unavailable"?"Retry after GitHub identity lookup recovers; no compute was started.":
        "Configure X-Governance-Github-Token in the MCP client's secret headers, then call action=status. Actions identities cannot execute Lean."}};
}

export async function verifyLean(input, {identity,authenticationError,vercelOidcToken,createSandbox,env=process.env} = {}) {
  validate(input);
  const authorization=leanPermission({identity,authenticationError,env});
  let bundled={},invalidConfiguration=false;
  try {bundled=JSON.parse(readFileSync(new URL("./lean-runtime.json",import.meta.url),"utf8"));}
  catch (error) {if(error.code!=="ENOENT")invalidConfiguration=true;}
  const checkSnapshot=env.GOVERNANCE_LEAN_SNAPSHOT_ID??bundled.snapshotId;
  const chartSnapshot=env.GOVERNANCE_LEAN_CHART_SNAPSHOT_ID??bundled.chartSnapshotId;
  const chart=input.action==="chart",snapshotId=chart?chartSnapshot:checkSnapshot;
  const checkProfile = {provider:"vercel_sandbox",leanVersion,mathlib:false,maxSourceBytes:12288,maxTheorems:8,
    timeoutSeconds:25,memoryMB:768,allowedAxioms:[...allowedAxioms]};
  const chartProfile={...checkProfile,leanVersion:leanChartVersion,memoryMB:1536,memoryEnforcement:"supervisor_rss_poll",vmMemoryMB:2048,
    maxTheorems:1,maxOutputBytes:262144,scope:"target_theorem_chart_audit"};
  const profile=chart?chartProfile:checkProfile;
  const runtimeStatus=value=>({status:!invalidConfiguration && typeof value==="string" && /^[A-Za-z0-9_-]{1,200}$/.test(value)?"available":"unavailable",
    code:invalidConfiguration || value!=null && (typeof value!=="string" || !/^[A-Za-z0-9_-]{1,200}$/.test(value))?"lean_runtime_invalid":value?"lean_runtime_configured":"lean_runtime_not_configured"});
  const runtimes={check:runtimeStatus(checkSnapshot),chart:runtimeStatus(chartSnapshot)};
  const readiness=value=>value.status==="available"?"configured_not_probed":value.code==="lean_runtime_invalid"?"invalid_configuration":"not_configured";
  const preflight={authorization,runtime:runtimes,executionVerified:false,independentlyVerified:false};
  if(input.action==="status") return {...runtimes.check,profile,readiness:readiness(runtimes.check),...preflight,
    canExecute:authorization.authorized && runtimes.check.status==="available",
    chart:{...runtimes.chart,profile:chartProfile,readiness:readiness(runtimes.chart),canExecute:authorization.authorized && runtimes.chart.status==="available"}};
  if(!authorization.authorized) throw new GovernanceError("Lean execution authorization failed; inspect diagnostics and action=status.",403,
    {code:authorization.code,stage:"lean_preflight",authentication:authorization.authentication,next:authorization.next,...preflight});
  const selectedRuntime=chart?runtimes.chart:runtimes.check;
  if(selectedRuntime.status!=="available") return {status:"unavailable",profile,...preflight,
    diagnostics:{code:selectedRuntime.code,stage:"lean_preflight",authentication:authorization.authentication,
      next:{action:"configure_lean_runtime",message:chart?"Prepare and configure the Lean 4.34.1 chart snapshot.":"Prepare and configure the Lean 4.36.0 checker snapshot."}}};
  const source = chart?input.source:`${input.source}\n\n${input.theorems.map(name => `#print axioms _root_.${name}`).join("\n")}\n`;
  const runtime=chart?chartRuntimeFiles():undefined;
  const evidence = {source:"service_executed",sourceSha256:sha256(input.source),compiledInputSha256:sha256(source),
    snapshotId,leanVersion:profile.leanVersion,executionVerified:false,independentlyVerified:false,
    scope:chart?"target_theorem_chart_audit":"compiler_diagnostics_and_standard_axiom_audit",
    ...(chart?{runtimeSha256:runtime.sha256,upstreamRevision:runtime.revision}: {})};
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
    const version = await sandbox.runCommand({cmd:chart?"/opt/lean-chart/bin/lean":"/opt/lean/bin/lean",args:["--version"],timeoutMs:5000,signal});
    const actualVersion = await version.stdout();
    if (version.exitCode !== 0 || !actualVersion.includes(`version ${profile.leanVersion},`) || !actualVersion.includes(chart?leanChartCommit:leanCommit)) {
      throw Error("Lean snapshot version does not match the pinned checker.");
    }
    stage="write_inputs";
    await sandbox.writeFiles([
      {path:"/vercel/sandbox/Main.lean",content:Buffer.from(source)},
      {path:"/vercel/sandbox/lean-check.py",content:readFileSync(new URL("../pilot/lean-check.py",import.meta.url))},
      ...(runtime?.files??[]),
    ],{signal});
    stage="run_checker";
    const command = await sandbox.runCommand({cmd:"python3",args:["/vercel/sandbox/lean-check.py",
      ...(chart?["--chart",input.theorems[0],...(input.tactics?["--tactics"]:[])]:[])],
      sudo:true,timeoutMs:32000,signal});
    if (command.exitCode !== 0) throw Error("Lean supervisor did not complete.");
    stage="read_result";
    const raw = await command.stdout();
    if (Buffer.byteLength(raw) > (chart?1600000:150000)) throw Error("Oversized Lean supervisor result.");
    const result = JSON.parse(raw);
    if (!result || !Number.isInteger(result.exitCode) || typeof result.stdout !== "string" || typeof result.stderr !== "string" ||
        Buffer.byteLength(result.stdout)+Buffer.byteLength(result.stderr) > (chart?262144:65536) ||
        ![null,"timeout","output_limit","resource_limit"].includes(result.reason)) throw Error("Invalid Lean supervisor result.");
    evidence.executionVerified = true;
    stage="analyze_result";
    response = {...(chart?analyzeLeanChart(result,input.theorems[0]):analyzeLean(result,input.theorems)),profile,evidence,exitCode:result.exitCode,
      reason:result.reason??(chart&&![0,1].includes(result.exitCode)?"chart_failed":null),diagnostics:chart?undefined:result.stdout,stderr:result.stderr};
  } catch (error) {
    const environmentError = {stage,name:/^[A-Za-z_]{1,80}$/.test(error?.name) ? error.name : "Error",
      ...(Number.isInteger(error?.status) ? {status:error.status} : {}),
      ...(/^[A-Z_]{1,80}$/.test(error?.code) ? {code:error.code} : {})};
    response = {status:"incomplete",profile,evidence,reason:"execution_unavailable",environmentError,
      message:"The isolated checker could not finish. Check snapshot access, Sandbox quota and runtime health; this is not a proof result."};
  } finally {
    if (sandbox) {
      try {await sandbox.stop({signal:AbortSignal.timeout(chart?10000:5000)});stopped=true;} catch { /* Provider timeout still bounds this VM. */ }
    }
  }
  if (!stopped && sandbox) {
    response.status="incomplete";
    response.cleanup="not_confirmed";
  }
  return {...response,durationMs:Date.now()-started};
}

// Administrative, one-time environment preparation. Never exposed as an MCP tool.
export async function prepareLean({createSandbox,chart=false} = {}) {
  const create = createSandbox ?? (options => import(sdkSource).then(({Sandbox}) => Sandbox.create(options)));
  let sandbox, snapshotted = false;
  const version=chart?leanChartVersion:leanVersion,directory=chart?"/opt/lean-chart":"/opt/lean";
  const archiveSha=chart?"47bf4bbd78f70c2e9670598ab7124d92b6efb7330ff33e5fbb4030f6fd72e4e4":"2b7ab1ed8b92d2e6abfaf41344823b510064dbc9c0260cac73eb496ab2dea6eb";
  try {
    sandbox = await create({resources:{vcpus:chart?2:1},timeout:600000,persistent:false,env:{}});
    const setup = await sandbox.runCommand({cmd:"bash",sudo:true,args:["-ec",`
apt-get update -qq
apt-get install -y --no-install-recommends curl ca-certificates zstd
mkdir -p ${directory}
curl --fail --location --retry 2 https://github.com/leanprover/lean4/releases/download/v${version}/lean-${version}-linux.tar.zst -o /tmp/governance-lean.tar.zst
printf '%s  %s\\n' ${archiveSha} /tmp/governance-lean.tar.zst | sha256sum -c -
tar --zstd -xf /tmp/governance-lean.tar.zst --strip-components=1 -C ${directory}
chown -R 0:0 ${directory}
chmod -R go-w ${directory}
rm /tmp/governance-lean.tar.zst
${directory}/bin/lean --version
`],timeoutMs:540000});
    if (setup.exitCode !== 0) throw Error("Lean environment preparation failed; no snapshot was saved.");
    if(chart) {
      const extractor=chartRuntimeFiles().files.find(file=>file.path.endsWith("/Extract.lean"));
      await sandbox.writeFiles([{path:"/opt/lean-chart/Extract.lean",content:extractor.content}]);
      const compiled=await sandbox.runCommand({cmd:"bash",sudo:true,args:["-ec",`
cd /opt/lean-chart
bin/lean --threads=1 -c Extract.c Extract.lean
bin/leanc -O2 -rdynamic -o bin/governance-extract Extract.c
sha256sum Extract.lean | cut -d ' ' -f 1 > extractor.sha256
chown -R 0:0 /opt/lean-chart
chmod -R go-w /opt/lean-chart
`],timeoutMs:180000});
      if(compiled.exitCode!==0) throw Error("Lean chart extractor compilation failed; no snapshot was saved.");
    }
    await sandbox.update({networkPolicy:"deny-all"});
    const snapshot = await sandbox.snapshot({expiration:30*24*60*60*1000});
    snapshotted = true;
    return {leanVersion:version,snapshotId:snapshot.snapshotId ?? snapshot.id};
  } finally {
    if (sandbox && !snapshotted) await sandbox.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!["--prepare","--prepare-chart"].includes(process.argv[2]) || process.argv.length !== 3) throw Error("Usage: node lean.mjs --prepare or --prepare-chart");
  try {console.log(JSON.stringify(await prepareLean({chart:process.argv[2]==="--prepare-chart"})));}
  catch {
    console.error("Lean preparation failed. Check Vercel OIDC, Sandbox access, remaining quota and the pinned release download. No proof result was produced.");
    process.exitCode=1;
  }
}
