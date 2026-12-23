import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {Express} from 'express';
import type {LabVersionInfo,LabLibrary,LabInspection} from '@website-verification/contracts/joint';
import {ArtifactStore,validId} from '../../artifacts/store.js';
import type {SourceProject} from '../../discovery/store.js';
import {digest,noSourceLinks} from '../../projects/inspect.js';
import {sameSource,requireScope} from '../target.js';
import {catalogName,deployment,requireLabScope,type Deployment} from './catalog.js';
import {trustedDirectory,interpreter,inspectLab,stageLab,agentDigest,catalogAt,registrationError,type Inspection} from './lab-files.js';

type Registered=LabVersionInfo&{pythonHash:string;runner:string};
interface Library extends LabLibrary {projectId:string;root:string;versions:Registered[]}
interface Pending {
  state:SourceProject;revision:number;expires:number;directory:string;python:string;pythonHash:string;runner:string;
  plan:Inspection;ready?:Registered;
}
interface Options {
  read:(id:string)=>Promise<SourceProject>;
  pick:(signal:AbortSignal)=>Promise<string|null>;
  busy:()=>boolean;
  reset:(id:string)=>void;
}
function publicVersion({pythonHash,runner,...version}:Registered):LabVersionInfo{return version;}
function view(state:Library):LabLibrary{
  return {revision:state.revision,active:state.active,versions:state.versions.map(publicVersion)};
}
const scopeKeys=['expectedRevision','snapshotId','scopeHash','revision'];
function exact(body:Record<string,unknown>,keys:string[]){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!scopeKeys.includes(k)&&!keys.includes(k)))
    throw registrationError();
}
export function labLibrary(directory:string){
  const store=new ArtifactStore(join(directory,'joint-labs'));
  const location=(project:string,version:string)=>{
    validId(project);validId(version);return join(store.directory,project,version);
  };
  async function state(project:SourceProject):Promise<Library>{
    validId(project.id);
    try{
      const data=await store.read<Library>(project.id+'.json');
      if(data.projectId!==project.id||data.root!==project.directory||!Number.isSafeInteger(data.revision)||data.revision<1||
        !Array.isArray(data.versions)||!data.versions.some(v=>v.id===data.active))throw registrationError();
      return data;
    }catch(e){
      if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;
      return {projectId:project.id,root:project.directory,revision:0,versions:[]};
    }
  }
  async function verify(project:SourceProject,v:Registered){
    const target=location(project.id,v.id);
    await noSourceLinks(target);
    const env=await interpreter(v.python,v.directory);
    if(env.hash!==v.pythonHash||env.python!==v.python||await agentDigest()!==v.runner)throw registrationError();
    const {catalog,catalogHash}=await catalogAt(target);
    if(v.catalogHash!==catalogHash||catalog.fileCount!==v.fileCount)throw registrationError();
    return {catalog,catalogHash,directory:target,python:env.python,
      sourceHash:digest({artifact:catalogHash,runner:v.runner,versions:catalog.versions}),
      files:[catalogName,'application/ · '+catalog.fileCount+' 个已登记程序文件']};
  }
  async function resolve(project:SourceProject):Promise<Deployment>{
    requireLabScope(project);
    const current=await state(project);
    if(!current.active)return deployment(project); // Existing operator-supplied environment.
    const v=current.versions.find(v=>v.id===current.active)!;
    try{
      return {...await verify(project,v),version:{id:v.id,revision:current.revision,createdAt:v.createdAt,catalogHash:v.catalogHash}};
    }catch{throw registrationError();}
  }
  return {state,verify,resolve,store,location};
}

// Absolute paths, executable selection and digests never come from a request
// body. Only native folder selections or a previously enrolled source are used.
export function mountLabLibrary(app:Express,directory:string,options:Options){
  const library=labLibrary(directory),pending=new Map<string,Pending>();
  const base='/api/projects/:id/joint-labs';
  let task:Promise<unknown>|undefined,controller:AbortController|undefined;
  const reject=()=>{throw registrationError();};
  const check=async(s:SourceProject,revision:number,signal:AbortSignal)=>{
    if(signal.aborted||options.busy()||!sameSource(s,await options.read(s.id))||(await library.state(s)).revision!==revision)reject();
  };
  app.get(base,async(req,res)=>res.json(view(await library.state(await options.read(req.params.id)))));
  app.post(base+'/:action',async(req,res)=>{
    if(task||options.busy())throw new Error('JOINT_BUSY');
    const owner=new AbortController();
    controller=owner;
    const {signal}=owner;
    res.once('close',()=>{if(!res.writableEnded)owner.abort();});
    async function run(){
      const {id,action}=req.params,body=req.body;
      if(typeof id!=='string'||typeof action!=='string')throw registrationError();
      validId(id);
      const project=await options.read(id);
      requireLabScope(project);
      exact(body,action==='inspect'?['reuse','newEnvironment','settings']:action==='activate'?['versionId','token','confirmed']:['token','confirmed']);
      requireScope(project,body);
      const data=await library.state(project);
      if(data.revision!==body.revision)reject();
      const current=data.versions.find(v=>v.id===data.active);
      for(const [token,item] of pending)if(item.expires<=Date.now())pending.delete(token);
      function remember(ticket:Pending){
        for(const [token,t] of pending)if(t.state.id===id)pending.delete(token);
        if(pending.size>=24)pending.delete(pending.keys().next().value!);
        const token=randomUUID();pending.set(token,ticket);
        return {token,expiresAt:new Date(ticket.expires).toISOString()};
      }
      if(action==='inspect'){
        if(body.reuse!==undefined&&typeof body.reuse!=='boolean'||body.newEnvironment!==undefined&&typeof body.newEnvironment!=='boolean'||
          body.settings!==undefined&&typeof body.settings!=='string'||body.reuse&&!current)reject();
        const choose=async()=>{
          const choice=await options.pick(signal);
          if(!choice||signal.aborted)throw new Error('JOINT_PICK_CANCELLED');
          return choice;
        };
        const root=await trustedDirectory(body.reuse?current!.directory:await choose());
        const plan=await inspectLab(root,body.settings?.trim()||undefined);
        const selected=body.newEnvironment?await choose():current?.python||process.env.JIANSHI_LAB_PYTHON||await choose();
        const {python,hash}=await interpreter(selected,root);
        const ticket={state:project,revision:data.revision,expires:Date.now()+600000,directory:root,plan,python,pythonHash:hash,runner:await agentDigest()};
        await check(project,data.revision,signal);
        const info:LabInspection={...remember(ticket),directory:root,python,kind:plan.kind,settings:plan.settings,fileCount:plan.fileCount,
          payloadHash:plan.payloadHash,...(plan.kind==='catalog'?{resources:plan.resources}:{})};
        return info;
      }
      if(body.confirmed!==true)throw new Error('JOINT_CONSENT');
      const take=()=>{
        validId(body.token);
        const ticket=pending.get(body.token);
        if(!ticket||ticket.expires<=Date.now()||!sameSource(ticket.state,project)||data.revision!==ticket.revision)throw registrationError();
        pending.delete(body.token);
        return ticket;
      };
      if(action==='prepare'){
        const ticket=take();
        if(ticket.ready||ticket.runner!==await agentDigest()||(await interpreter(ticket.python,ticket.directory)).hash!==ticket.pythonHash)reject();
        const version=randomUUID();
        const {catalog,catalogHash}=await stageLab(ticket.directory,library.location(id,version),ticket.python,ticket.plan,signal);
        const ready:Registered={id:version,createdAt:new Date().toISOString(),catalogHash,fileCount:catalog.fileCount,
          settings:catalog.settings,resources:catalog.resources.map(r=>r.name),directory:ticket.directory,kind:ticket.plan.kind,
          python:ticket.python,pythonHash:ticket.pythonHash,runner:ticket.runner};
        await check(project,data.revision,signal);
        return {...remember({...ticket,ready,expires:Date.now()+600000}),version:publicVersion(ready)};
      }
      if(action!=='activate'||(body.versionId===undefined)===(body.token===undefined))reject();
      const v=body.token!==undefined?take().ready:data.versions.find(v=>v.id===body.versionId);
      if(!v)throw registrationError();
      await library.verify(project,v);
      await check(project,data.revision,signal);
      if(!data.versions.some(x=>x.id===v.id))data.versions.push(v);
      data.active=v.id;data.revision++;
      await library.store.write(id+'.json',data);
      options.reset(id);
      return view(data);
    }
    const current=task=run();
    try{res.json(await current);}catch(e){
      const code=e instanceof Error?e.message:'';
      if(/^(?:JOINT_[A-Z_]+|FOLDER_PICKER_[A-Z_]+|INVALID_ID|PROJECT_NOT_FOUND)$/.test(code))throw e;
      throw registrationError();
    }finally{if(task===current){task=undefined;controller=undefined;}}
  });
  return {resolve:library.resolve,busy:()=>!!task,async close(){pending.clear();controller?.abort();await task?.catch(()=>{});pending.clear();}};
}
