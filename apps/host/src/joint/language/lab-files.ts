import {execFile} from 'node:child_process';
import {lstat,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {promisify} from 'node:util';
import {isToolPrivate,sourceHash} from '../../discovery/index.js';
import {digest,noSourceLinks,readSourceFile} from '../../projects/inspect.js';
import {agent,catalogName,fingerprint,parseCatalog} from './catalog.js';
import {labEnvironment} from './service.js';

export const registrationError=()=>new Error('JOINT_REGISTRATION');
const execute=promisify(execFile);
const skip=/^\.|^(?:node_modules|data|dist|out|output|build|venv|__pycache__|tests?(?:_.*)?|fixtures|uploads|media|coverage)$/i;
const source=/\.(?:py|html?|mo|po|jinja2?)$/i;
const asset=/\.(?:css|js|json|png|ico|jpe?g|svg|woff2?|ttf|webp|gif)$/i;
const missing=(e:unknown)=>(e as NodeJS.ErrnoException).code==='ENOENT';
async function exists(file:string){
  try{await lstat(file);return true;}catch(e){if(missing(e))return false;throw e;}
}
export async function trustedDirectory(path:string){
  if(!isAbsolute(path)||isToolPrivate(path)||path.startsWith('\\\\'))throw registrationError();
  await noSourceLinks(path);
  const dir=await realpath(path);
  if(!(await lstat(dir)).isDirectory()||isToolPrivate(dir))throw registrationError();
  return dir;
}
export async function interpreter(selected:string,root:string){
  try{
    if(!isAbsolute(selected)||selected.startsWith('\\\\'))throw registrationError();
    let path=selected;
    if((await lstat(path)).isDirectory()){
      const win=join(path,'Scripts','python.exe');
      path=await exists(win)?win:join(path,'python.exe');
    }
    await noSourceLinks(path);
    const python=await realpath(path),rel=relative(root,python);
    if(!/^(?:python|python3(?:\.\d+)?)(?:\.exe)?$/i.test(basename(python))||
      !(rel.startsWith('..'+sep)||isAbsolute(rel))||!(await lstat(python)).isFile())throw registrationError();
    const hash=sourceHash(await readSourceFile(dirname(python),python,32*1024**2));
    return {python,hash};
  }catch{throw new Error('JOINT_PYTHON');}
}

// Mirror the adapter's file allowlist. Staging a sealed copy before importing
// Django prevents later additions to the original directory from entering it.
async function manifest(root:string,dest?:string){
  const hashes:Record<string,string>=Object.create(null);
  let total=0,count=0,entries=0;
  async function visit(dir:string){
    for(const entry of await readdir(dir,{withFileTypes:true})){
      if(++entries>30000)throw registrationError();
      if(entry.isDirectory()&&skip.test(entry.name))continue;
      if(entry.isSymbolicLink())throw registrationError();
      const path=join(dir,entry.name);
      if(entry.isDirectory()){await visit(path);continue;}
      const name=relative(root,path).split(sep).join('/');
      if(name.split('/').some(s=>skip.test(s)))continue;
      if(entry.name!=='version.txt'&&!source.test(name)&&!(name.split('/').includes('static')&&asset.test(name)))continue;
      if(!entry.isFile()||++count>5000||(await lstat(path)).nlink!==1)throw registrationError();
      const bytes=await readSourceFile(root,path);
      total+=bytes.length;
      if(total>60*1024**2)throw registrationError();
      hashes[name]=sourceHash(bytes);
      if(dest){
        const file=join(dest,name);
        await mkdir(dirname(file),{recursive:true});
        await writeFile(file,bytes,{flag:'wx'});
      }
    }
  }
  await visit(root);
  if(!hashes['manage.py'])throw new Error('JOINT_PREPARE');
  const ordered=Object.fromEntries(Object.keys(hashes).sort().map(k=>[k,hashes[k]]));
  const ascii=JSON.stringify(ordered).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  return {payloadHash:sourceHash(ascii),fileCount:count};
}

export async function catalogAt(directory:string){
  const bytes=await readSourceFile(directory,join(directory,catalogName));
  const catalog=parseCatalog(JSON.parse(bytes.toString('utf8')));
  await fingerprint(directory,catalog);
  return {catalog,catalogHash:sourceHash(bytes),bytes};
}
export async function inspectLab(directory:string,settings?:string){
  if(await exists(join(directory,catalogName))){
    const {catalog,catalogHash}=await catalogAt(directory);
    return {kind:'catalog' as const,payloadHash:catalog.payloadHash,fileCount:catalog.fileCount,
      settings:catalog.settings,resources:catalog.resources.map(r=>r.name),catalogHash};
  }
  if(settings&&(!/^[a-zA-Z]\w*(?:\.\w+)*$/.test(settings)||settings.length>150))throw new Error('JOINT_PREPARE');
  return {kind:'source' as const,...await manifest(directory),settings};
}
export type Inspection=Awaited<ReturnType<typeof inspectLab>>;

export async function stageLab(directory:string,target:string,python:string,plan:Inspection,signal:AbortSignal){
  if(!isAbsolute(target)||resolve(target).toLowerCase().startsWith(directory.toLowerCase()+sep))throw registrationError();
  await mkdir(dirname(target),{recursive:true});
  await noSourceLinks(dirname(target));
  const staged=plan.kind==='source'?target+'-input':join(target,'application');
  if(plan.kind==='catalog')await mkdir(target);
  await mkdir(staged);
  const snapshot=await manifest(plan.kind==='source'?directory:join(directory,'application'),staged);
  if(snapshot.payloadHash!==plan.payloadHash||snapshot.fileCount!==plan.fileCount||signal.aborted)throw registrationError();
  if(plan.kind==='source'){
    try{
      await execute(python,['-I','-B','-u',agent,'prepare',staged,target,...(plan.settings?['--settings',plan.settings]:[])],
        {cwd:dirname(target),env:labEnvironment(),windowsHide:true,timeout:90000,maxBuffer:1024*1024,signal});
    }catch{throw new Error('JOINT_PREPARE');}
  }else{
    const bytes=await readSourceFile(directory,join(directory,catalogName));
    if(sourceHash(bytes)!==plan.catalogHash)throw registrationError();
    await writeFile(join(target,catalogName),bytes,{flag:'wx'});
  }
  const result=await catalogAt(target);
  if(result.catalog.payloadHash!==plan.payloadHash||result.catalog.fileCount!==plan.fileCount)throw registrationError();
  return result;
}
export const agentDigest=async()=>digest(await readFile(agent,'utf8'));
