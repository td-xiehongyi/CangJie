import {sensitiveScript} from './script-content.js';
import {lstat,opendir,realpath} from 'node:fs/promises';
import {join,resolve,extname} from 'node:path';
import {browserAssets,browserLimits,validBuildDirectory,type BrowserBuild} from '@website-verification/contracts/browser';
import {allowed,validateScope} from '../discovery/access.js';
import {blockedSourcePath,containsSecret,isToolPrivate,sourceHash,sourcePath} from '../discovery/index.js';
import type {SourceProject} from '../discovery/store.js';
import {noSourceLinks,readSourceFile,within} from '../projects/inspect.js';

export type PageFiles=Map<string,string|Buffer>;
export const mediaTypes:Record<string,string>={
  '.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif',
  '.webp':'image/webp','.avif':'image/avif','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2'
};

// Build files never enter the discovery snapshot, source search, model inputs or a server launch.
export async function readBrowserBuild(source:SourceProject,directory:unknown,hasKey:(value:string)=>boolean){
  if(!source.scope||typeof directory!=='string'||!validBuildDirectory(directory)||sourcePath(directory)!==directory||
    blockedSourcePath(directory.split('/').slice(0,-1).join('/'))||containsSecret(directory)||hasKey(directory))
    throw new Error('INVALID_BUILD_DIRECTORY');
  validateScope(source.snapshot,source.scope);
  const scope=source.scope;
  const project=source.snapshot.root,root=within(project,resolve(project,directory));
  if(!allowed(scope,directory)||isToolPrivate(root))throw new Error('BROWSER_FILE_NOT_ALLOWED');
  const files:PageFiles=new Map(),manifest:BrowserBuild['manifest']=[];
  let count=0,bytes=0;
  async function scan(dir:string,prefix:string,depth:number):Promise<void>{
    if(depth>10)throw new Error('BROWSER_INPUT_TOO_LARGE');
    await noSourceLinks(dir);
    within(await realpath(project),await realpath(dir));
    const entries=await opendir(dir);
    for await(const item of entries){
      if(++count>1500)throw new Error('BROWSER_INPUT_TOO_LARGE');
      const path=prefix+item.name,full=join(dir,item.name);
      if(item.isSymbolicLink())throw new Error('BROWSER_BUILD_LINK');
      if(item.name.startsWith('.')||blockedSourcePath(path)||isToolPrivate(full)||!allowed(scope,directory+'/'+path))continue;
      if(sourcePath(path)!==path||path.length>400||containsSecret(path)||hasKey(path))throw new Error('INVALID_BROWSER_FILES');
      if(item.isDirectory()){await scan(full,path+'/',depth+1);continue;}
      const text=browserAssets.test(path);
      if(!item.isFile()||!text&&!mediaTypes[extname(path).toLowerCase()])continue;
      if(files.size>=browserLimits.files)throw new Error('BROWSER_INPUT_TOO_LARGE');
      const data=await readSourceFile(root,full);
      bytes+=data.length;
      if(bytes>browserLimits.bytes)throw new Error('BROWSER_INPUT_TOO_LARGE');
      if(text||/\.svg$/i.test(path)){
        const content=new TextDecoder('utf-8',{fatal:true}).decode(data);
        const sensitive=/\.m?js$/i.test(path)?sensitiveScript(content):containsSecret(content);
        if(content.includes('\0')||sensitive||hasKey(content))throw new Error('SENSITIVE_FILE');
        files.set(path,content);
      }else files.set(path,data);
      manifest.push({path,bytes:data.length,hash:sourceHash(data)});
    }
  }
  try{
    await noSourceLinks(root);
    if(!(await lstat(root)).isDirectory())throw new Error('INVALID_BUILD_DIRECTORY');
    await scan(root,'',0);
  }catch(e){
    if(e instanceof Error&&/^(?:BROWSER_|INVALID_|SENSITIVE_FILE|SOURCE_FILE_TOO_LARGE)/.test(e.message))throw e;
    throw new Error('BROWSER_BUILD_UNAVAILABLE');
  }
  manifest.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const entries=manifest.map(f=>f.path).filter(path=>/\.html$/i.test(path));
  if(!entries.length)throw new Error('BROWSER_BUILD_NO_ENTRY');
  const catalog:BrowserBuild={directory,hash:sourceHash(JSON.stringify(manifest)),entries,manifest};
  return {catalog,files};
}
