import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {dirname,join} from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import type {InventoryPlan,JointRole} from '@website-verification/contracts/joint';
import {sourceHash} from '../../discovery/index.js';
import {noSourceLinks} from '../../projects/inspect.js';
import {projectRoot} from '../../validation/review.js';
import {requireEvidence} from '../driver.js';
import {runner,type InventoryTarget} from './target.js';

const roleNames=['applicant','reviewer','viewer'];
export class InventoryService {
  private child?:ChildProcessWithoutNullStreams;
  private exit?:Promise<boolean>;
  private readonly instanceId=randomUUID();
  private readonly accounts=new Map<JointRole,{username:string;role:string;password:string}>();
  constructor(private parent:string,private target:InventoryTarget,plan:InventoryPlan){
    plan.people.forEach((p,i)=>this.accounts.set(p.role,{username:p.username,role:roleNames[i]!,password:randomBytes(24).toString('hex')}));
  }
  account(role:JointRole){
    const a=this.accounts.get(role);
    requireEvidence(a,'JOINT_IDENTITY');return a;
  }
  sensitive(raw:string){return [...this.accounts.values()].some(a=>raw.includes(a.password));}
  async start(signal:AbortSignal){
    const {target}=this;
    signal.throwIfAborted();
    const root=join(this.parent,this.instanceId),app=join(root,'application'),data=join(root,'data');
    await mkdir(this.parent,{recursive:true});await noSourceLinks(this.parent);
    await mkdir(root);await mkdir(app);await mkdir(data);
    await noSourceLinks(root);
    for(const [name,code] of target.payload){
      const path=join(app,name);
      await mkdir(dirname(path),{recursive:true});await noSourceLinks(dirname(path));
      await writeFile(path,code,{flag:'wx'});
    }
    await writeFile(join(app,'package.json'),'{"type":"module","private":true}',{flag:'wx'});
    requireEvidence(sourceHash(await readFile(runner))===target.scriptHash,'JOINT_SCOPE');
    signal.throwIfAborted();
    const env:NodeJS.ProcessEnv={};
    for(const key of ['SystemRoot','SystemDrive','WINDIR','LANG','LC_ALL'])if(process.env[key])env[key]=process.env[key];
    const roots=[root,runner,join(projectRoot,'package.json'),join(projectRoot,'node_modules')];
    const child=this.child=spawn(process.execPath,['--no-warnings','--permission',...roots.map(p=>'--allow-fs-read='+p),
      '--allow-fs-write='+data,runner],{cwd:root,windowsHide:true,stdio:'pipe',env});
    let closed=false;
    this.exit=new Promise(resolve=>{child.once('close',code=>resolve(closed&&code===0));child.once('error',()=>resolve(false));});
    child.stderr.resume();child.stdin.on('error',()=>{});
    const port=await new Promise<number>((ok,bad)=>{
      const fail=()=>{clearTimeout(timer);bad(Error('JOINT_START'));};
      const timer=setTimeout(fail,15000);
      const abort=()=>{fail();child.kill();};
      signal.addEventListener('abort',abort,{once:true});
      child.once('error',fail);
      child.once('close',()=>{signal.removeEventListener('abort',abort);fail();});
      createInterface({input:child.stdout}).on('line',line=>{
        try{
          if(line.length>128)throw Error();
          const msg=JSON.parse(line);
          if(msg.event==='ready'&&Number.isInteger(msg.port)&&msg.port>=1024&&msg.port<=65535){
            signal.removeEventListener('abort',abort);
            clearTimeout(timer);ok(msg.port);
          }else if(msg.event==='closed')closed=true;
          else throw Error();
        }catch{fail();child.kill();}
      });
      child.stdin.write(JSON.stringify({entry:target.adapter.entry,accounts:[...this.accounts.values()]})+'\n');
    });
    return {origin:'http://127.0.0.1:'+port,database:join(data,'test.sqlite3'),instanceId:this.instanceId};
  }
  async stop(){
    const child=this.child;
    if(!child)return;
    child.stdin.end();
    const timer=setTimeout(()=>child.kill(),5000);
    try{requireEvidence(await this.exit!,'JOINT_STOP');}finally{clearTimeout(timer);this.child=undefined;this.accounts.clear();}
  }
}
