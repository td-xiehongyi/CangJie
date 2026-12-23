import {lstat,realpath,readdir,readFile} from 'node:fs/promises';
import {isAbsolute,join,relative,resolve,sep,basename} from 'node:path';
import type {LabCatalog,LabResource,LabEndpoint} from '@website-verification/contracts/joint';
import {readIndexedFile,sourceHash} from '../../discovery/index.js';
import {validateScope} from '../../discovery/access.js';
import type {SourceProject} from '../../discovery/store.js';
import {digest,noSourceLinks,readSourceFile} from '../../projects/inspect.js';
import {projectRoot} from '../../validation/review.js';

export const catalogName='jianshi-lab.json';
export const agent=join(projectRoot,'scripts','django-lab.py');
type ObjectMap=Record<string,unknown>;
function check(ok:unknown):asserts ok{if(!ok)throw new Error('JOINT_CATALOG');}
function exact(x:unknown,keys:string):x is ObjectMap{
  return !!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(' ')===keys.split(' ').sort().join(' ');
}
const privateName=/passw(?:or)?d|credential|secret|token|session|private|api_?key|^(?:constructor|prototype|tostring|valueof|hasownproperty)$|^sqlite_|(?:^|_)hash$/i;
const name=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,62}$/.test(x)&&!privateName.test(x);
const path=(x:unknown):x is string=>typeof x==='string'&&x.length<=174&&/^\/(?:[a-zA-Z0-9_-]+|\{id\})(?:\/(?:[a-zA-Z0-9_-]+|\{id\}))*\/?$/.test(x)
  &&!/^\/(?:admin|__)\b/i.test(x)&&x.split('{id}').length<=2;
function validEndpoint(e:LabEndpoint,r:LabResource){
  check(exact(e,'method path operation')&&path(e.path)&&name(e.operation)&&
    ['GET','PATCH','POST'].includes(e.method)&&
    (e.path===r.collection||e.path.startsWith(r.collection.replace(/\/$/,'')+'/')));
  if(['partial_update','retrieve','archive','unarchive'].includes(e.operation))check(e.path.includes('/{id}'));
  if(['create','list'].includes(e.operation))check(e.path===r.collection);
}
export function formRoutes(pages:readonly string[],collection:string,create:boolean){
  const base=collection.replace(/\/$/,'');
  return pages.filter(p=>{
    const path=p.replace(/\/$/,'');
    if(!path.startsWith(base+'/'))return false;
    const suffix=path.slice(base.length+1);
    return create?/^(?:add|create|new)$/.test(suffix):/^(?:\{id\}\/(?:edit|update)|(?:edit|update)\/\{id\})$/.test(suffix);
  });
}

export function parseCatalog(input:unknown):LabCatalog{
  check(exact(input,'protocol framework versions payloadHash fileCount settings login userTable csrf pages resources'));
  const c=input as unknown as LabCatalog;
  check(c.protocol===1&&c.framework==='django-rest-sqlite'&&Number.isInteger(c.fileCount)&&c.fileCount>0&&c.fileCount<=5000&&
    typeof c.payloadHash==='string'&&/^[a-f0-9]{64}$/.test(c.payloadHash)&&
    typeof c.settings==='string'&&/^[a-zA-Z]\w*(?:\.\w+)*$/.test(c.settings)&&
    Array.isArray(c.versions)&&c.versions.length===2&&c.versions.every(v=>typeof v==='string'&&/^[\d.]{3,18}$/.test(v))&&
    path(c.login)&&!c.login.includes('{id}')&&typeof c.csrf==='string'&&/^[A-Za-z][\w-]{0,63}$/.test(c.csrf)&&name(c.userTable));
  check(Array.isArray(c.pages)&&c.pages.length<=400&&c.pages.every(path)&&new Set(c.pages).size===c.pages.length);
  check(Array.isArray(c.resources)&&c.resources.length>=1&&c.resources.length<=50);
  for(const r of c.resources){
    check(exact(r,'name table pk owner fields endpoints collection')&&name(r.name)&&name(r.table)&&name(r.pk)&&r.pk==='id'&&name(r.owner)&&
      r.table!==c.userTable&&r.pk!==r.owner&&!/^(?:auth_|django_)/i.test(r.table)&&path(r.collection)&&!r.collection.includes('{id}'));
    check(Array.isArray(r.endpoints)&&r.endpoints.length<=48);
    for(const endpoint of r.endpoints)validEndpoint(endpoint,r);
    check(!!r.fields&&typeof r.fields==='object'&&!Array.isArray(r.fields)&&Object.keys(r.fields).length<=64);
    const columns=new Set([r.pk,r.owner]);
    for(const [key,f] of Object.entries(r.fields)){
      check(name(key)&&exact(f,'column kind writable')&&name(f.column)&&!columns.has(f.column)&&
        ['flag','text','url'].includes(f.kind)&&typeof f.writable==='boolean');
      columns.add(f.column);
    }
  }
  return c;
}

export interface Deployment{
  version?:import('@website-verification/contracts/joint').LabVersionRef;
  python:string;directory:string;catalog:LabCatalog;catalogHash:string;sourceHash:string;files:string[];
}
export async function fingerprint(directory:string,c:LabCatalog){
  const root=join(directory,'application');
  await noSourceLinks(root);
  const paths:string[]=[];
  async function visit(dir:string){
    for(const item of await readdir(dir,{withFileTypes:true})){
      check(!item.isSymbolicLink());
      const f=join(dir,item.name);
      if(item.isDirectory())await visit(f);
      else{
        check(item.isFile()&&paths.length<c.fileCount);
        paths.push(relative(root,f).split(sep).join('/'));
      }
    }
  }
  await visit(root);check(paths.length===c.fileCount);
  // Hash the enrolled deployment as opaque bytes only. Only the generated public
  // catalog is analyzed. Never send files or metadata to a remote service.
  // Limit outstanding reads and preserve manifest order regardless of completion
  // order. Keep the same per-file link, identity and size checks on every pass.
  paths.sort();
  const hashes:string[]=[];
  let total=0;
  let next=0;
  async function worker(){
    while(next<paths.length){
      const index=next++;
      try{
        const data=await readSourceFile(root,join(root,paths[index]!));
        total+=data.length;
        check(total<=60*1024**2);
        hashes[index]=sourceHash(data);
      }catch(error){
        next=paths.length;
        throw error;
      }
    }
  }
  const workers=await Promise.allSettled(Array.from({length:Math.min(8,paths.length)},worker));
  check(workers.every(result=>result.status==='fulfilled'));
  const manifest=Object.fromEntries(paths.map((path,index)=>[path,hashes[index]]));
  const canonical=JSON.stringify(manifest).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  check(sourceHash(canonical)===c.payloadHash);
}
export function requireLabScope(source:SourceProject){
  const {directory,scope,snapshot}=source;
  if(!scope||directory!==snapshot.root||!scope.allowedPaths.includes('.')||scope.excludedPaths.length)throw new Error('JOINT_SCOPE');
  validateScope(snapshot,scope);
}
export async function deployment(source:SourceProject):Promise<Deployment>{
  requireLabScope(source);
  const {directory,snapshot}=source;
  // Only the fixed root catalog is needed. Full scope is mandatory above,
  // and readIndexedFile rechecks the path and bytes before exposing it.
  const indexed=snapshot.files.find(f=>f.path===catalogName);
  const configured=process.env.JIANSHI_LAB_PYTHON;
  // The interpreter and trusted artifact digest must be provided by the operator,
  // never by a website, an uploaded file, the suggested plan or a request body.
  if(!indexed||indexed.hash!==process.env.JIANSHI_LAB_SHA256||!configured||
    !isAbsolute(configured)||!/^python(?:3(?:\.\d+)?)?(?:\.exe)?$/i.test(basename(configured)))throw new Error('JOINT_LAB');
  try{
    const python=await realpath(configured);
    if(!(await lstat(python)).isFile()||resolve(python).toLowerCase().startsWith(resolve(directory).toLowerCase()+sep))throw new Error('JOINT_LAB');
    const catalog=parseCatalog(JSON.parse(await readIndexedFile(snapshot,indexed)));
    await fingerprint(directory,catalog);
    const sourceHash=digest({artifact:indexed.hash,runner:digest(await readFile(agent,'utf8')),versions:catalog.versions});
    return {python,directory,catalog,catalogHash:indexed.hash,sourceHash,files:[catalogName,'application/ · '+catalog.fileCount+' 个已登记程序文件']};
  }catch(e){
    if(e instanceof Error&&e.message==='JOINT_LAB')throw e;
    throw new Error('JOINT_CATALOG');
  }
}
