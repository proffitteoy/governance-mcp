// Standalone caller-side runner. Distributed unchanged to project scripts/verify-feature.mjs.
// It runs repository-owned commands only when explicitly invoked in that checkout.
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, writeFile, open, glob, stat, mkdtemp, rm } from "node:fs/promises";
import { resolve, join, isAbsolute, dirname, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const hash = text => createHash("sha256").update(text).digest("hex");
const git = (root, args) => execFileSync("git", args, {cwd:root,encoding:"utf8",stdio:["pipe","pipe","pipe"]}).trim();
const sorted = object => Object.fromEntries(Object.entries(object).sort(([a],[b]) => a.localeCompare(b,"en")));
const relativePath = value => typeof value==="string" && value.length>0 && value.length<=500 && !isAbsolute(value) &&
  !/[\\:\0]/.test(value) && !value.split("/").some(part=>["..",".",".git",""].includes(part));

// Deliberately bounded grammar: unsupported aliases/ranges block instead of being ignored.
export function matchesNode(constraint,version=process.versions.node) {
  const actual=version.replace(/^v/,"").split(".").map(Number);
  const compare=version=>actual.reduce((difference,value,index)=>difference || Math.sign(value-version[index]),0);
  return constraint.split("||").some(alternative=> {
    const terms=alternative.trim().replace(/(>=|<=|>|<|\^|~|=)\s+/g,"$1").split(/\s+/);
    return terms.length>0 && terms.every(term=> {
      if(term==="*") return true;
      const match=term.match(/^(>=|<=|>|<|\^|~|=)?v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/);
      if(!match || /^(?:x|\*)$/.test(match[3]??"") && match[4]!==undefined) return false;
      const precision=match[3]===undefined || /^(?:x|\*)$/.test(match[3])?1:match[4]===undefined || /^(?:x|\*)$/.test(match[4])?2:3;
      const version=[Number(match[2]),precision>1?Number(match[3]):0,precision>2?Number(match[4]):0];
      const upper=[...version];
      if(precision<3) { upper[precision-1]++; for(let index=precision;index<3;index++) upper[index]=0; }
      const difference=compare(version),operator=match[1]??"=";
      if(operator===">=") return difference>=0;
      if(operator===">") return precision<3?compare(upper)>=0:difference>0;
      if(operator==="<") return difference<0;
      if(operator==="<=") return precision<3?compare(upper)<0:difference<=0;
      if(operator==="^" || operator==="~") {
        const boundary=operator==="~"?(precision===1?0:1):version[0]>0?0:precision===1?0:version[1]>0?1:precision===2?1:2;
        const ceiling=[...version]; ceiling[boundary]++; for(let index=boundary+1;index<3;index++) ceiling[index]=0;
        return difference>=0 && compare(ceiling)<0;
      }
      return precision<3?difference>=0 && compare(upper)<0:difference===0;
    });
  });
}

export function resolveNodeTestCommand(command,resolvedFiles=[]) {
  if(command[0]!=="node") return {patterns:[],command};
  const valueOptions=new Set(["--test-name-pattern","--test-skip-pattern","--test-reporter","--test-reporter-destination",
    "--test-shard","--test-concurrency","--test-isolation","--test-timeout","--test-coverage-lines","--test-coverage-branches",
    "--test-coverage-functions","--test-coverage-include","--test-coverage-exclude","--import","--require","-r",
    "--loader","--experimental-loader","--conditions","-C","--env-file","--env-file-if-exists"]);
  const positions=new Set();
  let nodeTest=false,literal=false;
  for(let index=1;index<command.length;index++) {
    const value=command[index];
    if(!literal) {
      if(value==="--") { literal=true; continue; }
      if(value==="--test") { nodeTest=true; continue; }
      if(valueOptions.has(value)) { index++; continue; }
      if(value.startsWith("-")) continue;
      if(!nodeTest) return {patterns:[],command};
    }
    if(/(?:\.[cm]?[jt]sx?)$/.test(value) || /[*?\[]/.test(value)) positions.add(index);
  }
  if(!nodeTest) return {patterns:[],command};
  const expanded=new Map(resolvedFiles.map(entry=>[entry.pattern,entry.files]));
  return {patterns:[...new Set([...positions].map(index=>command[index]))],
    command:command.flatMap((value,index)=>positions.has(index) && expanded.has(value)?expanded.get(value):[value])};
}

export function plannedTestFiles(check) {
  return [...new Set([...(check.testFiles??[]),...resolveNodeTestCommand(check.command).patterns,
    ...(check.coverage??[]).flatMap(binding=>binding.tests)])];
}

async function preflight(check,root) {
  const issues=[],expanded=new Map(),patterns=plannedTestFiles(check);
  for(const pattern of patterns) {
    if(!relativePath(pattern)) throw Error("Use repository-relative planned test files or globs");
    const files=[];
    for await(const path of glob(pattern,{cwd:root})) if((await stat(join(root,path))).isFile()) files.push(path.replaceAll("\\","/"));
    files.sort(); expanded.set(pattern,files);
    if(!files.length) issues.push(`Planned test file/pattern matched no files: ${pattern}`);
  }
  for(const target of (check.coverage??[]).flatMap(binding=>binding.targets)) {
    const path=target.split("#")[0];
    if(!relativePath(path)) throw Error("Use repository-relative consumer target paths");
    try { if(!(await stat(join(root,path))).isFile()) issues.push(`Consumer target is not a file: ${path}`); }
    catch(error) { if(error.code!=="ENOENT") throw error; issues.push(`Missing consumer target: ${path}`); }
  }
  const testFiles=[...expanded].map(([pattern,files])=>({pattern,files}));
  return {check:check.id,testFiles,issues,command:resolveNodeTestCommand(check.command,testFiles).command};
}

async function pythonPreflight(manifest,workspaces,checks) {
  if(!manifest.toolchain?.python && !checks.some(check=>["python","python3"].includes(check.command[0])))return;
  const required=manifest.toolchain?.python,modules=manifest.toolchain?.pythonModules??[];
  if(required!==undefined && (typeof required!=="string" || !required.trim() || required.length>200) || !Array.isArray(modules) || modules.length>40 ||
    modules.some(name=>typeof name!=="string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)))throw Error("Declare a Python constraint and root module names");
  const requirements=required?[{source:"governance.json/toolchain.python",required}]:[],issues=[];
  for(const [name,directory] of Object.entries(workspaces))for(const path of [".python-version","pyproject.toml"]) {
    let text;try {text=await readFile(join(directory,path),"utf8");}catch(error){if(error.code==="ENOENT")continue;throw error;}
    const constraint=path===".python-version"?text.trim():text.match(/^requires-python\s*=\s*["']([^"']+)["']/m)?.[1];
    if(constraint)requirements.push({source:`${name}/${path}`,required:constraint});
  }
  const code=["import sys,json,platform,importlib.util,importlib.metadata,subprocess",
    "def module(name):","    try: version=importlib.metadata.version(name)","    except importlib.metadata.PackageNotFoundError: version=None",
    "    return {'available':importlib.util.find_spec(name) is not None,'version':version}",
    "child=json.loads(subprocess.check_output([sys.executable,'-c','import sys,json,platform; print(json.dumps({\"executable\":sys.executable,\"version\":platform.python_version()}))'],text=True,timeout=5))",
    "print(json.dumps({'executable':sys.executable,'version':platform.python_version(),'modules':{name:module(name) for name in json.loads(sys.argv[1])},'subprocess':child}))"].join("\n");
  let observed;
  try {observed=JSON.parse(execFileSync(process.env.PYTHON??"python3",["-c",code,JSON.stringify(modules)],{
    cwd:workspaces.target,encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:10000,windowsHide:true}));}
  catch {return {executable:null,version:null,modules:{},subprocess:null,requirements,issues:["Python interpreter, module discovery or subprocess preflight unavailable"]};}
  if(!/^\d+\.\d+\.\d+$/.test(observed.version) || observed.subprocess?.executable!==observed.executable || observed.subprocess?.version!==observed.version)
    issues.push("Python subprocess interpreter differs from the selected interpreter");
  for(const requirement of requirements)if(!matchesNode(requirement.required.replaceAll(","," "),observed.version))issues.push(`Python requirement ${requirement.source} not met: ${requirement.required}`);
  for(const name of modules)if(!observed.modules[name]?.available)issues.push(`Python module unavailable: ${name}`);
  return {...observed,requirements,issues};
}

// Metadata only: never serialize diffs, lockfile contents, remote credentials or environment values.
export async function collectWorkspace(root,{components={},checks=[],probeRemotes=false,python}={}) {
  const workspaces={},discovery={};
  const declarations={target:{directory:root},...components};
  for(const [name,component] of Object.entries(declarations)) {
    const directory=component.directory;
    if(!directory)continue;
    const locks={},toolchainFiles={};
    for(const path of ["package-lock.json","pnpm-lock.yaml","yarn.lock","bun.lock","bun.lockb","uv.lock","poetry.lock","Cargo.lock","lake-manifest.json",
      "lean-toolchain",".nvmrc",".node-version",".python-version",".tool-versions","package.json","pyproject.toml","requirements.txt"]) {
      try { (path.includes("lock")?locks:toolchainFiles)[path]=hash(await readFile(join(directory,path))); }
      catch(error) {if(error.code!=="ENOENT")throw error;}
    }
    const status=git(directory,["status","--porcelain=v1","-z","--untracked-files=all"]),untracked=[];
    for(const path of git(directory,["ls-files","--others","--exclude-standard","-z"]).split("\0").filter(Boolean).sort()) {
      try {untracked.push([path,hash(await readFile(join(directory,path)))]);} catch(error) {if(error.code!=="EISDIR")throw error;}
    }
    const patchSha256=hash(Buffer.concat([execFileSync("git",["diff","HEAD","--binary","--no-ext-diff","--no-textconv"],{cwd:directory,stdio:["ignore","pipe","pipe"],maxBuffer:64*1024*1024}),Buffer.from(JSON.stringify(untracked))]));
    const gitlinks=Object.fromEntries(git(directory,["ls-files","--stage","-z"]).split("\0").flatMap(entry=>{
      const match=entry.match(/^160000 ([a-f0-9]{40}) 0\t([\s\S]+)$/);return match?[[match[2],match[1]]]:[];
    }));
    const submodules={};
    try {
      const fields=git(directory,["config","--file",".gitmodules","--get-regexp","^submodule\\..*\\.(path|url)$"]),modules=new Map();
      for(const line of fields.split("\n")) {
        const match=line.match(/^submodule\.(.*)\.(path|url) (.*)$/);
        if(match) {const entry=modules.get(match[1])??{};entry[match[2]]=match[3];modules.set(match[1],entry);}
      }
      for(const entry of modules.values())if(entry.path && entry.url)submodules[entry.path]=/^https:\/\/[^/@?#\s]+\/[^?#\s]+$/.test(entry.url)?entry.url:"unsupported_or_redacted";
    } catch(error) {if(![1,128].includes(error.status))throw error;}
    const remotes=[];
    for(const url of [...new Set([component.authoritativeRemote,...(component.mirrors??[])].filter(Boolean))]) {
      if(!/^https:\/\/[^/@?#\s]+\/[^?#\s]+$/.test(url))throw Error("Remote observations require credential-free HTTPS URLs");
      const result={url,revision:git(directory,["rev-parse","HEAD"]),status:"not_probed",source:"caller_reported"};
      if(probeRemotes) {
        const temporary=await mkdtemp(join(tmpdir(),"governance-remote-"));
        try {
          const options={cwd:temporary,encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:20000,env:{...process.env,GIT_TERMINAL_PROMPT:"0",GCM_INTERACTIVE:"never"},windowsHide:true};
          execFileSync("git",["init","--bare","--quiet"],options);
          if(execFileSync("git",["ls-remote","--get-url",url],options).trim()!==url) {
            result.status="unavailable";result.reason="remote_url_rewritten";
          } else {
            execFileSync("git",["-c","protocol.file.allow=never","-c","http.followRedirects=false","-c","core.hooksPath=/dev/null","fetch","--no-tags","--depth=1",url,result.revision],options);
            result.status=execFileSync("git",["rev-parse","FETCH_HEAD"],options).trim()===result.revision?"fetchable":"unavailable";
            if(url===component.authoritativeRemote && component.mergeRef) {
              result.mergeRef=component.mergeRef;
              // An ancestry result requires history, not a shallow tip or existence on a mirror.
              execFileSync("git",["-c","protocol.file.allow=never","-c","http.followRedirects=false","fetch","--no-tags","--unshallow",url,component.mergeRef],options);
              try {execFileSync("git",["merge-base","--is-ancestor",result.revision,"FETCH_HEAD"],options);result.merged=true;}
              catch(error) {if(error.status===1)result.merged=false;else throw error;}
            }
          }
        } catch {result.status="unavailable";result.reason="remote_fetch_or_ancestry_unavailable";}
        finally {
          if(dirname(temporary)!==resolve(tmpdir()))throw Error("Unexpected temporary remote workspace");
          await rm(temporary,{recursive:true,force:true});
        }
      }
      result.observedAt=new Date().toISOString();remotes.push(result);
    }
    workspaces[name]={revision:git(directory,["rev-parse","HEAD"]),dirty:Boolean(status),patchSha256,statusSha256:hash(status),locks,toolchainFiles,gitlinks,submodules,remotes};
  }
  for(const check of checks) {
    const prepared=await preflight(check,root),files=[];
    for(const path of [...new Set(prepared.testFiles.flatMap(entry=>entry.files))].sort())files.push([path,hash(await readFile(join(root,path)))]);
    discovery[check.id]={count:files.length,sha256:hash(JSON.stringify(files)),commandSha256:hash(JSON.stringify(prepared.command))};
  }
  const toolchain={node:process.version,git:git(root,["--version"]),platform:process.platform,arch:process.arch};
  if(python)Object.assign(toolchain,{python:python.version??"unavailable",pythonExecutableSha256:hash(python.executable??"unavailable"),pythonModulesSha256:hash(JSON.stringify(python.modules))});
  for(const program of new Set(checks.map(check=>check.command[0])))if(["python3","python","cargo","rustc","lean","lake","npm","pnpm","yarn","bun","uv"].includes(program)) {
    try {
      const executable=program==="python3"?process.env.PYTHON??program:program;
      const version=execFileSync(executable,["--version"],{cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:5000,windowsHide:true});
      toolchain[program]=version.match(/\bv?\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?\b/)?.[0]??"version_unreported";
    }catch {toolchain[program]="unavailable";}
  }
  return {source:"caller_reported",capturedAt:new Date().toISOString(),workspaces,discovery,toolchain};
}

const canonicalJson = data => JSON.stringify(data,(_key,value)=>
  value && typeof value==="object" && !Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value);
export const checkpointHash = checkpoint => hash(canonicalJson(checkpoint));

export function compareCollections(previous,current) {
  if(!previous || !current)return {status:"unreported",reusable:[],stale:[],source:"caller_reported"};
  const reusable=[],stale=[];
  for(const name of new Set([...Object.keys(previous.workspaces),...Object.keys(current.workspaces)])) {
    const before=previous.workspaces[name],after=current.workspaces[name];
    for(const field of ["revision","dirty","patchSha256","statusSha256","locks","toolchainFiles","gitlinks","submodules"])
      (canonicalJson(before?.[field])===canonicalJson(after?.[field])?reusable:stale).push(`workspaces.${name}.${field}`);
  }
  for(const check of new Set([...Object.keys(previous.discovery),...Object.keys(current.discovery)]))
    (canonicalJson(previous.discovery[check])===canonicalJson(current.discovery[check])?reusable:stale).push(`discovery.${check}`);
  (canonicalJson(previous.toolchain)===canonicalJson(current.toolchain)?reusable:stale).push("toolchain");
  return {status:stale.length?"stale":"reusable",reusable,stale,source:"caller_reported",
    instructions:stale.length?"Recollect and rerun affected checks; matching fields alone do not certify method conclusions.":"Version bindings match; reuse remains caller-reported."};
}

export function applyCheckpointDelta(checkpoint,delta,report,checkpointSha256) {
  if(!checkpoint || checkpointHash(checkpoint)!==delta?.baseHash)throw Error("Checkpoint delta baseHash mismatch; retain the original checkpoint or request full/recovery");
  const next={...checkpoint,...delta.set};
  for(const key of delta.fromReport??[]) {
    if(!report || !Object.hasOwn(report,key))throw Error(`Checkpoint delta requires submitted report.${key}`);
    Object.defineProperty(next,key,{value:report[key],enumerable:true,configurable:true,writable:true});
  }
  for(const key of delta.removed??[])delete next[key];
  if(!/^[a-f0-9]{64}$/.test(checkpointSha256??"") || checkpointHash(next)!==checkpointSha256)
    throw Error("Checkpoint delta result hash mismatch; use the original submitted report or request full/recovery");
  return next;
}

function checkedRecoveryPackage(pack) {
  if(pack?.format!=="governance-recovery/1")throw Error("Recovery format or checksum mismatch");
  const {sha256,...payload}=pack;
  // Earlier packages used the original key order. Keep it when the checksum matches.
  if(sha256===hash(JSON.stringify(payload)))return pack;
  const serialized=canonicalJson(payload);
  if(sha256!==hash(serialized))throw Error("Recovery checksum mismatch");
  return {...JSON.parse(serialized),sha256};
}

export function makeRecoveryPackage(receipt,base={}) {
  if(receipt?.error || receipt?.result?.isError || receipt?.isError)throw Error("Cannot save a failed MCP response as recovery state");
  const result=receipt?.result??receipt;
  let data=result?.structuredContent??(Array.isArray(result?.content)?JSON.parse(result.content.find(block=>block.type==="text")?.text??"null"):result);
  if(data?.checkpointDelta) {
    const checkpoint=applyCheckpointDelta(base.checkpoint,data.checkpointDelta,base.report,data.checkpointSha256);
    const hasPrevious=Object.hasOwn(data,"previousCheckpointHash");
    if(hasPrevious && checkpointHash(base.checkpoint)!==data.previousCheckpointHash)throw Error("Recovery previous checkpoint hash mismatch");
    data={...data,checkpoint,...(hasPrevious?{previousCheckpoint:base.checkpoint}:{})};
  }
  if(data?.format==="governance-recovery/1")return checkedRecoveryPackage(data);
  if(!data?.checkpoint?.target || !data.checkpoint.skillVersions)throw Error("A recovery package requires a checkpoint; retain the existing package for an unchanged status");
  const checkpoint=data.checkpoint,target=checkpoint.target;
  const evidencePaths=[...(checkpoint.evidence??[]).map(item=>item.reference),
    ...(checkpoint.steps??[]).flatMap(step=>step.outputs.flatMap(output=>output.evidence??[])),
    ...(checkpoint.checkResults??[]).flatMap(item=>item.evidence??[]),
    ...[...(checkpoint.coverage??[]),...(checkpoint.checks??[])].flatMap(item=>item.evidence),
    ...(checkpoint.execution?.checks??[]).flatMap(check=>[...check.artifacts,...check.assertions.flatMap(assertion=>[...assertion.evidence,...(assertion.coverage?.evidence??[])])])];
  const pack={format:"governance-recovery/1",savedAt:new Date().toISOString(),source:"caller_reported",independentlyVerified:false,
    request:{repository:target.repository,...(target.pullRequest?{pullRequest:target.pullRequest}:{ref:target.ref??target.revision}),action:"resume",checkpoint},
    ...(data.next?.action==="ask_user"?{selection:data.selection}:{}),
    next:data.next??null,receipt:data.receipt,resourceHashes:data.resourceHashes??{library:checkpoint.libraryVersion,skills:checkpoint.skillVersions,stepContracts:checkpoint.stepContracts},
    evidencePaths:[...new Set(evidencePaths)],requiresExternalContext:checkpoint.context?.source==="caller_reported",
    ...(data.previousCheckpoint?{previousCheckpoint:data.previousCheckpoint}:{}),
    instructions:"Save this JSON immediately after a meaningful checkpoint. Resume with request and fresh capabilities/workspace. External context must be reread and supplied explicitly; saved evidence paths are references, not embedded files. The checksum detects accidental changes, not authenticity."};
  // Emit the hashed key order so older readers can also verify new packages.
  const serialized=canonicalJson(pack);
  return {...JSON.parse(serialized),sha256:hash(serialized)};
}

async function recoveryCommand(args) {
  if(args[0]==="--recover") {
    if(!args[1] || ![2,4].includes(args.length) || args.length===4 && args[2]!=="--external-context")throw Error("Use --recover package.json [--external-context fresh-context.json]");
    const pack=checkedRecoveryPackage(JSON.parse(await readFile(resolve(args[1]),"utf8")));
    if(pack.requiresExternalContext && args[2]!=="--external-context")throw Error("External recovery requires --external-context with freshly read fixed context");
    const request={...pack.request,...(args[2]?{externalContext:JSON.parse(await readFile(resolve(args[3]),"utf8"))}:{})};
    return {resumeRequest:request,next:pack.next};
  }
  const files={};
  if(!args[1] || args.length%2)throw Error("Use --save-recovery package.json [--receipt response.json] [--base-checkpoint checkpoint.json] [--report report.json]");
  for(let index=2;index<args.length;index+=2) {
    if(!["--receipt","--base-checkpoint","--report"].includes(args[index]) || Object.hasOwn(files,args[index]))throw Error("Unknown or duplicate recovery input option");
    files[args[index]]=JSON.parse(await readFile(resolve(args[index+1]),"utf8"));
  }
  let raw="";
  const hasReceipt=Object.hasOwn(files,"--receipt");
  if(!hasReceipt)for await(const chunk of process.stdin) {raw+=chunk;if(Buffer.byteLength(raw)>2_000_000)throw Error("Recovery input exceeds 2 MB");}
  const data=hasReceipt?files["--receipt"]:JSON.parse(raw);
  const pack=makeRecoveryPackage(data,{checkpoint:files["--base-checkpoint"],report:files["--report"]});
  const path=resolve(args[1]);if(path.split(/[\\/]/).includes(".git"))throw Error("Do not save recovery state inside .git");
  await mkdir(dirname(path),{recursive:true});await writeFile(path,JSON.stringify(pack,null,2)+"\n");
  return {recoveryFile:path,sha256:pack.sha256};
}

export async function verifyProject(args = process.argv.slice(2), root = process.cwd()) {
  if(["--save-recovery","--recover"].includes(args[0]))return recoveryCommand(args);
  const features = [], components = {}, inputVersions = {};
  let output, planOnly = false, baseRevision, targetRepository, collectOnly=false, probeRemotes=false,previousFile;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--plan") { planOnly = true; continue; }
    if (arg === "--collect") {collectOnly=true;continue;}
    if (arg === "--probe-remotes") {probeRemotes=true;continue;}
    if (arg === "--previous") {previousFile=resolve(args[++index]);continue;}
    if (arg === "--output") { output = resolve(args[++index]); continue; }
    if (arg === "--base") { baseRevision = args[++index]; if (!/^[a-f0-9]{40}$/.test(baseRevision ?? "")) throw Error("Use a full base commit"); continue; }
    if (arg === "--repository") {
      const value=args[++index];
      if(targetRepository!==undefined || !/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_.-]+$/.test(value??"") || value.includes(".."))
        throw Error("Use --repository owner/repo once, for example --repository example/upstream --plan");
      targetRepository=value; continue;
    }
    if (arg === "--component" || arg === "--input") {
      const value = args[++index], at = value?.indexOf("=");
      if (!(at > 0)) throw Error("Use name=value for components and input versions");
      const key = value.slice(0,at), content = value.slice(at+1);
      if (!/^[a-z][a-z0-9_.-]{0,99}$/.test(key) || !content) throw Error("Invalid component or input version");
      const target = arg === "--component" ? components : inputVersions;
      if (Object.hasOwn(target,key)) throw Error("Duplicate component or input");
      target[key] = content;
      continue;
    }
    if (arg.startsWith("--")) throw Error(`Unknown option: ${arg}`);
    features.push(arg);
  }
  let raw;
  try {raw=await readFile(join(root,"governance.json"),"utf8");}
  catch(error) {if(!collectOnly || error.code!=="ENOENT")throw error;raw=JSON.stringify({features:[],checks:[]});}
  const manifest = JSON.parse(raw);
  const collectorComponents=Object.fromEntries(Object.entries(manifest.components??{}).map(([name,declaration])=>[name,{...declaration,directory:components[name]}]));
  if(collectOnly) {
    if(new Set(features).size!==features.length || features.some(id=>!manifest.features.some(feature=>feature.id===id)))throw Error("Unknown or duplicate feature");
    const collectedChecks=features.length?manifest.checks.filter(check=>manifest.features.some(feature=>features.includes(feature.id) && feature.checks.includes(check.id))):manifest.checks;
    const python=await pythonPreflight(manifest,{target:root,...components},collectedChecks);
    const collection=await collectWorkspace(root,{components:collectorComponents,checks:collectedChecks,probeRemotes,python});
    const prior=previousFile?JSON.parse(await readFile(previousFile,"utf8")):undefined;
    const artifact={collection,evidenceReuse:compareCollections(prior?.collection??prior?.report?.execution?.workspace,collection)};
    if(output) {await mkdir(output,{recursive:true});await writeFile(join(output,"workspace.json"),JSON.stringify(artifact,null,2)+"\n");}
    return artifact;
  }
  if (manifest.outputDirectory !== undefined && (typeof manifest.outputDirectory !== "string" ||
    !/^[\w./-]{1,200}$/.test(manifest.outputDirectory) || manifest.outputDirectory.startsWith("/") ||
    manifest.outputDirectory.split("/").some(part => ["..",".git",""].includes(part)))) throw Error("Use a repository-relative output directory");
  output ??= resolve(root,manifest.outputDirectory ?? ".verification/feature");
  if (manifest.version !== 1 || !Array.isArray(manifest.features) || !Array.isArray(manifest.checks)) throw Error("Expected governance.json version 1");
  if (new Set(features).size !== features.length || features.some(id => !manifest.features.some(feature => feature.id === id))) throw Error("Unknown or duplicate feature");
  if (Object.keys(components).some(name => !Object.hasOwn(manifest.components ?? {},name))) throw Error("Unknown component");
  const selected = (features.length ? features : manifest.features.map(feature => feature.id)).sort();
  const chosen = manifest.features.filter(feature => selected.includes(feature.id));
  const checks = manifest.checks.filter(check => chosen.some(feature => feature.checks.includes(check.id)));
  if (!checks.length) throw Error("The feature has no checks");
  for(const check of checks) {
    if (!/^[a-z][a-z0-9_.-]{0,99}$/.test(check.id) || !Array.isArray(check.command) || !check.command.length ||
      !check.command.every(value => typeof value === "string" && value.length > 0) || !Array.isArray(check.properties) || !check.properties.length ||
      !Number.isInteger(check.timeoutSeconds) || check.timeoutSeconds < 1 || check.timeoutSeconds > 7200 ||
      check.testFiles!==undefined && (!Array.isArray(check.testFiles) || !check.testFiles.length || check.testFiles.length>100 || !check.testFiles.every(relativePath)) ||
      check.coverage!==undefined && (!Array.isArray(check.coverage) || !check.coverage.length || check.coverage.length>30 || check.coverage.some(binding=>
        !check.properties.includes(binding.property) || !Array.isArray(binding.targets) || !binding.targets.length || !binding.targets.every(target=>relativePath(target.split("#")[0])) ||
        !Array.isArray(binding.tests) || !binding.tests.length || !binding.tests.every(relativePath))) ||
      check.category!==undefined && !["synthetic","database","http","browser"].includes(check.category)) throw Error("Invalid check definition");
  }
  const targets = {}, workspaces = {target:root}, issues = [];
  const capture = (name, directory, expectedRepository) => {
    const origin = git(directory,["remote","get-url","origin"]);
    const match = origin.match(/(?:github\.com[:/])([^/]+\/[^/]+?)(?:\.git)?$/);
    const declaration=manifest.components?.[name];
    const repository = match?.[1]??(expectedRepository && [declaration?.authoritativeRemote,...(declaration?.mirrors??[])].includes(origin)?expectedRepository:undefined);
    if (!repository) throw Error("Expected a GitHub origin or a declared companion authoritative/mirror remote");
    if (expectedRepository && repository.toLowerCase() !== expectedRepository.toLowerCase()) throw Error(`Wrong repository for ${name}`);
    targets[name] = {repository,revision:git(directory,["rev-parse","HEAD"])};
    const clean=!git(directory,["status","--porcelain","--untracked-files=normal"]);
    if (!clean) issues.push(`Uncommitted ${name} workspace; commit before claiming coverage of a remote revision`);
    return clean;
  };
  const targetClean=capture("target",root),sourceRepository=targets.target.repository;
  if (targetRepository) targets.target.repository=targetRepository;
  if (baseRevision) targets.target.baseRevision = baseRevision;
  for (const [name, declaration] of Object.entries(manifest.components ?? {})) {
    if (!components[name] || !isAbsolute(components[name])) {
      issues.push(`Missing --component ${name}=absolute-checkout-path`);
      continue;
    }
    workspaces[name] = components[name];
    capture(name,components[name],declaration.repository);
  }
  for (const name of manifest.inputs ?? []) if (!inputVersions[name]) issues.push(`Missing --input ${name}=version`);
  const requirements=[];
  if(manifest.toolchain?.node!==undefined && (typeof manifest.toolchain.node!=="string" || !manifest.toolchain.node.trim() || manifest.toolchain.node.length>200)) throw Error("Declare a Node version constraint");
  if(manifest.toolchain?.node) requirements.push({source:"governance.json/toolchain.node",required:manifest.toolchain.node});
  for(const [name,directory] of Object.entries(workspaces)) for(const path of [".nvmrc",".node-version","package.json"]) {
    let text;
    try { text=await readFile(join(directory,path),"utf8"); }
    catch(error) { if(error.code==="ENOENT") continue; throw error; }
    const required=path==="package.json"?JSON.parse(text).engines?.node:text.trim();
    if(required!==undefined) {
      if(typeof required!=="string" || !required.trim() || required.length>200) throw Error(`Invalid Node requirement: ${name}/${path}`);
      requirements.push({source:`${name}/${path}`,required});
    }
  }
  for(const requirement of requirements) if(!matchesNode(requirement.required)) issues.push(`Node requirement ${requirement.source}: ${requirement.required}; actual ${process.version} (${process.execPath}). Version mismatch or unsupported constraint.`);
  const python=await pythonPreflight(manifest,workspaces,checks);
  if(python)issues.push(...python.issues);
  const preflights=await Promise.all(checks.map(check=>preflight(check,root)));
  const workspace=await collectWorkspace(root,{components:collectorComponents,checks,probeRemotes,python});
  const runnerSha256=hash((await readFile(new URL(import.meta.url),"utf8")).replaceAll("\r\n","\n"));
  const manifestSource=targetClean?execFileSync("git",["show",`${targets.target.revision}:governance.json`],
    {cwd:root,encoding:"utf8",stdio:["pipe","pipe","pipe"]}):raw;
  const identity = {manifestSha256:hash(manifestSource),runnerSha256,targets:sorted(targets),features:selected,inputVersions:sorted(inputVersions)};
  const plan = {...identity,identity:hash(JSON.stringify(identity)),sourceRepository,checks,issues,workspace,
    preflight:{node:process.version,executable:process.execPath,requirements,...(python?{python}:{}),checks:preflights}};
  if (planOnly) return {plan};
  await mkdir(output,{recursive:true});
  const results = [];
  const environment = `platform=${process.platform}/${process.arch}; node=${process.version}; runner=${runnerSha256}; inputs=${JSON.stringify(sorted(inputVersions))}`;
  // Secrets are inherited by the child, never serialized or printed by this runner.
  const env = {...process.env};
  const pathKey=Object.keys(env).find(key=>key.toLowerCase()==="path")??"PATH";
  env[pathKey]=`${[dirname(process.execPath),...(python?.executable?[dirname(python.executable)]:[])].join(delimiter)}${delimiter}${env[pathKey]??""}`;
  if(python?.executable)env.PYTHON=python.executable;
  if (workspaces.web) env.TEST_WEB_DIRECTORY = workspaces.web;
  if (workspaces.api) env.TEST_API_DIRECTORY = workspaces.api;
  for (const check of checks) {
    const prepared=preflights.find(item=>item.check===check.id);
    const missing = (check.requires ?? []).filter(key => !env[key]);
    const platformUnavailable = check.platforms && !check.platforms.includes(process.platform);
    const preflightIssues=[...issues,...prepared.issues,...missing.map(name=>`Missing environment ${name}`),
      ...(platformUnavailable?[`Required platforms: ${check.platforms.join(",")}; actual: ${process.platform}`]:[])];
    const log = join(output,`${check.id}.log`);
    let exitCode = null, failureType, status = "incomplete";
    if (issues.some(issue => !issue.startsWith("Uncommitted ")) || missing.length || platformUnavailable || prepared.issues.length) {
      failureType = "environment";
      await writeFile(log,[...issues,...prepared.issues,...missing.map(name => `Missing environment ${name}`),
        ...(platformUnavailable ? [`Required platforms: ${check.platforms.join(",")}; actual: ${process.platform}`] : [])].join("\n")+"\n");
    } else {
      const file = await open(log,"w");
      await file.write(`Preflight: ${JSON.stringify({node:process.version,requirements,testFiles:prepared.testFiles,command:prepared.command})}\n`);
      const [program,...commandArgs] = prepared.command;
      const executable = program === "node" ? process.execPath : ["python3","python"].includes(program) ? env.PYTHON ?? program : program;
      const result = await new Promise(resolveResult => {
        const child = spawn(executable,commandArgs,{cwd:root,env,stdio:["ignore",file.fd,file.fd],windowsHide:true,timeout:check.timeoutSeconds*1000,killSignal:"SIGKILL"});
        child.once("error",error => resolveResult({error}));
        child.once("close",(code,signal) => resolveResult({code,signal}));
      });
      await file.close();
      if (result.error || result.signal) {
        failureType = "environment";
        await writeFile(log,`\nExecution unavailable: ${result.error?.code ?? result.signal}\n`,{flag:"a"});
      } else {
        exitCode = result.code;
        const text = await readFile(log,"utf8");
        // Zero tests, explicit skips, neutral and missing environments do not discharge obligations.
        const skipped = /(?:#|ℹ)\s*(?:skipped|todo|cancelled)\s+[1-9]\d*|# tests 0\b|ℹ tests 0\b|test result: ok\. 0 passed|Ran 0 tests\b|OK \(skipped=[1-9]/.test(text);
        status = exitCode === 0 && !skipped ? "passed" : exitCode === 0 || exitCode === 78 ? "incomplete" : "failed";
        if (status !== "passed") failureType = exitCode === 78 ? "environment" : exitCode === 0 ? "not_run" : "product";
      }
    }
    const assertions=check.properties.map(property=>({property,status:status==="passed" && check.coverage?.some(binding=>binding.property===property)?"incomplete":status,evidence:[log]}));
    if(status==="passed" && assertions.some(assertion=>assertion.status==="incomplete")) {
      status="incomplete"; failureType="not_run";
      await writeFile(log,"\nConsumer coverage needs caller import_trace or mutation evidence; exit zero alone is insufficient.\n",{flag:"a"});
    }
    results.push({check:check.id,status,source:"caller_reported",command:check.command,environment,exitCode,
      ...(failureType ? {failureType} : {}),assertions,artifacts:[log],
      preflight:{node:process.version,requirements,testFiles:prepared.testFiles,command:prepared.command,issues:preflightIssues}});
    process.stdout.write(`${check.id}: ${status}\n`);
  }
  // Changes during execution invalidate every result, including companion updates.
  for (const [name,directory] of Object.entries(workspaces)) {
    if (git(directory,["rev-parse","HEAD"]) !== targets[name]?.revision || git(directory,["status","--porcelain","--untracked-files=normal"])) {
      for (const result of results) { result.status = "incomplete"; result.failureType = "environment"; for (const assertion of result.assertions) assertion.status = "incomplete"; }
      issues.push(`${name} changed while checks ran`);
    }
  }
  const afterPython=python?await pythonPreflight(manifest,workspaces,checks):undefined;
  const afterWorkspace=await collectWorkspace(root,{components:collectorComponents,checks,python:afterPython});
  const evidenceReuse=compareCollections(workspace,afterWorkspace);
  if(evidenceReuse.status==="stale") for(const result of results) {
    result.status="incomplete";result.failureType="environment";result.preflight.issues.push("Workspace or discovered tests changed during execution");
    for(const assertion of result.assertions)assertion.status="incomplete";
  }
  const report = {summary:"Project verification execution; read individual checks and logs.",execution:{identity:plan.identity,runnerSha256,checks:results,workspace,...(python?{python}:{})}};
  const categories=[...new Set(checks.map(check=>check.category).filter(Boolean))];
  if(categories.length) report.coverage=categories.map(category=> {
    const group=results.filter(result=>checks.find(check=>check.id===result.check).category===category);
    return {category,status:group.some(result=>result.status==="failed")?"failed":group.every(result=>result.status==="passed")?"passed":
      group.some(result=>result.failureType==="environment")?"blocked":"not_run",summary:"Declared check category; inspect per-check evidence and limits.",evidence:group.flatMap(result=>result.artifacts).slice(0,4)};
  });
  const artifact = {plan,report,evidenceReuse,executionFile:join(output,"execution.json"),status:results.every(result => result.status === "passed") ? "passed" : results.some(result => result.status === "failed") ? "failed" : "incomplete"};
  await writeFile(join(output,"execution.json"),JSON.stringify(artifact,null,2)+"\n");
  return artifact;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  verifyProject().then(result => {
    if (!result.report) process.stdout.write(JSON.stringify(result,null,2)+"\n");
    else process.stdout.write(`Evidence: ${result.executionFile} (${result.status})\n`);
    if (result.status && result.status !== "passed") process.exitCode = 1;
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
