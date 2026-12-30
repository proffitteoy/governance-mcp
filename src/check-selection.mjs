import { checkGroups, libraryVersion } from "./skills.mjs";
import { checkpointHash } from "../scripts/verify-project.mjs";

const checks=checkGroups.flatMap(group=>group.checks);
const ids=checks.map(check=>check.id);
const byRule=rule=>checks.filter(check=>check.rule===rule).map(check=>check.id);
const groups=checkGroups.map(group=>group.id);
const modes=["required","recommended","custom","all","cancel"];
const hash={type:"string",pattern:"^[a-f0-9]{64}$"};
const list=values=>({type:"array",uniqueItems:true,maxItems:values.length,items:{type:"string",enum:values}});
export const impactSchema={...list(byRule("impact")),
  description:"Assess the affected code before asking. Include every applicable impact check from the catalog. These become mandatory."};
export const choiceSchema={type:"object",additionalProperties:false,required:["mode"],properties:{
  mode:{type:"string",enum:modes},items:list([...groups,...ids]),scope:hash,
  policy:{type:"string",minLength:1,maxLength:300,description:"Reference to an explicit standing user choice for unattended work. Never invent one."}},
  description:"Ask the human first. Send their answer with the displayed scope. Only custom uses items (A-H groups and/or item ids). Omitting checkSelection defaults to mandatory checks with no extras."};
export const savedSelectionSchema={type:"object",additionalProperties:false,required:["status","mode","basis","scope","ids","impactChecks"],properties:{
  status:{enum:["defaulted","confirmed","cancelled"]},preview:{type:"boolean"},basis:hash,scope:hash,ids:list(ids),extras:list(ids),impactChecks:impactSchema,
  mode:choiceSchema.properties.mode,policy:choiceSchema.properties.policy}};
export const checkResultsSchema={type:"array",maxItems:ids.length,items:{type:"object",additionalProperties:false,required:["id","status"],properties:{
  id:{type:"string",enum:ids},status:{enum:["passed","failed","blocked","not_run"]},summary:{type:"string",minLength:1,maxLength:500},
  evidence:{type:"array",maxItems:4,items:{type:"string",minLength:1,maxLength:500}},
  evidenceRefs:{type:"array",maxItems:4,items:{type:"string",minLength:1,maxLength:100}}}}};

const taskChecks={
  repository_cleanup:["A4","B2","F1","F6"],architecture_refactor:["B3","B5","B6"],performance:["D8"],
  formal_verify:["G1","G5"],formal_maintain:["G1","G5"],no_prose_audit:["H7"],no_prose:["H7"],no_prose_eval:["H7","H8"],eval:["H7"],correct:["H6"],
};
const suggestions={
  govern:["B5","E6"],explain:["B3","B7"],investigate:["B5","B7"],rationale:["B7","H6"],review:["B5","B6","E4","E13"],
  fix:["E3","E4","H6"],feature:["B3","E3","E5"],refactor:["A4","B2","E4"],architecture_refactor:["B2","B7","E5"],
  repository_cleanup:["B5","F5","F9"],performance:["D1","D2","D6","D7"],verify:["E4","E5","E12"],maintain:["E4","E12","H6"],
};
const evidenceIds={database:"E7",http:"E8",browser:"E9",ci:"E13",remote_lean:"G4"};
const label=id=>checks.find(check=>check.id===id).title;
const ordered=values=>ids.filter(id=>values.includes(id));
const expand=items=>checks.filter(({id})=>items.includes(id)||items.includes(id[0])).map(({id})=>id);
const scopeOf=(basis,target,context,project,ids,extras)=>checkpointHash({basis,target,context,project:project?.identity,ids,
  extras:extras?.length?extras:undefined});
export const selectionGuide="Inspect the target and its rules, assess impactChecks and preview affected features. Ask once: use a native start form or, for next.action=ask_user, show mandatory checks and reasons, relevant recommendations and all eight groups. Offer individual ids or resolve next.pickerPath against the MCP origin. Send an explicit answer as checkSelection with the displayed scope. Without an answer follow next.ifNoAnswer and leave all extras unchecked. Never invent a choice or policy. Report evidence per id in report.checkResults. Checking does not authorize edits or external actions.";

export function selectChecks({input,task,target,context,plan,requiredChecks,previous,answer,invalid}) {
  const prior=previous?.selection;
  if(prior && prior.scope!==scopeOf(prior.basis,previous.target,previous.context,previous.project,prior.ids,prior.extras))
    invalid("checkpoint.selection","The saved scope or mandatory selection was modified. Restore the original checkpoint.");
  if(prior && (previous.target.repository.toLowerCase()!==target.repository.toLowerCase() || previous.target.pullRequest!==target.pullRequest))
    invalid("checkpoint.target","Use the checkpoint for this repository and pull request.");
  const impactChecks=ordered([...(prior?.impactChecks??[]),...(input.impactChecks??[])]);
  const project=plan.verification?.required?plan.verification.checks:[];
  const reasons={};
  function requireChecks(values,reason) {
    for(const id of values)if(id)(reasons[id]??=[]).push(reason);
  }
  requireChecks(byRule("base"),"base");
  requireChecks(impactChecks,"impact");
  requireChecks(taskChecks[task]??[],task);
  for(const check of requiredChecks)requireChecks([evidenceIds[check]],check);
  for(const check of project)requireChecks([evidenceIds[check.category]??(check.kind==="browser"?"E9":null)],"project:"+check.id);
  if(plan.verification?.required && Object.keys(plan.verification.composition).length)requireChecks(["B5"],"companion");
  const mandatory=ordered(Object.keys(reasons));
  const basisFor=version=>checkpointHash({libraryVersion:version,task,repository:target.repository,ref:target.ref===target.revision?undefined:target.ref,pullRequest:target.pullRequest,
    steps:plan.steps.map(s=>s.skill),requiredChecks,impactChecks,mandatory,
    features:plan.verification?.features.map(f=>f.id),manifest:plan.verification?.manifestSha256});
  const basis=basisFor(libraryVersion);
  // Older checkpoints combined both sources. Exclude the old task's fixed checks
  // when recovering a choice. New checkpoints remember it across task changes.
  const extras=prior?.extras??(prior && !prior.preview
    ? prior.ids.filter(id=>!mandatory.includes(id) && !taskChecks[previous.task]?.includes(id)) : []);
  const carried=extras.filter(id=>!mandatory.includes(id));
  const locked=ordered([...mandatory,...carried]);
  const scope=scopeOf(basis,target,context,plan.verification,locked,extras);
  const recommended=ordered([...(suggestions[task]??["H6","H8"]),
    ...(impactChecks.includes("C8")?["E7"]:[]),...(impactChecks.includes("C1")?["E8"]:[]),
    ...(impactChecks.includes("C7")?["D2","D7"]:[])]).filter(id=>!locked.includes(id));
  const menu={scope,mandatory,reasons,retained:carried,recommended,
    requiredChecks,projectChecks:project.map(check=>check.id),groups:checkGroups};
  // A library update expires evidence and outstanding forms. Compare the actual
  // obligations at the saved version before asking the user to choose again.
  const changed=!prior || (prior.basis!==basis && prior.basis!==basisFor(previous.libraryVersion));
  let selection={basis,scope,impactChecks,status:"defaulted",mode:"required",ids:locked,extras};
  if(!changed) {
    if(!mandatory.every(id=>prior.ids.includes(id)) || (prior.status==="cancelled")!==(prior.mode==="cancel") ||
      prior.status==="defaulted" && prior.mode!=="required" || prior.preview && prior.status!=="defaulted")
      invalid("checkpoint.selection","Invalid mandatory selection.");
    selection={...prior,basis,scope,ids:locked,extras};
    delete selection.preview;
  }
  // inspect can precede a native form. A chat continuation already has its question.
  const nativePrompt=!input.report && (changed || prior?.preview && input.action==="start");
  const choice=prior?.status==="cancelled"?{mode:"cancel",scope,policy:prior.policy}:
    input.checkSelection??(nativePrompt?answer?.(menu,target):undefined);
  if(choice && choice.mode!=="defaulted") {
    if(choice.scope!==undefined && choice.scope!==scope)invalid("checkSelection.scope","The preview changed. Inspect and ask again.");
    if(!choice.scope&&!choice.policy)invalid("checkSelection.scope","Use the displayed scope or an explicit standing user policy.");
    if(choice.mode==="custom"?!choice.items?.length:choice.items!==undefined)
      invalid("checkSelection.items","Only custom accepts items and requires a nonempty selection.");
    const extra=choice.mode==="custom"?expand(choice.items):choice.mode==="recommended"?recommended:choice.mode==="all"?ids:[];
    const status=choice.mode==="cancel"?"cancelled":"confirmed";
    const additions=ordered([...extras,...extra.filter(id=>!mandatory.includes(id))]);
    selection={...selection,status,mode:choice.mode,ids:ordered([...mandatory,...additions]),extras:additions};
    selection.scope=scopeOf(basis,target,context,plan.verification,selection.ids,additions);
    menu.scope=selection.scope;
    if(choice.policy)selection.policy=choice.policy;
    else delete selection.policy;
  }
  if(["inspect","status"].includes(input.action??"inspect") && !input.report && selection.status==="defaulted" && (!prior || prior.preview))
    selection.preview=true;
  // G4 allows a local check. Only an explicit remote_lean requirement requests remote evidence.
  const evidenceChecks=new Set(requiredChecks);
  for(const [category,id] of Object.entries(evidenceIds)) {
    if(category!=="remote_lean" && selection.ids.includes(id) && !reasons[id]?.some(reason=>reason.startsWith("project:")))
      evidenceChecks.add(category);
  }
  return {selection,menu,prompt:changed && !choice,evidenceChecks:[...evidenceChecks].sort()};
}

export function checkProgress(selection,results=[],evidence=[],invalid) {
  const statuses=new Map();
  for(const item of results) {
    if(!selection.ids.includes(item.id)||statuses.has(item.id))invalid("checkResults","Unknown, unselected or duplicate check "+item.id);
    const refs=item.evidenceRefs??[];
    if(refs.some(id=>!evidence.some(entry=>entry.id===id)) || new Set(refs).size!==refs.length)
      invalid("checkResults","Use distinct known evidence references.");
    if(!item.summary&&!refs.length || ["passed","failed"].includes(item.status)&&!item.evidence?.length&&!refs.length)
      invalid("checkResults","Provide a summary or shared evidence, and evidence for every passed or failed check.");
    statuses.set(item.id,item.status);
  }
  const pending=selection.ids.filter(id=>statuses.get(id)!=="passed").map(id=>({id,status:statuses.get(id)??"not_run"}));
  const status=selection.status==="cancelled"?"cancelled":pending.some(x=>x.status==="failed")?"failed":
    pending.some(x=>x.status==="blocked")?"blocked":pending.length?"incomplete":"complete";
  return {status,total:selection.ids.length,passed:selection.ids.length-pending.length,pending};
}

export function askUser(menu,ifNoAnswer) {
  const fragment=new URLSearchParams({scope:menu.scope,locked:[...menu.mandatory,...menu.retained].join(","),suggested:menu.recommended.join(",")});
  return {action:"ask_user",scope:menu.scope,defaultItems:[],ifNoAnswer,question:"还要增加哪些检查？未回答时仅执行必做项，已确认的检查继续保留。",
    pickerPath:"/checks.html#"+fragment,
    choices:{required:"仅必做",recommended:"采纳推荐",custom:"按组或按项多选",all:"全部检查",cancel:"取消本轮"},
    instructions:selectionGuide};
}

// Stateless MCP multi-round trip. The request key binds answers to the current preview.
// No client-provided state is used to grant permissions or to compute mandatory items.
export function checkForm(target,menu) {
  const fixed=[...menu.mandatory,...menu.retained];
  const describe=values=>values.map(id=>id+" "+label(id)).join("、")||"无";
  const message=[target.repository+(target.pullRequest?" #"+target.pullRequest:"")+" @ "+target.revision.slice(0,10),
    "必做　"+describe(fixed),"项目与证据要求　"+[...menu.projectChecks,...menu.requiredChecks].join("、"),
    "推荐　"+describe(menu.recommended),"选择自定义时，可勾选整组或单项。未回答时不加选。检查不授权修改、发布或付费操作。"].join("\n");
  const properties={mode:{type:"string",title:"选择检查范围",default:"required",oneOf:[
    {const:"required",title:"仅必做"},{const:"recommended",title:"采纳推荐"},{const:"custom",title:"自定义"},
    {const:"all",title:"全部检查"},{const:"cancel",title:"取消本轮治理"}]}};
  for(const group of checkGroups) {
    const available=group.checks.filter(c=>!fixed.includes(c.id));
    if(available.length)properties[group.id]={type:"array",title:group.id+" "+group.title,items:{anyOf:[
      {const:group.id,title:"全选本组"},...available.map(c=>({const:c.id,title:c.id+" "+c.title}))]}};
  }
  return {method:"elicitation/create",params:{mode:"form",message,requestedSchema:{type:"object",properties,required:["mode"]}}};
}

export function formChoice(response,menu,invalid) {
  // Dismissing an elicitation is not an explicit instruction to stop the workflow.
  if(["cancel","decline"].includes(response?.action))return {mode:"defaulted"};
  const content=response?.content;
  if(response?.action!=="accept" || !content || !modes.includes(content.mode))
    invalid("inputResponses","Expected an explicit check selection.");
  const items=[];
  for(const [group,values] of Object.entries(content)) {
    if(group==="mode")continue;
    if(!groups.includes(group)||!Array.isArray(values)||values.some(id=>typeof id!=="string"||id[0]!==group||
        id!==group&&(!ids.includes(id)||menu.mandatory.includes(id)||menu.retained.includes(id))))
      invalid("inputResponses","Invalid check group or item.");
    items.push(...values);
  }
  if(new Set(items).size!==items.length || (content.mode==="custom")!==(items.length>0))
    invalid("inputResponses","Choose distinct checks only in custom mode.");
  return {scope:menu.scope,mode:content.mode,...(items.length?{items}:{})};
}
