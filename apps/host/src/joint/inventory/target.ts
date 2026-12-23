import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {InventoryAdapter} from '@website-verification/contracts/joint';
import {readIndexedFile,sourceHash} from '../../discovery/index.js';
import {allowed} from '../../discovery/access.js';
import type {SourceProject} from '../../discovery/store.js';
import {projectRoot} from '../../validation/review.js';
import {digest} from '../../projects/inspect.js';
import {requireLabScope} from '../language/catalog.js';

export const nodeManifest='jianshi-node.json';
export const runner=join(projectRoot,'scripts','express-lab.mjs');
function check(valid:unknown):asserts valid{if(!valid)throw new Error('JOINT_NODE');}
function exact(o:unknown,fields:string){
  check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(' ')===fields.split(' ').sort().join(' '));
}
function distinct(items:string[]){
  return new Set(items.map(s=>s.toLowerCase())).size===items.length;
}
export function readAdapter(raw:unknown){
  exact(raw,'protocol framework entry files routes users requests stock');
  const a=raw as InventoryAdapter;
  check(a.protocol===1&&a.framework==='express-sqlite'&&Array.isArray(a.files)&&a.files.length>0&&a.files.length<=96);
  check(a.files.every(path=>typeof path==='string'&&path.length<=140&&/^(?:[a-zA-Z][\w-]*\/){1,6}[a-zA-Z][\w.-]*\.(?:m?js|ts|css|html|json)$/u.test(path)&&
    !/(?:^|\/)(?:node_modules|tests?|scripts|dist|build|fixtures|package\.json|package-lock\.json)(?:\/|$)|\.\./i.test(path)));
  check(distinct(a.files)&&a.files.includes(a.entry)&&/\.(?:ts|m?js)$/.test(a.entry));
  exact(a.routes,'page login viewer list submit approve reject');
  for(const [key,path] of Object.entries(a.routes)){
    check(typeof path==='string'&&path.length<=100);
    const dyn=key==='approve'||key==='reject';
    if(dyn)check(path.split('/').filter(s=>s==='{id}').length===1);
    const fixed=dyn?path.replace('{id}','1'):path;
    check(fixed==='/'&&key==='page'||/^\/[\w-]+(?:\/[\w-]+)*\/?$/.test(fixed));
  }
  const r=a.routes;
  check(distinct([r.page,r.viewer,r.list])&&distinct([r.login,r.submit,r.approve,r.reject]));
  exact(a.users,'table id username role');
  exact(a.requests,'table id owner quantity state key');
  exact(a.stock,'table available');
  for(const columns of [a.users,a.requests,a.stock]){
    const {table,...rest}=columns;
    check(Object.values(columns).every(v=>typeof v==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(v)&&!/^sqlite_/i.test(v)));
    check(distinct(Object.values(rest)));
  }
  check(distinct([a.users.table,a.requests.table,a.stock.table]));
  return a;
}
export const inventoryProject=(p:SourceProject)=>p.snapshot.files.some(f=>f.path===nodeManifest);
export async function inventoryTarget(p:SourceProject){
  requireLabScope(p);
  try{
    async function get(name:string){
      const file=p.snapshot.files.find(f=>f.path===name);
      check(file&&allowed(p.scope!,file.path));
      const text=await readIndexedFile(p.snapshot,file);
      check(sourceHash(Buffer.from(text))===file.hash);
      return text;
    }
    const adapter=readAdapter(JSON.parse(await get(nodeManifest)));
    const files=[nodeManifest,...adapter.files];
    const payload=new Map<string,string>();
    let total=0;
    for(const name of adapter.files){
      const code=await get(name);
      total+=Buffer.byteLength(code);
      check(total<=4*1024*1024);
      payload.set(name,code);
    }
    const hashes=files.map(name=>[name,p.snapshot.files.find(f=>f.path===name)!.hash]);
    const scriptHash=sourceHash(await readFile(runner));
    const fingerprint=digest({hashes,scriptHash,node:process.version,adapter:'express-sqlite/1'});
    return {adapter,files,payload,scriptHash,sourceHash:fingerprint};
  }catch{throw new Error('JOINT_NODE');}
}
export type InventoryTarget=Awaited<ReturnType<typeof inventoryTarget>>;
