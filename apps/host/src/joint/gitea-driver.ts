import type {Locator,Page} from 'playwright-core';
import type {ToolAction} from '@website-verification/contracts';
import type {JointRole} from '@website-verification/contracts/joint';
import {LocalDriver,integer,list,object,requireEvidence,string,type DriverOptions,type Receipt} from './driver.js';
import {GiteaService} from './gitea-service.js';
import {GiteaData,api,ascending,basic,denialEvidence,denialPage,detailPage,hasIssueData,issueData,issueList,item,menu,pageIssue,web} from './gitea-read.js';
import {giteaUsers,description,controlTitle,note} from './program.js';

type Account=keyof typeof giteaUsers;
const roles=Object.keys(giteaUsers) as Account[];
const username=(role:JointRole)=>giteaUsers[role as Account];
function flags(response:unknown){
  const v=object(object(response).permissions),values=[v.pull,v.push,v.admin];
  requireEvidence(values.every(b=>typeof b==='boolean'));return values as boolean[];
}
const issuePath=(id:number)=>api+'/issues/'+id;
export class GiteaDriver extends LocalDriver{
  private readonly service:GiteaService;
  private readonly data=new GiteaData(this.rows.bind(this));
  private readonly users=new Map<JointRole,number>();
  private tabs?:{detail:Page;open:Page;closed:Page};
  constructor(options:DriverOptions,directory:string,source:string){
    super(options);this.service=new GiteaService(directory,source);
  }
  protected async prepare(){
    const s=this.service;
    await s.init(this.stop);this.origin=s.origin;
    for(const role of roles){
      const u=object((await this.success(role,'/api/v1/user')).data);
      requireEvidence(u.login===username(role)&&u.is_admin===false,'JOINT_IDENTITY');
      this.users.set(role,integer(u.id));
    }
    requireEvidence(new Set(this.users.values()).size===roles.length,'JOINT_IDENTITY');
    const result=await this.success('owner','/api/v1/user/repos','POST',{name:'delivery',private:true,auto_init:false});
    requireEvidence(result.status===201&&object(result.data).private===true);
    for(const role of ['reader','writer'] as const){
      const reply=await this.success('owner',api+'/collaborators/'+username(role),'PUT',{permission:role==='reader'?'read':'write'});
      requireEvidence(reply.status===204);
    }
    return {origin:s.origin,database:s.database,instanceId:s.instanceId};
  }
  protected shutdown(){return this.service.close();}
  sensitive(v:string){return this.service.sensitive(v);}
  protected headers(role:JointRole){
    return {authorization:'Basic '+Buffer.from(username(role)+':'+this.service.password(role)).toString('base64')};
  }
  protected async login(role:JointRole){
    const p=await this.context(role);
    await p.goto(this.origin+'/user/login');
    await p.fill('#user_name',username(role));await p.fill('#password',this.service.password(role));
    await Promise.all([p.waitForURL(u=>u.origin===this.origin&&!u.pathname.startsWith('/user/login'),{waitUntil:'domcontentloaded'}),
      p.locator('#password').press('Enter')]);
    await p.waitForLoadState('load');
    return p;
  }
  protected async identify(role:JointRole){
    const user=username(role),id=this.users.get(role),web=await menu(this.page(role));
    const api=object((await this.success(role,'/api/v1/user')).data);
    const db=this.one('user','SELECT id,name,is_admin FROM user WHERE name=?',user);
    requireEvidence(id&&user===web&&user===api.login&&user===db.name&&id===api.id&&id===db.id&&db.is_admin===0&&api.is_admin===false,'JOINT_IDENTITY');
    return {web,api:user,database:user,userId:id};
  }
  private async goto(p:Page,path:string,expectedUser?:string){
    const res=await p.goto(this.origin+path,{waitUntil:'load'});
    requireEvidence(res);
    this.log?.network.push({method:'GET',path,status:res.status()});
    requireEvidence(p.url()===this.origin+path);
    if(expectedUser)requireEvidence(res.status()===200&&await menu(p)===expectedUser,'JOINT_IDENTITY');
    return res.status();
  }
  private async click(p:Page,target:Locator){
    const [reply]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().startsWith(this.origin+web+'/issues')),
      target.click()]);
    this.log?.network.push({method:'POST',path:new URL(reply.url()).pathname,status:reply.status()});
    requireEvidence(reply.status()>=200&&reply.status()<400);
  }
  private async read(role:JointRole,id:number){
    const path=issuePath(id),result=await this.success(role,path),reply=await this.success(role,path+'/comments?page=1&limit=25');
    const entries=list(reply.data);
    requireEvidence(entries.length<25&&!reply.headers.get('link')?.includes('rel="next"')&&
      (!reply.headers.has('x-total-count')||Number(reply.headers.get('x-total-count'))===entries.length));
    return issueData(object(result.data),entries);
  }
  private async detail(role:JointRole,p:Page,id:number,r:Receipt){
    await this.goto(p,web+'/issues/'+id,username(role));
    const ui=await detailPage(p),rest=await this.read(role,id);
    await this.capture(p,r.step);
    const info={flags:role==='outside'?flags((await this.success(role,api)).data):[]};
    return {...ui,...rest,...this.data.at(id),...info};
  }
  private async filter(role:JointRole,state:string,size:number,page:number){
    const reply=await this.success(role,api+'/issues?state='+state+'&type=issues&limit='+size+'&page='+page);
    const total=reply.headers.get('x-total-count');
    requireEvidence(total!==null&&/^\d+$/.test(total));
    return {items:list(reply.data).map(item),next:!!reply.headers.get('link')?.includes('rel="next"'),total:integer(Number(total))};
  }
  private async paged(role:JointRole,p:Page){
    const sizes:number[]=[],next:boolean[]=[],items:ReturnType<typeof item>[]=[],totals:number[]=[];
    for(let i=1;i<=8;i++){
      const v=await this.filter(role,'all',1,i);
      sizes.push(v.items.length);next.push(v.next);items.push(...v.items);totals.push(v.total);
      if(!v.next)break;
    }
    requireEvidence(next.at(-1)===false&&totals.every(n=>n===items.length));
    await this.goto(p,web+'/issues?state=open',username(role));
    const ui=await issueList(p);
    await this.capture(p,'pages');
    return {total:items.length,sizes,next,unique:new Set(items.map(x=>x.id)).size,api:items.sort(ascending),
      web:ui.items,counts:ui.counts,db:this.data.snapshot().items};
  }
  private async lists(role:JointRole,p:Page){
    const views=[],feeds=[];
    for(const state of ['open','closed']){
      await this.goto(p,web+'/issues?state='+state,username(role));
      const view=await issueList(p),feed=await this.filter(role,state,25,1);
      requireEvidence(!feed.next&&feed.total===feed.items.length);
      views.push(view);feeds.push(feed.items.sort(ascending));
    }
    const [open,closed]=views;
    requireEvidence(open&&closed&&open.counts.join()===closed.counts.join());
    return {web:views.map(v=>v.items),counts:open.counts,api:feeds,db:this.data.snapshot().byState,
      closedId:closed.ids[0]??0,openTitle:open.titles[0]??''};
  }
  private async held(id:number,refresh:boolean){
    requireEvidence(this.tabs);
    const {detail,open,closed}=this.tabs;
    if(refresh){
      const responses=await Promise.all([detail,open,closed].map(p=>p.reload({waitUntil:'load'})));
      requireEvidence(responses.every(res=>res?.status()===200));
    }
    const [web,active,archive,reply,identity,first,second,activeApi,archiveApi]=await Promise.all([
      pageIssue(detail),issueList(open),issueList(closed),this.success('reader',issuePath(id)),menu(detail),menu(open),menu(closed),
      this.filter('reader','open',25,1),this.filter('reader','closed',25,1)]);
    requireEvidence([identity,first,second].every(u=>u===username('reader')),'JOINT_IDENTITY');
    const feeds=[activeApi,archiveApi];
    requireEvidence(feeds.every(v=>!v.next&&v.total===v.items.length));
    const store=this.data.snapshot(),data=this.data.at(id,store);
    return {web,api:basic(object(reply.data)),db:{id:data.db.id,state:data.db.state,title:data.db.title},
      open:active.ids,closed:archive.ids,openTitles:active.titles,closedTitles:archive.titles,tabs:[active.counts,archive.counts],
      apiLists:feeds.map(v=>v.items.sort(ascending)),apiCounts:feeds.map(v=>v.total),
      dbLists:store.byState,stored:data.stored,dbOpen:data.dbOpen,dbClosed:data.dbClosed,counts:data.counts};
  }
  private async captureTabs(label:string){
    requireEvidence(this.tabs);
    for(const [name,page] of Object.entries(this.tabs))await this.capture(page,label+'-'+name);
  }
  private async restart(){
    await Promise.all([...this.contexts.values()].map(c=>c.close()));
    this.contexts.clear();this.pages.clear();this.tabs=undefined;
    this.db!.close();this.db=undefined;
    const code=await this.service.stop();
    await this.service.launch(this.stop);
    await this.openStore(this.service.database);
    const users=[];
    for(const role of roles){await this.login(role);users.push((await this.identify(role)).web);}
    return {users,code,integrity:string(this.one('integrity_check','PRAGMA integrity_check').integrity_check)};
  }
  protected async performStep(a:ToolAction,r:Receipt){
    const role=r.role,p=this.page(role),name=username(role),key=a.operationId;
    if(key==='roles'){
      const access=async (u:Account)=>{
        await this.identify(u);
        return (await this.success(u,api)).data;
      };
      const owner=await access('owner'),initial=this.data.snapshot();
      return {private:object(owner).private===true,owner:flags(owner),writer:flags(await access('writer')),reader:flags(await access('reader')),
        members:initial.members,count:initial.all.length};
    }
    if(key==='control'){
      const result=await this.success(role,api+'/issues','POST',{title:controlTitle,body:description});
      const x=object(result.data);
      return {id:integer(x.number),status:result.status,title:string(x.title)};
    }
    if(key==='submit'){
      await this.goto(p,web+'/issues',name);
      await p.locator('a.issue-list-new').click();await p.waitForURL(this.origin+web+'/issues/new');
      await p.fill('#issue_title',this.plan.before);
      await p.fill('textarea[name=content]:visible',description);
      await this.click(p,p.getByRole('button',{name:'Create Issue',exact:true}));
      await p.waitForURL(/\/issues\/\d+$/);await p.waitForLoadState('load');
      const view=await pageIssue(p);
      const id=integer(Number(new URL(p.url()).pathname.split('/').pop()));
      requireEvidence(id>0&&view.id===id&&p.url()===this.origin+web+'/issues/'+id,'JOINT_BINDING');
      return {id,title:view.title,headingId:view.id};
    }
    if(key==='grant'){
      const res=await this.success(role,api+'/collaborators/'+username('outside'),'PUT',{permission:'read'});
      return {status:res.status};
    }
    if(key==='restart')return this.restart();
    const id=r.link?.id;
    requireEvidence(typeof id==='number'&&id>0,'JOINT_BINDING');
    const path=issuePath(id),url=web+'/issues/'+id;
    switch(key){
      case 'detail':return this.detail(role,p,id,r);
      case 'blockedPage':{
        const tab=await p.context().newPage();
        try{
          const reference={status:await this.goto(tab,web),text:await denialPage(tab)};
          const status=await this.goto(tab,url),text=await denialPage(tab);
          const hasRecord=!!await tab.locator('#issue-title-display,.timeline-item.comment .comment-body,#issue-list a.issue-title').count();
          await this.capture(tab,'blocked');
          return {...this.rejected(r,status),...denialEvidence(this.plan.before,description,reference,{status,text,hasRecord})};
        }finally{await tab.close();}
      }
      case 'blockedApi':{
        const reference=await this.request(role,api),reply=await this.request(role,path);
        return {...this.rejected(r,reply.status),...denialEvidence(this.plan.before,description,
          {status:reference.status,text:JSON.stringify(reference.data)},
          {status:reply.status,text:JSON.stringify(reply.data),hasRecord:hasIssueData(reply.data)})};
      }
      case 'denyEdit':return this.rejected(r,(await this.request(role,path,'PATCH',{title:'只读用户尝试修改对照工单'})).status);
      case 'assign':return item(object((await this.success(role,path,'PATCH',{assignees:[name]})).data));
      case 'assignedList':case 'createdList':{
        const filter=key==='assignedList'?'assigned':'created_by';
        await this.goto(p,'/issues?type='+filter+'&state=open',name);
        const data=await issueList(p);
        await this.capture(p,key);
        return {...data,target:[id]};
      }
      case 'comment':{
        await this.goto(p,url,name);
        await p.fill('#comment-form textarea[name=content]:visible',note);
        await this.click(p,p.locator('#comment-button'));
        await p.locator('.comment-body').nth(1).waitFor();
        return {comments:(await detailPage(p)).web.comments};
      }
      case 'pages':return this.paged(role,p);
      case 'hold':{
        const open=await p.context().newPage(),closed=await p.context().newPage();
        await Promise.all([this.goto(p,url,name),this.goto(open,web+'/issues?state=open',name),this.goto(closed,web+'/issues?state=closed',name)]);
        this.tabs={detail:p,open,closed};
        const values=await this.held(id,false);
        await this.captureTabs('hold');
        return values;
      }
      case 'change':{
        r.observer=await this.identify('reader');
        const res=await this.success(role,path,'PATCH',{title:this.plan.after,state:'closed'});
        const result=await this.sample(r,res.received,basic(object(res.data)),async refresh=>{
          if(refresh)await this.captureTabs('original');
          return this.held(id,refresh);
        });
        requireEvidence((await this.identify('reader')).userId===r.observer.userId,'JOINT_IDENTITY');
        await this.captureTabs('measured');
        return result;
      }
      case 'resume':return basic(object((await this.success(role,path,'PATCH',{state:'open'})).data));
      case 'close':{
        await this.goto(p,web+'/issues?state=open',name);
        await p.locator('#issue-list a.issue-title[href$="/issues/'+id+'"]').click();
        await p.waitForURL(this.origin+url);
        await this.click(p,p.locator('#status-button[value="close"]'));
        await p.locator('#status-button[value="reopen"]').waitFor({timeout:4500}).catch(()=>{});
        const ui=await detailPage(p);
        return {...ui.web,action:ui.action};
      }
      case 'lists':return this.lists(role,p);
      default:throw new Error('JOINT_PLAN');
    }
  }
}
