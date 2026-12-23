import test from 'node:test';
import assert from 'node:assert/strict';
import {appendFile,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {languageOutline} from '@website-verification/contracts/joint';
import {previewLab,prose,short} from '../helpers/language.mjs';
import {approvalArgs,launchArgs,openJointTest,route} from '../helpers/joint.mjs';
import {loopbackPlanner,informal,complete} from '../helpers/business-model.mjs';
import {ArtifactStore} from '../../apps/host/dist/artifacts/store.js';
import {digest} from '../../apps/host/dist/projects/inspect.js';

async function setup(t){
  const fixture=await previewLab();t.after(fixture.restore);
  const mock=await loopbackPlanner();t.after(()=>mock.close());
  const s=await openJointTest(fixture.root);t.after(()=>s.host.close());
  const p=await s.index(fixture.project),base=route(p),scope=approvalArgs(p);
  await s.api('/settings',mock.settings);
  const path=base+'model/';
  const disclose=(expectation=informal)=>s.api(path+'disclosure',{...scope,expectation});
  const send=(d,extra={})=>s.request(path+'preview',{...scope,expectation:informal,confirmed:true,
    requestHash:d.requestHash,disclosureId:d.disclosureId,...extra});
  return {fixture,mock,s,p,base,path,scope,disclose,send};
}

test('only the disclosed body reaches the model, no implicit fallback, no project files and no execution',async t=>{
  const {fixture,mock,s,p,base,path,scope,disclose,send}=await setup(t);
  const local=await s.preview(p,{expectation:short});
  assert.equal(local.planning.origin,'local');
  assert.match((await s.request(base+'preview',{...scope,expectation:informal})).data.error,/JOINT_LANGUAGE\|4/);
  assert.equal((await s.request(path+'disclosure',{...scope,expectation:informal},false)).status,401);
  assert.equal((await s.request(base+'preview',{...scope,expectation:short,ir:local.planning.ir})).data.error,'JOINT_PLAN');
  for(const word of ['密钥','fixture-credential-only','https://example.org/actual','secret=abc','test@example.org']){
    const rejected=await s.request(path+'disclosure',{...scope,expectation:short.replace('审批中',word)});
    assert.equal(rejected.data.error,'JOINT_SENSITIVE');
  }
  const d=await disclose();
  assert.deepEqual(d.assistedLines,[4,5]);
  assert.equal(d.model,mock.settings.model);
  assert.equal(d.serviceUrl,mock.settings.serviceUrl);
  assert.equal(d.bytes,Buffer.byteLength(d.body));
  assert.doesNotMatch(d.body,/jianshi-lab|library_|custom_accounts|writer_id|\/v1\/articles|fixture-credential-only|manage\.py|jslab|projectId|snapshotId/i);
  assert.deepEqual(JSON.parse(JSON.parse(d.body).messages[1].content).files,[]);
  assert.equal(mock.calls.length,0);
  const res=await send(d);
  assert.equal(res.status,200,res.data.error);
  assert.equal(mock.calls.length,1);
  assert.deepEqual(mock.calls[0],{url:'/v1/chat/completions',body:d.body,authenticated:true});
  const v=res.data;
  assert.equal(v.planning.origin,'model');
  assert.equal(v.planning.irHash,digest(v.planning.ir));
  assert.equal(v.planning.requestHash,d.requestHash);
  assert.deepEqual(v.planning.assistedLines,[4,5]);
  assert.deepEqual(v.planning.usage,{totalTokens:191,estimated:false});
  assert.equal(v.plan.actions.find(a=>a.kind==='modify').endpoint.method,'PATCH');
  assert.equal(v.plan.actions.at(-1).visible,false);
  assert.equal(v.plan.actions.at(-1).target.values.name,'已核准');
  assert.equal(v.scope,'observation_validation');
  assert.deepEqual(await s.api(base+'runs'),[]);
  const report=languageOutline(v);
  assert(report.includes('模型补全第 4、5 句')&&report.includes(v.planning.irHash));
  for(const hidden of [d.disclosureId,v.approval,mock.settings.key,mock.settings.serviceUrl])assert(!report.includes(hidden));
  const dir=join(fixture.root,'workbench','joint-planning',p.id);
  const audit=await readFile(join(dir,v.planning.auditId+'.json'),'utf8');
  assert.doesNotMatch(audit,/fixture-credential-only|审批中|已核准|负责人|个人页|instructions|library_|response/);
  assert.equal(JSON.parse(audit).record.calls[0].status,'completed');
  assert(!(await readdir(join(fixture.root,'workbench'))).includes('language-instances'));
  assert.equal((await send(d)).data.error,'JOINT_DISCLOSURE');
  assert.equal((await s.request(base+'runs',launchArgs(p,v))).data.error,'JOINT_REVIEW');
  assert.equal((await s.request(base+'runs',{...launchArgs(p,v),reviewedIrHash:'incorrect'})).data.error,'JOINT_REVIEW');
  assert.equal(mock.calls.length,1);
});

test('changes to input, recipient, request hash, consent and enrollment cannot be sent using an earlier disclosure',async t=>{
  const {fixture,s,mock,disclose,send}=await setup(t);
  assert.equal((await send(await disclose(),{confirmed:false})).data.error,'JOINT_DISCLOSURE');
  assert.equal((await send(await disclose(),{expectation:informal+' '})).data.error,'JOINT_DISCLOSURE');
  assert.equal((await send(await disclose(),{requestHash:'altered'})).data.error,'JOINT_DISCLOSURE');
  assert.equal((await send(await disclose(),{scopeHash:'altered'})).data.error,'JOINT_SCOPE');
  assert.equal((await send(await disclose(),{payload:'unreviewed'})).data.error,'JOINT_PLAN');
  const old=await disclose();
  await disclose();
  assert.equal((await send(old)).data.error,'JOINT_DISCLOSURE');
  const changed=await disclose();
  await s.api('/settings',{...mock.settings,model:'different'});
  assert.equal((await send(changed)).data.error,'JOINT_DISCLOSURE');
  const stale=await disclose();
  await appendFile(fixture.file,'# changed');
  assert.equal((await send(stale)).data.error,'JOINT_CATALOG');
  assert.equal(mock.calls.length,0);
});

test('one-use model permission survives neither failures nor races, and altered or ungrounded IR cannot yield a ticket',async t=>{
  const {s,p,base,disclose,send,mock}=await setup(t);
  for(const [modify,pattern] of [
    [v=>v.steps.pop(),/JOINT_LANGUAGE/],
    [v=>v.steps[4].visible=true,/JOINT_LANGUAGE\|5/],
    [v=>v.steps[2].count=2,/JOINT_LANGUAGE\|3/],
    [v=>v.steps[3].via='api',/JOINT_LANGUAGE\|4/],
    [v=>v.steps[3].fields[0].value='捏造',/JOINT_LANGUAGE\|4/],
    [v=>v.steps[2].selector='#id',/JOINT_LANGUAGE\|3/],
    [v=>v.steps[4].actors=['负责人'],/JOINT_LANGUAGE\|5/],
    [v=>v.steps[4].views=['共享'],/JOINT_LANGUAGE\|5/],
    [v=>v.steps[3].token='redact me',/JOINT_SENSITIVE/]
  ]){
    mock.answer(clauses=>{const ir=complete(clauses);modify(ir);return ir;});
    const d=await disclose(),v=await send(d);
    assert.match(v.data.error,pattern);
    assert.equal(v.data.approval,undefined);
    assert.equal((await send(d)).data.error,'JOINT_DISCLOSURE');
  }
  mock.answer(()=>({clarifyLine:4}));
  assert.match((await send(await disclose())).data.error,/JOINT_LANGUAGE\|4\|模型无法/);
  mock.answer(()=>'{invalid');
  assert.equal((await send(await disclose())).data.error,'INVALID_JSON');
  assert.deepEqual(await s.api(base+'runs'),[]);
  const waiting=Promise.withResolvers(),release=Promise.withResolvers();
  mock.answer(async clauses=>{waiting.resolve();await release.promise;return complete(clauses);});
  const d=await disclose(),count=mock.calls.length;
  const pending=send(d);
  await waiting.promise;
  try{
    const raced=await send(d);
    assert.equal(raced.data.error,'JOINT_MODEL_BUSY');
    assert.equal((await s.request('/settings/clear',{})).data.error,'MODEL_WORK_ACTIVE');
  }finally{release.resolve();}
  assert.equal((await pending).status,200);
  assert.equal(mock.calls.length,count+1);
  assert.equal((await send(d)).data.error,'JOINT_DISCLOSURE');
  assert.equal((await s.api(base+'runs')).length,0);
  assert.equal(p.id.length,36);
});

test('frozen IR rebinds locally without credentials, preserves the original fingerprint and rejects altered records',async t=>{
  const {fixture,s,p,disclose,send,base,mock}=await setup(t);
  const approved=(await send(await disclose())).data;
  const files=new ArtifactStore(join(fixture.root,'workbench','joint-runs',p.id));
  const launch={...launchArgs(p,approved),reviewedIrHash:approved.planning.irHash};
  // Force a scope failure before any application could be started. Restore the
  // original bytes afterwards to exercise the real historical retest endpoint.
  const before=await readFile(fixture.file);
  await appendFile(fixture.file,'# changed');
  const {id}=await s.api(base+'runs',launch);
  const run=await s.poll(p,id);
  assert.equal(run.reason,'JOINT_CATALOG');
  assert.equal(run.receipts.length,0);
  assert.equal(run.planning.irHash,approved.planning.irHash);
  const {writeFile}=await import('node:fs/promises');
  await writeFile(fixture.file,before);
  await s.api('/settings/clear',{});
  const retry=await s.preview(p,{parentRunId:id});
  assert.deepEqual(retry.planning,run.planning);
  assert.equal(retry.planHash,approved.planHash);
  const entry=await files.read(id+'.json');
  entry.run.planning.irHash='0'.repeat(64);
  await files.write(id+'.json',entry);
  await assert.rejects(s.preview(p,{parentRunId:id}),/JOINT_VERSION/);
  assert.equal(mock.calls.length,1);
});

test('locked clauses preserve the same plan and reject a weakened timing policy',async t=>{
  const {s,p,mock,disclose,send}=await setup(t);
  const local=await s.preview(p,{expectation:prose});
  const d=await disclose(prose);
  assert.deepEqual(d.assistedLines,[]);
  const v=await send(d,{expectation:prose});
  assert.equal(v.data.planHash,local.planHash);
  assert.equal(v.data.planning.irHash,local.planning.irHash);
  mock.answer(clauses=>{const ir=complete(clauses);ir.steps[10].policy={mode:'refresh'};return ir;});
  assert.match((await send(await disclose(prose),{expectation:prose})).data.error,/JOINT_LANGUAGE\|11\|模型改动/);
});
