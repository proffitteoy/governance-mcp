import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { serviceIdentity } from "./deployment.mjs";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const manifest = JSON.parse(readFileSync(new URL("../skill-library.json",import.meta.url),"utf8"));
const contracts = JSON.parse(readFileSync(new URL("../skill-contracts.json",import.meta.url),"utf8"));
export const taskWorkflows = contracts.tasks;
export const checkGroups = contracts.checkGroups;
export const playbookContracts = contracts.playbooks;
export const skillPhases = ["understand","design","implement","verify","review","deliver"];
export const skillDiscoveryInstructions = "For governance tasks inspect the scope first. When next.action=ask_user, ask the user once about extra checks and pass their explicit checkSelection. Without an answer leave extras unchecked and follow next.ifNoAnswer. When choosing a method for code explanations, design, fixes, reviews, verification, CI or PR delivery, browse governance_list_skills with kind=skill, responseMode=compact and the current phase. Compare selection.useWhen, notWhen and related before loading the original by its returned id with governance_get_skill. Use how for current code flow, why for historical rationale, verify-this for a known claim, arena for competing candidates, and swarm for parallel slices. Explicit comprehensive cleanup uses task=repository_cleanup led by figure-it-out; first use or read-only whole-repository scanning alone does not select it. Cross-module architecture migrations use task=architecture_refactor; interpret scope, depth and delivery cadence separately. For explicit instruction work use no_prose_audit for read-only inventory, no_prose for enforcement and no_prose_eval for blinded ablation. Use eval for paired skill or prompt comparisons. Keep the task in readWith when loading a workflow skill. Recheck helpers when the situation or phase changes; use additionalSkills to add applicable methods to a workflow. Short Chinese/English queries help locate candidates; scores are lexical matches, not a selection or authorization. Omit query if no candidate fits. Principles supplement matching methods, not every task.";
const ownedPaths={
  "governance/README.md":"docs/README.md",
  "governance/development.md":"docs/development.md",
  "governance/deployment.md":"docs/deployment.md",
  "governance/client.md":"docs/skill-client.md",
  "governance/governance-workflow.md":"docs/governance-workflow.md",
  "governance/skill-usage.md":"docs/skill-usage.md",
  "governance/skills/web-performance-regression/SKILL.md":"docs/skills/web-performance-regression/SKILL.md",
  "governance/project-verification.md":"docs/project-verification.md",
  "governance/formal-verification-feasibility.md":"docs/formal-verification-feasibility.md",
  "governance/poteto-research.md":"docs/poteto-research.md",
  "README.md":"README.md","skill-library.json":"skill-library.json",
  "skill-contracts.json":"skill-contracts.json","verify-project.mjs":"scripts/verify-project.mjs",
};
const ownedResources=Object.fromEntries(Object.entries(ownedPaths).map(([path,file])=>{
  const content=Buffer.from(readFileSync(new URL(`../${file}`,import.meta.url),"utf8").replaceAll("\r\n","\n"));
  return [path,{sha256:digest(content),bytes:content.length,mode:"100644",content}];
}));
const adapterBytes = ownedResources["governance/client.md"].content;
export const clientAdapter = {path:"governance/client.md",uri:"governance://library/governance/client.md",
  mimeType:"text/markdown",sha256:digest(adapterBytes),content:adapterBytes.toString("utf8")};
export const capabilityNames = ["repository_read","history_read","command_execution","git_write","github_write",
  "browser_control","terminal_control","subagents","multiple_models","session_history","host_hooks",
  "cursor_canvas","cursor_sdk","cursor_cloud","cursor_automations","media_generation","issue_tracker","slack",
  "cross_vendor_models","current_session_transcript"];
export const capabilityStatesSchema={type:"array",maxItems:capabilityNames.length,items:{type:"object",additionalProperties:false,
  required:["capability","supported","available","observed","observedAt","source"],properties:{
    capability:{enum:capabilityNames},supported:{type:"boolean"},available:{type:"boolean"},observed:{type:"boolean"},
    observedAt:{type:"string",format:"date-time"},expiresAt:{type:"string",format:"date-time"},
    source:{type:"string",minLength:1,maxLength:500},reason:{type:"string",minLength:1,maxLength:500}}}};

function metadata(content,key) {
  const header=content.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]?.split(/\r?\n/) ?? [];
  const i=header.findIndex(line=>line.startsWith(`${key}:`));
  if(i<0) return "";
  const value=header[i].slice(key.length+1).trim();
  if(/^[>|][-+]?$/.test(value)) {
    const lines=[];
    for(let n=i+1;n<header.length && /^\s/.test(header[n]);n++) lines.push(header[n].trim());
    return lines.join(value[0]===">" ? " " : "\n").trim();
  }
  if(value.startsWith('"')) { try { return JSON.parse(value); } catch { return value.slice(1,-1); } }
  return value.startsWith("'") ? value.slice(1,-1).replaceAll("''","'") : value;
}

function fileBytes(path) {
  if(Object.hasOwn(ownedResources,path)) return ownedResources[path].content;
  const record=Object.hasOwn(manifest.files,path) ? manifest.files[path] : null;
  if(!record) throw new TypeError("Resource not found. Use governance_read_resource on a listed directory.");
  const plugin=path.split("/")[0],source=manifest.sources[plugin];
  const bytes=readFileSync(new URL(`../${source.directory}/${path.slice(plugin.length+1)}`,import.meta.url));
  if(bytes.length!==record.bytes || digest(bytes)!==record.sha256) throw new Error(`Bundled resource failed integrity check: ${path}`);
  return bytes;
}

const uriFor = path => `governance://library/${path.split("/").map(encodeURIComponent).join("/")}`;
function sourceFor(path) {
  if(Object.hasOwn(ownedPaths,path)) return {repository:serviceIdentity.repository,path:ownedPaths[path],license:"MIT"};
  const source=manifest.sources[path.split("/")[0]];
  return {repository:source.repository,revision:source.revision,version:source.version,path,
    gitBlob:manifest.files[path].blob,url:`https://github.com/${source.repository}/blob/${source.revision}/${path}`,
    license:source.license,licenseUri:uriFor(`${path.split("/")[0]}/LICENSE`)};
}
function mimeFor(path) {
  const ext=posix.extname(path).toLowerCase();
  return ({".md":"text/markdown",".json":"application/json",".png":"image/png",".jpg":"image/jpeg",
    ".jpeg":"image/jpeg",".svg":"image/svg+xml",".css":"text/css",".html":"text/html",".js":"text/javascript",
    ".mjs":"text/javascript",".ts":"text/typescript"})[ext] ?? "text/plain";
}

export const skillCatalog = Object.entries({...manifest.files,...ownedResources}).flatMap(([path,record])=>{
  const match=path.match(/^([^/]+)\/skills\/([^/]+)\/SKILL\.md$/);
  const automation=path.match(/^([^/]+)\/automations\/([^/]+)\/skills\/([^/]+)\/SKILL\.md$/);
  if(!match && !automation) return [];
  const content=fileBytes(path).toString("utf8"),plugin=(match??automation)[1],name=metadata(content,"name");
  if(!name || !metadata(content,"description")) throw new Error(`Missing skill metadata: ${path}`);
  const contract=contracts.skills[`${plugin}/${name}`];
  if(!contract) throw new Error(`Skill has no audited invocation contract: ${plugin}/${name}`);
  const kind=automation ? "automation" : name.startsWith("principle-") ? "principle" : "skill";
  const selection=contract.selection;
  if(!selection?.useWhen || !selection.notWhen || !selection.phases?.length || !selection.keywords?.length ||
      selection.phases.some(phase=>!skillPhases.includes(phase)) || !Array.isArray(selection.related) ||
      selection.related.some(item=>!Object.hasOwn(contracts.skills,item.skill) || !item.when))
    throw new Error(`Skill has no valid selection guidance: ${plugin}/${name}`);
  return [{id:`${plugin}/${automation ? `${automation[2]}/` : ""}${name}`,name,plugin,kind,path,
    description:metadata(content,"description"),sha256:record.sha256,uri:uriFor(path),
    invocation:metadata(content,"disable-model-invocation")==="true" ? "explicit" : "task_matched",
    mode:contract.mode,inputs:contract.inputs,selection,
    executionMode:"calling_ai",requirements:contract.requirements,requiredOutputs:Object.keys(contract.outputs),source:sourceFor(path)}];
}).sort((a,b)=>a.id.localeCompare(b.id,"en"));
export const libraryVersion = digest(JSON.stringify({manifest,contracts,adapter:clientAdapter.sha256,catalog:skillCatalog,
  ownedResources:Object.fromEntries(Object.entries(ownedResources).map(([path,file])=>[path,file.sha256]))}));
const plugins=[...Object.keys(manifest.sources),"governance"];
export const librarySummary = {version:libraryVersion,plugins,
  skills:skillCatalog.filter(s=>s.kind!=="automation").length,automations:skillCatalog.filter(s=>s.kind==="automation").length,
  resources:Object.keys(manifest.files).length+Object.keys(ownedResources).length,catalog:{tool:"governance_list_skills",arguments:{}},adapter:clientAdapter.uri};

const searchText = value => value.normalize("NFKC").toLowerCase().trim();
function skillSuggestions(query) {
  const normalized=typeof query==="string"?searchText(query):"";
  if(!/^(?:[\w-]+\/)?[\w-]+$/.test(normalized) || Object.hasOwn(contracts.removed,normalized))return [];
  const name=normalized.split("/").at(-1);
  return skillCatalog.filter(skill=>skill.name===name || skill.name===`principle-${name}`).map(skill=>({
    tool:"governance_get_skill",arguments:{name:skill.id},
    reason:skill.id===query || skill.name===query ? "Exact skill exists outside the selected filters." : "Check the plugin and the full skill name."}));
}
export function skillByName(name) {
  const matches=skillCatalog.filter(s=>s.id===name || s.name===name);
  if(matches.length===1)return matches[0];
  if(matches.length)throw new TypeError(`Ambiguous skill. Choose ${matches.map(s=>s.id).join(" or ")}.`);
  if(Object.hasOwn(contracts.removed,name))throw new TypeError(`Skill removed from the governance library: ${contracts.removed[name]}`);
  const suggestions=skillSuggestions(name);
  const error=new TypeError(suggestions.length ? `Unknown skill. Did you mean ${suggestions.map(s=>s.arguments.name).join(" or ")}?`
    : "Unknown skill. Search governance_list_skills and use its plugin-qualified id.");
  error.diagnostics={code:"unknown_skill",suggestions};
  throw error;
}
export function executionRequirements(required,capabilities,states) {
  if(capabilities!==undefined && (!Array.isArray(capabilities) || capabilities.length>capabilityNames.length || new Set(capabilities).size!==capabilities.length ||
    capabilities.some(c=>!capabilityNames.includes(c)))) throw new TypeError("Use distinct capabilities from the tool schema.");
  if(states!==undefined && (!Array.isArray(states) || states.length>capabilityNames.length || new Set(states.map(item=>item?.capability)).size!==states.length))
    throw new TypeError("Use distinct capabilityStates from the tool schema.");
  for(const state of states??[]) {
    if(!state || Object.keys(state).some(key=>!Object.hasOwn(capabilityStatesSchema.items.properties,key)) || !capabilityNames.includes(state.capability) ||
        [state.supported,state.available,state.observed].some(value=>typeof value!=="boolean") || state.available && !state.supported ||
        !/^\d{4}-\d\d-\d\dT/.test(state.observedAt??"") || !Number.isFinite(Date.parse(state.observedAt)) || Date.parse(state.observedAt)>Date.now()+5000 ||
        state.expiresAt!==undefined && (typeof state.expiresAt!=="string" || !Number.isFinite(Date.parse(state.expiresAt)) || Date.parse(state.expiresAt)<Date.parse(state.observedAt)) ||
        typeof state.source!=="string" || !state.source.trim() || state.source.length>500 ||
        state.reason!==undefined && (typeof state.reason!=="string" || !state.reason.trim() || state.reason.length>500))
      throw new TypeError("Capability state needs support, current availability, observation time and source.");
  }
  if(capabilities===undefined && states===undefined) return {status:"unreported",required};
  const available=new Set(["repository_read","history_read",...(capabilities??[])]);
  const details=required.map(capability=> {
    const state=states?.find(item=>item.capability===capability);
    if(!state) return {capability,supported:available.has(capability),available:available.has(capability),observed:false,source:"caller_reported_capabilities"};
    const stale=Date.now()>Math.min(Date.parse(state.observedAt)+300000,state.expiresAt?Date.parse(state.expiresAt):Infinity);
    return {...state,available:state.available&&!stale,...(stale?{reason:"capability_observation_expired"}:{}),source:state.source,evidenceSource:"caller_reported"};
  });
  const unavailable=details.filter(item=>!item.available).map(item=>item.capability);
  return {status:unavailable.length ? "capability_required" : "reported_available",required,missing:unavailable,details,
    evidence:"caller_reported_capabilities"};
}
export function skillUsage(name,task) {
  const skill=skillByName(name),definition=taskWorkflows[task];
  const contract={...contracts.skills[skill.id],...definition?.usage};
  const book=playbookContracts[definition?.playbook];
  const paths=new Set([...contract.readBefore,...(book?.readBefore??[])]);
  return {...contract,mode:book?.mode??contract.mode,
    requirements:[...new Set([...contract.requirements,...(book?.requirements??[])])],
    outputs:{...(book?.outputs??definition?.primaryOutputs??contract.outputs),...definition?.additionalOutputs},
    readBefore:[...paths].map(path=>{
      const dependency=skillCatalog.find(s=>s.path===path);
      return {path,readWith:dependency ? {tool:"governance_get_skill",arguments:{name:dependency.id}} :
        {tool:"governance_read_resource",arguments:{path}}};
    })};
}
export function readGovernanceSkill(name,capabilities,states,task) {
  const skill=skillByName(name),usage=skillUsage(skill.id,task);
  return {...skill,mode:usage.mode,inputs:usage.inputs,requirements:usage.requirements,requiredOutputs:Object.keys(usage.outputs),
    content:fileBytes(skill.path).toString("utf8"),format:"markdown",libraryVersion,
    usage,execution:executionRequirements(usage.requirements,capabilities,states),adapter:clientAdapter,
    resources:{path:posix.dirname(skill.path),readWith:{tool:"governance_read_resource",arguments:{path:posix.dirname(skill.path)}}}};
}

export function resolveExecution(steps,capabilities,states) {
  const dependencies=new Map(),visited=new Set();
  const visit=(resource,requiredBy)=> {
    const path=resource.path,key=path+"\0"+requiredBy;
    if(visited.has(key))return;
    visited.add(key);
    const record=manifest.files[path]??ownedResources[path];
    if(!record)throw new Error(`Missing contracted dependency: ${path}`);
    let dependency=dependencies.get(path);
    if(!dependency) {
      dependency={path,sha256:record.sha256,bytes:record.bytes,readWith:resource.readWith,requiredBy:[],integrity:"verify_on_read"};
      dependencies.set(path,dependency);
    }
    if(resource.readWith.arguments.task)dependency.readWith=resource.readWith;
    if(!dependency.requiredBy.includes(requiredBy))dependency.requiredBy.push(requiredBy);
    const skill=skillCatalog.find(skill=>skill.path===path);
    if(skill && skill.id!==requiredBy)for(const prerequisite of skillUsage(skill.id).readBefore)visit(prerequisite,requiredBy);
  };
  for(const step of steps) {
    visit({path:skillByName(step.skill).path,readWith:step.readWith},step.skill);
    for(const resource of step.readBefore)visit(resource,step.skill);
  }
  const required=[...new Set(steps.flatMap(step=>step.requirements))],execution=executionRequirements(required,capabilities,states);
  const available=new Set((execution.details??[]).filter(item=>item.available).map(item=>item.capability));
  return {scope:"contract_dependencies_only",basis:"caller_reported_capabilities",libraryVersion,
    requirements:required.map(capability=>({capability,status:execution.status==="unreported"?"unreported":available.has(capability)?"reported_available":"missing",
      ...execution.details?.find(item=>item.capability===capability)})),
    dependencies:[...dependencies.values()],
    mappings:contracts.hostAdapter.mappings.map(mapping=>({...mapping,required:required.includes(mapping.capability),
      status:execution.status==="unreported"?"unreported":available.has(mapping.capability)?"reported_available":"unavailable"})),
    skillLocations:contracts.hostAdapter.skillLocations,unsupported:contracts.hostAdapter.unsupported,
    instructions:"Read each unique dependency once at its recorded hash. This is a resolved reading list, not extra method steps or execution permission. Load complete originals and follow target instructions; do not recursively trigger every skill mentioned in their prose. Missing capabilities and unsupported branches remain explicit; fallback observations cannot be labeled equivalent evidence."};
}

export const listSkillInputSchema = {type:"object",additionalProperties:false,properties:{
  query:{type:"string",maxLength:200,description:"Short Chinese or English keywords, a workflow alias or an exact plugin/name id. Omit to browse."},
  phase:{enum:skillPhases,description:"Optional current work phase; use selection.useWhen/notWhen and related skills to decide what applies."},
  responseMode:{enum:["compact","full"],default:"full",description:"Use compact to compare candidates with selection, inputs and requirements. Full also includes descriptions, source metadata and hashes."},
  plugin:{enum:plugins},kind:{enum:["skill","principle","automation"]},
  offset:{type:"integer",minimum:0},limit:{type:"integer",minimum:1,maximum:50,default:20,description:"Page size from 1 to 50; continue with nextOffset."}}};

// Keep Chinese substring search while separating CI from principle and Lean from cleanup.
function includesTerm(text,term) {
  if(!text.includes(term))return false;
  const left=/^[a-z0-9]/.test(term)?"(?<![a-z0-9])":"",right=/[a-z0-9]$/.test(term)?"(?![a-z0-9])":"";
  return new RegExp(left+RegExp.escape(term)+right).test(text);
}
function skillMatch(skill,query) {
  const compact=value=>searchText(value).replace(/\s+/g,"");
  const keywords=skill.selection.keywords.map(searchText);
  const aliases=Object.entries(taskWorkflows).filter(([,task])=>task.primary===skill.id).flatMap(([name])=>[name,name.replaceAll("_"," ")]);
  const fields=[[skill.id,12],[aliases.join(" "),20],[keywords.join(" "),8],[skill.selection.useWhen,4],
    [skill.description,2],[skill.inputs.join(" "),1],[skill.requirements.join(" "),1]].map(([value,weight])=>[searchText(value),weight]);
  const terms=query.split(/\s+/).filter(Boolean),matched=[];
  let score=0;
  for(const term of terms) {
    const weight=fields.find(([value])=>includesTerm(value,term))?.[1]??0;
    if(weight) {score+=weight;matched.push(term);}
  }
  const phrases=keywords.filter(word=>includesTerm(query,word) || includesTerm(compact(query),compact(word)));
  if(phrases.length) score+=phrases.some(word=>compact(word)===compact(query)) ? 24 : 16;
  if(query===searchText(skill.id) || query===searchText(skill.name)) score+=1000;
  return {score,terms:[...new Set([...matched,...phrases])]};
}
export function listSkills(input={}) {
  if(!input || typeof input!=="object" || Array.isArray(input) || Object.keys(input).some(k=>!Object.hasOwn(listSkillInputSchema.properties,k))) throw new TypeError("Use query, phase, plugin, kind, responseMode, offset and limit.");
  const {query="",phase,plugin,kind,responseMode="full",offset=0,limit=20}=input;
  if(!listSkillInputSchema.properties.responseMode.enum.includes(responseMode))throw new TypeError("Use compact or full responseMode.");
  if(typeof query!=="string" || query.length>200 || (plugin!==undefined && !plugins.includes(plugin)) ||
    (phase!==undefined && !skillPhases.includes(phase)) ||
    (kind!==undefined && !["skill","principle","automation"].includes(kind)) || !Number.isSafeInteger(offset) || offset<0 ||
    !Number.isSafeInteger(limit) || limit<1 || limit>50) throw new TypeError("Invalid skill filter or page; use a limit between 1 and 50.");
  const normalized=searchText(query);
  const qualified=/^[\w-]+\/[\w-]+$/.test(normalized) && plugins.includes(normalized.split("/")[0]);
  const filtered=skillCatalog.filter(s=>(!qualified||s.id===normalized)&&(!plugin||s.plugin===plugin)&&(!kind||s.kind===kind)&&(!phase||s.selection.phases.includes(phase)))
    .map(skill=>normalized ? {...skill,match:skillMatch(skill,normalized)} : skill)
    .filter(skill=>!normalized || skill.match.score>0);
  if(normalized) filtered.sort((a,b)=>b.match.score-a.match.score || a.id.localeCompare(b.id,"en"));
  const page=filtered.slice(offset,offset+limit);
  const skills=responseMode==="compact" ? page.map(({id,kind,mode,invocation,inputs,requirements,selection,match})=>
    ({id,kind,mode,invocation,inputs,requirements,selection,...(match?{match}:{})})) : page;
  const result={library:librarySummary,skills,total:filtered.length,offset,limit,
    hasMore:offset+limit<filtered.length,nextOffset:offset+limit<filtered.length ? offset+limit : null,
    guidance:skillDiscoveryInstructions};
  if(!filtered.length) {
    const browseKind=skillCatalog.some(s=>s.kind===kind && (!phase || s.selection.phases.includes(phase)))?kind:"skill";
    result.suggestions=[...skillSuggestions(normalized),{tool:"governance_list_skills",
      arguments:{kind:browseKind,...(phase?{phase}:{}),responseMode},reason:"Browse available methods without query or plugin filters."}];
  }
  return result;
}

export const resourceInputSchema={type:"object",additionalProperties:false,required:["path"],properties:{
  path:{type:"string",maxLength:1000,description:"Listed library path, or a relative reference when relativeTo names its containing file."},
  relativeTo:{type:"string",maxLength:1000,description:"The returned path of the file containing the relative reference."},
  offset:{type:"integer",minimum:0,description:"Character offset for text, item offset for directories."},
  limit:{type:"integer",minimum:1,maximum:30000,description:"Characters for text (default 20000), items for a directory (default 30, maximum 50)."}}};
function resourcePath(path,relativeTo) {
  if(typeof path!=="string" || path.length>1000 || !path || path.includes("\\") || path.includes("\0") || path.startsWith("/") || /^[a-z]+:/i.test(path)) throw new TypeError("Use a listed library path, not a URL or filesystem path.");
  if(relativeTo!==undefined && !Object.hasOwn(manifest.files,relativeTo) && !Object.hasOwn(ownedResources,relativeTo)) throw new TypeError("relativeTo must name a bundled file.");
  const reference=path.split("#")[0];
  let resolved=posix.normalize(relativeTo ? reference?posix.join(posix.dirname(relativeTo),reference):relativeTo : reference);
  if(resolved.startsWith("../") || resolved==="..") throw new TypeError("Resource is outside the bundled library.");
  if(resolved==="governance/skill-client.md") resolved=clientAdapter.path;
  resolved=Object.entries(ownedPaths).find(([,file])=>file===resolved)?.[0]??resolved;
  if(resolved.startsWith("plugins/") && Object.hasOwn(manifest.files,resolved.slice("plugins/".length))) resolved=resolved.slice("plugins/".length);
  return resolved.replace(/\/$/,"");
}
export function readResource(input) {
  if(!input || typeof input!=="object" || Array.isArray(input) || Object.keys(input).some(k=>!Object.hasOwn(resourceInputSchema.properties,k))) throw new TypeError("Use path, relativeTo, offset and limit.");
  const path=resourcePath(input.path,input.relativeTo),offset=input.offset??0;
  if(!Number.isSafeInteger(offset)||offset<0) throw new TypeError("offset must be a nonnegative integer.");
  const record=Object.hasOwn(ownedResources,path) ? ownedResources[path] :
    Object.hasOwn(manifest.files,path) ? manifest.files[path] : null;
  if(!record) {
    const paths=[...Object.keys(manifest.files),...Object.keys(ownedResources)].filter(p=>p.startsWith(path+"/"));
    if(!paths.length) throw new TypeError("Resource not found. Read a listed plugin or skill directory first.");
    const limit=input.limit??30;
    if(!Number.isSafeInteger(limit)||limit<1||limit>50) throw new TypeError("Directory limit must be between 1 and 50.");
    const entries=[...new Set(paths.map(p=>path+"/"+p.slice(path.length+1).split("/")[0]))].sort().map(p=>{
      const file=Object.hasOwn(ownedResources,p)?ownedResources[p]:Object.hasOwn(manifest.files,p)?manifest.files[p]:null;
      return {path:p,type:file?"file":"directory",uri:uriFor(p),...(file?{sha256:file.sha256,bytes:file.bytes,mimeType:mimeFor(p)}:{})};
    });
    return {path,type:"directory",libraryVersion,entries:entries.slice(offset,offset+limit),total:entries.length,offset,limit,
      hasMore:offset+limit<entries.length,nextOffset:offset+limit<entries.length ? offset+limit : null};
  }
  const bytes=fileBytes(path),mimeType=mimeFor(path);
  const result={path,type:"file",uri:uriFor(path),mimeType,sha256:record.sha256,bytes:record.bytes,mode:record.mode,libraryVersion,
    ...(Object.hasOwn(ownedResources,path) ? {source:"governance-mcp"} : {source:sourceFor(path)})};
  if(mimeType.startsWith("image/") && mimeType!=="image/svg+xml") {
    if(offset!==0 || input.limit!==undefined) throw new TypeError("Binary resources are returned whole; omit offset and limit.");
    return {...result,encoding:"base64",content:bytes.toString("base64"),complete:true};
  }
  const text=bytes.toString("utf8"),limit=input.limit??20000;
  if(!Number.isSafeInteger(limit)||limit<1||limit>30000 || offset>text.length) throw new TypeError("Use a valid character offset and limit between 1 and 30000.");
  return {...result,encoding:"utf8",content:text.slice(offset,offset+limit),total:text.length,offset,limit,
    complete:offset===0&&text.length<=limit,hasMore:offset+limit<text.length,nextOffset:offset+limit<text.length ? offset+limit : null};
}

export function listResources(cursor) {
  let offset=0;
  if(cursor!==undefined) {
    let parsed;
    try { parsed=JSON.parse(Buffer.from(cursor,"base64url").toString("utf8")); } catch { throw new TypeError("Invalid resource cursor; restart resources/list."); }
    if(!parsed || parsed.version!==libraryVersion || !Number.isSafeInteger(parsed.offset) || parsed.offset<0) throw new TypeError("Stale or invalid resource cursor; restart resources/list.");
    offset=parsed.offset;
  }
  const references=Object.keys(ownedResources).filter(path=>!skillCatalog.some(skill=>skill.path===path));
  const resources=[...references.map(path=>({uri:uriFor(path),name:path===clientAdapter.path?"governance/client":path,
      description:path===clientAdapter.path?"Read before following upstream skills in this MCP client.":`Service-owned reference: ${path}`,mimeType:mimeFor(path)})),
    ...skillCatalog.map(s=>({uri:s.uri,name:s.id,description:s.selection.useWhen,mimeType:"text/markdown"}))];
  return {resources:resources.slice(offset,offset+30),...(offset+30<resources.length ?
    {nextCursor:Buffer.from(JSON.stringify({version:libraryVersion,offset:offset+30})).toString("base64url")} : {})};
}
export function readMcpResource(uri) {
  const legacy=typeof uri==="string" && uri.match(/^governance:\/\/skills\/([^/]+)$/);
  let path=legacy ? skillByName(legacy[1]).path : null;
  if(!path && typeof uri==="string" && uri.startsWith("governance://library/")) {
    try { path=decodeURIComponent(uri.slice("governance://library/".length)); }
    catch { throw new TypeError("Malformed resource URI; use a URI returned by the library tools."); }
  }
  if(!path) throw new TypeError("Use a URI returned by resources/list or governance_read_resource.");
  const resource=readResource({path});
  if(resource.type!=="file") throw new TypeError("Use governance_read_resource to list directories.");
  return {contents:[{uri,mimeType:resource.mimeType,...(resource.encoding==="base64" ? {blob:resource.content} :
    {text:fileBytes(resource.path).toString("utf8")})}]};
}
