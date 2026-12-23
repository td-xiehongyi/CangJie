import {join} from 'node:path';
import {readFile,readdir,writeFile,mkdir} from 'node:fs/promises';
import type {Express,RequestHandler} from 'express';
import type {SourceProject} from '../discovery/store.js';
import {ArtifactStore,validId} from '../artifacts/store.js';
import {scopedSourceFiles} from '../discovery/access.js';
import {readIndexedFile,sourceHash} from '../discovery/index.js';
import {browserLimits,type BrowserAttempt,type BrowserPreview,type SavedBrowserPlan} from '@website-verification/contracts/browser';
import {proposeIntent} from './intent.js';
import {readIntent,requireCurrentIntent,type IntentSources} from './intent-source.js';
import {validateBrowserPlan,validateBrowserSteps} from './plan.js';
import {readBrowserBuild,type PageFiles} from './build.js';
import {inspectPageEntry} from './entries.js';
import {EdgeSessions} from './edge.js';
import {invalidatePageRun,performPageCheck,type BrowserSession} from './run.js';

type ProjectReader=(id:string)=>Promise<SourceProject>;
type Pending={controller:AbortController;done:Promise<BrowserAttempt|BrowserPreview>};
const fileName=/^[0-9a-f-]{36}\.json$/;
const fingerprint=(v:unknown)=>sourceHash(JSON.stringify(v));
function bindSource(source:SourceProject,body:Record<string,unknown>){
  if(!source.scope||source.snapshot.id!==body.snapshotId||source.scope.scopeHash!==body.scopeHash||
    source.revision!==body.expectedRevision)throw new Error('BROWSER_SCOPE_CHANGED');
  return scopedSourceFiles(source.snapshot,source.scope);
}
const matchesSession=(source:SourceProject,base:SourceProject)=>source.revision===base.revision&&source.snapshot.id===base.snapshot.id&&source.scope?.scopeHash===base.scope?.scopeHash;

/** Mount only behind the workbench's local session and origin checks. */
export function mountBrowserRoutes(app:Express,directory:string,readProject:ProjectReader,hasKey:(value:string)=>boolean,sources:IntentSources) {
  const pending=new Map<string,Pending>();
  const sessions=new EdgeSessions();
  let closing:Promise<void>|undefined;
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

  const plansFor=(id:string)=>{
    validId(id);
    return new ArtifactStore(join(directory,'browser-plans',id));
  };
  async function planVersion(id:string,hash:string){
    const saved=await plansFor(id).read<SavedBrowserPlan>(hash+'.json');
    if(saved.version!==1||saved.projectId!==id||saved.planHash!==hash||fingerprint(saved.plan)!==hash)
      throw new Error('CORRUPT_RUN_RECORD');
    return saved;
  }
  app.post('/api/projects/:id/browser-intent',async(req,res)=>{
    const id=req.params.id,body=req.body;
    if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).some(k=>!['input','expectedRevision','snapshotId','scopeHash'].includes(k)))
      throw new Error('INVALID_BROWSER_INTENT');
    const source=await readProject(id);
    bindSource(source,body);
    const intent=await readIntent(id,body.input,sources,hasKey);
    const proposal=proposeIntent(intent);
    if(!matchesSession(await readProject(id),source))throw new Error('BROWSER_SCOPE_CHANGED');
    res.json(proposal);
  });
  const plans='/api/projects/:id/browser-plans';
  app.get(plans,async(req,res)=>{
    const id=req.params.id,store=plansFor(id);
    await readProject(id);
    let names:string[];
    try{names=await readdir(store.directory);}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'){res.json([]);return;}throw e;}
    const records=await Promise.all(names.filter(name=>/^[a-f0-9]{64}\.json$/.test(name)).map(n=>planVersion(id,n.slice(0,-5))));
    res.json(records.sort((a,b)=>b.savedAt.localeCompare(a.savedAt)));
  });
  app.post(plans,async(req,res)=>{
    const id=req.params.id,store=plansFor(id);
    if(!req.body||Object.keys(req.body).some(k=>!['plan','expectedRevision','snapshotId','scopeHash'].includes(k)))
      throw new Error('INVALID_BROWSER_PLAN');
    const source=await readProject(id),files=bindSource(source,req.body);
    const plan=validateBrowserPlan(req.body.plan);
    if(hasKey(JSON.stringify(plan)))throw new Error('SENSITIVE_FILE');
    if(!plan.mode&&[plan.entry,...plan.assets].some(path=>!files.some(f=>f.path===path)))throw new Error('BROWSER_FILE_NOT_ALLOWED');
    if(plan.mode==='local'&&Number(new URL(plan.entry).port)===req.socket.localPort)throw new Error('INVALID_LOCAL_ENTRY');
    await requireCurrentIntent(id,plan.intent,sources,hasKey);
    const planHash=fingerprint(plan);
    const saved:SavedBrowserPlan={version:1,projectId:id,plan,planHash,savedAt:new Date().toISOString()};
    if(!matchesSession(await readProject(id),source))throw new Error('BROWSER_SCOPE_CHANGED');
    try{await store.write(planHash+'.json',saved,true);}
    catch(e){if(!(e instanceof Error)||e.message!=='RECORD_EXISTS')throw e;}
    res.status(201).json(await planVersion(id,planHash));
  });
  async function execute(projectId:string,body:Record<string,unknown>,signal:AbortSignal,previewOnly:boolean,workbenchPort?:number):Promise<BrowserAttempt|BrowserPreview>{
    const id=body.requestId as string;
    validId(id);
    if(body.confirmed!==true)throw new Error('BROWSER_CONSENT_REQUIRED');
    if(Object.keys(body).some(k=>!['requestId','confirmed','expectedRevision','snapshotId','scopeHash','plan','parentRunId','localConsent','buildHash'].includes(k)))throw new Error('INVALID_BROWSER_PLAN');
    if(previewOnly&&body.parentRunId!==undefined)throw new Error('INVALID_BROWSER_PLAN');
    if((body.plan===undefined)===(body.parentRunId===undefined))throw new Error('INVALID_BROWSER_PLAN');
    const source=await readProject(projectId);
    const allowed=bindSource(source,body);
    const store=storeFor(projectId);
    const parent=body.parentRunId!==undefined?await get(projectId,body.parentRunId as string):undefined;
    const fullPlan=previewOnly?undefined:validateBrowserPlan(parent?parent.plan:body.plan);
    const plan=fullPlan??validateBrowserSteps(body.plan);
    if(hasKey(JSON.stringify(plan)))throw new Error('SENSITIVE_FILE');
    if(plan.mode==='local'){
      if(body.localConsent!==plan.entry)throw new Error('BROWSER_LOCAL_CONSENT_REQUIRED');
      if(!workbenchPort||Number(new URL(plan.entry).port)===workbenchPort)throw new Error('INVALID_LOCAL_ENTRY');
    }else if(body.localConsent!==undefined)throw new Error('INVALID_BROWSER_PLAN');
    if(plan.mode!=='build'&&body.buildHash!==undefined)throw new Error('INVALID_BROWSER_PLAN');
    // Request IDs make double-clicks/retries idempotent without rerunning actions.
    if(!previewOnly){
      let prior:BrowserAttempt|undefined;
      try { prior=await get(projectId,id); } catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
      if(prior) {
        if(prior.snapshotId!==source.snapshot.id||prior.planHash!==fingerprint(plan)||prior.parentRunId!==parent?.id||
          plan.mode==='build'&&prior.sourceHash!==body.buildHash)throw new Error('BROWSER_REQUEST_CONFLICT');
        return prior;
      }
    }
    await requireCurrentIntent(projectId,fullPlan?.intent,sources,hasKey);
    const build=plan.mode==='build'?await readBrowserBuild(source,plan.buildDirectory,hasKey):undefined;
    if(build&&body.buildHash!==build.catalog.hash)throw new Error('BROWSER_BUILD_CHANGED');
    if(build&&!build.catalog.entries.includes(plan.entry))throw new Error('BROWSER_FILE_NOT_ALLOWED');
    const files:PageFiles=build?.files??new Map(),manifest:BrowserAttempt['manifest']=build?.catalog.manifest??[];
    let total=0;
    const chosen=(plan.mode?[]:[plan.entry,...plan.assets]).map(path=>{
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
    const attempt:BrowserSession={
      version:1,id,projectId,...(parent?{parentRunId:parent.id}:{}),startedAt:new Date().toISOString(),
      plan,planHash:fingerprint(plan),snapshotId:source.snapshot.id,manifest,sourceHash:fingerprint(manifest),
      status:'unknown',reason:'PAGE_UNAVAILABLE',blocked:0,evidence:[],elapsedMs:0
    };
    const {run,screenshot,preview}=await performPageCheck(attempt,files,signal,hasKey,sessions);
    try {
      if(!matchesSession(await readProject(projectId),source))throw new Error('BROWSER_SCOPE_CHANGED');
      for(const file of chosen)await readIndexedFile(source.snapshot,file);
      if(build&&(await readBrowserBuild(source,plan.buildDirectory,hasKey)).catalog.hash!==run.sourceHash)
        throw new Error('BROWSER_BUILD_CHANGED');
    } catch {invalidatePageRun(run,'SOURCE_CHANGED');}
    if(previewOnly){
      if(!preview||run.reason!=='PREVIEW_READY')throw new Error(run.reason);
      return preview;
    }
    if(!('assertion' in run.plan))throw new Error('INVALID_BROWSER_PLAN');
    if(run.plan.intent&&run.reason!=='SOURCE_CHANGED'){
      try{await requireCurrentIntent(projectId,run.plan.intent,sources,hasKey);}
      catch{invalidatePageRun(run,'BROWSER_INTENT_CHANGED');}
    }
    if(screenshot){
      await mkdir(store.directory,{recursive:true});
      await writeFile(join(store.directory,id+'.png'),screenshot,{flag:'wx'});
    }
    await store.write(id+'.json',run,true);
    return {...run,plan:run.plan};
  }
  app.get('/api/projects/:id/browser-entry',async(req,res)=>{
    const source=await readProject(req.params.id);
    if(!source.scope)throw new Error('BROWSER_SCOPE_CHANGED');
    const allowed=scopedSourceFiles(source.snapshot,source.scope);
    const entry=req.query.entry;
    if(typeof entry!=='string'||!/\.html$/i.test(entry)||!allowed.some(file=>file.path===entry))throw new Error('BROWSER_FILE_NOT_ALLOWED');
    const result=await inspectPageEntry(entry,async path=>{
      const file=allowed.find(f=>f.path===path);
      if(!file)return;
      const content=await readIndexedFile(source.snapshot,file);
      if(hasKey(content))throw new Error('SENSITIVE_FILE');
      return content;
    });
    if(!matchesSession(await readProject(source.id),source))throw new Error('BROWSER_SCOPE_CHANGED');
    res.json({...result,snapshotId:source.snapshot.id,revision:source.revision});
  });
  app.post('/api/projects/:id/browser-build',async(req,res)=>{
    if(req.body?.confirmed!==true)throw new Error('BROWSER_CONSENT_REQUIRED');
    if(Object.keys(req.body).some(k=>!['confirmed','buildDirectory','expectedRevision','snapshotId','scopeHash'].includes(k)))
      throw new Error('INVALID_BROWSER_PLAN');
    const source=await readProject(req.params.id);
    bindSource(source,req.body);
    const {catalog}=await readBrowserBuild(source,req.body.buildDirectory,hasKey);
    if(!matchesSession(await readProject(source.id),source))throw new Error('BROWSER_SCOPE_CHANGED');
    res.json(catalog);
  });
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
  const dispatch=(preview:boolean):RequestHandler<{id:string}>=>async(req,res)=>{
    const id=req.params.id;
    validId(id);
    if(!req.body||typeof req.body!=='object'||Array.isArray(req.body))throw new Error('INVALID_BROWSER_PLAN');
    if(pending.size||closing)throw new Error('BROWSER_BUSY');
    const controller=new AbortController();
    const done=execute(id,req.body,controller.signal,preview,req.socket.localPort);
    pending.set(id,{controller,done});
    const stop=()=>{if(!res.writableEnded)controller.abort();};
    res.on('close',stop);
    try{res.status(preview?200:201).json(await done);}
    finally{res.off('close',stop);pending.delete(id);}
  };
  app.post(base,dispatch(false));
  app.post('/api/projects/:id/browser-preview',dispatch(true));
  async function drain(){
    const jobs=[...pending.values()];
    jobs.forEach(job=>job.controller.abort());
    await Promise.allSettled(jobs.map(job=>job.done));
    await sessions.close();
  }
  return {close(){
    closing??=drain().finally(()=>{closing=undefined;});
    return closing;
  }};
}
