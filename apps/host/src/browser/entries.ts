import ts from 'typescript';
import {browserAssets,browserLimits,type PageEntryInfo,type PageIssue} from '@website-verification/contracts/browser';
import {blockedSourcePath,containsSecret,sourcePath} from '../discovery/index.js';

const root='https://jianshi-preview.invalid/';
type Reference={value:string;module?:boolean;optional?:boolean};
function scripts(text:string):Reference[]{
  return ts.preProcessFile(text,true,false).importedFiles.map(f=>({value:f.fileName,module:true}));
}
function styles(text:string):Reference[]{
  return [...text.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/@import\s+(?:url\(\s*)?["']?([^'"\s;)]+)/gi)].map(m=>({value:m[1]!}));
}

// A read-only hint about static references. Never evaluate HTML or expand the reading scope.
function html(text:string,base:()=>void):Reference[]{
  const refs:Reference[]=[];
  const src=text.replace(/<!--[\s\S]*?(?:-->|$)/g,'');
  const tags=/<(script|link|style|base)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  for(let m=tags.exec(src);m;m=tags.exec(src)){
    const tag=m[1]!.toLowerCase(),attrs=new Map<string,string>();
    for(const a of m[2]!.matchAll(/\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)){
      const name=a[1]!.toLowerCase();
      if(!attrs.has(name))attrs.set(name,a[2]??a[3]??a[4]??'');
    }
    if(tag==='base'){if(attrs.has('href'))base();continue;}
    if(tag==='link'){
      const rel=attrs.get('rel')?.toLowerCase().split(/\s+/)??[],href=attrs.get('href');
      if(href&&(rel.includes('stylesheet')||rel.includes('modulepreload')))refs.push({value:href,optional:rel.includes('stylesheet')});
      continue;
    }
    const close=tag==='script'?/<\/script\s*>/gi:/<\/style\s*>/gi;
    close.lastIndex=tags.lastIndex;
    const end=close.exec(src),body=src.slice(tags.lastIndex,end?.index);
    tags.lastIndex=end?close.lastIndex:src.length;
    if(tag==='style'){refs.push(...styles(body));continue;}
    if(attrs.has('src'))refs.push({value:attrs.get('src')!});
    else if(attrs.get('type')?.toLowerCase()==='module')refs.push(...scripts(body));
  }
  return refs;
}

export async function inspectPageEntry(entry:string,read:(path:string)=>Promise<string|undefined>):Promise<PageEntryInfo>{
  const dependencies:string[]=[],issues:PageIssue[]=[],seen=new Set([entry]),queue=[entry];
  let bytes=0;
  const add=(kind:PageIssue['kind'],path?:string)=>{
    if(issues.length<12&&!issues.some(i=>i.kind===kind&&i.path===path))issues.push({kind,...(path?{path}:{})});
  };
  for(const path of queue){
    const content=await read(path);
    if(content===undefined){add('missing',path);continue;}
    bytes+=Buffer.byteLength(content);
    if(bytes>browserLimits.bytes){add('limit');break;}
    if(path!==entry)dependencies.push(path);
    const refs=path===entry?html(content,()=>add('base')):/\.css$/i.test(path)?styles(content):scripts(content);
    const here=new URL(path.split('/').map(encodeURIComponent).join('/'),root);
    for(const ref of refs){
      const raw=ref.value.trim();
      if(!raw||raw.length>1000){add('missing');continue;}
      if(ref.module&&!/^(?:\.{1,2}\/|\/|[a-z]+:)/i.test(raw)){add('compile');continue;}
      let file:string;
      try{
        const url=new URL(raw,here);
        if(url.origin!==here.origin||url.username||url.password){
          // Offline pages may also reference optional external presentation styles.
          if(!ref.optional)add('external');
          continue;
        }
        file=sourcePath(decodeURIComponent(url.pathname.slice(1)));
      }catch{add('missing');continue;}
      if(seen.has(file))continue;
      if(seen.size>=browserLimits.files){add('limit');break;}
      seen.add(file);
      if(file.length>400||blockedSourcePath(file)||containsSecret(file)){add('missing');continue;}
      if(!browserAssets.test(file)){add('compile',file);continue;}
      queue.push(file);
    }
  }
  return {entry,dependencies,issues};
}
