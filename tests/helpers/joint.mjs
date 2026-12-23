import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {join} from 'node:path';
import {startWorkbench} from '../../apps/host/dist/api.js';

export const approvalArgs=p=>({expectedRevision:p.revision,scopeHash:p.scope.scopeHash,snapshotId:p.snapshot.id});
export const launchArgs=(p,preview)=>({...approvalArgs(p),confirmed:true,requestId:randomUUID(),approval:preview.approval});
export const route=p=>'/projects/'+p.id+'/joint-';
export async function openJointTest(root,pickDirectory,start=startWorkbench){
  const options={directory:join(root,'workbench'),registryDirectory:join(root,'registry'),port:0,pickDirectory};
  const host=await start(options);
  async function request(path,body,authorized=true){
    const res=await fetch(host.url+'/api'+path,{headers:{...(authorized?{authorization:'Bearer '+host.token}:{}),'content-type':'application/json'},
      ...(body!==undefined?{method:'POST',body:JSON.stringify(body)}:{})});
    return {status:res.status,data:await res.json()};
  }
  async function api(path,body){
    const {status,data}=await request(path,body);
    assert(status>=200&&status<300,path+' '+status+' '+data.error);
    return data;
  }
  async function poll(project,id,predicate=run=>!run.running){
    const end=Date.now()+85000;
    const path=route(project)+'runs/'+id;
    while(Date.now()<=end){
      const run=await api(path);
      if(predicate(run))return run;
      if(!run.running)throw Error('unexpected end '+run.status+' '+run.reason);
      await wait(140);
    }
    throw Error('timeout '+path);
  }
  return {host,options,api,poll,request,
    index:(directory,p)=>api('/source-projects',{directory,...(p?{id:p.id,expectedRevision:p.revision,allowedPaths:['.'],excludedPaths:[],includeProjectTests:false}:{})}),
    preview:(p,args)=>api(route(p)+'preview',{...approvalArgs(p),...args}),
    run:async(p,approval)=>{
      const {id}=await api(route(p)+'runs',launchArgs(p,approval));
      return poll(p,id);
    }
  };
}
