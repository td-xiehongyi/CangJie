import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {startWorkbench} from '../../apps/host/dist/api.js';
import {validateBrowserPlan} from '../../apps/host/dist/browser/plan.js';
import {browserReport} from '../../packages/contracts/dist/browser.js';

const plan={title:'提交订单',entry:'index.html',assets:[],actions:[{type:'click',by:'button',name:'提交'}],assertion:{by:'id',name:'status',type:'text',expected:'已提交'}};
async function fixture(t,html){
 const dir=join(process.cwd(),'output/ui-refresh/browser-api',randomUUID()),source=join(dir,'site');
 await mkdir(source,{recursive:true});
 await writeFile(join(source,'index.html'),html);
 await writeFile(join(source,'private.js'),'// not selected');
 const host=await startWorkbench({directory:join(dir,'host'),registryDirectory:join(dir,'registry'),port:0});
 t.after(()=>host.close());
 const call=async(path,body,key=host.token)=>{
   const r=await fetch(host.url+'/api'+path,{headers:{authorization:'Bearer '+key,'content-type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
   const data=await r.json();return {status:r.status,data};
 };
 const {data:p}=await call('/source-projects',{directory:source,allowedPaths:['index.html']});
 const path='/projects/'+p.id+'/browser-runs';
 const body={requestId:randomUUID(),confirmed:true,snapshotId:p.snapshot.id,expectedRevision:p.revision,scopeHash:p.scope.scopeHash,plan};
 return {host,source,call,p,path,body,dir};
}

test('browser plan accepts only the named actions and explicit positive count assertions',()=>{
 assert.deepEqual(validateBrowserPlan(plan),plan);
 for(const value of [
  {...plan,entry:'https://example.invalid/'},{...plan,entry:'../app.html'},{...plan,assets:['app.ts']},
  {...plan,assets:['index.html']},{...plan,assets:['a.js','a.js']},{...plan,actions:Array(13).fill(plan.actions[0])},
  {...plan,actions:[{...plan.actions[0],script:'not a supported field'}]},
  {...plan,actions:[{...plan.actions[0],position:0}]},
  {...plan,assertion:{...plan.assertion,by:'class',name:'a b'}},
  {...plan,assertion:{...plan.assertion,type:'count',expected:'0'}},
  {...plan,assertion:{...plan.assertion,type:'checked',expected:'yes'}},
  {...plan,assertion:{...plan.assertion,expected:'sk-syntheticFixtureOnly'}}
 ])assert.throws(()=>validateBrowserPlan(value));
});

test('browser consent, file scope and exact version are required before launch',async t=>{
 const {source,path,body,call}=await fixture(t,'<h1>本地</h1>');
 assert.equal((await call(path,body,'')).status,401);
 for(const [patch,reason] of [
  [{confirmed:false},'BROWSER_CONSENT_REQUIRED'],
  [{expectedRevision:99999},'BROWSER_SCOPE_CHANGED'],
  [{scopeHash:'outdated'},'BROWSER_SCOPE_CHANGED'],
  [{plan:{...plan,assets:['private.js']}},'BROWSER_FILE_NOT_ALLOWED'],
  [{parentRunId:randomUUID()},'INVALID_BROWSER_PLAN']
 ])assert.equal((await call(path,{...body,...patch})).data.error,reason);
 await writeFile(join(source,'index.html'),'<p>changed</p>');
 assert.match((await call(path,body)).data.error,/^STALE_SOURCE(?:$|:)/);
 assert.deepEqual((await call(path)).data,[]);
});
test('an offline browser never contacts an unapproved dependency or treats its partial result as a pass',async t=>{
 let hits=0;
 const external=createServer((_,res)=>{hits++;res.end('');});
 await new Promise(resolve=>external.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>external.close(resolve)));
 const markup='<meta charset="utf-8"><script src="http://127.0.0.1:'+external.address().port+'/dependency.js"></script><button>提交</button><span id="status">已提交</span>';
 const {path,body,call}=await fixture(t,markup);
 const {data:run,status}=await call(path,body);
 assert.equal(status,201);assert.equal(hits,0);
 assert.equal(run.status,'unknown');assert.equal(run.reason,'INCOMPLETE_PAGE');assert.ok(run.blocked>0);
 assert.equal((await call(path,body)).data.id,run.id);
 assert.equal((await call(path)).data.length,1);
 assert.equal((await call(path,{...body,plan:{...plan,title:'不同预期'}})).data.error,'BROWSER_REQUEST_CONFLICT');
 assert.match(browserReport(run),/证据不足/);
});
test('missing page targets are unknown and evidence images are bound to the recorded hash',async t=>{
 const {path,p,dir,body,call}=await fixture(t,'<meta charset="utf-8"><button>提交</button><span id="status">已提交</span>');
 const check={...body,plan:{...plan,assertion:{...plan.assertion,name:'absent'}}};
 const {data:missing}=await call(path,check);
 assert.equal(missing.status,'unknown');assert.equal(missing.reason,'TARGET_UNAVAILABLE');
 const {data:run}=await call(path,{...body,requestId:randomUUID()});
 assert.equal(run.status,'pass');assert.equal(run.observed,'已提交');
 const imagePath=path+'/'+run.id+'/screenshot';
 assert.match((await call(imagePath)).data.image,/^data:image\/png;base64,/);
 const image=join(dir,'host','browser-runs',p.id,run.id+'.png');
 assert.ok((await readFile(image)).length>0);
 await writeFile(image,'intentionally changed test copy');
 assert.equal((await call(imagePath)).data.error,'CORRUPT_RUN_RECORD');
 const fakeParent={...body,requestId:randomUUID(),plan:undefined,parentRunId:run.id};
 assert.equal((await call('/projects/'+randomUUID()+'/browser-runs',fakeParent)).status,400);
});
