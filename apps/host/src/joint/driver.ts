import {DatabaseSync,type SQLInputValue} from 'node:sqlite';
import {lstat} from 'node:fs/promises';
import type {Browser,BrowserContext,Page} from 'playwright-core';
import type {Json,ToolAction} from '@website-verification/contracts';
import type {RunPlan,JointPlan,JointProof,JointReceipt,JointRole} from '@website-verification/contracts/joint';
import {launchEdge} from '../browser/edge.js';
import {readJson} from '../execution/http-json.js';
import {noSourceLinks} from '../projects/inspect.js';
import {measure,syncReached,type Values} from './sync.js';
import type {JointProgram} from './program.js';

export function requireEvidence(v:unknown,code='JOINT_INCOMPLETE'):asserts v{
  if(!v)throw new Error(code);
}
export function object(v:unknown):Record<string,unknown>{
  requireEvidence(v&&typeof v==='object'&&!Array.isArray(v));return v as Record<string,unknown>;
}
export function list(x:unknown){
  requireEvidence(Array.isArray(x)&&x.length<=50);return x.map(object);
}
export function integer(x:unknown){
  requireEvidence(typeof x==='number'&&Number.isSafeInteger(x)&&x>=0);return x;
}
export function string(x:unknown){
  requireEvidence(typeof x==='string'&&x.length<=512&&!/[\x00-\x1f]/.test(x));return x;
}
export const tidy=(x:string)=>x.replace(/\s+/gu,' ').trim();
export interface DriverOptions<P extends RunPlan=JointPlan>{
  id:string;projectId:string;program:JointProgram;plan:P;signal:AbortSignal;
  saveImage:(name:string,bytes:Buffer)=>Promise<{name:string;sha256:string}>;
}
export type Endpoint={origin:string;database:string;instanceId:string};
export type Receipt=JointReceipt;
export interface Driver{
  start():Promise<{instanceId:string;browser:string}>;
  perform(action:ToolAction,r:Receipt,signal:AbortSignal):Promise<Values>;
  close(completed:boolean):Promise<void>;
  sensitive(value:string):boolean;
}
export abstract class LocalDriver<P extends RunPlan=JointPlan> implements Driver {
  protected browser?:Browser;
  protected readonly pages=new Map<JointRole,Page>();
  protected readonly contexts=new Map<JointRole,BrowserContext>();
  protected db?:DatabaseSync;
  protected origin='';
  protected problem=false;
  protected stop!:AbortSignal;
  protected log?:Receipt;
  readonly plan:P;
  constructor(protected readonly options:DriverOptions<P>){this.plan=options.plan;}
  protected abstract prepare():Promise<Endpoint>;
  protected abstract shutdown(completed:boolean):Promise<void>;
  protected abstract login(role:JointRole):Promise<Page>;
  protected abstract identify(role:JointRole):Promise<JointProof>;
  protected abstract performStep(action:ToolAction,r:Receipt):Promise<Values>;
  protected abstract headers(role:JointRole):Record<string,string>;
  abstract sensitive(value:string):boolean;

  protected async openStore(file:string){
    await noSourceLinks(file);
    const info=await lstat(file);
    requireEvidence(info.isFile()&&info.nlink===1);
    this.db=new DatabaseSync(file,{readOnly:true,allowExtension:false,enableDoubleQuotedStringLiterals:false});
    this.db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=1000;');
  }
  async start(){
    this.stop=this.options.signal;
    this.stop.throwIfAborted();
    const endpoint=await this.prepare();
    requireEvidence(/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(endpoint.origin));
    this.origin=endpoint.origin;
    await this.openStore(endpoint.database);
    this.stop.throwIfAborted();
    this.browser=await launchEdge();
    this.stop.addEventListener('abort',this.cancel,{once:true});
    this.stop.throwIfAborted();
    return {browser:this.browser.version(),instanceId:endpoint.instanceId};
  }
  private cancel=()=>{void this.browser?.close().catch(()=>{});};
  async close(completed:boolean){
    this.options.signal.removeEventListener('abort',this.cancel);
    try{await this.browser?.close();}
    finally{
      try{this.db?.close();this.db=undefined;}
      finally{await this.shutdown(completed);}
    }
  }
  protected observationKey(_p:Page):string|undefined{return undefined;}
  protected async context(role:JointRole){
    this.stop.throwIfAborted();
    await this.contexts.get(role)?.close();
    const c=await this.browser!.newContext({viewport:{width:1280,height:920},locale:'en-US',serviceWorkers:'block',acceptDownloads:false});
    c.setDefaultTimeout(6000);
    this.contexts.set(role,c);
    c.on('page',page=>page.on('pageerror',()=>{this.problem=true;}));
    await c.routeWebSocket('**/*',async ws=>{this.problem=true;await ws.close().catch(()=>{});});
    await c.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==this.origin||url.username||url.password||this.stop.aborted||
         !['GET','POST','PUT','PATCH','HEAD'].includes(request.method())){
        this.problem=true;await route.abort().catch(()=>{});return;
      }
      // Enrolled Django forms may redirect within the same isolated service.
      // Developer sample copies continue to disallow redirects.
      try{
        if(this.plan.site==='gitea')await route.continue();
        else{
          const observation=this.plan.site==='language'&&request.isNavigationRequest()?this.observationKey(request.frame().page()):undefined;
          const response=await route.fetch({maxRedirects:0,timeout:6000,...(observation?
            {headers:{...request.headers(),'x-jianshi-observation':observation}}:{})});
          try{
            const redirect=response.status()>=300&&response.status()<400&&
              !(this.plan.site==='language'&&response.status()===304&&!response.headers().location);
            const next=response.headers().location;
            const safe=this.plan.site==='language'&&next&&new URL(next,url).origin===this.origin&&
              !new URL(next,url).username&&!new URL(next,url).password;
            if(redirect&&!safe){this.problem=true;await route.abort();}
            else await route.fulfill({response});
          }finally{await response.dispose();}
        }
      }catch{if(!this.stop.aborted&&!c.pages().every(p=>p.isClosed()))this.problem=true;await route.abort().catch(()=>{});}
    });
    const page=await c.newPage();this.pages.set(role,page);return page;
  }
  protected page(role:JointRole){
    const p=this.pages.get(role);
    requireEvidence(p&&!p.isClosed()&&new URL(p.url()).origin===this.origin,'JOINT_IDENTITY');
    return p;
  }
  protected rows(table:string,sql:string,...args:SQLInputValue[]){
    this.stop.throwIfAborted();
    const rows=this.db!.prepare(sql).all(...args);
    this.log?.queries.push({table,rows:rows.length});
    requireEvidence(rows.length<=50);
    return rows;
  }
  protected one(table:string,sql:string,...args:SQLInputValue[]){
    const rows=this.rows(table,sql,...args);
    requireEvidence(rows.length===1);return rows[0]!;
  }
  protected async request(role:JointRole,path:string,method='GET',body?:Values){
    this.stop.throwIfAborted();
    const url=new URL(path,this.origin);
    requireEvidence(path.startsWith('/')&&url.origin===this.origin&&!url.username&&!url.password);
    const res=await fetch(url,{method,redirect:'error',signal:AbortSignal.any([this.stop,AbortSignal.timeout(6000)]),
      headers:{accept:'application/json',...this.headers(role),...(body?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
    const received=performance.now();
    // Retain the public filter and page numbers, never arbitrary query data.
    const query=this.plan.site==='gitea'&&/^\?state=(open|closed|all)&type=issues&limit=\d+&page=\d+$/.test(url.search)?url.search:'';
    this.log?.network.push({role,method,path:url.pathname+query,status:res.status});
    let data:unknown=null;
    // Gitea replies to a forbidden title change with 403 and an empty body.
    if(res.status===403&&method==='PATCH'&&this.plan.site==='gitea'&&!res.headers.has('content-type')){
      const body=res.body?.getReader();
      if(body)try{requireEvidence((await body.read()).done);}finally{await body.cancel();}
    }else if(res.status!==204)data=await readJson(res);
    requireEvidence(res.status<500,'JOINT_EVIDENCE');
    return {data,status:res.status,received,headers:res.headers};
  }
  protected async success(role:JointRole,path:string,method='GET',body?:Values){
    const res=await this.request(role,path,method,body);
    requireEvidence(res.status>=200&&res.status<300,'JOINT_EVIDENCE');return res;
  }
  protected rejected(r:Receipt,status:number){
    requireEvidence(status>=200&&status<500);
    r.acceptance=status>=400?'rejected':'accepted';
    return {status};
  }
  protected async capture(p:Page,name:string){
    if(!this.log)return;
    requireEvidence(/^[a-zA-Z0-9_-]+$/.test(name)&&new URL(p.url()).origin===this.origin);
    requireEvidence(!await p.locator('input[type=password]:visible').count(),'JOINT_SENSITIVE');
    const bytes=await p.screenshot({animations:'disabled',timeout:4500});
    (this.log.images??=[]).push(await this.options.saveImage(name,bytes));
  }
  protected async sample(r:Receipt,when:number,saved:Json,read:(refresh:boolean)=>Promise<Values>){
    return measure(this.plan.sync,when,this.stop,r.samples=[],async reload=>{
      const snapshot=await read(reload);
      requireEvidence(!this.problem,'JOINT_NETWORK');
      return {...snapshot,saved,bound:r.link!.id};
    },v=>syncReached(this.options.program.spec,v));
  }
  async perform(action:ToolAction,r:Receipt,signal:AbortSignal){
    this.stop=signal;this.log=r;
    signal.throwIfAborted();
    requireEvidence(!this.problem,'JOINT_NETWORK');
    if(action.operationId==='login')await this.login(r.role);
    r.identity=await this.identify(r.role);
    signal.throwIfAborted();
    const result=action.operationId==='login'?{...r.identity}:await this.performStep(action,r);
    signal.throwIfAborted();
    requireEvidence(!this.problem,'JOINT_NETWORK');
    if(action.operationId!=='login')await this.identify(r.role);
    if(r.acceptance==='unknown')r.acceptance='accepted';
    r.complete=true;
    return {...result,...(r.link?{bound:r.link.id}:{})};
  }
}
