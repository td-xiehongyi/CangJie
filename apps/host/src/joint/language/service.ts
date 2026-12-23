import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import type {LanguagePlan,JointRole} from '@website-verification/contracts/joint';
import {noSourceLinks} from '../../projects/inspect.js';
import {agent,type Deployment} from './catalog.js';
import {requireEvidence} from '../driver.js';

type Trace={user:number|null;status:number};
export function labEnvironment(){
  const env:NodeJS.ProcessEnv={};
  for(const key of ['PATH','SystemRoot','SystemDrive','TEMP','TMP','WINDIR','LANG','LC_ALL']){
    if(process.env[key])env[key]=process.env[key];
  }
  return env;
}
const fault=()=>new Error('JOINT_START');
export class LabService {
  readonly instanceId=randomUUID();
  readonly directory:string;
  private users:Record<string,string>={};
  private ids:Record<string,number>={};
  private child?:ChildProcessWithoutNullStreams;
  private exited?:Promise<boolean>;
  private events=new Map<string,Trace>();
  private waiting=new Map<string,(v:Trace)=>void>();
  constructor(parent:string,private server:Deployment,private plan:LanguagePlan){
    this.directory=join(parent,this.instanceId);
    for(const p of plan.people)this.users[p.username]=randomBytes(24).toString('hex');
  }
  account(role:JointRole){
    const who=this.plan.people.find(p=>p.role===role);
    requireEvidence(who,'JOINT_IDENTITY');
    return {name:who.username,id:this.ids[who.username]!,password:this.users[who.username]!};
  }
  sensitive(raw:string){return Object.values(this.users).some(p=>raw.includes(p));}
  async start(restart:boolean,signal:AbortSignal){
    signal.throwIfAborted();
    requireEvidence(!this.child,'JOINT_START');
    if(!restart){
      await mkdir(join(this.directory,'..'),{recursive:true});
      await mkdir(this.directory);
    }
    await noSourceLinks(this.directory);
    this.events.clear();
    const child=this.child=spawn(this.server.python,['-I','-B','-u',agent,'serve'],{
      shell:false,windowsHide:true,stdio:'pipe',env:labEnvironment(),cwd:this.directory
    });
    let closed=false;
    this.exited=new Promise(resolve=>child.once('close',code=>resolve(code===0&&closed)));
    // Do not retain application logs or raw request/response bodies.
    child.stderr.resume();
    child.stdin.on('error',()=>{});
    const input={lab:this.server.directory,catalog:this.server.catalogHash,users:this.users,restart};
    const port=await new Promise<number>((ok,bad)=>{
      const fail=()=>{clearTimeout(timer);bad(fault());};
      const timer=setTimeout(fail,24000);
      const abort=()=>{fail();child.kill();};
      signal.addEventListener('abort',abort,{once:true});
      child.once('error',fail);
      child.once('close',()=>{signal.removeEventListener('abort',abort);fail();});
      createInterface({input:child.stdout}).on('line',line=>{
        try{
          if(line.length>4096)throw fault();
          const data=JSON.parse(line);
          if(data.event==='ready'){
            const {port,users}=data;
            requireEvidence(Number.isSafeInteger(port)&&port>=1024&&port<=65535);
            const ids=Object.keys(this.users).map(k=>users[k]);
            requireEvidence(ids.every(x=>Number.isSafeInteger(x)&&x>0)&&new Set(ids).size===ids.length);
            if(restart)requireEvidence(Object.keys(this.users).every(k=>users[k]===this.ids[k]));
            this.ids=users;
            signal.removeEventListener('abort',abort);clearTimeout(timer);ok(port);
          }else if(data.event==='closed')closed=true;
          else if(data.event==='request'&&/^[a-f0-9]{32}$/.test(data.trace)){
            const key=data.trace,trace={user:data.user,status:data.status};
            const resolve=this.waiting.get(key);
            if(resolve)resolve(trace);
            else if(this.events.size<120)this.events.set(key,trace);
          }else throw fault();
        }catch{fail();child.kill();}
      });
      child.stdin.write(JSON.stringify(input)+'\n');
    });
    return {origin:'http://127.0.0.1:'+port,database:join(this.directory,'test.sqlite3'),instanceId:this.instanceId};
  }
  async proof(key:string,role:JointRole,status:number){
    let event=this.events.get(key);
    if(!event){
      event=await new Promise<Trace>((resolve,reject)=>{
        const timer=setTimeout(()=>{this.waiting.delete(key);reject(Error('JOINT_IDENTITY'));},1700);
        this.waiting.set(key,v=>{clearTimeout(timer);this.waiting.delete(key);resolve(v);});
      });
    }
    this.events.delete(key);
    requireEvidence(event.user===this.account(role).id&&event.status===status,'JOINT_IDENTITY');
    return event.user;
  }
  async stop(){
    const child=this.child;
    if(!child)return;
    child.stdin.end();
    const timer=setTimeout(()=>child.kill(),7000);
    try{requireEvidence(await this.exited!,'JOINT_STOP');}
    finally{clearTimeout(timer);this.child=undefined;}
  }
}
