import {request} from 'node:http';
import {sensitiveScript} from './script-content.js';
import {browserLimits,localEntry,type BrowserAttempt} from '@website-verification/contracts/browser';
import {containsSecret,sourceHash} from '../discovery/index.js';

const accepted:Record<string,RegExp>={
  document:/^text\/html$/,script:/^(?:text|application)\/(?:javascript|ecmascript|x-javascript)$/,
  stylesheet:/^text\/css$/,fetch:/^application\/(?:[\w.-]+\+)?json$/,xhr:/^application\/(?:[\w.-]+\+)?json$/,
  image:/^image\/(?:png|jpeg|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon)$/,font:/^font\/woff2?$/
};
const unavailable=()=>new Error('LOCAL_SITE_UNAVAILABLE');
const refused=()=>new Error('LOCAL_RESOURCE_BLOCKED');

// The Edge context stays offline. Relay only individual reads to the approved numeric loopback
// endpoint. No browser credentials, proxy discovery, redirect following or response cookies.
export function localReader(run:Pick<BrowserAttempt,'manifest'>&{plan:{entry:string}},stop:AbortSignal,hasKey:(v:string)=>boolean){
  const entry=localEntry(run.plan.entry);
  if(!entry)throw new Error('INVALID_LOCAL_ENTRY');
  const port=Number(entry.port),origin=entry.origin;
  let requests=0,total=0;
  return async(url:URL,kind:string,method:string)=>{
    if(url.origin!==origin||url.username||url.password||method!=='GET'||!Object.hasOwn(accepted,kind)||
      url.href.length>2048||++requests>browserLimits.files)throw refused();
    const path=url.pathname+url.search;
    const decoded=decodeURIComponent(path);
    if(/[\x00-\x1f\\]/.test(decoded)||containsSecret(decoded)||hasKey(decoded)||
      /(?:[?&]|^)(?:password|token|passwd|api[_-]?key|secret|authorization|access_token)=/i.test(decoded))throw refused();
    const signal=AbortSignal.any([stop,AbortSignal.timeout(5000)]);
    const res=await new Promise<import('node:http').IncomingMessage>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path,method:'GET',agent:false,signal,
        headers:{Host:entry.host,'Accept-Encoding':'identity','Cache-Control':'no-cache',
          Accept:kind==='document'?'text/html':kind==='fetch'||kind==='xhr'?'application/json':'*/*'}},resolve);
      req.on('error',()=>reject(unavailable()));
      req.end();
    });
    try{
      if(res.statusCode&&res.statusCode>=300&&res.statusCode<400)throw refused();
      const mime=(res.headers['content-type']??'').split(';')[0]!.trim().toLowerCase();
      if(res.statusCode!==200||!accepted[kind]!.test(mime)||res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'||
        res.headers['content-disposition']?.toLowerCase().includes('attachment'))throw unavailable();
      const chunks:Buffer[]=[];
      let size=0;
      for await(const data of res){
        const chunk:Buffer=data;
        size+=chunk.length;total+=chunk.length;
        if(size>2*1024*1024||total>browserLimits.bytes)throw refused();
        chunks.push(chunk);
      }
      if(!res.complete)throw unavailable();
      const body=Buffer.concat(chunks);
      if(!['image','font'].includes(kind)||mime==='image/svg+xml'){
        const text=new TextDecoder('utf-8',{fatal:true}).decode(body);
        const sensitive=kind==='script'?sensitiveScript(text):containsSecret(text);
        if(text.includes('\0')||sensitive||hasKey(text))throw new Error('SENSITIVE_OBSERVATION');
      }
      // No query values, URL paths, cookies, response bodies or headers in the evidence.
      run.manifest.push({path:kind+'-'+sourceHash(path).slice(0,24),bytes:size,hash:sourceHash(body)});
      return {body,mime};
    }finally{res.destroy();}
  };
}
