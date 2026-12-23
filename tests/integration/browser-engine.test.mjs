import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {listenLoopback} from '../../apps/host/dist/execution/ports.js';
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
 await listenLoopback(external);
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

test('relative cart check catches a no-op, passes from a nonzero baseline, and replays every condition',async t=>{
 const page=(delta)=>'<meta charset="utf-8"><span id="status">1</span><input id="owner" value="青禾">'+
   '<button onclick="const n=document.getElementById(\'status\');n.textContent=String(Number(n.textContent)+'+delta+')">提交</button>';
 const {source,p,path,body,call}=await fixture(t,page(0));
 const cart={...plan,title:'增加一件',assertion:{type:'text',by:'id',name:'status',relation:'increase',expected:'1'},
   additionalAssertions:[{type:'value',by:'id',name:'owner',relation:'unchanged'}]};
 const first=await call(path,{...body,plan:cart});
 assert.equal(first.status,201,JSON.stringify(first.data));
 const before=first.data;
 assert.equal(before.status,'fail');
 assert.deepEqual(before.checks.map(c=>[c.before,c.expected,c.observed,c.status]),[['1','2','1','fail'],['青禾','青禾','青禾','pass']]);
 assert.match(browserReport(before),/增加/);
 assert.match(browserReport(before),/保持不变/);
 await writeFile(join(source,'index.html'),page(1));
 const {data:next}=await call('/source-projects',{id:p.id,directory:source,allowedPaths:['index.html'],expectedRevision:p.revision});
 const {data:retest}=await call(path,{requestId:randomUUID(),confirmed:true,expectedRevision:next.revision,
   snapshotId:next.snapshot.id,scopeHash:next.scope.scopeHash,parentRunId:before.id});
 assert.equal(retest.status,'pass');
 assert.equal(retest.parentRunId,before.id);
 assert.equal(retest.planHash,before.planHash);
 assert.notEqual(retest.sourceHash,before.sourceHash);
 assert.deepEqual(retest.checks.map(c=>c.status),['pass','pass']);
 assert.deepEqual((await call(path)).data.find(r=>r.id===before.id),before);
});

test('a transition must start in its required state and cannot proceed with missing evidence',async t=>{
 const {path,body,call}=await fixture(t,'<meta charset="utf-8"><button>提交</button><span id="status">已提交</span>');
 const change={...plan.assertion,relation:'transition',from:'待提交'};
 for(const [name,reason] of [['status','PRECONDITION_MISMATCH'],['absent','BASELINE_UNAVAILABLE']]){
   const {data:run}=await call(path,{...body,requestId:randomUUID(),plan:{...plan,assertion:{...change,name}}});
   assert.equal(run.status,'unknown');
   assert.equal(run.reason,reason);
   assert.deepEqual(run.evidence,[]);
   assert.equal(run.screenshotHash,undefined);
 }
});

test('late mutations in secondary assertions cannot pass on the first matching observation',async t=>{
 const html='<meta charset="utf-8"><span id="status">待提交</span><span id="total">10</span>'+
  '<button onclick="document.getElementById(\'status\').textContent=\'已提交\';setTimeout(()=>document.getElementById(\'total\').textContent=\'9\',650)">提交</button>';
 const {path,body,call}=await fixture(t,html);
 const {data:run}=await call(path,{...body,plan:{...plan,assertion:{...plan.assertion,relation:'transition',from:'待提交'},
  additionalAssertions:[{type:'text',by:'id',name:'total',relation:'unchanged'}]}});
 assert.equal(run.status,'fail');
 assert.deepEqual(run.checks.map(c=>c.status),['pass','fail']);
 assert.equal(run.checks[1].observed,'9');
 assert.ok(run.screenshotHash);
});

test('a blocked local stylesheet can change visibility and cannot produce a passing result',async t=>{
 const {path,body,call}=await fixture(t,'<link rel="stylesheet" href="missing.css"><button>提交</button><span id="status">已提交</span>');
 const {data:run}=await call(path,body);
 assert.equal(run.status,'unknown');
 assert.equal(run.reason,'INCOMPLETE_PAGE');
 assert.ok(run.blocked>0);
});

test('a missing second result keeps the whole plan inconclusive even when the first matches',async t=>{
 const html='<button onclick="document.getElementById(\'flag\').hidden=true">提交</button>'+
   '<span id="status">已提交</span><span id="flag">就绪</span>';
 const {path,body,call}=await fixture(t,html);
 const {data:run}=await call(path,{...body,plan:{...plan,
   additionalAssertions:[{type:'text',by:'id',name:'flag',relation:'unchanged'}]}});
 assert.equal(run.status,'unknown');
 assert.equal(run.reason,'TARGET_UNAVAILABLE');
 assert.deepEqual(run.checks.map(c=>c.status),['pass','unknown']);
 assert.equal(run.checks[1].before,'就绪');
 assert.equal(run.checks[1].observed,undefined);
 assert.ok(run.screenshotHash);
});
