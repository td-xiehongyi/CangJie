import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Observation,ToolAction,Transition,Verdict} from '@website-verification/contracts';
import {validateContract} from '@website-verification/contracts/validate';
import {jointReasons,type JointCheck,type JointRun,type JointReceipt,type JointRole} from '@website-verification/contracts/joint';
import {CoreClient} from '../core/client.js';
import {projectRoot} from '../validation/review.js';
import {command} from '../validation/observations.js';
import {digest} from '../projects/inspect.js';
import {containsSecret} from '../discovery/index.js';
import type {JointProgram} from './program.js';
import {comparisons} from './sync.js';
import type {Driver} from './driver.js';
import {languageId} from './language/compile.js';
import {inventoryId} from './inventory/program.js';

export const evidenceId=(r:JointReceipt)=>r.step+'#sha256='+digest(r);
export function reason(err:unknown,fallback:string){
  const code=err instanceof Error?err.message:'';
  return Object.hasOwn(jointReasons,code)?code:fallback;
}
function issue(signal:AbortSignal,fallback='JOINT_EVIDENCE'){
  return signal.aborted?signal.reason?.name==='TimeoutError'?'JOINT_TIMEOUT':'JOINT_CANCELLED':fallback;
}

/** Cross-stage references are limited to verified creation receipts from this run.
 * The core's ordinary check-scoped variables remain isolated. */
export function bindId(action:ToolAction,run:JointRun):JointReceipt['link']{
  if(run.plan.site==='language')return languageId(action,run);
  if(run.plan.site==='inventory')return inventoryId(action,run);
  const from=action.bindings.origin;
  if(from===undefined)return;
  if(from==='submit'||from==='control'){
    const entries=run.receipts.filter(r=>r.step===from);
    const source=entries[0],id=source?.result.id;
    const gitea=run.plan.site==='gitea',role=from==='control'?'owner':gitea?'reader':run.plan.actor;
    const name=run.actors[role],proof=source?.identity;
    const login=run.receipts.find(r=>r.step==='login_'+role&&r.role===role&&r.complete&&r.acceptance==='accepted'&&!r.error);
    if(entries.length===1&&source?.role===role&&name&&proof&&proof.web===name&&proof.api===name&&proof.database===name&&
       proof.userId!==undefined&&login?.identity?.userId===proof.userId&&source.acceptance==='accepted'&&source.complete&&!source.error&&
       (gitea?typeof id==='number'&&Number.isSafeInteger(id)&&id>0&&
          (from==='control'?source.result.status===201:source.result.headingId===id)&&
          !run.receipts.some(r=>r.step===(from==='control'?'submit':'control')&&r.result.id===id):
         from==='submit'&&source.result.status===201&&source.result.webId===id&&typeof id==='string'&&
           /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))
      return {from,id:id as number|string};
  }
  throw new Error('JOINT_BINDING');
}
async function perform(run:JointRun,action:ToolAction,driver:Driver,stop:AbortSignal,containsKey:(s:string)=>boolean):Promise<Observation>{
  const signal=AbortSignal.any([stop,AbortSignal.timeout(Math.min(30000,action.deadline))]);
  const start=performance.now();
  const step=action.stepId,role=action.actorRef as JointRole;
  let receipt:JointReceipt={step,role,result:{},acceptance:'unknown',complete:false,elapsedMs:0,queries:[],network:[]};
  try{
    const link=bindId(action,run);
    if(link)receipt.link=link;
    receipt.result=await driver.perform(action,receipt,signal);
    signal.throwIfAborted();
    if(!receipt.identity)throw new Error('JOINT_IDENTITY');
    if(!receipt.complete)throw new Error('JOINT_INCOMPLETE');
  }catch(e){
    receipt.error=issue(signal,reason(e,'JOINT_EVIDENCE'));
    receipt.complete=false;receipt.acceptance='unknown';
  }
  receipt.elapsedMs=Math.ceil(performance.now()-start);
  const raw=JSON.stringify(receipt);
  if(raw.length>384000||containsSecret(raw)||containsKey(raw)||driver.sensitive(raw)){
    receipt={step,role,result:{},acceptance:'unknown',complete:false,elapsedMs:receipt.elapsedMs,
      error:'JOINT_SENSITIVE',queries:[],network:[]};
  }
  run.receipts.push(receipt);
  const observation:Observation={
    actionId:action.actionId,intentId:action.intentId,attemptId:action.attemptId,
    transportStatus:receipt.error?'error':'ok',identityVerified:!!receipt.identity,
    acceptance:receipt.acceptance,result:receipt.result,queryComplete:receipt.complete,evidenceRefs:[evidenceId(receipt)]
  };
  if(!validateContract('Observation',observation).valid)throw new Error('JOINT_EVIDENCE');
  return observation;
}
function verdicts(program:JointProgram,run:JointRun,results:Verdict[]):JointCheck[]{
  if(!results.length)return [];
  const rows=new Map(run.receipts.map(r=>[r.step,r.result]));
  // All assertions in a stage cite the same ordered receipts. Recompute
  // once per stage for this transition, never reuse across checkpoints.
  const stages=new Map(program.spec.steps.map(s=>[s.stepId,s.checkId]));
  const evidenceByStage=new Map<string,string[]>();
  for(const receipt of run.receipts){
    const stage=stages.get(receipt.step);
    if(!stage)throw new Error('JOINT_CORE');
    const evidence=evidenceByStage.get(stage)??[];
    evidence.push(evidenceId(receipt));
    evidenceByStage.set(stage,evidence);
  }
  const items:JointCheck[]=[];
  for(const v of results){
    const entry=program.spec.assertions.find(a=>a.id===v.assertionRef&&a.checkId===v.checkId);
    const evidence=evidenceByStage.get(v.checkId)??[];
    if(!entry||v.scope!=='observation_validation'||digest(v.evidenceRefs)!==digest(evidence)||!evidence.length)
      throw new Error('JOINT_CORE');
    items.push({id:v.assertionRef,stage:v.checkId,status:v.status,reason:v.reasonCode,
      evidence,comparisons:comparisons(entry.expr,rows)});
  }
  return items;
}
export function invalidate(run:JointRun,reason:string){
  run.reason=reason;run.status='inconclusive';
  for(const c of run.checks){c.status='inconclusive';c.reason=reason;}
}
/** Closed observation-validation scope. Never publishes a template or qualifies load. */
export async function executeJoint(run:JointRun,program:JointProgram,driver:Driver,
  cancel:AbortSignal,containsKey:(s:string)=>boolean,checkpoint:(run:JointRun)=>Promise<void>){
  const {capabilities,spec,rule}=program;
  let client:CoreClient|undefined,completed=false;
  let stage='JOINT_CORE';
  try{
    const {coreCommand}=await import(pathToFileURL(join(projectRoot,'scripts/toolchain.mjs')).href);
    client=new CoreClient({...coreCommand('typescript'),timeoutMs:6000});
    const valid=await command(client,randomUUID(),'start',{operation:'validateTemplate',spec,capabilities});
    if(!valid.valid||run.planHash!==program.planHash)throw new Error('JOINT_CORE');
    stage='JOINT_START';
    cancel.throwIfAborted();
    Object.assign(run,await driver.start());
    await checkpoint(run);
    stage='JOINT_CORE';
    const scope={kind:'observation_validation',confirmed:true,validationRef:program.planHash};
    let t:Transition=await command(client,run.id,'start',{operation:'runTemplate',spec,rule,capabilities,scope});
    while(t.state==='running'){
      cancel.throwIfAborted();
      const action=t.actions[0],index=run.receipts.length,step=spec.steps[index];
      if(t.actions.length!==1||!action||!step||action.stepId!==step.stepId||action.operationId!==step.operationId||
         action.actorRef!==step.actorRef||action.checkId!==step.checkId||index>=64)throw new Error('JOINT_CORE');
      const observation=await perform(run,action,driver,cancel,containsKey);
      t=await command(client,run.id,'observation',{observation});
      run.checks=verdicts(program,run,t.verdicts);
      await checkpoint(run);
      const last=run.receipts.at(-1)!;
      if(last.error)throw new Error(last.error);
      if(t.code==='ACTION_DEADLINE'||t.code==='RUN_DEADLINE'||t.verdicts.some(v=>v.reasonCode.endsWith('_DEADLINE')))
        throw new Error('JOINT_TIMEOUT');
      if(last.acceptance==='unknown')throw new Error('JOINT_EVIDENCE');
      if(last.step==='repeat'&&run.checks.some(v=>v.id==='singleSubmission'&&v.status==='fail'))throw new Error('JOINT_DUPLICATE');
      if(run.plan.site==='inventory'&&['initial','submit','repeat','forbid'].includes(last.step)&&
        run.checks.some(c=>c.status!=='pass'))throw new Error('JOINT_GUARD');
      // A violated permission gate can invalidate later writes. Do not dispatch
      // an action from a different stage after an unexpected skipped step.
      if(t.actions.length&&t.actions[0]!.stepId!==spec.steps[index+1]?.stepId)throw new Error('JOINT_EVIDENCE');
    }
    cancel.throwIfAborted();
    if(!validateContract('Transition',t).valid||t.state!=='completed'||run.receipts.length!==spec.steps.length||
      run.checks.length!==spec.assertions.length||new Set(run.checks.map(c=>c.id)).size!==run.checks.length)throw new Error('JOINT_CORE');
    completed=true;
    run.status=run.checks.some(v=>v.status==='fail')?'fail':
      run.checks.every(v=>v.status==='pass')?'pass':'inconclusive';
  }catch(e){
    run.reason=issue(cancel,reason(e,stage));
    run.status=run.checks.some(v=>v.status==='fail')?'fail':'inconclusive';
  }finally{
    try{await client?.close();}catch{invalidate(run,'JOINT_CORE');}
    try{await driver.close(completed);run.stopped=true;}catch{invalidate(run,'JOINT_STOP');}
    if(cancel.aborted&&run.stopped)invalidate(run,issue(cancel));
    run.finishedAt=new Date().toISOString();
  }
}
