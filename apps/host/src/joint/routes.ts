import {randomUUID} from 'node:crypto';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {Express} from 'express';
import type {JointPreview,JointRun,JointRow,JointSummary,JointPlanning,RunPlan} from '@website-verification/contracts/joint';
import {ArtifactStore,validId} from '../artifacts/store.js';
import {digest} from '../projects/inspect.js';
import {sourceHash} from '../discovery/index.js';
import type {SourceProject} from '../discovery/store.js';
import {compileJoint,parsePlan} from './program.js';
import {requireScope,sameSource,targetFor} from './target.js';
import {executeJoint,invalidate,reason} from './engine.js';
import {GiteaDriver} from './gitea-driver.js';
import {NodeDriver} from './node-driver.js';
import {languageSource,parseBusinessText} from './language/chinese.js';
import {bindBusinessIR} from './language/bind.js';
import {verifyProposal} from './language/proposal.js';
import {createPlanner,type PlannerSettings} from './language/planner.js';
import {compileLanguage} from './language/compile.js';
import type {Deployment} from './language/catalog.js';
import {mountLabLibrary} from './language/lab-library.js';
import {mountRetestBridge} from './bridge.js';
import {inventoryProject,inventoryTarget,type InventoryTarget} from './inventory/target.js';
import {inventoryIntent,inventoryPlan} from './inventory/intent.js';
import {inventoryProgram} from './inventory/program.js';
import {InventoryDriver} from './inventory/driver.js';
import type {ProjectRuleRef} from '@website-verification/contracts/discovery';
import {LanguageDriver} from './language/driver.js';
import type {DriverOptions} from './driver.js';

type Approval={source:SourceProject;summary:JointSummary;expires:number;parentRunId?:string};
type Stored={run:JointRun;approvalHash:string};
type Live={entry:Stored;controller:AbortController;task:Promise<void>};
type ReadProject=(id:string)=>Promise<SourceProject>;
function input(body:unknown,keys:string[]){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!keys.includes(key)))throw new Error('JOINT_PLAN');
}
function summary(run:JointRun):JointRow{
  const {id,projectId,parentRunId,startedAt,status,planHash,sourceHash,plan}=run;
  return {id,projectId,parentRunId,startedAt,status,planHash,sourceHash,plan,outcomes:run.checks.map(({id,status})=>({id,status}))};
}
const scope=['expectedRevision','snapshotId','scopeHash'];
const notMissing=(e:unknown)=>(e as NodeJS.ErrnoException).code!=='ENOENT';
const activeKey=(entry:Stored,projectId:string,id:string)=>entry.run.id===id&&entry.run.projectId===projectId;

/** Local generation and replays never need the model service. For a replay
 * recheck the stored scenario against its source and the current deployment. */
function resolveLanguage(text:unknown,frozen?:JointPlanning){
  const source=languageSource(text);
  const proposal=frozen?.origin==='model'?verifyProposal(source,frozen.ir,frozen.assistedLines):undefined;
  if(frozen?.origin==='model'&&digest(proposal!.assistedLines)!==digest(frozen.assistedLines))throw new Error('JOINT_VERSION');
  const ir=proposal?.ir??parseBusinessText(source);
  const irHash=digest(ir);
  if(frozen&&(irHash!==frozen.irHash||digest(frozen.ir)!==irHash))throw new Error('JOINT_VERSION');
  const planning:JointPlanning=frozen??{origin:'local',ir,irHash};
  return {source,planning};
}

/** Only mount in the authenticated loopback workbench. Sending a proposal
 * request and executing a plan consume different one-use confirmations. */
export function mountJointRoutes(app:Express,directory:string,readProject:ReadProject,hasKey:(s:string)=>boolean,settings:PlannerSettings,
  pick:(signal:AbortSignal)=>Promise<string|null>,readRule:(ref:ProjectRuleRef)=>Promise<string[]>){
  const planner=createPlanner(directory,settings);
  const base='/api/projects/:id/joint-runs';
  const approvals=new Map<string,Approval>();
  let live:Live|undefined,starting=false,closing=false,generation=0;
  const labs=mountLabLibrary(app,directory,{read:readProject,pick,busy:()=>!!live||starting||closing||planner.busy(),reset(id){
    generation++;
    for(const [token,v] of approvals)if(v.source.id===id)approvals.delete(token);
    planner.revoke(id);
  }});
  const deployment=labs.resolve;
  async function ruleText(id:string,ref:ProjectRuleRef,expected?:string){
    if(!ref||Object.keys(ref).sort().join(',')!=='contentHash,id,projectId,version'||ref.projectId!==id||
       !Number.isSafeInteger(ref.version)||ref.version<1||typeof ref.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(ref.contentHash))
      throw new Error('JOINT_RULE_CHANGED');
    validId(ref.id);
    const text=await readRule(ref).then(lines=>lines.join('\n')).catch(()=>undefined);
    if(!text?.trim()||expected!==undefined&&text!==expected)throw new Error('JOINT_RULE_CHANGED');
    return text;
  }
  function store(id:string){
    validId(id);return new ArtifactStore(join(directory,'joint-runs',id));
  }
  async function get(projectId:string,id:string):Promise<Stored>{
    validId(id);
    const files=store(projectId);
    let entry:Stored;
    try{entry=await files.read<Stored>(id+'.json');}
    catch(e){
      if(notMissing(e))throw e;
      entry=await files.read<Stored>(id+'.pending.json');
      if(live&&activeKey(live.entry,projectId,id))entry.run.running=true;
      else{
        // The final artifact can be sealed between the two reads.
        try{entry=await files.read<Stored>(id+'.json');}
        catch(err){
          if(notMissing(err))throw err;
          invalidate(entry.run,'JOINT_INTERRUPTED');entry.run.status='interrupted';entry.run.stopped=false;
        }
      }
    }
    if(!entry.run||!activeKey(entry,projectId,id)||entry.run.version!==1)throw new Error('CORRUPT_RUN_RECORD');
    return entry;
  }
  async function issue(source:SourceProject,epoch:number,plan:RunPlan,lab?:Deployment|InventoryTarget,planning?:JointPlanning,parent?:JointRun,ruleRef?:ProjectRuleRef){
    const projectId=source.id;
    if(hasKey(JSON.stringify({plan,planning})))throw new Error('JOINT_SENSITIVE');
    const {planHash,actors,stages}=plan.site==='language'?compileLanguage(plan):plan.site==='inventory'?inventoryProgram(plan):compileJoint(plan);
    if(parent&&(parent.planHash!==planHash||'text' in plan&&digest(plan)!==digest(parent.plan)))throw new Error('JOINT_VERSION');
    const target='text' in plan?lab!:await targetFor(source,plan);
    if(!sameSource(source,await readProject(projectId)))throw new Error('JOINT_SCOPE');
    if(epoch!==generation||closing||labs.busy())throw new Error('JOINT_APPROVAL');
    const summary:JointSummary={version:1,plan,planHash,actors,stages,files:target.files,sourceHash:target.sourceHash,
      snapshotId:source.snapshot.id,scope:'observation_validation',...(planning?{planning}:{}),
      ...(lab&&'version' in lab&&lab.version?{labVersion:lab.version}:{}),...(ruleRef?{ruleRef}:{})};
    const approval=randomUUID(),expires=Date.now()+600000;
    for(const [key,v] of approvals)if(v.expires<=Date.now()||v.source.id===projectId)approvals.delete(key);
    if(approvals.size>=32)approvals.delete(approvals.keys().next().value!);
    approvals.set(approval,{source,summary,expires,parentRunId:parent?.id});
    const result:JointPreview={...summary,approval,expiresAt:new Date(expires).toISOString(),parentRunId:parent?.id,
      sourceChanged:!!parent&&parent.sourceHash!==target.sourceHash};
    planner.revoke(projectId);
    return result;
  }

  const preview='/api/projects/:id/joint-preview';
  app.post(preview,async(req,res)=>{
    const projectId=req.params.id,body=req.body,epoch=generation;
    validId(projectId);
    input(body,[...scope,'plan','expectation','parentRunId','ruleRef']);
    if(closing||[body.plan,body.expectation,body.parentRunId,body.ruleRef].filter(x=>x!==undefined).length!==1)throw new Error('JOINT_PLAN');
    const source=await readProject(projectId);requireScope(source,body);
    const parent=body.parentRunId===undefined?undefined:(await get(projectId,body.parentRunId)).run;
    if(parent?.running)throw new Error('JOINT_BUSY');
    const natural=parent?'text' in parent.plan:body.expectation!==undefined||body.ruleRef!==undefined;
    const ruleRef=parent?.ruleRef??body.ruleRef;
    const original=parent&&'text' in parent.plan?parent.plan.text:body.expectation;
    const text=ruleRef!==undefined?await ruleText(projectId,ruleRef,original):original;
    if(natural&&typeof text!=='string')throw new Error('JOINT_LANGUAGE');
    if(natural&&hasKey(text))throw new Error('JOINT_SENSITIVE');
    if(natural&&(parent?parent.plan.site==='inventory':inventoryProject(source))){
      const intent=inventoryIntent(text),target=await inventoryTarget(source);
      const planning:JointPlanning={origin:'local',ir:intent.ir,irHash:digest(intent.ir)};
      if(parent&&digest(planning)!==digest(parent.planning))throw new Error('JOINT_VERSION');
      res.json(await issue(source,epoch,inventoryPlan(intent,target.adapter),target,planning,parent,ruleRef));
    }else if(natural){
      // Report unsupported clauses without scanning an entire application.
      // No approval is issued until fresh enrollment and binding both succeed.
      const intent=resolveLanguage(text,parent?.planning);
      const lab=await deployment(source);
      const plan=bindBusinessIR(intent.planning.ir,intent.source,lab.catalog);
      res.json(await issue(source,epoch,plan,lab,intent.planning,parent,ruleRef));
    }else{
      res.json(await issue(source,epoch,parsePlan(parent?parent.plan:body.plan),undefined,undefined,parent));
    }
  });

  async function planningInput(id:string,body:Record<string,unknown>,epoch:number){
    validId(id);
    if(closing||typeof body.expectation!=='string')throw new Error('JOINT_PLAN');
    const project=await readProject(id);requireScope(project,body);
    if(hasKey(body.expectation))throw new Error('JOINT_SENSITIVE');
    const source=languageSource(body.expectation),lab=await deployment(project);
    const check=async()=>{
      if(!sameSource(project,await readProject(id)))throw new Error('JOINT_SCOPE');
      if(epoch!==generation||closing||labs.busy())throw new Error('JOINT_DISCLOSURE');
    };
    await check();
    return {data:{project,source,sourceHash:lab.sourceHash},lab,check};
  }
  app.post('/api/projects/:id/joint-model/disclosure',async(req,res)=>{
    input(req.body,[...scope,'expectation']);
    const {data,check}=await planningInput(req.params.id,req.body,generation);
    const disclosure=await planner.disclose(data);
    await check();
    res.json(disclosure);
  });
  app.post('/api/projects/:id/joint-model/preview',async(req,res)=>{
    input(req.body,[...scope,'expectation','confirmed','requestHash','disclosureId']);
    const epoch=generation,aborted=new AbortController();
    res.once('close',()=>{if(!res.writableEnded)aborted.abort();});
    const {data,lab,check}=await planningInput(req.params.id,req.body,epoch);
    const current=async()=>{
      await check();
      if((await deployment(data.project)).sourceHash!==lab.sourceHash)throw new Error('JOINT_SCOPE');
      await check();
    };
    const planning=await planner.generate(data,req.body,aborted.signal,current);
    await current();
    const plan=bindBusinessIR(planning.ir,data.source,lab.catalog);
    res.json(await issue(data.project,epoch,plan,lab,planning));
  });

  async function verifyTarget(source:SourceProject,run:JointSummary){
    if(!sameSource(source,await readProject(source.id)))throw new Error('JOINT_SCOPE');
    if(run.ruleRef&&'text' in run.plan)await ruleText(source.id,run.ruleRef,run.plan.text);
    const target=run.plan.site==='language'?await deployment(source):run.plan.site==='inventory'?await inventoryTarget(source):await targetFor(source,run.plan);
    if('catalog' in target&&(target.version?.id!==run.labVersion?.id||target.version?.revision!==run.labVersion?.revision))throw new Error('JOINT_SCOPE');
    if(target.sourceHash!==run.sourceHash||!sameSource(source,await readProject(source.id)))throw new Error('JOINT_SCOPE');
    return target;
  }

  async function processRun(job:Live,approval:Approval){
    const {entry,controller}=job,{run}=entry,{source}=approval;
    const files=store(run.projectId),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(360000)]);
    const checkpoint=async()=>files.write(run.id+'.pending.json',entry);
    const current=()=>verifyTarget(source,run);
    try{
      const target=await current();
      if(hasKey(JSON.stringify({plan:run.plan,planning:run.planning})))throw new Error('JOINT_SENSITIVE');
      const saveImage:DriverOptions['saveImage']=async(name,bytes)=>{
        const location=join(files.directory,run.id);
        await mkdir(location,{recursive:true});
        await writeFile(join(location,name+'.png'),bytes,{flag:'wx'});
        return {name,sha256:sourceHash(bytes)};
      };
      const opts={id:run.id,projectId:run.projectId,signal,saveImage};
      if(run.plan.site==='language'&&'catalog' in target){
        const intent=resolveLanguage(run.plan.text,run.planning);
        const plan=bindBusinessIR(intent.planning.ir,intent.source,target.catalog);
        if(digest(plan)!==digest(run.plan))throw new Error('JOINT_VERSION');
        const program=compileLanguage(plan);
        if(program.planHash!==run.planHash)throw new Error('JOINT_VERSION');
        const driver=new LanguageDriver({...opts,plan,program},target,join(directory,'language-instances'));
        await executeJoint(run,program,driver,signal,hasKey,checkpoint);
      }else if(run.plan.site==='inventory'&&'adapter' in target){
        const intent=inventoryIntent(run.plan.text),plan=inventoryPlan(intent,target.adapter);
        const program=inventoryProgram(plan);
        if(run.planning?.origin!=='local'||run.planning.irHash!==digest(intent.ir)||digest(run.planning.ir)!==digest(intent.ir)||
          digest(plan)!==digest(run.plan)||program.planHash!==run.planHash)throw new Error('JOINT_VERSION');
        const driver=new InventoryDriver({...opts,plan,program},target,join(directory,'node-instances'));
        await executeJoint(run,program,driver,signal,hasKey,checkpoint);
      }else if(!('text' in run.plan)&&!('catalog' in target)&&!('adapter' in target)){
        const program=compileJoint(run.plan),options={...opts,plan:run.plan,program};
        const driver=target.profile?new NodeDriver(options,target.profile):new GiteaDriver(options,join(directory,'joint-instances'),source.directory);
        await executeJoint(run,program,driver,signal,hasKey,checkpoint);
      }else throw new Error('JOINT_VERSION');
      try{await current();}catch{invalidate(run,'JOINT_SCOPE');}
    }catch(error){
      invalidate(run,reason(error,'JOINT_EVIDENCE'));
    }
    run.finishedAt??=new Date().toISOString();
    await files.write(run.id+'.json',entry,true);
  }
  async function launch(id:string,body:Record<string,unknown>,delegated=false){
    const epoch=generation;
    validId(id);input(body,[...scope,'confirmed','requestId','approval','reviewedIrHash']);
    if(body.confirmed!==true)throw new Error('JOINT_CONSENT');
    const requestId=body.requestId as string,approval=body.approval as string;
    validId(requestId);validId(approval);
    if(starting||closing||labs.busy())throw new Error('JOINT_BUSY');
    starting=true;
    try{
      const approvalHash=digest(approval);
      let previous:Stored|undefined;
      try{previous=await get(id,requestId);}catch(e){if(notMissing(e))throw e;}
      if(previous){
        if(previous.approvalHash!==approvalHash)throw new Error('JOINT_CONFLICT');
        return 200;
      }
      if(live)throw new Error('JOINT_BUSY');
      const ticket=approvals.get(approval);
      if(!ticket||ticket.expires<=Date.now()||ticket.source.id!==id)throw new Error('JOINT_APPROVAL');
      if(ticket.summary.planning?.origin==='model'&&body.reviewedIrHash!==ticket.summary.planning.irHash)throw new Error('JOINT_REVIEW');
      const source=await readProject(id);
      requireScope(source,body);
      if(!sameSource(ticket.source,source))throw new Error('JOINT_SCOPE');
      if(delegated||ticket.summary.labVersion||ticket.summary.ruleRef||ticket.summary.plan.site==='inventory'){
        try{await verifyTarget(source,ticket.summary);}
        catch(e){approvals.delete(approval);throw e;}
      }
      if(epoch!==generation||closing||approvals.get(approval)!==ticket||ticket.expires<=Date.now())throw new Error('JOINT_APPROVAL');
      approvals.delete(approval);
      const run:JointRun={...ticket.summary,id:requestId,projectId:id,parentRunId:ticket.parentRunId,
        startedAt:new Date().toISOString(),status:'inconclusive',checks:[],receipts:[],stopped:false};
      const entry={run,approvalHash};
      // Reserve the ID on disk before any side effect. A crash is visible as
      // interrupted and a transport retry can never execute a second write.
      await store(id).write(requestId+'.pending.json',entry,true);
      if(epoch!==generation||closing)throw new Error('JOINT_APPROVAL');
      const job:Live={entry,controller:new AbortController(),task:Promise.resolve()};
      live=job;
      job.task=processRun(job,ticket).finally(()=>{if(live===job)live=undefined;});
      void job.task.catch(()=>{}); // If sealing fails, the interrupted checkpoint remains readable.
      return 202;
    }finally{starting=false;}
  }
  app.post(base,async(req,res)=>{
    const status=await launch(req.params.id,req.body);
    res.status(status).json({id:req.body.requestId});
  });
  const bridge=mountRetestBridge(app,async(id,runId)=>(await get(id,runId)).run);
  app.post('/api/projects/:id/joint-grants',async(req,res)=>{
    const id=req.params.id,body=req.body,host=req.headers.host??'';
    validId(id);
    input(body,body?.permission==='read'?['permission','runId','confirmed']:[...scope,'permission','approval','confirmed','reviewedIrHash']);
    if(body.confirmed!==true||closing)throw new Error('JOINT_CONSENT');
    if(body.permission==='read'){
      validId(body.runId);
      const {run}=await get(id,body.runId);
      if(run.running||closing)throw new Error('JOINT_BUSY');
      res.json(bridge.issue({projectId:id,runId:run.id,planHash:run.planHash,sourceHash:run.sourceHash},host));
      return;
    }
    if(body.permission!=='retest')throw new Error('JOINT_GRANT');
    const original=body.approval;
    validId(original);
    const ticket=approvals.get(original);
    if(!ticket||ticket.source.id!==id||!ticket.parentRunId||ticket.expires<=Date.now())throw new Error('JOINT_APPROVAL');
    const {summary}=ticket;
    if(summary.planning?.origin==='model'&&body.reviewedIrHash!==summary.planning.irHash)throw new Error('JOINT_REVIEW');
    requireScope(ticket.source,body);
    await verifyTarget(ticket.source,summary);
    if(closing||approvals.get(original)!==ticket||ticket.expires<=Date.now())throw new Error('JOINT_APPROVAL');
    const approval=randomUUID();
    const grant=bridge.issue({projectId:id,runId:ticket.parentRunId,planHash:summary.planHash,sourceHash:summary.sourceHash,
      expires:ticket.expires,valid:()=>approvals.get(approval)===ticket,
      start:async requestId=>{
        try{
          await launch(id,{expectedRevision:body.expectedRevision,scopeHash:body.scopeHash,snapshotId:body.snapshotId,
            approval,requestId,confirmed:true,reviewedIrHash:body.reviewedIrHash},true);
        }finally{approvals.delete(approval);}
      }},host);
    approvals.delete(original);
    approvals.set(approval,ticket);
    res.json(grant);
  });
  app.get(base,async(req,res)=>{
    const project=req.params.id,files=store(project);
    await readProject(project);
    let names:string[];
    try{names=await readdir(files.directory);}
    catch(e){if(notMissing(e))throw e;res.json([]);return;}
    const ids=new Set(names.filter(n=>/^[a-f0-9-]{36}(?:\.pending)?\.json$/.test(n)).map(n=>n.slice(0,36)));
    const rows:JointRow[]=[];
    for(const id of ids){
      const {run}=await get(project,id);
      rows.push({...summary(run),running:run.running});
    }
    res.json(rows.sort((a,b)=>b.startedAt.localeCompare(a.startedAt)));
  });
  app.get('/api/projects/:id/joint-runs/:run',async(req,res)=>{
    res.json((await get(req.params.id,req.params.run)).run);
  });
  app.get('/api/projects/:id/joint-runs/:run/images/:name',async(req,res)=>{
    const {id,run:runId,name}=req.params;
    const {run}=await get(id,runId);
    const proof=run.receipts.flatMap(r=>r.images??[]).find(x=>x.name===name);
    if(!proof||!/^[a-zA-Z0-9_-]+$/.test(name))throw new Error('JOINT_EVIDENCE');
    const data=await readFile(join(store(id).directory,runId,name+'.png'));
    if(proof.sha256!==sourceHash(data))throw new Error('CORRUPT_RUN_RECORD');
    res.json({image:'data:image/png;base64,'+data.toString('base64')});
  });
  app.post('/api/projects/:id/joint-runs/:run/stop',async(req,res)=>{
    if(!live||!activeKey(live.entry,req.params.id,req.params.run))throw new Error('RUN_NOT_ACTIVE');
    live.controller.abort();res.json({stopping:true});
  });
  return {modelBusy:planner.busy,async close(){
    closing=true;generation++;approvals.clear();bridge.close();
    try{live?.controller.abort();await Promise.all([live?.task,planner.close(),labs.close()]);}finally{closing=false;}
  }};
}
