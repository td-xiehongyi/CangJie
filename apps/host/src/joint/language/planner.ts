import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {JointDisclosure,JointPlanning} from '@website-verification/contracts/joint';
import {ModelProvider,type ModelConfig} from '../../model/provider.js';
import {ModelBudget,MODEL_PRESET} from '../../model/budget.js';
import type {ModelCredentials} from '../../model/credentials.js';
import {ArtifactStore,validId} from '../../artifacts/store.js';
import {digest} from '../../projects/inspect.js';
import type {SourceProject} from '../../discovery/store.js';
import type {BusinessSource} from './chinese.js';
import {proposalInput,verifyProposal} from './proposal.js';

export type PlannerSettings=()=>{config:ModelConfig;credentials:ModelCredentials;revision:number};
export type PlanningInput={project:SourceProject;sourceHash:string;source:BusinessSource};
type Confirmation={disclosureId:string;confirmed:true;requestHash:string};
type Ticket={projectId:string;contextHash:string;requestHash:string;expires:number};
function contextHash({project,sourceHash,source}:PlanningInput,settings:ReturnType<PlannerSettings>){
  const {id,revision,snapshot,scope}=project;
  return digest({id,revision,snapshot:snapshot.id,scope:scope!.scopeHash,sourceHash,text:source.text,
    configRevision:settings.revision,recipient:settings.config});
}

/** A disclosure is held in memory and is consumed before any asynchronous
 * work in generate(). Only a digest and usage audit survive a provider call. */
export function createPlanner(directory:string,settings:PlannerSettings){
  const tickets=new Map<string,Ticket>();
  let active:{controller:AbortController;task:Promise<JointPlanning>}|undefined;
  let epoch=0;
  function revoke(id:string){
    for(const [key,v] of tickets)if(v.expires<=Date.now()||v.projectId===id)tickets.delete(key);
  }
  async function disclose(input:PlanningInput):Promise<JointDisclosure>{
    if(active)throw new Error('JOINT_MODEL_BUSY');
    const start=epoch,current=settings(),hash=contextHash(input,current);
    const provider=new ModelProvider(current.config,current.credentials,new ModelBudget());
    const request=proposalInput(input.source);
    const {encoded,requestHash}=await provider.prepare(request);
    const bytes=Buffer.byteLength(encoded);
    if(bytes>MODEL_PRESET.maxInputBytes||bytes+MODEL_PRESET.maxOutputTokens>MODEL_PRESET.maxTokens)throw new Error('BUDGET_EXHAUSTED');
    if(start!==epoch||hash!==contextHash(input,settings()))throw new Error('JOINT_DISCLOSURE');
    const disclosureId=randomUUID(),expires=Date.now()+600000;
    revoke(input.project.id);
    if(tickets.size>=32)tickets.delete(tickets.keys().next().value!);
    tickets.set(disclosureId,{projectId:input.project.id,contextHash:hash,requestHash,expires});
    return {disclosureId,expiresAt:new Date(expires).toISOString(),requestHash,body:encoded,bytes,
      serviceUrl:provider.config.serviceUrl,model:provider.config.model,maxOutputTokens:MODEL_PRESET.maxOutputTokens,
      assistedLines:request.payload.clauses.filter(s=>!s.locked).map(s=>s.line)};
  }
  async function generate(input:PlanningInput,confirmation:Confirmation,signal:AbortSignal,checkScope:()=>Promise<void>):Promise<JointPlanning>{
    if(active)throw new Error('JOINT_MODEL_BUSY');
    const {disclosureId,confirmed,requestHash}=confirmation;
    validId(disclosureId);
    const ticket=tickets.get(disclosureId);
    if(confirmed!==true||!ticket||ticket.projectId!==input.project.id)throw new Error('JOINT_DISCLOSURE');
    tickets.delete(disclosureId);
    const current=settings(),start=epoch;
    const controller=new AbortController();
    const stop=AbortSignal.any([signal,controller.signal]);
    const valid=()=>{
      if(start!==epoch||stop.aborted||requestHash!==ticket.requestHash||ticket.contextHash!==contextHash(input,settings()))
        throw new Error('JOINT_DISCLOSURE');
    };
    async function propose():Promise<JointPlanning>{
      valid();
      if(ticket!.expires<=Date.now())throw new Error('JOINT_DISCLOSURE');
      const auditId=randomUUID(),budget=new ModelBudget();
      const store=new ArtifactStore(join(directory,'joint-planning',input.project.id));
      const checkpoint=async()=>{
        await store.write(auditId+'.json',{requestHash,usage:budget.usage,calls:provider.audit});
        // Last check after durable reservation, immediately before transport.
        if(provider.audit.at(-1)?.status==='started'){
          await checkScope();valid();
          if(ticket!.expires<=Date.now())throw new Error('JOINT_DISCLOSURE');
        }
      };
      const provider=new ModelProvider(current.config,current.credentials,budget,checkpoint);
      const result=await provider.json({...proposalInput(input.source),confirmedRequestHash:requestHash,signal:stop});
      valid();
      const {ir,assistedLines}=verifyProposal(input.source,result.value);
      return {origin:'model',ir,irHash:digest(ir),requestHash,auditId,assistedLines,model:provider.config.model,usage:result.usage};
    }
    const task=propose();
    active={controller,task};
    try{return await task;}finally{if(active?.task===task)active=undefined;}
  }
  return {disclose,generate,revoke,busy:()=>!!active,async close(){
    epoch++;tickets.clear();active?.controller.abort();await active?.task.catch(()=>{});
  }};
}
