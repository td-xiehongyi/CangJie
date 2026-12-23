import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,appendFile,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {approvalArgs,launchArgs,openJointTest,route} from '../helpers/joint.mjs';
import {previewLab,prose,short,isolation} from '../helpers/language.mjs';

test('multi-file previews preserve sorted hashes and reject same-size drift without hiding early language errors',async t=>{
  const fixture=await previewLab();t.after(fixture.restore);
  const sha=data=>createHash('sha256').update(data).digest('hex');
  const file=name=>join(fixture.project,'application',name);
  const entries=[['manage.py',sha(await readFile(fixture.file))]];
  for(let i=19;i>=0;i--){
    const name='module-'+i+'.py',content='# '+i+' '+'.'.repeat(i%2?32:4096);
    await writeFile(file(name),content,{flag:'wx'});
    entries.push([name,sha(content)]);
  }
  const catalog=join(fixture.project,'jianshi-lab.json');
  const raw=JSON.parse(await readFile(catalog,'utf8'));
  raw.fileCount=entries.length;
  raw.payloadHash=sha(JSON.stringify(Object.fromEntries(entries.sort(([a],[b])=>a<b?-1:a>b?1:0))));
  await writeFile(catalog,JSON.stringify(raw));
  process.env.JIANSHI_LAB_SHA256=sha(JSON.stringify(raw));
  const s=await openJointTest(fixture.root);t.after(()=>s.host.close());
  const p=await s.index(fixture.project);
  const a=await s.preview(p,{expectation:isolation});
  const b=await s.preview(p,{expectation:isolation});
  assert.equal(a.planHash,b.planHash);
  assert.equal(a.planning.origin,'local');
  assert.notEqual(a.approval,b.approval);
  const changed=file('module-9.py');
  await writeFile(changed,(await readFile(changed,'utf8')).replace('9','8'));
  const preview=expectation=>s.request(route(p)+'preview',{...approvalArgs(p),expectation});
  const error=await preview('如果'+isolation);
  assert.match(error.data.error,/^JOINT_LANGUAGE\|1\|/);
  assert(!error.data.approval);
  const drift=await preview(isolation);
  assert.equal(drift.data.error,'JOINT_CATALOG');
  assert(!drift.data.approval);
  assert.deepEqual(await s.api(route(p)+'runs'),[]);
});

test('the server accepts prose only, preserves all obligations and checks enrollment and read scope before any writes',async t=>{
  const fixture=await previewLab();t.after(fixture.restore);
  const s=await openJointTest(fixture.root);t.after(()=>s.host.close());
  const p=await s.index(fixture.project),base=route(p),scope=approvalArgs(p);
  const preview=(x,auth=true)=>s.request(base+'preview',{...scope,...x},auth);
  assert.equal((await preview({expectation:prose},false)).status,401);
  for(const [params,reason] of [
    [{expectation:prose,plan:{}},/^JOINT_PLAN$/],
    [{expectation:prose,parentRunId:'ignored'},/^JOINT_PLAN$/],
    [{expectation:prose,script:'ignored'},/^JOINT_PLAN$/],
    [{expectation:prose,scopeHash:'changed'},/^JOINT_SCOPE$/],
    [{expectation:prose.replace('将标题','如果可以将标题')},/^JOINT_LANGUAGE\|10\|/],
    [{expectation:prose.replace('初稿','密钥')},/^JOINT_SENSITIVE$/],
    [{expectation:{}},/^JOINT_LANGUAGE$/]
  ]){
    const denied=await preview(params);
    assert.equal(denied.status,400);
    assert.match(denied.data.error,reason);
    assert(!denied.data.approval);
  }
  const a=await s.preview(p,{expectation:prose});
  assert.equal(a.plan.text,prose);
  assert.equal(a.plan.site,'language');
  assert.equal(a.plan.actions.find(v=>v.watch).watch.field,'title');
  assert.equal(a.plan.resource.owner,'writer_id');
  assert.equal(a.plan.actions.find(s=>s.kind==='create').role,'user1');
  assert.equal((await preview({plan:a.plan})).status,400);
  assert.deepEqual(await s.api(base+'runs'),[]);
  assert(!(await readdir(join(fixture.root,'workbench'))).includes('language-instances'));
  const b=await s.preview(p,{expectation:short});
  assert.notEqual(a.planHash,b.planHash);
  const launch=launchArgs(p,b);
  assert.equal((await s.request(base+'runs',launchArgs(p,a))).data.error,'JOINT_APPROVAL');
  assert.equal((await s.request(base+'runs',{...launch,confirmed:false})).data.error,'JOINT_CONSENT');
  assert.equal((await s.request(base+'runs',{...launch,expectation:short})).data.error,'JOINT_PLAN');
  process.env.JIANSHI_LAB_SHA256='0'.repeat(64);
  assert.equal((await preview({expectation:prose})).data.error,'JOINT_LAB');
  Object.assign(process.env,fixture.keys);
  await appendFile(fixture.file,'# source changed');
  assert.equal((await preview({expectation:short})).data.error,'JOINT_CATALOG');
  const started=await s.request(base+'runs',launch);
  assert.equal(started.status,202);
  const run=await s.poll(p,started.data.id);
  assert.equal(run.status,'inconclusive');
  assert.equal(run.reason,'JOINT_CATALOG');
  assert.equal(run.instanceId,undefined);
  assert.equal(run.receipts.length,0);
  assert(!(await readdir(join(fixture.root,'workbench'))).includes('language-instances'));
  assert.equal((await s.request(base+'runs',launchArgs(p,b))).data.error,'JOINT_APPROVAL');
  assert.equal((await s.request(base+'runs',launch)).data.id,run.id);
  assert.equal((await s.api(base+'runs')).length,1);
});
