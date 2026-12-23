import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,readFile,writeFile,mkdtemp,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {inventoryExample,retestDelta,jointReport} from '@website-verification/contracts/joint';
import {jointRepair,repairMarkdown} from '@website-verification/contracts/repair';
import {openJointTest,route,approvalArgs,launchArgs} from '../helpers/joint.mjs';

async function fixture(t){
  const parent=resolve('output/ui-refresh/inventory-tests');
  await mkdir(parent,{recursive:true});
  const root=await mkdtemp(join(parent,'case-')),project=join(root,'materials');
  await cp('samples/materials',project,{recursive:true});
  const s=await openJointTest(root);
  t.after(()=>s.host.close());
  let p=await s.index(project);
  const edit=async(file,from,to)=>{
    const path=join(project,file),before=await readFile(path,'utf8');
    assert.equal(before.split(from).length,2,from);
    await writeFile(path,before.replace(from,to));
  };
  const reindex=async()=>p=await s.index(project,p);
  const preview=args=>s.preview(p,args);
  const run=async args=>s.run(p,await preview(args));
  return {s,root,project,edit,reindex,preview,run,get p(){return p;}};
}
const expectation=inventoryExample();
function expectComplete(r){
  assert.equal(r.plan.site,'inventory');assert.equal(r.planning.ir.version,2);
  assert.equal(r.status,'pass',r.reason);
  assert.equal(r.stages.length,7);
  assert.equal(r.checks.length,40);
  assert.ok(r.checks.every(c=>c.status==='pass'));
  assert.equal(r.stopped,true);
  const [first,second,third,initial,submit,repeat,forbid,decide,confirm]=r.receipts;
  assert.equal(new Set([first,second,third].map(c=>c.identity.userId)).size,3);
  assert.equal(initial.result.db.count,0);
  assert.equal(submit.result.code,201);assert.equal(repeat.result.code,200);
  assert.equal(submit.result.keyMatches,true);assert.equal(repeat.result.keyMatches,true);
  assert.equal(submit.result.id,repeat.result.id);
  assert.equal(forbid.result.code,403);assert.equal(forbid.acceptance,'rejected');
  assert.notEqual(forbid.identity.userId,forbid.observer.userId);
  for(const action of [repeat,forbid,decide,confirm]){
    assert.equal(action.link.id,submit.result.id);
    assert.deepEqual(action.result.web,action.result.api);assert.deepEqual(action.result.db,action.result.api);
    assert.equal(action.result.db.count,1);
  }
  assert.ok(confirm.images.length);
  assert.doesNotMatch(JSON.stringify(r),/Bearer |"password"|"access":|"key":\s*"[0-9a-f]{8}-/);
}

test('IR v2 on Express performs real submission, repeat, denial, approval and rejection with an independent SQLite store',async t=>{
  const f=await fixture(t);
  const a=await f.preview({expectation});
  const path=route(f.p);
  assert.deepEqual(await f.s.api(path+'runs'),[]);
  assert.equal((await f.s.request(path+'preview',{...approvalArgs(f.p),plan:a.plan})).data.error,'JOINT_PLAN');
  await f.edit('public/site.css','box-sizing:border-box','box-sizing: border-box');
  assert.equal((await f.s.request(path+'runs',launchArgs(f.p,a))).data.error,'JOINT_NODE');
  await f.reindex();
  const approved=await f.run({expectation});
  expectComplete(approved);
  assert.equal(approved.receipts.at(-1).result.db.stock,7);
  const rejected=await f.run({expectation:inventoryExample(true).replace('尝试批准','尝试驳回')});
  expectComplete(rejected);
  assert.notEqual(approved.instanceId,rejected.instanceId);
  assert.notEqual(approved.planHash,rejected.planHash);
  assert.equal(rejected.receipts.at(-1).result.db.stock,10);
  assert.equal(rejected.receipts.at(-1).result.web.state,'已驳回');
  assert.ok(jointReport(rejected).includes('业务检验 IR v2'));

  // Keep the business intent. Move both the HTTP routes and the backing schema.
  // The old approval must not silently transfer to a changed adapter.
  for(const file of ['jianshi-node.json','src/site.ts','public/app.js']){
    const path=join(f.project,file);
    const source=await readFile(path,'utf8');
    await writeFile(path,source.replaceAll('/api/requests','/api/orders').replaceAll('/api/me','/api/who')
      .replaceAll('requisitions','orders').replaceAll('warehouse','supply')
      .replaceAll('remaining','balance').replaceAll('requester','creator').replaceAll('units','amount'));
  }
  await f.reindex();
  assert.equal((await f.s.request(path+'preview',{...approvalArgs(f.p),parentRunId:approved.id})).data.error,'JOINT_VERSION');
  const remapped=await f.run({expectation});
  expectComplete(remapped);
  assert.notEqual(remapped.planHash,approved.planHash);
  assert.deepEqual(remapped.plan.ir,approved.plan.ir);
  assert.equal(remapped.plan.adapter.stock.available,'balance');
  assert.equal(remapped.plan.adapter.routes.list,'/api/orders');
  assert.equal(remapped.receipts.at(-1).result.db.stock,7);
});

test('same-project stock defect is visible even when all three sources agree, a repair reuses the same IR and plan',async t=>{
  const f=await fixture(t),file='src/site.ts';
  await f.edit(file,'remaining=remaining-?','remaining=remaining-?+1');await f.reindex();
  const failed=await f.run({expectation});
  assert.equal(failed.status,'fail',failed.reason);
  assert.deepEqual(failed.checks.filter(c=>c.status==='fail').map(c=>c.id),['decide_stock','confirm_stock']);
  const bundle=jointRepair(failed);
  assert.equal(bundle.passed,38);
  assert.ok(bundle.issues[0].differences.every(c=>c.observed===8&&c.expected===7));
  assert.ok(repairMarkdown(bundle).includes('decide.web.stock'));
  await f.edit(file,'remaining=remaining-?+1','remaining=remaining-?');await f.reindex();
  const pre=await f.preview({parentRunId:failed.id});
  assert.equal(pre.sourceChanged,true);assert.equal(pre.planHash,failed.planHash);
  const fixed=await f.s.run(f.p,pre);
  expectComplete(fixed);
  assert.deepEqual(fixed.planning,failed.planning);
  assert.notEqual(fixed.sourceHash,failed.sourceHash);
  assert.equal(fixed.parentRunId,failed.id);
  assert.deepEqual(await f.s.api(route(f.p)+'runs/'+failed.id),failed);
  const rows=await f.s.api(route(f.p)+'runs');
  assert.equal(retestDelta(rows.find(r=>r.id===failed.id),fixed).resolved,2);
});
test('a duplicate order, an accepted unauthorized decision or missing observation never release a later write',async t=>{
  const f=await fixture(t);
  const file='src/site.ts';
  const unmodified=await readFile(join(f.project,file),'utf8');
  await f.edit(file,'submission TEXT NOT NULL UNIQUE','submission TEXT NOT NULL');
  await f.edit(file,'if(prior){','if(false && prior){');
  await f.reindex();
  const duplicated=await f.run({expectation});
  assert.equal(duplicated.status,'fail',duplicated.reason);
  assert.equal(duplicated.receipts.at(-1).step,'repeat');
  assert.equal(duplicated.receipts.at(-1).result.db.count,2);
  assert.ok(duplicated.checks.some(c=>c.id==='singleSubmission'&&c.status==='fail'));
  await writeFile(join(f.project,file),unmodified);
  await f.edit(file,"who.role!=='reviewer'","who.role==='applicant'");
  await f.reindex();
  const forbidden=await f.run({expectation});
  assert.equal(forbidden.status,'fail',forbidden.reason);
  assert.equal(forbidden.receipts.at(-1).step,'forbid');
  assert.equal(forbidden.receipts.at(-1).result.db.stock,7);
  assert.ok(forbidden.checks.some(c=>c.status==='fail'&&c.stage==='permission'));
  await writeFile(join(f.project,file),unmodified);
  await f.edit('public/app.js',"el('stock').textContent=result.stock","el('stock').textContent='未取得'");
  await f.reindex();
  const unknown=await f.run({expectation});
  assert.equal(unknown.status,'inconclusive',unknown.reason);
  assert.equal(unknown.receipts.at(-1).step,'initial');
  assert.ok(!unknown.receipts.some(r=>r.step==='submit'));
  const inconclusive=jointRepair(unknown);
  assert.equal(inconclusive.reason,'JOINT_INCOMPLETE');
  assert.equal(inconclusive.issues.filter(c=>c.reason==='NOT_RUN').length,35);
  assert.ok(inconclusive.issues.some(c=>c.reason==='INSUFFICIENT_EVIDENCE'));
  assert.equal(inconclusive.issues.filter(c=>c.status==='fail').length,0);
});
