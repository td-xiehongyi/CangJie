import {randomBytes,randomUUID} from 'node:crypto';
import type {Express} from 'express';
import type {JointRun} from '@website-verification/contracts/joint';
import {jointRepair} from '@website-verification/contracts/repair';
import {digest} from '../projects/inspect.js';
import {validId} from '../artifacts/store.js';

type Subject={
  projectId:string;runId:string;planHash:string;sourceHash:string;
  start?:(id:string)=>Promise<void>;valid?:()=>boolean;expires?:number;
};
type Grant=Subject&{id:string;resultId:string;expires:number;state:'ready'|'starting'|'started'|'failed'};
const rejected=()=>new Error('JOINT_GRANT');
const windowMs=10*60*1000;

/** A separate capability. Its token works on one loopback route only. Neither
 * a workbench session token nor a model credential is delegated to clients. */
export function mountRetestBridge(app:Express,read:(projectId:string,runId:string)=>Promise<JointRun>){
  const grants=new Map<string,Grant>();
  function prune(){
    for(const [key,g] of grants)if(g.expires<=Date.now()||g.state==='ready'&&g.valid&&!g.valid())grants.delete(key);
  }
  function issue(subject:Subject,host:string){
    prune();
    if(!/^127\.0\.0\.1:\d{1,5}$/.test(host)||grants.size>=32)throw rejected();
    const token=randomBytes(32).toString('hex');
    const {projectId,runId,planHash,sourceHash}=subject;
    const expires=Math.min(Date.now()+windowMs,subject.expires??Infinity);
    const id=randomUUID();
    if(expires<=Date.now())throw rejected();
    grants.set(digest(token),{...subject,id,expires,resultId:subject.start?randomUUID():runId,state:subject.start?'ready':'started'});
    return {protocol:'jianshi.grant/1',id,origin:'http://'+host,token,permission:subject.start?'retest':'read',
      projectId,runId,planHash,sourceHash,expiresAt:new Date(expires).toISOString()};
  }
  app.post('/api/projects/:id/joint-grants/:grant/revoke',(req,res)=>{
    validId(req.params.id);validId(req.params.grant);
    for(const [key,g] of grants)if(g.projectId===req.params.id&&g.id===req.params.grant)grants.delete(key);
    res.json({revoked:true});
  });
  // No origin-bearing browser requests. The host and loopback origin guard
  // still apply. This endpoint never accepts a path, plan, run ID or command.
  app.post('/joint-bridge',async(req,res)=>{
    prune();
    const match=/^Jianshi ([a-f0-9]{64})$/.exec(req.headers.authorization??'');
    const g=match&&grants.get(digest(match[1]));
    const {body}=req;
    if(!g||req.headers.origin||req.headers['sec-fetch-site']||!req.is('application/json')||!body||
      Object.keys(body).sort().join(',')!=='action,id'||body.id!==g.id||
      !['read','retest'].includes(body.action)||body.action==='retest'&&!g.start){
      res.status(403).json({error:'JOINT_GRANT'});return;
    }
    if(body.action==='retest'&&g.state==='ready'){
      // Mark used before the first await. Duplicate calls can only observe
      // the same reserved ID, including after a transport failure.
      g.state='starting';
      try{
        await g.start!(g.resultId);
        g.state='started';
      }catch{g.state='failed';}
    }
    if(g.state==='failed')throw rejected();
    if(g.state!=='started'){res.json({state:g.state});return;}
    const run=await read(g.projectId,g.resultId);
    if(run.id!==g.resultId||run.projectId!==g.projectId||run.planHash!==g.planHash||run.sourceHash!==g.sourceHash||
      g.start&&run.parentRunId!==g.runId)throw rejected();
    if(run.running){res.json({state:'running',id:g.resultId});return;}
    res.json({state:'completed',result:jointRepair(run)});
  });
  return {issue,close:()=>grants.clear()};
}
