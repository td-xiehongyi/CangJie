// Optional public-case regression. Expected labels never enter the workbench.
// Only generated test copies are edited, never the imported original samples.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {copyFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {jointDefaults,jointReport} from '@website-verification/contracts/joint';
import {catalog,materializeCase} from './sample-cases.mjs';
import {openJointTest,route} from '../tests/helpers/joint.mjs';

const root=resolve('output/ui-refresh/joint-cases',randomUUID()),out=join(root,'evidence');
await mkdir(out,{recursive:true});
console.log('Evidence',out);
const {host,api,index,preview,run}=await openJointTest(root);
const results=[];
const expected={normal:'pass',defect:'fail',unknown:'inconclusive'};
const signals={'save-drop':'createdApi',duplicate:'singleSubmission','permission-leak':'hiddenRows','field-change':'changeApi',
  'owner-change':'changeApi','title-change':'changeApi','temporary-mutation':'changeApi','reopen-defect':'conflict'};
async function save(name,v){
  await writeFile(join(out,name),typeof v==='string'?v:JSON.stringify(v,null,2)+'\n',{flag:'wx'});
}
async function record(tag,r){
  const text=JSON.stringify(r);
  assert(!text.includes(host.token)&&!/(?:authorization|passphrase|password|access.token|Bearer )/i.test(text));
  await save(tag+'.json',r);
  await save(tag+'.md',jointReport(r));
  return {id:r.id,parent:r.parentRunId,instance:r.instanceId,status:r.status,reason:r.reason,plan:r.planHash,source:r.sourceHash,
    passed:r.checks.filter(c=>c.status==='pass').length,total:r.stages.flatMap(g=>g.conditions).length,
    failures:r.checks.filter(c=>c.status==='fail').map(c=>c.id),stopped:r.stopped};
}
try{
  for(const item of catalog.cases){
    const {id,sample,kind,variant}=item;
    const row={id,title:item.title,kind,expected:expected[kind],signal:signals[variant]};
    results.push(row);
    try{
      const {project}=await materializeCase(id,join(root,randomUUID()));
      const p=await index(project);
      const a=await preview(p,{plan:jointDefaults(sample)});
      assert(!a.files.some(f=>/case\.json|expected|labels/i.test(f)));
      const first=await run(p,a);
      row.first=await record(id+'-first',first);
      let current=p;
      if(variant!=='normal'){
        for(const file of ['server.ts','seed.ts'])await copyFile(resolve('samples',sample,'src',file),join(project,'src',file));
        current=await index(project,p);
      }
      const b=await preview(current,{parentRunId:first.id});
      assert.equal(b.sourceChanged,variant!=='normal');
      assert.equal(a.planHash,b.planHash);
      const second=await run(current,b);
      row.retest=await record(id+'-retest',second);
      assert.equal(first.id,second.parentRunId);assert.notEqual(first.id,second.id);
      assert.notEqual(first.instanceId,second.instanceId);assert.equal(first.planHash,second.planHash);
      assert.deepEqual(await api(route(current)+'runs/'+first.id),first);
      assert(first.stopped&&second.stopped);
      assert.equal(second.status,'pass');assert.equal(row.retest.passed,row.retest.total);
      assert.equal(first.status,row.expected);
      if(kind==='unknown')assert.equal(first.reason,'JOINT_INCOMPLETE');
      if(kind==='defect')assert(row.first.failures.includes(row.signal),'missed '+row.signal);
      if(variant==='temporary-mutation'){
        const read=step=>first.receipts.find(r=>r.step===step).result;
        assert.notEqual(read('change').db.title,first.plan.before);
        assert.equal(read('final').db.title,first.plan.before);
      }
      row.verified=true;
    }catch(error){row.error=error.message.slice(0,240);process.exitCode=1;}
    console.log(id,row.first?.status,row.first?.failures,row.first?.reason??'',row.retest?.status,row.error??'OK');
  }
  await save('summary.json',results);
  console.log('Verified',results.filter(r=>r.verified).length,'of',catalog.cases.length);
}finally{await host.close();}
