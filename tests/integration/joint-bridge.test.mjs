import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {cp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {inventoryExample,jointDefaults} from '@website-verification/contracts/joint';
import {materializeCase} from '../../scripts/sample-cases.mjs';
import {launchArgs,approvalArgs,openJointTest,route} from '../helpers/joint.mjs';

function invoke(file,args,messages=[]){
  return new Promise((ok,bad)=>{
    const child=spawn(process.execPath,['scripts/jianshi.mjs',...args,'--grant',file],{windowsHide:true,
      stdio:['pipe','pipe','pipe'],timeout:85000});
    let out='',err='';
    child.on('error',bad);
    child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);
    child.on('close',code=>ok({out,err,code}));
    child.stdin.end(messages.map(m=>JSON.stringify(m)+'\n').join(''));
  });
}
const header=(method,id,params)=>({jsonrpc:'2.0',method,id,params});
const boot=[header('initialize',1,{protocolVersion:'2025-06-18',clientInfo:{name:'local-test',version:'1'},capabilities:{}}),
  header('notifications/initialized'),header('tools/list',2)];
const tool=(id,name,args={})=>header('tools/call',id,{name,arguments:args});

test('a workbench grant is bound to one retest, cannot edit its plan, and concurrent CLI requests share one execution',async t=>{
  const root=resolve('output/ui-refresh/bridge-tests',randomUUID());
  await mkdir(root,{recursive:true});
  const {project}=await materializeCase('ticket-normal',join(root,'source'));
  const s=await openJointTest(root);
  t.after(()=>s.host.close());
  const p=await s.index(project),base=route(p),scope=approvalArgs(p);
  const save=async data=>{const path=join(root,randomUUID()+'.json');await writeFile(path,JSON.stringify(data),{flag:'wx'});return path;};
  const exchange=async(g,body,extra={})=>fetch(s.host.url+'/joint-bridge',{method:'POST',body:JSON.stringify({id:g.id,...body}),
    headers:{authorization:'Jianshi '+g.token,'content-type':'application/json',...extra}});
  const grantArgs=a=>({...scope,permission:'retest',approval:a.approval,confirmed:true});
  const first=await s.preview(p,{plan:jointDefaults('ticket')});
  assert.equal((await s.request(base+'grants',grantArgs(first))).data.error,'JOINT_APPROVAL');
  const original=await s.run(p,first);
  assert.equal(original.status,'pass',original.reason);
  const readonly={permission:'read',runId:original.id,confirmed:true};
  assert.equal((await s.request(base+'grants',readonly,false)).status,401);
  assert.equal((await s.request(base+'grants',{...readonly,confirmed:false})).data.error,'JOINT_CONSENT');
  const r=await s.api(base+'grants',readonly);
  assert.notEqual(r.token,s.host.token);
  const path=await save(r);
  for(const req of [{action:'retest'},{action:'read',expectation:'overwrite'},{action:'read',id:randomUUID()},{action:'edit'}])
    assert.equal((await exchange(r,req)).status,403);
  assert.equal((await exchange(r,{action:'read'},{origin:s.host.url})).status,403);
  assert.equal((await exchange({...r,token:s.host.token},{action:'read'})).status,403);
  assert.equal((await fetch(s.host.url+'/api/state',{headers:{authorization:'Bearer '+r.token}})).status,401);
  const report=await invoke(path,['report']);
  assert.equal(report.code,0,report.err);
  assert.equal(JSON.parse(report.out).result.runId,original.id);
  assert.equal((await invoke(path,['retest'])).code,3);
  const denied=await invoke(path,['mcp'],[...boot,tool(3,'jianshi_retest'),tool(4,'jianshi_result',{id:randomUUID()}),tool(5,'jianshi_result')]);
  const messages=denied.out.trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(messages[0].result.protocolVersion,'2025-06-18');
  assert.deepEqual(messages[1].result.tools.map(t=>t.name),['jianshi_result']);
  assert.equal(messages[2].error.code,-32602);
  assert.equal(messages[3].error.code,-32602);
  assert.equal(messages[4].result.structuredContent.result.runId,original.id);
  for(const forbidden of [r.token,s.host.token,r.origin,first.approval,project])
    assert.ok(![denied.out,denied.err,report.out].join('').includes(forbidden));
  await s.api(base+'grants/'+r.id+'/revoke',{});
  assert.equal((await exchange(r,{action:'read'})).status,403);
  assert.equal((await invoke(path,['report'])).code,3);
  assert.equal((await invoke(await save({...r,expiresAt:'2000-01-01'}),['report'])).code,3);
  assert.equal((await invoke(await save({...r,origin:'https://invalid.example.invalid'}),['report'])).code,3);
  const a=await s.preview(p,{parentRunId:original.id});
  assert.equal((await s.request(base+'grants',{...grantArgs(a),plan:first.plan})).data.error,'JOINT_PLAN');
  const stale=await s.api(base+'grants',grantArgs(a));
  assert.equal((await s.request(base+'runs',launchArgs(p,a))).data.error,'JOINT_APPROVAL');
  const b=await s.preview(p,{parentRunId:original.id});
  assert.equal((await exchange(stale,{action:'retest'})).status,403);
  const g=await s.api(base+'grants',grantArgs(b));
  const file=await save(g);
  assert.equal((await invoke(file,['report'])).code,2);
  const [one,two,mcp]=await Promise.all([invoke(file,['retest']),invoke(file,['verify','--ci']),invoke(file,['mcp'],
    [...boot,tool(3,'jianshi_retest'),tool(4,'jianshi_retest'),tool(5,'jianshi_result')])]);
  assert.equal(one.code,0,one.err);
  assert.equal(two.code,0,two.err);
  assert.equal(mcp.code,0,mcp.err);
  const ack=mcp.out.trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(ack[1].result.tools.length,2);
  for(const msg of ack.slice(2))assert.ok(msg.result.structuredContent);
  const result=JSON.parse(one.out).result;
  assert.deepEqual(JSON.parse(two.out).result,result);
  assert.equal(result.parentRunId,original.id);
  assert.equal(result.planHash,original.planHash);
  assert.equal(result.issues.length,0);
  assert.ok(result.total>0&&result.total===result.passed);
  assert.equal(JSON.parse((await invoke(file,['retest'])).out).result.runId,result.runId);
  const rows=await s.api(base+'runs');
  assert.equal(rows.length,2);
  assert.notEqual(result.runId,original.id);
  assert.deepEqual((await s.api(base+'runs/'+result.runId)).plan,original.plan);
});

test('CI distinguishes a known stock defect, absent observations and stale authority without starting an extra write',async t=>{
  const root=resolve('output/ui-refresh/bridge-tests',randomUUID()),project=join(root,'materials');
  await mkdir(root,{recursive:true});await cp('samples/materials',project,{recursive:true});
  const s=await openJointTest(root);
  t.after(()=>s.host.close());
  const app=join(project,'src/site.ts'),logic=await readFile(app,'utf8');
  const page=join(project,'public/app.js'),client=await readFile(page,'utf8');
  await writeFile(app,logic.replace('remaining=remaining-?','remaining=remaining-?+1'));
  let p=await s.index(project);
  const base=route(p),expectation=inventoryExample();
  async function authorize(parentRunId){
    const pre=await s.preview(p,{parentRunId});
    const grant=await s.api(base+'grants',{...approvalArgs(p),approval:pre.approval,permission:'retest',confirmed:true});
    assert.ok(Date.parse(grant.expiresAt)<=Date.parse(pre.expiresAt));
    const file=join(root,randomUUID()+'.grant.json');
    await writeFile(file,JSON.stringify(grant),{flag:'wx'});
    return file;
  }
  const failed=await s.run(p,await s.preview(p,{expectation}));
  assert.equal(failed.status,'fail');
  const first=await invoke(await authorize(failed.id),['verify','--ci']);
  assert.equal(first.code,1,first.err);
  const defect=JSON.parse(first.out).result;
  assert.equal(defect.passed,38);
  assert.deepEqual(defect.issues.map(v=>v.id),['decide_stock','confirm_stock']);
  const stale=await authorize(failed.id);
  await writeFile(app,logic);
  assert.equal((await invoke(stale,['verify','--ci'])).code,3);
  assert.equal((await s.api(base+'runs')).length,2);

  await writeFile(page,client.replace("el('stock').textContent=result.stock","el('stock').textContent='读数缺失'"));
  p=await s.index(project,p);
  const second=await invoke(await authorize(failed.id),['verify','--ci']);
  assert.equal(second.code,2,second.err);
  const lack=JSON.parse(second.out).result;
  assert.equal(lack.status,'inconclusive');
  assert.equal(lack.issues.filter(issue=>issue.reason==='NOT_RUN').length,35);
  assert.equal(lack.issues.filter(issue=>issue.status==='fail').length,0);
  const expiring=await authorize(failed.id);
  const now=Date.now();
  const clock=t.mock.method(Date,'now',()=>now+601000);
  try{assert.equal((await invoke(expiring,['verify','--ci'])).code,3);}
  finally{clock.mock.restore();}
  assert.equal((await s.api(base+'runs')).length,3);
});
