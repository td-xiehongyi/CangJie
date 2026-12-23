import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {join} from 'node:path';
import {approvalArgs,launchArgs,openJointTest,route} from '../helpers/joint.mjs';
import {previewLab,short} from '../helpers/language.mjs';
import {setupDiscovery,action,read,overview} from '../support/discovery.mjs';

async function fixture(t){
  const lab=await previewLab();t.after(lab.restore);
  delete process.env.JIANSHI_LAB_SHA256;
  delete process.env.JIANSHI_LAB_PYTHON;
  const env=join(lab.root,'virtual');
  await mkdir(join(env,'Scripts'),{recursive:true});
  await writeFile(join(env,'Scripts','python.exe'),'stub-only',{flag:'wx'});
  const queue=[lab.project,env];
  let s=await openJointTest(lab.root,async()=>queue.shift()??null);
  t.after(()=>s.host.close());
  const p=await s.index(lab.project),base=route(p);
  const labs=base+'labs',scope=approvalArgs(p);
  const payload=(revision,extra={})=>({...scope,revision,...extra});
  const start=(revision=0,args={})=>s.api(labs+'/inspect',payload(revision,args));
  const prepare=(token,revision=0)=>s.api(labs+'/prepare',payload(revision,{token,confirmed:true}));
  const activate=(token,revision=0)=>s.api(labs+'/activate',payload(revision,{token,confirmed:true}));
  const boot=async()=>{await s.host.close();s=await openJointTest(lab.root);return s;};
  return {lab,env,s,p,labs,base,scope,queue,payload,start,prepare,activate,boot};
}
async function blocked(response,code){
  const {status,data}=await response;
  assert.ok(status>=400&&status<500,JSON.stringify(data).slice(0,200));
  assert.equal(data.error,code);
}
test('project-scoped enrollment uses a native picker and two distinct confirmations, invalidates approvals and survives a restart',async t=>{
  const {lab,s,p,labs,base,scope,queue,payload,start,prepare,activate,boot}=await fixture(t);
  assert.deepEqual(await s.api(labs),{revision:0,versions:[]});
  assert.equal((await s.request(labs,undefined,false)).status,401);
  for(const forged of [{directory:lab.project},{python:lab.keys.JIANSHI_LAB_PYTHON},{catalogHash:lab.keys.JIANSHI_LAB_SHA256},{reuse:true},{newEnvironment:'true'}])
    await blocked(s.request(labs+'/inspect',payload(0,forged)),'JOINT_REGISTRATION');
  assert.equal(queue.length,2);
  const ticket=await start();
  assert.equal(ticket.kind,'catalog');
  assert.equal(queue.length,0);
  await blocked(s.request(labs+'/prepare',payload(0,{token:ticket.token})),'JOINT_CONSENT');
  const ready=await prepare(ticket.token);
  await blocked(s.request(labs+'/prepare',payload(0,{token:ticket.token,confirmed:true})),'JOINT_REGISTRATION');
  await blocked(s.request(labs+'/activate',payload(0,{token:ready.token,confirmed:false})),'JOINT_CONSENT');
  await blocked(s.request(base+'preview',{...scope,expectation:short}),'JOINT_LAB');
  const first=await activate(ready.token);
  assert.equal(first.revision,1);
  assert.equal(first.active,ready.version.id);
  assert.equal(first.versions[0].catalogHash,lab.keys.JIANSHI_LAB_SHA256);
  assert.equal(first.versions[0].pythonHash,undefined);
  const approval=await s.preview(p,{expectation:short});
  assert.equal(approval.labVersion.id,first.active);
  await blocked(s.request(labs+'/inspect',payload(0,{reuse:true})),'JOINT_REGISTRATION');
  const scan=await start(1,{reuse:true});
  const next=await prepare(scan.token,1);
  const second=await activate(next.token,1);
  assert.notEqual(second.active,first.active);
  assert.equal(second.versions.length,2);
  await blocked(s.request(base+'runs',launchArgs(p,approval)),'JOINT_APPROVAL');
  const after=await boot();
  assert.deepEqual(await after.api(labs),second);
  const original=await after.api(labs+'/activate',payload(2,{versionId:first.active,confirmed:true}));
  const preview=await after.preview(p,{expectation:short});
  assert.equal(original.revision,3);
  assert.equal(preview.labVersion.id,first.active);
  assert.equal(preview.labVersion.revision,3);
  assert.equal(preview.planHash,approval.planHash);
  assert.deepEqual(await after.api(base+'runs'),[]);
});
test('changed source before consent, expired scope, changed prepared bytes and changed interpreter cannot get a new approval',async t=>{
  const {lab,env,s,p,labs,base,scope,queue,payload,start,prepare,activate}=await fixture(t);
  const old=await readFile(lab.file);
  let ticket=await start();
  await appendFile(lab.file,'changed');
  await blocked(s.request(labs+'/prepare',payload(0,{token:ticket.token,confirmed:true})),'JOINT_REGISTRATION');
  await writeFile(lab.file,old);
  queue.push(lab.project,env);
  ticket=await start();
  await blocked(s.request(labs+'/prepare',{...payload(0,{token:ticket.token,confirmed:true}),snapshotId:randomUUID()}),'JOINT_SCOPE');
  const ready=await prepare(ticket.token);
  const version=await activate(ready.token);
  const a=await s.preview(p,{expectation:short});
  const file=join(s.options.directory,'joint-labs',p.id,version.active,'application','manage.py');
  await appendFile(file,'different');
  await blocked(s.request(base+'preview',{...scope,expectation:short}),'JOINT_REGISTRATION');
  await blocked(s.request(base+'runs',launchArgs(p,a)),'JOINT_REGISTRATION');
  await writeFile(file,old);
  await s.preview(p,{expectation:short});
  await appendFile(join(env,'Scripts','python.exe'),'changed');
  await blocked(s.request(base+'preview',{...scope,expectation:short}),'JOINT_REGISTRATION');
});
test('inspection of a raw source reads allowlisted files only and does not execute its manage.py',async t=>{
  const {lab,queue,s,labs,payload,start}=await fixture(t);
  const raw=join(lab.root,'raw');
  await mkdir(raw);
  await writeFile(join(raw,'manage.py'),'raise RuntimeError("not for inspection")');
  for(const name of ['old.sqlite3','.env','backup.zip'])await writeFile(join(raw,name),'unrelated');
  queue[0]=raw;
  const ticket=await start();
  assert.equal(ticket.fileCount,1);
  assert.equal(ticket.kind,'source');
  assert.equal((await s.api(labs)).revision,0);
  await blocked(s.request(labs+'/inspect',payload(0)),'JOINT_PICK_CANCELLED');
  await blocked(s.request(labs+'/activate',payload(0,{confirmed:true,token:ticket.token})),'JOINT_REGISTRATION');
  queue.push(raw);
  await blocked(s.request(labs+'/inspect',payload(0,{settings:'../settings.py'})),'JOINT_PREPARE');
});

test('only current confirmed rule content can seed an IR, stale references and changed sources block launches',async t=>{
  const lab=await previewLab();t.after(lab.restore);
  const x=await setupDiscovery(t,(p,n)=>n===1?action([read('src/orders.ts',1,9)]):overview(p.files));
  const s=await openJointTest(lab.root,async()=>lab.project);t.after(()=>s.host.close());
  await s.api('/settings',{...x.config,key:'synthetic-local-api-key',remember:false});
  const p=await s.index(x.root),base=route(p),path='/projects/'+p.id;
  const initial=await s.api(path+'/discovery',{confirmed:true,scopeHash:p.scope.scopeHash,expectedRevision:p.revision,requestId:randomUUID()});
  let session;
  for(let n=0;n<200;n++){
    session=await s.api('/discovery/'+initial.id);
    if(session.status==='completed')break;
    await wait(25);
  }
  assert.equal(session.status,'completed');
  const expectedBehavior=short.split('。').filter(Boolean);
  const rule=await s.api(path+'/rules/confirm',{discoveryId:session.id,suggestionId:session.result.suggestions[0].id,
    answers:{'请确认未付款订单可取消及库存恢复规则。':'本轮测试确认规则与预期行为的关联'},expectedBehavior,
    expectedRevision:0,confirmed:true});
  const ref=({id,version,projectId,contentHash})=>({id,version,projectId,contentHash});
  const ruleRef=ref(rule);
  Object.assign(p,await s.api(path+'/discovery-scope'));
  const scope=approvalArgs(p);
  const auth={...scope,revision:0,confirmed:true};
  const ticket=await s.api(base+'labs/inspect',{...scope,revision:0});
  const ready=await s.api(base+'labs/prepare',{...auth,token:ticket.token});
  await s.api(base+'labs/activate',{...auth,token:ready.token});
  const preview=args=>s.request(base+'preview',{...scope,...args});
  await blocked(preview({ruleRef,expectation:short}),'JOINT_PLAN');
  for(const changed of [{projectId:randomUUID()},{contentHash:'a'.repeat(64)},{version:2},{text:short}]){
    await blocked(preview({ruleRef:{...ruleRef,...changed}}),'JOINT_RULE_CHANGED');
  }
  const a=await s.preview(p,{ruleRef});
  assert.deepEqual(a.ruleRef,ruleRef);
  assert.equal(a.plan.text,expectedBehavior.join('\n'));
  assert.equal(a.planning.ir.steps.length,expectedBehavior.length);
  assert.equal(a.planning.origin,'local');
  const pending=await s.api(path+'/rules/'+rule.id+'/revise',{expectedRevision:1,expectedBehavior,note:'补充测试依据'});
  await blocked(preview({ruleRef}),'JOINT_RULE_CHANGED');
  await blocked(preview({ruleRef:ref(pending)}),'JOINT_RULE_CHANGED');
  await blocked(s.request(base+'runs',launchArgs(p,a)),'JOINT_RULE_CHANGED');
  const latest=await s.api(path+'/rules/'+rule.id+'/confirm-version',{expectedRevision:2,version:pending.version,confirmed:true});
  const b=await s.preview(p,{ruleRef:ref(latest)});
  await appendFile(join(x.root,'src','orders.ts'),'\n// changed after confirmation\n');
  await blocked(preview({ruleRef:ref(latest)}),'JOINT_RULE_CHANGED');
  await blocked(s.request(base+'runs',launchArgs(p,b)),'JOINT_RULE_CHANGED');
  assert.equal(x.requests.length,2);
  assert.deepEqual(await s.api(base+'runs'),[]);
});
