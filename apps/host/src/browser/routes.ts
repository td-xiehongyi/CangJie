import {join} from 'node:path';
import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import type {Express} from 'express';
import type {SourceProject} from '../discovery/store.js';
import {ArtifactStore,validId} from '../artifacts/store.js';
import {scopedSourceFiles} from '../discovery/access.js';
import {readIndexedFile,sourceHash} from '../discovery/index.js';
import {browserLimits,type BrowserAttempt,type BrowserPlan} from '@website-verification/contracts/browser';
import {validateBrowserPlan} from './plan.js';
import {performPageCheck} from './run.js';

type ProjectReader=(id:string)=>Promise<SourceProject>;
type Pending={controller:AbortController;done:Promise<BrowserAttempt>};
const fileName=/^[0-9a-f-]{36}\.json$/;
const fingerprint=(v:unknown)=>sourceHash(JSON.stringify(v));
function bindSource(source:SourceProject,body:Record<string,unknown>){
  if(!source.scope||source.snapshot.id!==body.snapshotId||source.scope.scopeHash!==body.scopeHash||
    source.revision!==body.expectedRevision)throw new Error('BROWSER_SCOPE_CHANGED');
  return scopedSourceFiles(source.snapshot,source.scope);
}
const matchesSession=(source:SourceProject,base:SourceProject)=>source.revision===base.revision&&source.snapshot.id===base.snapshot.id&&source.scope?.scopeHash===base.scope?.scopeHash;

/** Mount only behind the workbench's local session and origin checks. */
export function mountBrowserRoutes(app:Express,directory:string,readProject:ProjectReader,hasKey:(value:string)=>boolean) {
  const pending=new Map<string,Pending>();
  const storeFor=(projectId:string)=>{
    validId(projectId);
    return new ArtifactStore(join(directory,'browser-runs',projectId));
  };
  const get=async(projectId:string,id:string)=>{
    validId(id);
    const run=await storeFor(projectId).read<BrowserAttempt>(id+'.json');
    if(run.projectId!==projectId||run.id!==id||run.version!==1||run.planHash!==fingerprint(run.plan)||run.sourceHash!==fingerprint(run.manifest))throw new Error('CORRUPT_RUN_RECORD');
    return run;
  };
  const list=async(projectId:string)=>{
    const store=storeFor(projectId);
    let files:string[];
    try{files=await readdir(store.directory);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;}
    const records:BrowserAttempt[]=[];
    for(const file of files.filter(n=>fileName.test(n)))records.push(await get(projectId,file.slice(0,-5)));
    return records.sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
  };

  async function execute(projectId:string,body:Record<string,unknown>,signal:AbortSignal){
    const id=body.requestId as string;
    validId(id);
    if(body.confirmed!==true)throw new Error('BROWSER_CONSENT_REQUIRED');
    if(Object.keys(body).some(k=>!['requestId','confirmed','expectedRevision','snapshotId','scopeHash','plan','parentRunId'].includes(k)))throw new Error('INVALID_BROWSER_PLAN');
    if((body.plan===undefined)===(body.parentRunId===undefined))throw new Error('INVALID_BROWSER_PLAN');
    const source=await readProject(projectId);
    const allowed=bindSource(source,body);
    const store=storeFor(projectId);
    const parent=body.parentRunId!==undefined?await get(projectId,body.parentRunId as string):undefined;
    const plan:BrowserPlan=validateBrowserPlan(parent?parent.plan:body.plan);
    if(hasKey(JSON.stringify(plan)))throw new Error('SENSITIVE_FILE');
    // Request IDs make double-clicks/retries idempotent without rerunning actions.
    let prior:BrowserAttempt|undefined;
    try { prior=await get(projectId,id); } catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
    if(prior) {
      if(prior.snapshotId!==source.snapshot.id||prior.planHash!==fingerprint(plan)||prior.parentRunId!==parent?.id)throw new Error('BROWSER_REQUEST_CONFLICT');
      return prior;
    }
    const files=new Map<string,string>(),manifest:BrowserAttempt['manifest']=[];
    let total=0;
    const chosen=[plan.entry,...plan.assets].map(path=>{
      const file=allowed.find(item=>item.path===path);
      if(!file)throw new Error('BROWSER_FILE_NOT_ALLOWED');
      total+=file.bytes;
      if(total>browserLimits.bytes)throw new Error('BROWSER_INPUT_TOO_LARGE');
      return file;
    });
    for(const file of chosen){
      const content=await readIndexedFile(source.snapshot,file);
      if(hasKey(content))throw new Error('SENSITIVE_FILE');
      files.set(file.path,content);
      manifest.push({path:file.path,hash:file.hash,bytes:file.bytes});
    }
    if(!matchesSession(await readProject(projectId),source))throw new Error('BROWSER_SCOPE_CHANGED');
    const attempt:BrowserAttempt={
      version:1,id,projectId,...(parent?{parentRunId:parent.id}:{}),startedAt:new Date().toISOString(),
      plan,planHash:fingerprint(plan),snapshotId:source.snapshot.id,manifest,sourceHash:fingerprint(manifest),
      status:'unknown',reason:'PAGE_UNAVAILABLE',blocked:0,evidence:[],elapsedMs:0
    };
    const {run,screenshot}=await performPageCheck(attempt,files,signal,hasKey);
    try {
      if(!matchesSession(await readProject(projectId),source))throw new Error('BROWSER_SCOPE_CHANGED');
      for(const file of chosen)await readIndexedFile(source.snapshot,file);
    } catch {run.status='unknown';run.reason='SOURCE_CHANGED';}
    if(screenshot){
      await mkdir(store.directory,{recursive:true});
      await writeFile(join(store.directory,id+'.png'),screenshot,{flag:'wx'});
    }
    await store.write(id+'.json',run,true);
    return run;
  }
  const base='/api/projects/:id/browser-runs';
  app.get(base,async(req,res)=>{
    const id=req.params.id!;
    validId(id);
    res.json(await list(id));
  });
  app.get('/api/projects/:id/browser-runs/:runId/screenshot',async(req,res)=>{
    const run=await get(req.params.id,req.params.runId);
    if(!run.screenshotHash)throw new Error('SCREENSHOT_MISSING');
    const bytes=await readFile(join(storeFor(req.params.id).directory,run.id+'.png'));
    if(sourceHash(bytes)!==run.screenshotHash)throw new Error('CORRUPT_RUN_RECORD');
    res.json({image:'data:image/png;base64,'+bytes.toString('base64')});
  });
  app.post(base,async(req,res)=>{
    const id=req.params.id!;
    validId(id);
    if(!req.body||typeof req.body!=='object'||Array.isArray(req.body))throw new Error('INVALID_BROWSER_PLAN');
    if(pending.size)throw new Error('BROWSER_BUSY');
    const controller=new AbortController();
    const done=execute(id,req.body,controller.signal);
    pending.set(id,{controller,done});
    const stop=()=>{if(!res.writableEnded)controller.abort();};
    res.on('close',stop);
    try{res.status(201).json(await done);}
    finally{res.off('close',stop);pending.delete(id);}
  });
  return {async close(){
    const jobs=[...pending.values()];
    jobs.forEach(job=>job.controller.abort());
    await Promise.allSettled(jobs.map(job=>job.done));
  }};
}
