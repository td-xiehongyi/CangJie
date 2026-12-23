import {randomBytes} from 'node:crypto';
import type {ToolAction} from '@website-verification/contracts';
import type {JointRole} from '@website-verification/contracts/joint';
import {CredentialSession} from '../execution/session.js';
import {availableLoopbackPort} from '../execution/ports.js';
import {bindMapping,mappingHash,readPath} from '../execution/mapping.js';
import {prepareCopy} from '../projects/copy.js';
import type {TestEnvironment} from '../projects/reset.js';
import type {ProjectProfile} from '../projects/inspect.js';
import {LocalDriver,integer,list,object,requireEvidence,string,type DriverOptions,type Receipt} from './driver.js';
import {sampleId,sampleUsers} from './program.js';

const guid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
export class NodeDriver extends LocalDriver{
  private readonly credentials=new CredentialSession();
  private readonly logins=new Map<JointRole,string>();
  private env?:TestEnvironment;
  private readonly reg=this.plan.site==='registration';
  private readonly status=this.plan.site==='status-ticket';
  private readonly path=this.reg?'/enrollments':'/tickets';
  private intent='';
  constructor(options:DriverOptions,private readonly profile:ProjectProfile){super(options);}

  protected async prepare(){
    const {id,projectId,program}=this.options;
    const accounts=Object.entries(sampleUsers).map(([actorRef,username])=>{
      this.credentials.set(projectId,actorRef,randomBytes(24).toString('hex'));
      return {actorRef,username,userId:sampleId(actorRef as JointRole),role:'user' as const};
    });
    const env=this.env=await prepareCopy(this.profile,{projectId,accounts,credentials:this.credentials,
      port:await availableLoopbackPort(),confirmed:true,data:{source:'synthetic',count:0,seedVersion:this.profile.initialization!.version}});
    this.stop.throwIfAborted();
    const mapping=bindMapping(this.profile.mapping,env.id);
    await env.prepareExperiment({runId:id,checkId:'joint',ruleHash:program.planHash,confirmed:true,
      mapping,mappingHash:mappingHash(mapping),budget:{maxOperations:64,deadlineMs:300000}});
    return {origin:env.baseUrl,database:env.databasePath,instanceId:env.id};
  }
  protected async shutdown(completed:boolean){
    try{
      if(completed&&this.env?.currentAttempt?.status==='running')await this.env.completeAttempt();
    }finally{
      try{await this.env?.close();}finally{this.logins.clear();this.credentials.close();}
    }
  }
  sensitive(v:string){
    return this.credentials.redact(v)!==v||this.env?.sessions.redact(v)!==v||[...this.logins.values()].some(t=>v.includes(t));
  }
  private get batch(){return this.env!.currentAttempt!.id;}
  protected headers(role:JointRole){
    const session=this.env!.sessions.get(role);
    requireEvidence(session?.userId===sampleId(role),'JOINT_IDENTITY');
    return {authorization:'Bearer '+session.token,'x-verification-attempt':this.batch};
  }
  private async refresh(role:JointRole){
    const p=this.page(role);
    await p.locator('#refresh').click();
    await p.locator('#refresh:enabled').waitFor();
    requireEvidence(await p.locator('#message').getAttribute('data-error')==='false');
  }
  protected async login(role:JointRole){
    const p=await this.context(role),auth=this.profile.mapping.auth;
    const user=sampleUsers[role as keyof typeof sampleUsers];
    await p.goto(this.origin+'/');
    await p.fill('#username',user);
    await p.fill('#password',this.credentials.get(this.options.projectId,role));
    const [reply]=await Promise.all([p.waitForResponse(r=>r.url()===this.origin+auth.loginPath&&r.request().method()==='POST'),
      p.locator('#login-form button').click()]);
    requireEvidence(reply.status()===200,'JOINT_IDENTITY');
    const token=readPath(await reply.json(),auth.tokenPath);
    requireEvidence(typeof token==='string'&&token.length>=16&&token.length<512,'JOINT_IDENTITY');
    this.logins.set(role,token);
    await p.locator('#workspace').waitFor();
    await p.locator('#workspace details summary').click();
    await p.fill('#attempt',this.batch);
    await p.locator('#scope-form button').click();
    await p.locator('#refresh:enabled').waitFor();
    requireEvidence(await p.locator('#message').getAttribute('data-error')==='false');
    await p.locator('#workspace details summary').click();
    return p;
  }
  protected async identify(role:JointRole){
    const p=this.page(role),user=sampleUsers[role as keyof typeof sampleUsers],auth=this.profile.mapping.auth;
    const web=await p.locator('#signed-in').innerText(),row=this.reg?
      this.one('participants','SELECT id,account AS name FROM participants WHERE account=?',user):
      this.one('users','SELECT id,username AS name FROM users WHERE username=?',user);
    const api=readPath((await this.success(role,auth.identityPath)).data,auth.idPath);
    // Validate both sessions. The username printed by the demo alone is not proof.
    const response=await this.contexts.get(role)!.request.get(this.origin+auth.identityPath,{
      headers:{authorization:'Bearer '+this.logins.get(role)},maxRedirects:0,timeout:4000});
    try{
      requireEvidence(response.ok()&&readPath(await response.json(),auth.idPath)===api&&api===row.id&&api===sampleId(role)
        &&row.name===user&&web===user&&await p.locator('#attempt').inputValue()===this.batch,'JOINT_IDENTITY');
    }finally{await response.dispose();}
    return {web,api:user,database:user,userId:sampleId(role)};
  }
  private normalize(row:Record<string,unknown>){
    requireEvidence(row.attemptId===this.batch&&row.intentId===this.intent);
    const creator=this.reg?{creator:string(row.creatorId)}:{};
    return {...creator,id:string(row.id),title:string(this.reg?row.displayName:row.title),owner:string(row.ownerId),
      attribute:string(this.status?row.status:this.reg?row.track:row.priority)};
  }
  private async query(role:JointRole,id?:string){
    const filter=id?{[this.reg?'recordKey':'id']:id}:{[this.reg?'submissionKey':'intentId']:this.intent};
    const params=new URLSearchParams({attemptId:this.batch,...filter});
    const {data}=await this.success(role,this.path+'?'+params),m=this.profile.mapping.queryCompleteness.query!;
    const records=list(readPath(data,m.itemsPath)),total=integer(readPath(data,m.totalPath));
    requireEvidence(readPath(data,m.hasMorePath)===false&&readPath(data,m.completePath)===true&&
      total===records.length&&records.every(r=>r.attemptId===this.batch&&r.intentId===this.intent));
    return records;
  }
  private async view(role:JointRole){
    const p=this.page(role),cards=p.locator('#records article.record:visible'),visible=await cards.count();
    const label=(await p.locator('#count').innerText()).trim();
    requireEvidence(label===visible+' 条');
    if(!visible){
      requireEvidence(await p.locator('#records .empty').isVisible());
      return {visible,web:null};
    }
    requireEvidence(visible===1);
    const [first,second]=await cards.locator('small').allInnerTexts();
    const pill=await cards.locator('.pill').innerText(),id=first?.match(/^记录 ID：(.+)$/)?.[1];
    const owner=second?.match(/^归属：(.+)$/)?.[1];
    const attribute=this.status?(pill==='已关闭'?'closed':pill==='处理中'?'open':pill):pill.replace(/^(?:优先级|组别)：/,'');
    return {visible,web:{id:string(id),title:string(await cards.locator('h3').innerText()),owner:string(owner),attribute}};
  }
  private async snapshot(role:JointRole,id:string){
    const view=await this.view(role),records=await this.query(role,id);
    const rows=this.reg?
      this.rows('enrollments','SELECT id,creatorId,ownerId,displayName,track,intentId,attemptId FROM enrollments WHERE attemptId=?',this.batch):
      this.rows('tickets',this.status?'SELECT id,ownerId,title,status,intentId,attemptId FROM tickets WHERE attemptId=?':
        'SELECT id,ownerId,title,priority,intentId,attemptId FROM tickets WHERE attemptId=?',this.batch);
    requireEvidence(records.length===1&&rows.length===1&&view.web);
    const {creator,...api}=this.normalize(records[0]!),{creator:stored,...db}=this.normalize(rows[0]!);
    // The page displays the business owner. The receipt's creator is a separate
    // access-control field exposed by the API and stored independently.
    return {...view,api,db,count:rows.length,...(this.reg?{creator:string(creator),storedCreator:string(stored)}:{})};
  }
  protected async performStep(a:ToolAction,r:Receipt){
    const role=r.role,p=this.page(role);
    if(a.operationId==='submit'){
      this.intent=await p.locator('#intent').inputValue();
      requireEvidence(guid.test(this.intent),'JOINT_BINDING');
      await p.fill('#title',this.plan.before);
      const [res]=await Promise.all([p.waitForResponse(v=>v.request().method()==='POST'&&v.url()===this.origin+this.path),
        p.locator('#create-form button[type=submit]').click()]);
      r.network.push({method:'POST',path:this.path,status:res.status()});
      const created=this.normalize(object(await res.json()));
      await p.locator('#refresh:enabled').waitFor();
      const {web}=await this.view(role);
      requireEvidence(res.status()===201&&web&&created.id===web.id&&guid.test(created.id),'JOINT_BINDING');
      return {id:created.id,webId:web.id,status:res.status()};
    }
    const id=r.link?.id;requireEvidence(typeof id==='string'&&guid.test(id),'JOINT_BINDING');
    if(a.operationId==='repeat'){
      requireEvidence(!this.status&&guid.test(this.intent)&&await p.locator('#intent').inputValue()===this.intent&&
        await p.locator('#title').inputValue()===this.plan.before,'JOINT_BINDING');
      const [res]=await Promise.all([p.waitForResponse(v=>v.request().method()==='POST'&&v.url()===this.origin+this.path),
        p.locator('#create-form button[type=submit]').click()]);
      r.network.push({method:'POST',path:this.path,status:res.status()});
      const reply=this.normalize(object(await res.json()));
      await p.locator('#refresh:enabled').waitFor();
      requireEvidence(await p.locator('#message').getAttribute('data-error')==='false');
      const ids=await p.locator('#records article.record:visible small:first-of-type').allInnerTexts();
      requireEvidence(ids.length<=50&&(await p.locator('#count').innerText()).trim()===ids.length+' 条');
      const webIds=ids.map(v=>string(v.match(/^记录 ID：(.+)$/)?.[1]));
      const apiIds=(await this.query(role)).map(v=>string(v.id));
      const records=this.reg?
        this.rows('enrollments','SELECT id FROM enrollments WHERE attemptId=? AND intentId=? ORDER BY id',this.batch,this.intent):
        this.rows('tickets','SELECT id FROM tickets WHERE attemptId=? AND intentId=? ORDER BY id',this.batch,this.intent);
      return {id:reply.id,status:res.status(),target:[id],webIds,apiIds,dbIds:records.map(v=>string(v.id))};
    }
    if(a.operationId==='detail'){
      if(r.step==='final'){
        await this.login(role);
        await this.identify(role);
      }
      const v=await this.snapshot(role,id);
      return r.step==='final'?{...v,integrity:string(this.one('integrity_check','PRAGMA integrity_check').integrity_check)}:v;
    }
    if(a.operationId==='hidden'){
      await this.refresh(role);
      return {visible:(await this.view(role)).visible,total:(await this.query(role,id)).length};
    }
    requireEvidence(['denyEdit','change','reopen'].includes(a.operationId));
    const body:Record<string,string>=this.status?{status:a.operationId==='reopen'?'open':'closed'}:this.reg?{displayName:this.plan.after}:{title:this.plan.after};
    const res=await this.request(role,this.path+'/'+id+(this.reg?'/profile':''),this.reg?'PUT':'PATCH',body);
    if(a.operationId!=='change')return this.rejected(r,res.status);
    requireEvidence(res.status===200);
    const {creator,...saved}=this.normalize(object(res.data));
    if(this.reg)requireEvidence(creator===sampleId(role),'JOINT_IDENTITY');
    return this.sample(r,res.received,saved,async reload=>{
      if(reload)await this.refresh(role);
      return this.snapshot(role,id);
    });
  }
}
