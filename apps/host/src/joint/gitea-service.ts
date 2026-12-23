import {execFile,spawn,type ChildProcess} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import type {JointRole} from '@website-verification/contracts/joint';
import {noSourceLinks,readSourceFile} from '../projects/inspect.js';
import {sourceHash} from '../discovery/index.js';
import {availableLoopbackPort} from '../execution/ports.js';
import {giteaSha,giteaBytes} from './gitea-version.js';
import {giteaUsers} from './program.js';
import {requireEvidence} from './driver.js';

const exec=promisify(execFile);
export async function binary(root:string){
  try{
    const file=await readSourceFile(root,join(root,'gitea.exe'),giteaBytes);
    if(file.length===giteaBytes&&sourceHash(file)===giteaSha)return file;
  }catch{}
  throw new Error('JOINT_BINARY');
}
// No imported working tree, user configuration, SSH, email or remote repository.
function config(work:string,port:number){
  const path=(item:string)=>join(work,item).replaceAll('\\','/');
  if(/[\r\n;#`%]/.test(work))throw new Error('JOINT_START');
  return [
    'APP_NAME = Local Gitea QA','RUN_MODE = prod','[server]','PROTOCOL = http','DOMAIN = 127.0.0.1',
    'HTTP_ADDR = 127.0.0.1','HTTP_PORT = '+port,'ROOT_URL = http://127.0.0.1:'+port+'/','LOCAL_ROOT_URL = http://127.0.0.1:'+port+'/',
    'DISABLE_SSH = true','START_SSH_SERVER = false','OFFLINE_MODE = true','LFS_START_SERVER = false','APP_DATA_PATH = '+path('data'),
    '[database]','DB_TYPE = sqlite3','PATH = '+path('test.sqlite'),'SQLITE_JOURNAL_MODE = WAL',
    '[repository]','ROOT = '+path('repositories'),'DEFAULT_PRIVATE = private','ENABLE_PUSH_CREATE_USER = false',
    '[service]','DISABLE_REGISTRATION = true','ENABLE_NOTIFY_MAIL = false','ENABLE_CAPTCHA = false','ENABLE_BASIC_AUTHENTICATION = true',
    '[security]','INSTALL_LOCK = true','SECRET_KEY = '+randomBytes(32).toString('hex'),'INTERNAL_TOKEN = '+randomBytes(56).toString('hex'),
    '[actions]','ENABLED = false','[federation]','ENABLED = false','[packages]','ENABLED = false',
    '[picture]','DISABLE_GRAVATAR = true','ENABLE_FEDERATED_AVATAR = false','[openid]','ENABLE_OPENID_SIGNIN = false','ENABLE_OPENID_SIGNUP = false',
    '[mailer]','ENABLED = false','[mirror]','ENABLED = false','[cron]','ENABLED = false','[update_checker]','ENABLED = false',
    '[session]','PROVIDER = memory','[log]','MODE = console','LEVEL = Warn','ROOT_PATH = '+path('log'),
    '[git]','HOME_PATH = '+path('githome'),'[i18n]','LANGS = en-US','NAMES = English',''
  ].join('\n');
}
export class GiteaService{
  readonly instanceId=randomUUID();
  readonly work:string;
  readonly database:string;
  origin='';
  private readonly exe:string;
  private readonly file:string;
  private readonly settings:{env:NodeJS.ProcessEnv;cwd:string;windowsHide:true};
  private readonly secrets=new Map<string,string>();
  private proc?:ChildProcess;
  private exit?:Promise<number>;
  constructor(private readonly directory:string,private readonly source:string){
    const work=this.work=resolve(directory,this.instanceId),tmp=join(work,'tmp');
    this.file=join(work,'app.ini');this.database=join(work,'test.sqlite');
    this.exe=resolve(directory,giteaSha,'gitea.exe');
    this.settings={cwd:work,windowsHide:true,env:{
      Path:process.env.Path,SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec,WINDIR:process.env.WINDIR,
      USERNAME:process.env.USERNAME,PATHEXT:process.env.PATHEXT,HOME:work,USERPROFILE:work,APPDATA:tmp,LOCALAPPDATA:tmp,TEMP:tmp,TMP:tmp,
      GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(work,'gitconfig'),GIT_TERMINAL_PROMPT:'0',NO_PROXY:'127.0.0.1,localhost'
    }};
  }
  password(role:JointRole){
    const pwd=this.secrets.get(role);requireEvidence(pwd,'JOINT_IDENTITY');return pwd;
  }
  sensitive(v:string){
    for(const [role,pwd] of this.secrets){
      const user=giteaUsers[role as keyof typeof giteaUsers];
      if(v.includes(pwd)||v.includes(Buffer.from(user+':'+pwd).toString('base64')))return true;
    }
    return false;
  }
  private async command(signal:AbortSignal,...args:string[]){
    signal.throwIfAborted();
    try{
      const {stdout}=await exec(this.exe,['--work-path',this.work,'--config',this.file,...args],
        {...this.settings,timeout:18000,maxBuffer:524288,signal,encoding:'utf8'});
      return stdout;
    }catch{throw new Error('JOINT_START');}
  }
  async init(signal:AbortSignal){
    const cache=resolve(this.directory,giteaSha);
    await mkdir(cache,{recursive:true});
    await noSourceLinks(cache);
    const bytes=await binary(this.source);
    try{await writeFile(this.exe,bytes,{flag:'wx'});}
    catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
    await binary(cache);
    await mkdir(this.work);await mkdir(join(this.work,'tmp'));
    const port=await availableLoopbackPort();
    this.origin='http://127.0.0.1:'+port;
    await writeFile(this.file,config(this.work,port),{flag:'wx',mode:0o600});
    await this.command(signal,'migrate');
    for(const [role,user] of Object.entries(giteaUsers)){
      const output=await this.command(signal,'admin','user','create','--username',user,'--random-password','--random-password-length','32',
        '--email',user+'@example.invalid','--must-change-password=false');
      const password=output.match(/^generated random password [^\r\n]*?'([^\r\n]{32})'\r?$/m)?.[1];
      requireEvidence(password,'JOINT_START');this.secrets.set(role,password);
    }
    await this.launch(signal);
  }
  async launch(signal:AbortSignal){
    signal.throwIfAborted();
    requireEvidence(!this.proc,'JOINT_START');
    const proc=this.proc=spawn(process.execPath,[fileURLToPath(new URL('./gitea-supervisor.js',import.meta.url))],
      {...this.settings,shell:false,stdio:['ignore','ignore','ignore','ipc']});
    const timer=setInterval(()=>{if(proc.connected)proc.send('live',()=>{});},1000);
    timer.unref();
    this.exit=new Promise<number>(ok=>{
      proc.once('error',()=>{});
      proc.once('close',code=>{clearInterval(timer);ok(code??-1);});
    });
    for(let i=0;i<110;i++){
      signal.throwIfAborted();
      if(proc.exitCode!==null||proc.signalCode!==null)break;
      try{
        const r=await fetch(this.origin+'/api/v1/version',{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(700)])});
        if(r.ok&&(await r.json() as {version:string}).version==='1.26.4')return;
      }catch{}
      await delay(110,undefined,{signal});
    }
    throw new Error('JOINT_START');
  }
  async stop(){
    const proc=this.proc;
    if(!proc||!this.exit)return -1;
    if(proc.exitCode===null&&proc.connected){
      await this.command(AbortSignal.timeout(5000),'manager','shutdown').catch(()=>{});
      const timer=setTimeout(()=>{if(proc.connected)proc.send('stop',()=>{});},3500);
      try{
        await Promise.race([this.exit,delay(6500,undefined,{ref:false}).then(()=>{throw new Error('JOINT_STOP');})]);
      }finally{clearTimeout(timer);}
    }
    const code=await this.exit;
    this.proc=undefined;
    return code;
  }
  async close(){
    this.secrets.clear();
    if(this.proc&&await this.stop()!==0)throw new Error('JOINT_STOP');
  }
}
