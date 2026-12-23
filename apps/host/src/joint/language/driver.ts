import {randomBytes} from 'node:crypto';
import type {Page} from 'playwright-core';
import type {ToolAction} from '@website-verification/contracts';
import type {JointRole,JointProof,LabAction,LabView,LanguagePlan,LabRecord} from '@website-verification/contracts/joint';
import {readJson} from '../../execution/http-json.js';
import {digest} from '../../projects/inspect.js';
import {LocalDriver,integer,object,list,requireEvidence,string,type DriverOptions,type Receipt} from '../driver.js';
import {measure,syncReached,type Values} from '../sync.js';
import {LabService} from './service.js';
import {checkbox,fill,preferenceControl,rowProjection,submit,unique,webRows} from './forms.js';
import type {Deployment} from './catalog.js';

const trace=()=>randomBytes(16).toString('hex');
const byId=(a:number,b:number)=>a-b;
function quote(key:string){
  requireEvidence(/^[a-zA-Z][a-zA-Z0-9_]{0,62}$/.test(key),'JOINT_CATALOG');
  return '"'+key+'"';
}
function at(route:string,id:number){
  requireEvidence(route.includes('{id}')&&Number.isSafeInteger(id)&&id>0,'JOINT_BINDING');
  return route.replace('{id}',String(id));
}
function integerId(v:unknown){
  const id=integer(v);requireEvidence(id>0,'JOINT_BINDING');return id;
}
function limitedText(x:unknown){
  const v=string(x);
  requireEvidence(v.length<=300,'JOINT_SENSITIVE');
  return v;
}
function projection(row:Values,keys:string[]){
  return Object.fromEntries(keys.map(k=>[k,row[k]??null]));
}

/** The executable vocabulary is intentionally small. Text is never run as
 * JavaScript, SQL, a path, an HTTP method, a shell command or a CSS selector. */
export class LanguageDriver extends LocalDriver<LanguagePlan>{
  private service:LabService;
  private seen=new Set<number>();
  private cookies=new Set<string>();
  private pageUsers=new Map<JointRole,number>();
  private documentKeys=new WeakMap<Page,string>();
  private held?:{page:Page;from:string;role:JointRole;id:number};
  protected override observationKey(p:Page){
    const key=this.documentKeys.get(p);this.documentKeys.delete(p);return key;
  }
  private deployment:Deployment;
  constructor(options:DriverOptions<LanguagePlan>,lab:Deployment,parent:string){
    super(options);
    this.service=new LabService(parent,lab,options.plan);
    this.deployment=lab;
  }
  protected prepare(){return this.service.start(false,this.options.signal);}
  protected shutdown(){return this.service.stop();}
  protected headers(){return {};}
  sensitive(value:string){return this.service.sensitive(value)||[...this.cookies].some(k=>value.includes(k));}

  private rowKeys(target:LabRecord){return Object.keys(target.values);}
  private row(raw:unknown,target:LabRecord,source:'db'|'api'):Values{
    const r=object(raw),record:Values={id:integerId(r.id)};
    for(const key of this.rowKeys(target)){
      const spec=this.plan.resource.fields[key]!;
      const value=r[source==='db'?spec.column:key];
      if(spec.kind==='flag'){
        if(source==='db'){requireEvidence(value===0||value===1);record[key]=value===1;}
        else{requireEvidence(typeof value==='boolean');record[key]=value;}
      }else record[key]=limitedText(value);
    }
    return record;
  }
  private stored(target:LabRecord,id:number){
    const {table,owner,fields}=this.plan.resource;
    const keys=['id',owner,...this.rowKeys(target).map(k=>fields[k]!.column)];
    const data=this.one(table,'SELECT '+keys.map(quote).join(',')+' FROM '+quote(table)+' WHERE "id"=? LIMIT 2',id);
    const values=this.row(data,target,'db');
    const author=this.plan.people.find(p=>this.service.account(p.role).id===data[owner]);
    requireEvidence(author,'JOINT_IDENTITY');
    return {stored:values,db:rowProjection(this.plan.display,values),owner:author.username,values:projection(values,this.rowKeys(target))};
  }
  private ids(){
    const {table}=this.plan.resource;
    return this.rows(table,'SELECT "id" FROM '+quote(table)+' ORDER BY "id" LIMIT 51').map(row=>integerId(row.id));
  }
  private fingerprint(){
    const {table,owner,fields}=this.plan.resource;
    const keys=[...new Set(this.plan.actions.flatMap(a=>Object.keys(a.target?.values??{})))];
    const columns=['id',owner,...keys.map(k=>fields[k]!.column)];
    return digest(this.rows(table,'SELECT '+columns.map(quote).join(',')+' FROM '+quote(table)+' ORDER BY "id" LIMIT 51'));
  }

  private async go(p:Page,role:JointRole,path:string){
    const url=this.origin+path;
    requireEvidence(path.startsWith('/')&&!path.includes('//')&&new URL(url).origin===this.origin,'JOINT_NETWORK');
    const key=trace();
    this.documentKeys.set(p,key);
    const response=await p.goto(url,{waitUntil:'load'});
    requireEvidence(response&&response.status()===200&&p.url()===url,'JOINT_FORM');
    this.log?.network.push({role,method:'GET',path,status:response.status()});
    const user=await this.service.proof(key,role,response.status());
    this.pageUsers.set(role,user);
    requireEvidence(await p.locator('input[type="password"]:visible').count()===0,'JOINT_IDENTITY');
  }
  protected async login(role:JointRole){
    const page=await this.context(role);
    const account=this.service.account(role),address=this.origin+this.plan.login;
    const response=await page.goto(address,{waitUntil:'load'});
    requireEvidence(response?.status()===200&&page.url()===address,'JOINT_IDENTITY');
    const form=await unique(page.locator('form[method="post" i]:has(input[type="password"])'));
    const url=new URL(await form.getAttribute('action')||page.url(),page.url());
    requireEvidence(url.href===address,'JOINT_IDENTITY');
    await (await unique(form.locator('input[name="username"]'))).fill(account.name);
    await (await unique(form.locator('input[type="password"]'))).fill(account.password);
    const [sent]=await Promise.all([
      submit(page,form,this.origin,this.plan.login),
      page.waitForURL(u=>u.origin===this.origin&&u.pathname!==this.plan.login,{waitUntil:'load'})
    ]);
    this.log?.network.push({role,method:'POST',...sent});
    requireEvidence([200,302,303].includes(sent.status),'JOINT_IDENTITY');
    const landing=new URL(page.url());
    requireEvidence(landing.origin===this.origin&&this.deployment.catalog.pages.includes(landing.pathname),'JOINT_IDENTITY');
    await this.go(page,role,landing.pathname);
    return page;
  }
  private async api(role:JointRole,path:string,method:'GET'|'POST'|'PATCH'='GET',body?:Values){
    const url=new URL(path,this.origin);
    requireEvidence(url.origin===this.origin&&path===url.pathname&&!url.search&&!url.hash&&!path.includes('//'),'JOINT_NETWORK');
    const valid=this.plan.resource.endpoints.some(e=>e.method===method&&e.path===path.replace(/\/[1-9]\d*(?=\/|$)/,'/{id}'));
    requireEvidence(valid,'JOINT_CATALOG');
    const cookies=await this.page(role).context().cookies(url.href);
    const csrf=cookies.find(k=>k.name===this.plan.csrf)?.value;
    for(const c of cookies)if(c.value.length>=12)this.cookies.add(c.value);
    requireEvidence(cookies.length>0&&(method==='GET'||csrf),'JOINT_IDENTITY');
    const key=trace();
    const headers={'accept':'application/json','cookie':cookies.map(x=>x.name+'='+x.value).join('; '),
      'x-jianshi-observation':key,...(method==='GET'?{}:{'X-CSRFToken':csrf!,origin:this.origin,referer:this.origin+'/'}),
      ...(body?{'content-type':'application/json'}:{})};
    const response=await fetch(url,{headers,method,redirect:'error',signal:AbortSignal.any([this.stop,AbortSignal.timeout(6000)]),
      ...(body?{body:JSON.stringify(body)}:{})});
    const received=performance.now(),status=response.status;
    this.log?.network.push({role,path,method,status});
    const user=await this.service.proof(key,role,status);
    const data=status===204?null:await readJson(response);
    return {data,status,received,user};
  }
  protected async identify(role:JointRole):Promise<JointProof>{
    const who=this.service.account(role),page=this.pageUsers.get(role),table=this.plan.userTable;
    const response=await this.api(role,this.plan.resource.collection);
    const db=this.one(table,'SELECT id,username,is_active,is_superuser,is_staff FROM '+quote(table)+' WHERE id=? LIMIT 2',who.id);
    requireEvidence(response.status===200&&response.user===who.id&&page===who.id&&db.id===who.id&&db.username===who.name&&
      db.is_active===1&&db.is_superuser===0&&db.is_staff===0,'JOINT_IDENTITY');
    if(this.log&&this.log.role===role)this.log.accountEvidence={page,api:response.user,database:who.id};
    return {web:who.name,api:who.name,database:who.name,userId:who.id};
  }
  private async readList(role:JointRole,view:LabView){
    const {data,status}=await this.api(role,view.api);
    requireEvidence(status===200);
    const envelope=object(data),items=list(envelope.results);
    requireEvidence(envelope.count===items.length&&envelope.next===null&&envelope.previous===null);
    const ids=items.map(x=>integerId(x.id)).sort(byId);
    requireEvidence(new Set(ids).size===ids.length);
    return {ids,items};
  }
  private async listing(role:JointRole,p:Page,view:LabView){
    requireEvidence(p.url()===this.origin+view.page,'JOINT_FORM');
    const [webData,apiData]=await Promise.all([webRows(p,this.plan,this.deployment.catalog.pages),this.readList(role,view)]);
    const webIds=webData.rows.map(x=>integerId(x.id)).sort(byId),apiIds=apiData.ids;
    return {webData,apiData,webIds,apiIds};
  }
  private async snapshot(role:JointRole,p:Page,target:LabRecord,view:LabView,id:number){
    const {webData,apiData,webIds,apiIds}=await this.listing(role,p,view);
    const web=webData.rows.find(x=>x.id===id)??null;
    const entry=apiData.items.find(x=>x.id===id);
    const selected=entry?this.row(entry,target,'api'):null;
    const api=selected?rowProjection(this.plan.display,selected):null;
    const apiValues=selected?projection(selected,this.rowKeys(target)):null;
    return {web,api,apiValues,webVisible:web!==null,apiVisible:api!==null,webIds,apiIds,webCount:webIds.length,apiCount:apiIds.length,
      marker:webData.marker,...this.stored(target,id)};
  }

  private async option(a:LabAction){
    const p=this.page(a.role),label=a.option!,path=a.page!;
    await this.go(p,a.role,path);
    const control=()=>preferenceControl(p,this.plan,label);
    const input=await unique(control());
    const field=await input.getAttribute('name');
    requireEvidence(field&&/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(field)&&
      !/public|guest|external|anonymous|admin|export|invite|notify|password|billing|webhook/i.test(field),'JOINT_FORM');
    const form=await unique(input.locator('xpath=ancestor::form[1]'));
    requireEvidence(!await input.isChecked(),'JOINT_FORM');
    await checkbox(input,true);
    const selected=await input.isChecked();
    const sent=await submit(p,form,this.origin,'settings');
    this.log?.network.push({role:a.role,method:'POST',...sent});
    requireEvidence([200,302,303].includes(sent.status),'JOINT_FORM');
    await p.waitForLoadState('load');
    await this.go(p,a.role,path);
    const saved=await unique(control());
    requireEvidence(await saved.getAttribute('name')===field,'JOINT_FORM');
    const persisted=await saved.isChecked();
    return {selected,persisted,field};
  }
  private async formWrite(a:LabAction,id?:number){
    const p=this.page(a.role),path=id?at(a.page!,id):a.page!;
    await this.go(p,a.role,path);
    const form=await unique(p.locator('form[method="post" i]').filter({has:p.locator('[name="'+Object.keys(a.data!)[0]+'"]')}));
    await fill(form,a.data!);
    await this.capture(p,a.id+'-form');
    const lists=[...new Set(this.plan.actions.flatMap(x=>x.view?[x.view.page]:[]))];
    const sent=await submit(p,form,this.origin,path,lists);
    this.log?.network.push({role:a.role,method:'POST',...sent});
    requireEvidence([200,302,303].includes(sent.status),'JOINT_FORM');
    if(sent.status!==200)await p.waitForURL(u=>u.origin===this.origin&&u.pathname!==path,{waitUntil:'load'});
    return sent.status;
  }
  private async detail(target:LabRecord,id:number){
    const path=at(this.plan.resource.endpoints.find(e=>e.operation==='retrieve'&&e.method==='GET')!.path,id);
    const {status,data}=await this.api(target.author,path);
    requireEvidence(status===200);
    return this.row(data,target,'api');
  }
  private async create(a:LabAction){
    const target=a.target!,before=this.ids();
    requireEvidence(before.length===this.seen.size&&before.every(id=>this.seen.has(id)),'JOINT_BINDING');
    let receiptId:number|undefined,code:number;
    if(a.endpoint){
      const {status,data}=await this.api(a.role,a.endpoint.path,'POST',a.data);
      code=status;
      requireEvidence(status===201,'JOINT_BINDING');
      receiptId=integerId(object(data).id);
    }else code=await this.formWrite(a);
    const after=this.ids();
    const diff=after.filter(id=>!this.seen.has(id));
    requireEvidence(diff.length===1&&before.every(id=>after.includes(id)),'JOINT_BINDING');
    const id=diff[0]!;
    requireEvidence(receiptId===undefined||receiptId===id,'JOINT_BINDING');
    const author=this.service.account(a.role);
    const rows=await this.readList(a.role,a.view!);
    requireEvidence(rows.ids.includes(id),'JOINT_BINDING');
    const stored=this.stored(target,id);
    requireEvidence(stored.owner===author.name,'JOINT_BINDING');
    const detail=await this.detail(target,id);
    requireEvidence(detail.id===id,'JOINT_BINDING');
    let web;
    if(!a.endpoint){
      const page=this.page(a.role);
      await this.go(page,a.role,a.view!.page);
      const data=await webRows(page,this.plan,this.deployment.catalog.pages);
      web=data.rows.find(row=>row.id===id)??null;
      await this.capture(page,a.id+'-saved');
    }
    this.seen.add(id);
    return {accepted:true,id,code,added:after.length-before.length,fresh:!before.includes(id),
      beforeIds:before,afterIds:after,personalIds:rows.ids,detail,...stored,...(web!==undefined?{web}:{})};
  }
  private async change(a:LabAction,r:Receipt,id:number){
    const authored=a.target!,watch=a.watch;
    let held:Page|undefined;
    let retained:Values|undefined;
    const baseline=this.stored(authored,id);
    requireEvidence(baseline.owner===this.service.account(a.role).name,'JOINT_IDENTITY');
    if(watch){
      r.observer=await this.identify(watch.role);
      const prior=this.held;
      requireEvidence(prior&&prior.role===watch.role&&prior.from===watch.from&&prior.id===id&&
        !prior.page.isClosed()&&prior.page.context()===this.page(watch.role).context(),'JOINT_BINDING');
      held=prior.page;
      const before=await this.snapshot(watch.role,held,authored,watch.view,id);
      requireEvidence(before.web&&before.api&&digest(before.web)===digest(before.db)&&digest(before.api)===digest(before.db),
        'JOINT_INCOMPLETE');
      requireEvidence(before.db[watch.field]!==a.data![watch.field],'JOINT_INCOMPLETE');
      retained={from:watch.from,field:watch.field,role:watch.role,web:before.web,api:before.api,db:before.db};
      await this.capture(held,'hold-page');
    }
    let received=0,code:number;
    if(a.endpoint){
      const result=await this.api(a.role,at(a.endpoint.path,id),a.endpoint.method,a.kind==='command'?undefined:a.data);
      code=result.status;received=result.received;
      requireEvidence(code===200||code===204&&a.kind==='command','JOINT_EVIDENCE');
      if(code===200)requireEvidence(integerId(object(result.data).id)===id,'JOINT_BINDING');
    }else code=await this.formWrite(a,id);
    const saved={accepted:true,code,before:baseline.values};
    if(watch&&held){
      const page=held;
      requireEvidence(retained,'JOINT_BINDING');
      const measured=await measure(this.plan.sync,received,this.stop,r.samples=[],async reload=>{
        if(reload)await this.go(page,watch.role,watch.view.page);
        const [snapshot,detail]=await Promise.all([this.snapshot(watch.role,page,authored,watch.view,id),this.detail(authored,id)]);
        requireEvidence(!this.problem,'JOINT_NETWORK');
        return {...snapshot,detail,...saved,retained,bound:id};
      },v=>syncReached(this.options.program.spec,v));
      await this.capture(page,'measured-page');
      await page.close();this.held=undefined;
      return measured;
    }
    const result={...saved,...this.stored(authored,id),detail:await this.detail(authored,id)};
    if(!a.endpoint)await this.capture(this.page(a.role),a.id+'-saved');
    return result;
  }
  private async denied(a:LabAction,r:Receipt,id:number){
    const target=a.target!,before=this.fingerprint();
    const response=await this.api(a.role,at(a.endpoint!.path,id));
    const {status,data}=response;
    this.rejected(r,status);
    // 401 and transport faults do not prove record isolation. Retain neither
    // error bodies nor data returned to the wrong actor.
    const body=object(data);
    const disclosed=Object.keys(body).some(k=>k==='id'||k in target.values)||
      Object.values(target.values).some(v=>typeof v==='string'&&v.length>=2&&JSON.stringify(body).includes(v));
    return {status,denied:status===403||status===404,disclosed,unchanged:before===this.fingerprint(),...this.stored(target,id)};
  }
  private tally(){
    const {table,owner}=this.plan.resource;
    const rows=this.rows(table,'SELECT "id",'+quote(owner)+' FROM '+quote(table)+' ORDER BY "id" LIMIT 51');
    const ids=rows.map(row=>integerId(row.id));
    const owners=Object.fromEntries(this.plan.people.map(p=>[p.username,rows.filter(row=>row[owner]===this.service.account(p.role).id).length]));
    const allCreated=ids.length===this.seen.size&&ids.every(id=>this.seen.has(id))&&
      Object.values(owners).reduce((sum,n)=>sum+n,0)===rows.length;
    return {total:ids.length,ids,owners,allCreated};
  }
  private async restart(){
    const snapshotBefore=this.fingerprint();
    for(const c of this.contexts.values())await c.close();
    this.contexts.clear();this.pages.clear();this.pageUsers.clear();
    this.db!.close();this.db=undefined;
    await this.service.stop();
    const next=await this.service.start(true,this.stop);
    this.origin=next.origin;
    await this.openStore(next.database);
    const identities:string[]=[];
    for(const p of this.plan.people){
      await this.login(p.role);
      identities.push((await this.identify(p.role)).api);
    }
    return {snapshotBefore,snapshotAfter:this.fingerprint(),identities,integrity:string(this.one('integrity','PRAGMA integrity_check').integrity_check)};
  }
  protected async performStep(action:ToolAction,r:Receipt):Promise<Values>{
    const a=this.plan.actions.find(a=>a.id===action.stepId)!;
    const id=r.link?integerId(r.link.id):0;
    r.route=a.page?(id?at(a.page,id):a.page):a.view?.page;
    switch(a.kind){
      case 'option':return this.option(a);
      case 'restart':return this.restart();
      case 'tally':return this.tally();
      case 'create':return this.create(a);
      case 'modify':case 'command':return this.change(a,r,id);
      case 'denied':return this.denied(a,r,id);
      case 'list':{
        const page=this.page(a.role);
        await this.go(page,a.role,a.view!.page);
        const {webData,webIds,apiIds}=await this.listing(a.role,page,a.view!);
        const db=this.tally();
        const allCreated=db.allCreated&&[...webIds,...apiIds].every(id=>db.ids.includes(id));
        await this.capture(page,a.id+'-list');
        return {...db,webIds,apiIds,webCount:webIds.length,apiCount:apiIds.length,marker:webData.marker,allCreated};
      }
      case 'observe':{
        // Keep the actual browser tab that established the precondition.
        // Visits to a different page later on must never replace that tab.
        const keep=this.plan.actions.some(x=>x.watch?.from===a.id);
        const account=this.page(a.role);
        const page=keep?await account.context().newPage():account;
        await this.go(page,a.role,a.view!.page);
        if(keep)this.held={page,from:a.id,role:a.role,id};
        const result=await this.snapshot(a.role,page,a.target!,a.view!,id);
        await this.capture(page,a.id+'-view');
        return result;
      }
      default:throw Error('JOINT_CORE');
    }
  }
}
