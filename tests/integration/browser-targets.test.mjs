import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {listenLoopback} from '../../apps/host/dist/execution/ports.js';
import {startWorkbench} from '../../apps/host/dist/api.js';
import {browserReport} from '../../packages/contracts/dist/browser.js';

const basePlan={title:'清单数量增加',entry:'index.html',assets:[],actions:[{type:'click',by:'button',name:'添加'}],
  assertion:{by:'id',name:'count',type:'text',relation:'increase',expected:'1'}};
const page='<meta charset=utf-8><button>添加</button><output id="count">2</output>';
const script=amount=>'document.querySelector("button").onclick=()=>document.querySelector("output").innerText="'+amount+'"';
async function setup(t,entry,allowed=['.']){
  const dir=join(process.cwd(),'output/ui-refresh/browser-targets',randomUUID()),source=join(dir,'site');
  await mkdir(source,{recursive:true});
  await writeFile(join(source,'index.html'),entry);
  const host=await startWorkbench({directory:join(dir,'host'),registryDirectory:join(dir,'registry'),port:0});
  t.after(()=>host.close());
  async function api(path,body){
    const r=await fetch(host.url+'/api'+path,{headers:{authorization:'Bearer '+host.token,'content-type':'application/json'},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    return {code:r.status,data:await r.json()};
  }
  const {data:p}=await api('/source-projects',{directory:source,allowedPaths:allowed});
  const root='/projects/'+p.id;
  const consent={expectedRevision:p.revision,scopeHash:p.scope.scopeHash,snapshotId:p.snapshot.id,confirmed:true};
  const preview=(buildDirectory='dist',patch={})=>api(root+'/browser-build',{...consent,buildDirectory,...patch});
  const run=(plan,patch={})=>api(root+'/browser-runs',{...consent,requestId:randomUUID(),plan,...patch});
  return {dir,api,source,host,root,run,preview};
}
async function server(t,fn){
  const svc=createServer(fn);
  await listenLoopback(svc);
  t.after(()=>new Promise(resolve=>{svc.close(resolve);svc.closeAllConnections()}));
  return 'http://127.0.0.1:'+svc.address().port+'/';
}

test('source entry preview respects the current scope, flags source-only loaders and rejects stale bytes',async t=>{
  const {api,root,source}=await setup(t,'<script type="module" src="/src/main.tsx"></script><script src="gone.js"></script>');
  const endpoint=root+'/browser-entry?entry=index.html';
  const {code,data}=await api(endpoint);
  assert.equal(code,200);
  assert.deepEqual(data.issues.map(x=>x.kind),['compile','missing']);
  assert.equal(data.issues[0].path,'src/main.tsx');
  assert.equal((await api(root+'/browser-entry?entry=private.html')).data.error,'BROWSER_FILE_NOT_ALLOWED');
  await writeFile(join(source,'index.html'),'<p>new</p>');
  const stale=await api(endpoint);
  assert.equal(stale.code,400);
  assert.match(stale.data.error,/^STALE_SOURCE(?:$|:)/);
});

test('only a confirmed static build under this project can be checked, with a fresh manifest',async t=>{
  const {api,root,source,preview,run,dir}=await setup(t,'<script src="./entry.ts"></script>');
  const dist=join(source,'dist');
  await mkdir(join(dist,'assets'),{recursive:true});
  await writeFile(join(dist,'index.html'),page+'<script type="module" src="/assets/version-a.js"></script>');
  await writeFile(join(dist,'assets/version-a.js'),script(2));
  await writeFile(join(dist,'unselected.map'),'internal test value');
  await writeFile(join(dist,'.env'),'example');
  assert.equal((await preview('dist',{confirmed:false})).data.error,'BROWSER_CONSENT_REQUIRED');
  assert.equal((await preview('dist',{expectedRevision:999})).data.error,'BROWSER_SCOPE_CHANGED');
  for(const folder of ['.','../dist','node_modules/dist','private-answers/dist',dist])assert.equal((await preview(folder)).code,400);
  const {data:catalog,code}=await preview();
  assert.equal(code,200,JSON.stringify(catalog));
  assert.deepEqual(catalog.entries,['index.html']);
  assert.equal(catalog.manifest.length,2);
  assert.doesNotMatch(JSON.stringify(catalog),/onclick|internal test|\.env|\.map/);
  const plan={...basePlan,mode:'build',buildDirectory:'dist'};
  assert.equal((await run(plan)).data.error,'BROWSER_BUILD_CHANGED');
  const {data:before}=await run(plan,{buildHash:catalog.hash});
  assert.equal(before.status,'fail',JSON.stringify(before));
  assert.equal(before.sourceHash,catalog.hash);
  await writeFile(join(dist,'index.html'),page+'<script type="module" src="/assets/version-b.js"></script>');
  await writeFile(join(dist,'assets/version-b.js'),script(3));
  assert.equal((await run(plan,{buildHash:catalog.hash})).data.error,'BROWSER_BUILD_CHANGED');
  const next=(await preview()).data;
  const {data:after}=await run(undefined,{parentRunId:before.id,buildHash:next.hash});
  assert.equal(after.status,'pass');assert.equal(after.sourceHash,next.hash);
  assert.notEqual(before.sourceHash,after.sourceHash);assert.equal(before.planHash,after.planHash);
  assert.equal(after.parentRunId,before.id);
  assert.match(browserReport(after),/静态构建/);
  assert.deepEqual((await api(root+'/browser-runs')).data.find(r=>r.id===before.id),before);
  const state=(await api('/state')).data.projects.find(p=>p.id===root.split('/')[2]);
  assert.deepEqual(state.sourceSnapshot.files.map(x=>x.path),['index.html']);
  const out=join(dir,'external');await mkdir(out);
  await symlink(out,join(dist,'linked'),'junction');
  assert.equal((await preview()).code,400);
});

test('the separate build preview never expands a restricted source selection or exposes credentials',async t=>{
  const {source,preview}=await setup(t,page,['index.html']);
  await mkdir(join(source,'dist'));await writeFile(join(source,'dist/index.html'),page);
  assert.equal((await preview()).code,400);
  const other=await setup(t,page);
  await mkdir(join(other.source,'build'));
  await writeFile(join(other.source,'build/index.html'),'<script>const token="mock-private-value"</script>');
  const result=await other.preview('build');
  assert.equal(result.code,400);assert.doesNotMatch(JSON.stringify(result.data),/mock-private-value/);
});

test('a local site requires explicit URL consent on each run and replay, with independent evidence',async t=>{
  const {run,host,api,root}=await setup(t,page);
  const requests=[];let amount=2;
  const site=await server(t,(req,res)=>{
    requests.push([req.method,req.url,req.headers.cookie,req.headers.authorization]);
    const send=(type,data)=>{res.setHeader('content-type',type);res.end(data)};
    if(req.url==='/') {res.setHeader('Set-Cookie','test=unsafe');send('text/html',page+'<script type=module src="/app.js?v=1"></script>');}
    else if(req.url==='/app.js?v=1')send('text/javascript','document.querySelector("button").onclick=async()=>{document.querySelector("output").innerText=(await (await fetch("/quantity")).json()).value}');
    else if(req.url==='/quantity')send('application/json',JSON.stringify({value:amount}));
    else res.writeHead(404).end();
  });
  const plan={...basePlan,mode:'local',entry:site};
  for(const localConsent of [undefined,site+'other'])assert.equal((await run(plan,{localConsent})).data.error,'BROWSER_LOCAL_CONSENT_REQUIRED');
  assert.equal((await run({...plan,entry:host.url+'/'},{localConsent:host.url+'/'})).code,400);
  assert.equal(requests.length,0);
  const body={localConsent:site,requestId:randomUUID()};
  const {data:before}=await run(plan,body);
  assert.equal(before.status,'fail',JSON.stringify(before));
  assert.deepEqual(requests.map(r=>r[1]),['/','/app.js?v=1','/quantity']);
  assert.deepEqual((await run(plan,body)).data,before);
  assert.equal((await run(undefined,{parentRunId:before.id})).data.error,'BROWSER_LOCAL_CONSENT_REQUIRED');
  assert.equal(requests.length,3);
  amount=3;
  const {data:after}=await run(undefined,{parentRunId:before.id,localConsent:site});
  assert.equal(after.status,'pass',JSON.stringify(after));assert.equal(after.planHash,before.planHash);
  assert.equal(after.parentRunId,before.id);assert.notEqual(after.sourceHash,before.sourceHash);
  assert.equal(after.manifest.length,3);assert(!JSON.stringify(after.manifest).includes('?v=1'));
  assert(requests.every(([m,,cookie,auth])=>m==='GET'&&!cookie&&!auth));
  assert.match(browserReport(after),/本机网站/);assert.equal((await api(root+'/browser-runs')).data.length,2);
});

test('local checks do not follow redirects, send writes or contact a different origin',async t=>{
  let escaped=0,writes=0;
  const other=await server(t,(_,res)=>{escaped++;res.end('unexpected')});
  const site=await server(t,(req,res)=>{
    if(req.method!=='GET')writes++;
    if(req.url==='/redirect')return res.writeHead(302,{Location:other}).end();
    res.setHeader('Content-Type','text/html');
    res.end(page+'<script>fetch("/write",{method:"POST"}).catch(()=>{});fetch("'+other+'").catch(()=>{})</script>');
  });
  const {run}=await setup(t,page);
  for(const entry of [site+'redirect',site]){
    const {data:r}=await run({...basePlan,mode:'local',entry,actions:[],assertion:{type:'text',by:'id',name:'count',expected:'2'}},{localConsent:entry});
    assert.equal(r.status,'unknown',JSON.stringify(r));assert.ok(r.blocked>=1);assert.equal(r.evidence.length,0);
  }
  assert.equal(escaped,0);assert.equal(writes,0);
});

test('local checks let a delayed initial JSON read and the next page update finish before acting',async t=>{
  const {run}=await setup(t,page);
  const urls=[];
  const site=await server(t,(req,res)=>{
    urls.push(req.url);
    if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(page+
      '<script>const output=document.querySelector("output"),add=document.querySelector("button");'+
      'const load=path=>fetch(path).then(r=>r.json()).then(data=>output.innerText=data.value);'+
      'load("/initial");add.onclick=()=>load("/add");</script>');
    setTimeout(()=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({value:req.url==='/initial'?5:6})),350);
  });
  const plan={...basePlan,mode:'local',entry:site,assertion:{type:'text',by:'id',name:'count',expected:'6'}};
  const {data:r}=await run(plan,{localConsent:site});
  assert.equal(r.status,'pass',JSON.stringify(r));
  assert.equal(r.before,'5');assert.equal(r.observed,'6');
  assert.deepEqual(urls,['/','/initial','/add']);
});
