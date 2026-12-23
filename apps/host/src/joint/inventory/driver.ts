import type {ToolAction,Json} from '@website-verification/contracts';
import type {InventoryPlan,JointRole} from '@website-verification/contracts/joint';
import type {Page} from 'playwright-core';
import {LocalDriver,requireEvidence,object,integer,list,string,type DriverOptions,type Receipt} from '../driver.js';
import {InventoryService} from './service.js';
import type {InventoryTarget} from './target.js';

const quoted=(id:string)=>{
  requireEvidence(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(id),'JOINT_NODE');
  return '"'+id+'"';
};
function numeric(value:string){
  requireEvidence(/^(?:0|[1-9]\d{0,8})$/.test(value));return integer(Number(value));
}
function row(value:unknown){
  const v=object(value);
  return {id:integer(v.id),owner:string(v.owner),quantity:integer(v.quantity),state:string(v.state)};
}
function snapshot(rows:ReturnType<typeof row>[],stock:number,id?:number){
  requireEvidence(rows.length<=50);
  const matches=rows.filter(r=>r.id===id);
  requireEvidence(matches.length<=1);
  return {...(matches[0]??{id:null,owner:null,quantity:null,state:null}),count:rows.length,stock};
}

export class InventoryDriver extends LocalDriver<InventoryPlan>{
  private readonly service:InventoryService;
  private readonly sessions=new Map<JointRole,string>();
  private submission?:{key:string;quantity:number};
  constructor(options:DriverOptions<InventoryPlan>,target:InventoryTarget,directory:string){
    super(options);this.service=new InventoryService(directory,target,this.plan);
  }
  protected prepare(){return this.service.start(this.options.signal);}
  protected async shutdown(){
    try{await this.service.stop();}finally{this.sessions.clear();this.submission=undefined;}
  }
  sensitive(raw:string){
    return this.service.sensitive(raw)||[...this.sessions.values()].some(v=>raw.includes(v))||!!this.submission&&raw.includes(this.submission.key);
  }
  private get api(){return this.plan.adapter.routes;}
  protected headers(role:JointRole){
    const access=this.sessions.get(role);
    requireEvidence(access,'JOINT_IDENTITY');
    return {authorization:'Bearer '+access};
  }
  private async send(p:Page,path:string,method:string,trigger:()=>Promise<unknown>){
    const [response]=await Promise.all([p.waitForResponse(r=>r.url()===this.origin+path&&r.request().method()===method),trigger()]);
    this.log?.network.push({path,method,status:response.status(),role:this.log.role});
    requireEvidence(response.ok(),'JOINT_EVIDENCE');
    const data=object(await response.json());
    await p.locator('#workspace[data-ready="true"]').waitFor();
    return {data,code:response.status(),request:response.request()};
  }
  protected async login(role:JointRole){
    const p=await this.context(role),user=this.service.account(role);
    await p.goto(this.origin+this.api.page);
    await p.fill('#username',user.username);await p.fill('#password',user.password);
    const {data}=await this.send(p,this.api.login,'POST',()=>p.locator('#login button').click());
    const access=string(data.access);
    requireEvidence(access.length>=16&&![...this.sessions.values()].includes(access),'JOINT_IDENTITY');
    this.sessions.set(role,access);
    return p;
  }
  protected async identify(role:JointRole){
    const p=this.page(role),user=this.service.account(role),u=this.plan.adapter.users;
    const web=await p.locator('#actor').innerText();
    const roleValue=await p.locator('#role').getAttribute('data-value');
    const me=object((await this.success(role,this.api.viewer)).data);
    const db=this.one(u.table,'SELECT '+quoted(u.id)+' AS id, '+quoted(u.username)+' AS name, '+quoted(u.role)+' AS role FROM '+
      quoted(u.table)+' WHERE '+quoted(u.username)+'=?',user.username);
    requireEvidence([web,me.id,me.username,db.id,db.name].every(v=>v===user.username)&&[roleValue,me.role,db.role].every(v=>v===user.role),'JOINT_IDENTITY');
    return {web,api:user.username,database:user.username,userId:user.username};
  }
  private async refresh(p:Page){
    await this.send(p,this.api.list,'GET',()=>p.locator('#refresh').click());
  }
  private async read(role:JointRole,r:Receipt,id?:number){
    const p=this.page(role);
    await this.refresh(p);
    if(r.role!==role)r.observer=await this.identify(role);
    const raw=await p.locator('#records tr').evaluateAll(items=>items.map(element=>{
      const value=(key:string)=>(element.querySelector('[data-field="'+key+'"]') as HTMLElement|null)?.innerText;
      return {id:value('id'),owner:value('owner'),quantity:value('quantity'),state:value('state')};
    }));
    const visible=raw.map(v=>row({...v,id:numeric(string(v.id)),quantity:numeric(string(v.quantity))}));
    const web=snapshot(visible,numeric(await p.locator('#stock').innerText()),id);
    const data=object((await this.success(role,this.api.list)).data);
    const api=snapshot(list(data.records).map(row),integer(data.stock),id);
    const {stock:s,requests:t}=this.plan.adapter;
    const stock=integer(this.one(s.table,'SELECT '+quoted(s.available)+' AS stock FROM '+quoted(s.table)).stock);
    const stored=this.rows(t.table,'SELECT '+quoted(t.id)+' AS id, '+quoted(t.owner)+' AS owner, '+quoted(t.quantity)+
      ' AS quantity, '+quoted(t.state)+' AS state FROM '+quoted(t.table)+' LIMIT 51');
    const db=snapshot(stored.map(row),stock,id);
    await this.capture(p,r.step+'-page');
    return {web,api,db};
  }
  private keyMatches(id:number){
    const t=this.plan.adapter.requests;
    const rows=this.rows(t.table,'SELECT '+quoted(t.id)+' AS id FROM '+quoted(t.table)+' WHERE '+quoted(t.key)+'=?',this.submission!.key);
    return rows.length===1&&rows[0]?.id===id;
  }
  protected async performStep(action:ToolAction,r:Receipt):Promise<Record<string,Json>>{
    const p=this.page(r.role),id=r.link?.id;
    const [,,submit,,forbid,decide]=this.plan.ir.steps;
    if(action.operationId==='initial')return this.read(r.role,r);
    if(action.operationId==='submit'){
      await p.fill('#quantity',String(submit.quantity));
      const {data,code,request}=await this.send(p,this.api.submit,'POST',()=>p.locator('#apply button').click());
      const input=object(request.postDataJSON());
      requireEvidence(Object.keys(input).sort().join(',')==='key,quantity'&&input.quantity===submit.quantity&&
        typeof input.key==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.key));
      this.submission={key:input.key,quantity:submit.quantity};
      const created=integer(data.id);
      requireEvidence(created>0);
      return {id:created,code,keyMatches:this.keyMatches(created),...await this.read(r.role,r,created)};
    }
    requireEvidence(this.submission&&typeof id==='number','JOINT_BINDING');
    if(action.operationId==='repeat'){
      const {data,status}=await this.success(r.role,this.api.submit,'POST',this.submission);
      return {code:status,id:integer(object(data).id),keyMatches:this.keyMatches(id),...await this.read(r.role,r,id)};
    }
    if(action.operationId==='forbid'){
      const path=(forbid.decision==='批准'?this.api.approve:this.api.reject).replace('{id}',String(id));
      const {status}=await this.request(r.role,path,'POST',{});
      this.rejected(r,status);
      return {code:status,...await this.read('user1',r,id)};
    }
    if(action.operationId==='decide'){
      const decision=decide.decision==='批准'?'approve':'reject';
      const path=this.api[decision].replace('{id}',String(id));
      await this.refresh(p);
      const button=p.locator('#records tr[data-id="'+id+'"] button[data-decision="'+decision+'"]');
      const {data,code}=await this.send(p,path,'POST',()=>button.click());
      return {code,id:integer(data.id),...await this.read(r.role,r,id)};
    }
    requireEvidence(action.operationId==='confirm');
    const values=await this.read(r.role,r,id);
    const integrity=this.one('sqlite','PRAGMA integrity_check').integrity_check;
    return {...values,integrity:string(integrity)};
  }
}
