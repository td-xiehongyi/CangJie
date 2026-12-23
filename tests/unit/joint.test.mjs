import test from 'node:test';
import assert from 'node:assert/strict';
import {jointDefaults,jointSites,retestDelta} from '@website-verification/contracts/joint';
import {validateContract} from '@website-verification/contracts/validate';
import {validateTemplate} from '../../apps/core/dist/contract.js';
import {parsePlan,compileJoint} from '../../apps/host/dist/joint/program.js';
import {bindId,invalidate} from '../../apps/host/dist/joint/engine.js';
import {denialEvidence,denialText,hasIssueData} from '../../apps/host/dist/joint/gitea-read.js';
import {measure,syncReached} from '../../apps/host/dist/joint/sync.js';

for(const site of Object.keys(jointSites)){
 test(site+' validates its closed workflow, fixes the reviewed actor and keeps all conditions within core budgets',()=>{
   const plan=jointDefaults(site),a=compileJoint(parsePlan(plan)),b=compileJoint(parsePlan({...plan,actor:plan.actor==='owner'?'other':'owner'}));
   const {spec,capabilities,rule}=a;
   assert.deepEqual(validateContract('TemplateSpec',spec).issues,[]);
   assert.deepEqual(validateContract('RuleContract',rule).issues,[]);
   assert.deepEqual(validateTemplate(spec,capabilities).issues,[]);
   assert.equal(a.stages.flatMap(x=>x.conditions).length,spec.assertions.length);
   assert.equal(a.stages.flatMap(x=>x.steps).length,spec.steps.length);
   assert.equal(new Set(a.stages.flatMap(x=>x.steps.map(s=>s.id))).size,spec.steps.length);
   assert.notEqual(a.planHash,b.planHash);
   for(const sync of [{mode:'immediate'},{mode:'within',ms:3000}])assert.notEqual(a.planHash,compileJoint({...plan,sync}).planHash);
   assert.notEqual(compileJoint({...plan,sync:{mode:'within',ms:3000}}).planHash,compileJoint({...plan,sync:{mode:'within',ms:3001}}).planHash);
   assert.equal(a.planHash,compileJoint(parsePlan(JSON.parse(JSON.stringify(plan)))).planHash);
   assert(Object.values(spec.evidenceRequirements).every(Boolean));
 });
}
test('the joint editor rejects unsupported intent, roles, endpoint injection and implicit timing changes',()=>{
 const p=jointDefaults('ticket');
 for(const patch of [{version:2},{site:'__proto__'},{actor:'outside'},{actor:'writer'},{before:' '},{before:p.after},
    {after:'api_key="example"'},{after:'line\n2'},{after:'a'.repeat(61)},{after:'sk-syntheticvalue123'},
    {after:'记录 ',origin:'arbitrary'},{credentials:{}},{source:'C:/project'},{sql:'select 1'},{entry:'http://localhost:6000'},
    {steps:[]},{sync:'within'},{sync:{}},{sync:{mode:'immediate',ms:0}},{sync:{mode:'within',ms:'500'}},
    {sync:{mode:'within',ms:0}},{sync:{mode:'within',ms:499}},{sync:{mode:'within',ms:1000.5}},{sync:{mode:'within',ms:15001}},
    {sync:{mode:'refresh',restart:true}}])assert.throws(()=>parsePlan({...p,...patch}),/JOINT_PLAN/);
 assert.throws(()=>parsePlan({...p,site:'status-ticket'}),/JOINT_PLAN/);
 assert.throws(()=>parsePlan({...p,site:'gitea',actor:'other'}),/JOINT_PLAN/);
 for(const ms of [500,15000])assert.equal(parsePlan({...p,sync:{mode:'within',ms}}).sync.ms,ms);
});
test('business IDs are resolved by receipt origin and never by position, defaults or a different actor’s record',()=>{
 const plan=jointDefaults('gitea'),{actors}=compileJoint(plan);
 const account=(role,userId)=>({step:'login_'+role,role,identity:{web:actors[role],api:actors[role],database:actors[role],userId},
   acceptance:'accepted',complete:true,result:{}});
 const login=account('reader',4),owner=account('owner',2);
 const receipt={...login,step:'submit',result:{id:372,headingId:372}};
 const control={...owner,step:'control',result:{id:7,status:201}};
 const run={plan,actors,receipts:[login,owner,control,receipt]};
 const action={bindings:{origin:'submit'}};
 assert.deepEqual(bindId(action,run),{from:'submit',id:372});
 assert.equal(bindId({bindings:{origin:'control'}},run).id,7);
 for(const receipts of [[],[receipt],[login,receipt,receipt],...[{result:{id:0}},{result:{id:'13'}},{result:{id:12.3}},{result:{}},
   {result:{id:7,headingId:7}},{result:{id:372,headingId:475}},{role:'owner'},{identity:owner.identity},
   {identity:{...login.identity,userId:19}},{identity:{...login.identity,database:actors.owner}},
   {acceptance:'rejected'},{error:'ERROR'},{complete:false},{identity:undefined}].map(p=>[login,owner,control,{...receipt,...p}])])
   assert.throws(()=>bindId(action,{...run,receipts}),/JOINT_BINDING/);
 assert.throws(()=>bindId({bindings:{origin:'login'}},run),/JOINT_BINDING/);
});
test('sample receipt must belong to the selected account and match the visible ID',()=>{
 const plan={...jointDefaults('registration'),actor:'other'},{actors}=compileJoint(plan);
 const user=actors.other,id='44e10865-62ee-4ed3-af30-c67d0d6310d5';
 const login={step:'login_other',role:'other',identity:{api:user,web:user,database:user,userId:'participant-other'},
   complete:true,acceptance:'accepted',result:{}};
 const submit={...login,step:'submit',result:{id,webId:id,status:201}};
 const action={bindings:{origin:'submit'}},run={actors,plan,receipts:[login,submit]};
 assert.equal(bindId(action,run).id,id);
 for(const patch of [{role:'owner'},{result:{...submit.result,webId:'bad'}},{result:{...submit.result,status:500}}])
   assert.throws(()=>bindId(action,{...run,receipts:[login,{...submit,...patch}]}),/JOINT_BINDING/);
 assert.throws(()=>bindId({bindings:{origin:'control'}},run),/JOINT_BINDING/);
});
function sampler(ms=1000){
 let now=0;const history=[],reads=[];
 const clock={now:()=>now,wait:async delay=>{now+=delay;}};
 return {history,reads,run:(mode,read,signal=new AbortController().signal)=>
   measure({mode,...(mode==='within'?{ms}:{})},0,signal,history,async reload=>{
     reads.push(reload);const [cost,v]=read(reads.length);now+=cost;return {a:v[0],b:v[1]};
   },value=>value.a===1&&value.b===1,clock)};
}
test('immediate samples once and refresh records an unmodified baseline then one refresh',async()=>{
 for(const mode of ['immediate','refresh']){
   const c=sampler(),answer=await c.run(mode,i=>[15,i===1?[0,0]:[1,1]]);
   assert.deepEqual(c.reads,mode==='immediate'?[false]:[false,true]);
   assert.equal(answer.a,mode==='immediate'?0:1);
   assert.equal(c.history[0].values.a,0);
 }
});
test('limited-time success is inclusive at the exact deadline and never reloads',async()=>{
 const c=sampler(500);
 assert.deepEqual(await c.run('within',i=>[i===1?100:250,i===1?[1,0]:[1,1]]),{a:1,b:1});
 assert.deepEqual(c.history.map(s=>s.elapsedMs),[100,500]);
 assert.deepEqual(c.reads,[false,false]);
});
test('a late success, missing in-window coverage or aborted observation is inconclusive',async()=>{
 await assert.rejects(sampler(500).run('within',i=>[i===1?100:251,i===1?[1,0]:[1,1]]),/JOINT_CLOCK/);
 await assert.rejects(sampler(500).run('within',()=>[522,[0,0]]),/JOINT_CLOCK/);
 await assert.rejects(sampler(3000).run('within',i=>[i===1?25:3000,[1,0]]),/JOINT_CLOCK/);
 const c=sampler();
 await assert.rejects(c.run('within',()=>[50,[1,1]],AbortSignal.abort()));
 assert.deepEqual(c.reads,[]);
});
test('alternating good fields cannot combine into a success across samples',async()=>{
 const c=sampler();
 const answer=await c.run('within',i=>[30,i%2?[1,0]:[0,1]]);
 assert.equal(answer.a+answer.b,1);assert(c.history.length>3);
 assert(c.reads.every(v=>!v));
});
test('the stop predicate reads exact per-entity values and all sources, not just id or title',()=>{
 const plan=jointDefaults('ticket'),{spec}=compileJoint(plan);
 const v={id:'a',owner:'participant-owner',title:plan.after,attribute:'high'};
 const observed={saved:v,bound:v.id,api:v,db:v,count:1,web:v,visible:1};
 assert(syncReached(spec,observed));
 for(const patch of [{bound:'b'},{db:{...v,id:'b'}},{count:2},{web:{...v,title:plan.before}},{api:undefined},{saved:null},
   {api:{...v,owner:'other'}},{web:{...v,attribute:'low'}}])assert(!syncReached(spec,{...observed,...patch}));
});
test('source drift never preserves a positive conclusion',()=>{
 const r={status:'pass',checks:[{status:'pass'},{status:'fail'}]};
 invalidate(r,'JOINT_SCOPE');
 assert.equal(r.status,'inconclusive');assert(r.checks.every(c=>c.status==='inconclusive'&&c.reason==='JOINT_SCOPE'));
});

test('retest summaries keep missing conditions unresolved and separate repeat, regression and new evidence',()=>{
  const parent={projectId:'p',id:'a',planHash:'hash',outcomes:['fail','fail','fail','pass','inconclusive'].map((status,id)=>({status,id}))};
  const run={projectId:'p',parentRunId:'a',planHash:'hash',stages:[{conditions:parent.outcomes}],
    checks:['pass','fail','inconclusive','fail','pass'].map((status,id)=>({status,id}))};
  assert.deepEqual(retestDelta(parent,run),{resolved:1,persistent:1,unconfirmed:1,regressed:1,nowVerified:1});
  assert.equal(retestDelta(parent,{...run,checks:[]}).unconfirmed,3);
  for(const patch of [{projectId:'q'},{planHash:'another'},{running:true},{parentRunId:'b'}])assert.equal(retestDelta(parent,{...run,...patch}),undefined);
});

test('one stale REST list or repository counter blocks a joint synchronization result',()=>{
 const plan=jointDefaults('gitea'),{spec}=compileJoint(plan);
 const api={id:29,title:plan.after,state:'closed'},lists=[[{id:7,title:'对照工单 保留原始信息'}],[{id:29,title:plan.after}]];
 const v={bound:29,api,web:api,db:api,saved:api,counts:[1,1],stored:[1,1],apiCounts:[1,1],apiLists:lists,dbLists:lists,
   open:[7],dbOpen:[7],openTitles:[lists[0][0].title],closed:[29],dbClosed:[29],closedTitles:[plan.after],tabs:[[1,1],[1,1]]};
 assert(syncReached(spec,v));
 for(const patch of [{apiCounts:[2,0]},{apiLists:undefined},{stored:[2,0]},{dbLists:[[],[]]},
   {apiLists:[[...lists[0],...lists[1]],[]]},{tabs:[[2,0],[1,1]]},{closedTitles:[plan.before]}])
   assert(!syncReached(spec,{...v,...patch}));
});

test('a generic 404 matching the selected title is not a leak, but a genuine issue, extra title or body still fails',()=>{
 const reference={status:404,text:'Page Not Found'};
 const actual=(patch={},title='Not Found')=>denialEvidence(title,'private description',reference,{...reference,hasRecord:false,...patch});
 assert.equal(actual().matchedTitle,true);assert.equal(actual().sharedMessage,true);assert(!actual().exposed);
 assert(actual({text:'Page Not Found · Not Found'}).exposed);
 assert(actual({hasRecord:true}).exposed);
 assert(actual({status:200}).exposed);
 assert(actual({text:'Page Not Found · private description'},'other title').exposed);
 assert(actual({text:'Page Not Found · private title'},'private title').exposed);
 assert(!hasIssueData({message:'Not Found',url:'api-docs'}));
 assert(hasIssueData({data:[{number:2,title:'Not Found'}]}));
});

test('only the timing line inside a recognized Gitea error-page footer is variable',()=>{
  const top='Explore\n404 Not Found\nAccess denied\n';
  const footer=ms=>'Powered by Gitea\nVersion: 1.26.4\nPage: '+ms+'ms Template: 1ms\nAuto\nEnglish\nLicenses\nAPI';
  const baseline=denialText(top+footer(1),footer(1));
  assert.equal(denialText(top+footer(26),footer(26)),baseline);
  assert.notEqual(denialText(top+'Not Found\n'+footer(26),footer(26)),baseline);
  assert.notEqual(denialText(top+'Page: 3ms Template: 1ms\n'+footer(26),footer(26)),baseline);
  assert.equal(denialText(top+footer(1),'different footer'),top+footer(1));
  assert.equal(denialText(top,''),top);
});
