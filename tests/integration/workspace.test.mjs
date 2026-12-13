import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {Workspace} from '../../apps/host/dist/workspace.js';
import {startWorkbench} from '../../apps/host/dist/api.js';

const directory=()=>join(process.cwd(),'output/ui-refresh/workspace-tests',randomUUID());
const draft={revision:0,flow:'submit',checks:['save-rule']};
test('workspace stores only validated drafts, detects simultaneous writes and survives reopen',async t=>{
  const dir=directory(),id=randomUUID(),other=randomUUID();
  await mkdir(dir,{recursive:true});
  const a=new Workspace(dir),b=new Workspace(dir);
  t.after(()=>{a.close();b.close()});
  assert.deepEqual(a.read(id),{...draft,checks:[]});
  for(const invalid of [{...draft,token:'anything'},{...draft,checks:['title-update-rule']},{...draft,revision:0.1},{...draft,checks:['save-rule','save-rule']},{...draft,flow:'unsupported'}])
    assert.throws(()=>a.save(id,invalid),/INVALID_INTENT/);
  assert.throws(()=>a.read('../wrong'));
  const updated=a.save(id,draft);
  assert.throws(()=>b.save(id,draft),/INTENT_CONFLICT/);
  assert.deepEqual(b.read(id),updated);
  assert.deepEqual(b.read(other),{...draft,checks:[]});
  const next=b.save(id,{...updated,flow:'edit',checks:['title-update-rule']});
  a.close();b.close();assert.deepEqual(a.read(id),next);
});
test('history remains scoped, filters verified records, and matches a retest by its original id',async t=>{
  const dir=directory(),projectId=randomUUID(),other=randomUUID();
  await mkdir(dir,{recursive:true});
  const db=new Workspace(dir);t.after(()=>db.close());
  const original={id:randomUUID(),projectId,flow:{title:'提交活动报名'},status:'completed',startedAt:'2025-01-01',checks:[{verdicts:[{status:'fail'}]}]};
  const next={...original,id:randomUUID(),parentRunId:original.id,startedAt:'2025-01-02',checks:[{verdicts:[{status:'pass'}]}]};
  const runs=[original,next,{...original,id:randomUUID(),projectId:other},{...original,id:randomUUID(),status:'running'},{...original,id:randomUUID(),status:'interrupted'}];
  assert.deepEqual(db.history(projectId,runs,original.id).map(row=>[row.id,row.issues]),[[next.id,0],[original.id,1]]);
  assert.equal(db.history(projectId,runs,'报名').length,2);
  assert.equal(db.history(projectId,runs,'%').length,0);
  assert.deepEqual(db.history(projectId,[next],'').map(row=>row.id),[next.id]);
  assert.equal(db.history(other,[original],'').length,0);
});
test('workspace HTTP endpoints require a local session and known project',async t=>{
  const dir=directory(),host=await startWorkbench({directory:dir,registryDirectory:join(dir,'registry'),port:0});
  t.after(()=>host.close());
  const request=(path,body,token=host.token)=>fetch(host.url+'/api'+path,{headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  assert.equal((await request('/tools',undefined,'invalid')).status,401);
  const runtime=await (await request('/tools')).json();
  assert.deepEqual(Object.keys(runtime).sort(),['directory','edge','engine','engineBuilt','k6','node']);
  assert.equal(runtime.directory,dir);
  assert.equal(runtime.engine,process.env.JIANSHI_ENGINE??'typescript');
  assert.equal(runtime.engineBuilt,true);
  const {id}=await (await request('/source-projects',{directory:join(process.cwd(),'samples/ticket')})).json();
  assert.equal((await request('/projects/'+id+'/intent',draft,'invalid')).status,401);
  assert.equal((await request('/projects/'+randomUUID()+'/intent',draft)).ok,false);
  assert.equal((await request('/projects/'+id+'/intent',draft)).status,200);
  assert.deepEqual(await (await request('/projects/'+id+'/intent')).json(),{...draft,revision:1});
  assert.deepEqual(await (await request('/projects/'+id+'/intent',draft)).json(),{error:'INTENT_CONFLICT'});
  assert.equal((await request('/projects/'+id+'/history?q='+'a'.repeat(101))).ok,false);
  assert.deepEqual(await (await request('/projects/'+id+'/history?q=x')).json(),[]);
});
