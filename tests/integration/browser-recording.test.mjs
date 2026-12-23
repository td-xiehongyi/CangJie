import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {listenLoopback} from '../../apps/host/dist/execution/ports.js';
import {join} from 'node:path';
import {startWorkbench} from '../../apps/host/dist/api.js';

const steps={entry:'index.html',assets:[],actions:[]};
const page='<meta charset=utf-8><label>昵称<input id="owner"></label><input type=password id="private">' +
  '<button onclick="document.querySelector(\'output\').innerText=\'4\';document.getElementById(\'saved\').hidden=false"><span>入库</span></button>' +
  '<output data-testid="quantity">3</output><span id="saved" hidden>已记录</span>'+
  '<script>if(localStorage.getItem("preview"))document.querySelector("output").remove();localStorage.setItem("preview","1")</script>';
async function fixture(t){
 const dir=join(process.cwd(),'output/ui-refresh/browser-record',randomUUID()),src=join(dir,'project');
 await mkdir(src,{recursive:true});await writeFile(join(src,'index.html'),page);
 const options={directory:join(dir,'host'),registryDirectory:join(dir,'registry'),port:0};
 let host=await startWorkbench(options);
 t.after(()=>host.close());
 const call=async(path,body)=>{
   const res=await fetch(host.url+'/api'+path,{headers:{'Content-Type':'application/json',authorization:'Bearer '+host.token},
     ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
   return {code:res.status,data:await res.json()};
 };
 const {data:p}=await call('/source-projects',{directory:src});
 const base='/projects/'+p.id+'/browser-';
 const auth={snapshotId:p.snapshot.id,expectedRevision:p.revision,scopeHash:p.scope.scopeHash};
 const preview=(plan,patch={})=>call(base+'preview',{...auth,confirmed:true,requestId:randomUUID(),plan,...patch});
 const save=(plan,patch={})=>call(base+'plans',{...auth,plan,...patch});
 const restart=async()=>{await host.close();host=await startWorkbench(options)};
 return {dir,src,base,auth,call,preview,save,restart};
}

test('an authorized picker replays only explicit steps, excludes password controls and creates no run',async t=>{
 const {dir,base,call,preview}=await fixture(t);
 assert.equal((await preview(steps,{confirmed:false})).data.error,'BROWSER_CONSENT_REQUIRED');
 assert.equal((await preview(steps,{expectedRevision:55})).data.error,'BROWSER_SCOPE_CHANGED');
 assert.equal((await preview({...steps,script:'invalid'})).code,400);
 assert.equal((await preview({...steps,actions:[{type:'fill',by:'id',name:'owner',value:'sk-syntheticFixtureOnly'}]})).code,400);
 const {code,data:first}=await preview(steps);
 assert.equal(code,200,JSON.stringify(first?.error));
 assert.equal(first.applied,0);assert.match(first.image,/^data:image\/png;base64,/);
 assert.equal(first.status,undefined);assert.equal(first.id,undefined);
 assert(first.targets.every(t=>t.x>=0&&t.y>=0&&t.width>0&&t.height>0));
 const pick=(frame,name)=>frame.targets.find(t=>t.target.name===name);
 assert(!pick(first,'private'));assert(!pick(first,'saved'));
 assert(!pick(first,'span'),'text inside a button must not cover the button target');
 assert(!pick(first,'label'),'avoid overlaying a second selection on the same input');
 assert.equal(pick(first,'owner').type,'value');assert.equal(pick(first,'quantity').target.by,'testId');
 const click=pick(first,'入库');assert.equal(click.target.by,'button');
 const actions=[{...pick(first,'owner').target,type:'fill',value:'小林'},{...click.target,type:'click'}];
 const next=await preview({...steps,actions});
 assert.equal(next.code,200,JSON.stringify(next.data.error));assert.equal(next.data.applied,2);
 assert(pick(next.data,'quantity'),'recording sessions must not inherit browser storage');
 assert(pick(next.data,'saved'));assert.notEqual(first.image,next.data.image);
 assert.deepEqual((await call(base+'runs')).data,[]);
 assert.deepEqual((await call(base+'plans')).data,[]);
 assert(!(await readdir(join(dir,'host'))).includes('browser-runs'));
});

test('saving is local and immutable, never calls a site and never stores execution authorization',async t=>{
 const {base,call,save,restart,preview,auth}=await fixture(t);
 let hits=0;
 const server=createServer((_,res)=>{hits++;res.setHeader('Content-Type','text/html');res.end(page)});
 await listenLoopback(server);
 t.after(()=>new Promise(done=>server.close(done)));
 const entry='http://127.0.0.1:'+server.address().port+'/';
 const plan={...steps,title:'库存',entry,mode:'local',assertion:{type:'text',by:'testId',name:'quantity',expected:'3'}};
 assert.equal((await save(plan,{confirmed:true})).code,400);
 assert.equal((await save(plan,{expectedRevision:auth.expectedRevision+1})).data.error,'BROWSER_SCOPE_CHANGED');
 assert.equal((await save({...plan,title:'sk-syntheticFixtureOnly'})).code,400);
 const a=await save(plan);assert.equal(a.code,201);assert.deepEqual(a.data.plan,plan);
 const b=await save(plan);assert.deepEqual(a.data,b.data);
 const c=await save({...plan,title:'另一版本'});assert.notEqual(a.data.planHash,c.data.planHash);
 await restart();
 const all=(await call(base+'plans')).data;assert.equal(all.length,2);
 assert.deepEqual(all.find(r=>r.planHash===a.data.planHash),a.data);
 assert.doesNotMatch(JSON.stringify(all),/localConsent|buildHash|confirmed|screenshot|snapshotId/);
 assert.equal((await preview({...steps,mode:'local',entry})).data.error,'BROWSER_LOCAL_CONSENT_REQUIRED');
 assert.equal(hits,0);
 const result=await preview({...steps,mode:'local',entry},{localConsent:entry});
 assert.equal(result.code,200);assert.equal(hits,1);
 assert.deepEqual((await call(base+'runs')).data,[]);
});

test('a preview cannot return a stale build or a page containing a sensitive observation',async t=>{
 const {base,auth,call,src,preview}=await fixture(t);
 await mkdir(join(src,'dist'));
 const file=join(src,'dist/index.html');
 await writeFile(file,page);
 const plan={...steps,mode:'build',buildDirectory:'dist'};
 const previewBuild=async()=>(await call(base+'build',{...auth,buildDirectory:'dist',confirmed:true})).data.hash;
 const hash=await previewBuild();
 assert.equal((await preview(plan,{buildHash:hash})).code,200);
 await writeFile(file,page+'<script>document.querySelector("output").textContent=["sk","syntheticFixtureOnly"].join("-")</script>');
 assert.equal((await preview(plan,{buildHash:hash})).data.error,'BROWSER_BUILD_CHANGED');
 const result=await preview(plan,{buildHash:await previewBuild()});
 assert.equal(result.code,400);
 assert.equal(result.data.error,'SENSITIVE_OBSERVATION');
 assert.equal(result.data.image,undefined);
});
