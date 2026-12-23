import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setupDiscovery,action,read,overview} from '../support/discovery.mjs';
import {startWorkbench} from '../../apps/host/dist/api.js';
import {listenLoopback} from '../../apps/host/dist/execution/ports.js';
import {browserReport} from '@website-verification/contracts/browser';
import {assembleIntent,mapIntent} from '../../apps/ui/src/browserIntent.ts';

const html='<meta charset=utf-8><label for="operator">经办人</label><input id="operator" value="never-use-field-value">'+
 '<button id="accept" onclick="document.querySelector(\'output\').textContent=\'4\'">入库</button>'+
 '<span id="caption">库存</span><output id="stock" aria-labelledby="caption">3</output>'+
 '<input id="internal" placeholder="备忘">'+
 '<script>document.getElementById("internal").setAttribute("aria-label",["synthetic-local","api-key"].join("-"))</script>';
const original='点击 #accept 后，#stock 增加 1';
const base={title:'入库',entry:'index.html',assets:[],actions:[],
  assertion:{type:'text',by:'id',name:'stock',expected:'3'}};
const link=q=>assembleIntent(base,q,[...q.actions,...q.checks].map(x=>mapIntent(x,[]).target),true);
const ref=({projectId,id,version,contentHash})=>({projectId,id,version,contentHash});

async function fixture(t){
  const x=await setupDiscovery(t,(p,n)=>n===1?action([read('src/orders.ts',1,9)]):overview(p.files));
  await writeFile(join(x.root,'index.html'),html);
  const dir=join(x.directory,'api');
  const host=await startWorkbench({directory:dir,registryDirectory:join(dir,'registry'),port:0});
  t.after(()=>host.close());
  const request=async(path,body,status=200,token=host.token)=>{
    const response=await fetch(host.url+'/api'+path,{
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})
    });
    const data=await response.json();
    assert.equal(response.status,status,JSON.stringify(data).slice(0,300));
    return data;
  };
  await request('/settings',{...x.config,key:'synthetic-local-api-key',remember:false});
  const p=await request('/source-projects',{directory:x.root,allowedPaths:['src','README.md','index.html']},201);
  const path='/projects/'+p.id;
  const auth={expectedRevision:p.revision,scopeHash:p.scope.scopeHash,snapshotId:p.snapshot.id};
  const intent=(input,status=200,patch={})=>request(path+'/browser-intent',{...auth,input,...patch},status);
  const save=(plan,status=201)=>request(path+'/browser-plans',{...auth,plan},status);
  const run=(plan,status=201,patch={})=>request(path+'/browser-runs',{
    ...auth,requestId:randomUUID(),confirmed:true,plan,...patch
  },status);
  const setNotes=async businessNotes=>request(path+'/journey',{...await request(path+'/journey'),businessNotes});
  return {...x,request,p,path,auth,intent,save,run,setNotes};
}

test('generate only a proposal in authenticated current scope, with no model call, target visit or artifact',async t=>{
  const {request,path,auth,intent,requests}=await fixture(t);
  const manual={kind:'manual',text:original};
  assert.equal((await request(path+'/browser-intent',{...auth,input:manual},401,'wrong-token')).error,'SESSION_REQUIRED');
  assert.equal((await intent(manual,400,{expectedRevision:0x1234})).error,'BROWSER_SCOPE_CHANGED');
  assert.equal((await intent(manual,400,{scopeHash:'other'})).error,'BROWSER_SCOPE_CHANGED');
  assert.equal((await intent(manual,400,{snapshotId:'other'})).error,'BROWSER_SCOPE_CHANGED');
  assert.equal((await intent(manual,400,{confirmed:true})).error,'INVALID_BROWSER_INTENT');
  for(const input of [null,[],{}, {kind:'notes'},{kind:'notes',text:original},{kind:'suggestion',text:original},
    {kind:'rule',ruleRef:{id:'abc'}},{...manual,text:'a'.repeat(8001)},{...manual,text:'\uE0001\uE001'},
    {...manual,confirmed:true},{...manual,script:'arbitrary'}]){
    assert.equal((await intent(input,400)).error,'INVALID_BROWSER_INTENT');
  }
  for(const text of ['点击“synthetic-local-api-key”，#stock 增加 1','在 #qty 填写“sk-fakeSecretNumber123”，#qty 输入值为“1”'])
    assert.deepEqual(await intent({...manual,text},400),{error:'SENSITIVE_FILE'});
  const q=await intent(manual);
  assert.equal(q.intent.text,original);
  assert.deepEqual(q.issues,[]);
  assert.deepEqual((await intent({...manual,text:original+'，同时写入数据库'})).issues.map(x=>x.part),['同时写入数据库']);
  assert.deepEqual(await request(path+'/browser-plans'),[]);
  assert.deepEqual(await request(path+'/browser-runs'),[]);
  assert.equal(requests.length,0);
});

test('authorized preview provides filtered labels, never current inputs or expected values',async t=>{
  const {request,auth,path,intent,requests,save,run}=await fixture(t);
  const {targets}=await request(path+'/browser-preview',{...auth,confirmed:true,requestId:randomUUID(),
    plan:{entry:base.entry,assets:[],actions:[]}});
  assert.doesNotMatch(JSON.stringify(targets),/never-use-field-value|synthetic-local-api-key/);
  const q=await intent({kind:'manual',text:'在“经办人”填写“小林”，点击“入库”后，库存增加 1'});
  const plan=assembleIntent(base,q,[...q.actions,...q.checks].map(x=>mapIntent(x,targets).target),true);
  assert.deepEqual(plan.actions.map(a=>a.name),['operator','accept']);
  assert.equal(plan.assertion.name,'stock');
  assert.equal(plan.assertion.expected,'1');
  assert.equal((await save({...plan,intent:q.intent},400)).error,'INVALID_BROWSER_PLAN');
  assert.equal((await run({...plan,intent:q.intent},400)).error,'INVALID_BROWSER_PLAN');
  assert.equal((await save({...plan,actions:plan.actions.slice(1)},400)).error,'INVALID_BROWSER_INTENT');
  assert.equal((await run(plan,400,{confirmed:false})).error,'BROWSER_CONSENT_REQUIRED');
  const saved=await save(plan);
  const result=await run(plan);
  assert.equal(result.status,'pass');
  assert.equal(result.planHash,saved.planHash);
  assert.equal(result.checks[0].observed,'4');
  assert.equal(result.checks[0].before,'3');
  assert.equal(requests.length,0);
});

test('notes are resolved from the project and must remain current for saving and running, including retest',async t=>{
  const {setNotes,intent,save,run,request,path}=await fixture(t);
  await setNotes(original);
  const q=await intent({kind:'notes'}),plan=link(q);
  assert.equal(plan.intent.text,original);
  assert.equal((await save({...plan,intent:{...plan.intent,text:'点击 #accept 后，#stock 增加 1 件'}},400)).error,'BROWSER_INTENT_CHANGED');
  const saved=await save(plan);
  const first=await run(plan);
  assert.equal(first.status,'pass');
  await setNotes(original.replace('1','2'));
  assert.equal((await save(plan,400)).error,'BROWSER_INTENT_CHANGED');
  assert.equal((await run(plan,400)).error,'BROWSER_INTENT_CHANGED');
  assert.equal((await run(undefined,400,{parentRunId:first.id})).error,'BROWSER_INTENT_CHANGED');
  assert.deepEqual(await run(plan,201,{requestId:first.id}),first);
  assert.deepEqual(await request(path+'/browser-runs'),[first]);
  assert.deepEqual(await request(path+'/browser-plans'),[saved]);
});

test('a changed requirement while an authorized local run is in flight invalidates the verdict and all checks',async t=>{
  const {setNotes,intent,run}=await fixture(t);
  await setNotes(original);
  let requests=0;
  const server=createServer(async(req,res)=>{
    if(req.url!=='/'){res.writeHead(404);res.end();return;}
    requests++;
    await setNotes('#stock 增加 2');
    res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html);
  });
  await listenLoopback(server);
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
  const entry='http://127.0.0.1:'+server.address().port+'/';
  const plan={...link(await intent({kind:'notes'})),entry,mode:'local'};
  assert.equal((await run(plan,400)).error,'BROWSER_LOCAL_CONSENT_REQUIRED');
  assert.equal(requests,0);
  const result=await run(plan,201,{localConsent:entry});
  assert.equal(requests,1);
  assert.equal(result.reason,'BROWSER_INTENT_CHANGED');
  assert.equal(result.status,'unknown');
  assert.equal(result.checks[0].status,'unknown');
  assert.equal((await run(plan,400,{localConsent:entry})).error,'BROWSER_INTENT_CHANGED');
  assert.equal(requests,1);
});

test('only the current confirmed version and every expected behavior can be linked, with source revalidation',async t=>{
  const {p,request,path,requests,intent,run,save,root,auth}=await fixture(t);
  const initial=await request(path+'/discovery',{confirmed:true,scopeHash:p.scope.scopeHash,
    expectedRevision:p.revision,requestId:randomUUID()},202);
  let session;
  for(let n=0;n<200;n++){
    session=await request('/discovery/'+initial.id);
    if(session.status==='completed')break;
    await new Promise(r=>setTimeout(r,25));
  }
  assert.equal(session.status,'completed');
  const expectedBehavior=[original,'#accept 显示“入库”'];
  const rule=await request(path+'/rules/confirm',{discoveryId:session.id,suggestionId:session.result.suggestions[0].id,
    answers:{'请确认未付款订单可取消及库存恢复规则。':'先核对页面库存，权限另查'},expectedBehavior,
    expectedRevision:0,confirmed:true},201);
  const input={kind:'rule',ruleRef:ref(rule)};
  assert.equal((await intent(input,400)).error,'BROWSER_SCOPE_CHANGED');
  const scope=await request(path+'/discovery-scope');
  Object.assign(auth,{expectedRevision:scope.revision,snapshotId:scope.snapshot.id,scopeHash:scope.scope.scopeHash});
  assert.equal((await intent({...input,text:original},400)).error,'INVALID_BROWSER_INTENT');
  assert.equal((await intent({...input,ruleRef:{...ref(rule),projectId:randomUUID()}},400)).error,'RULE_PROJECT_MISMATCH');
  assert.equal((await intent({...input,ruleRef:{...ref(rule),contentHash:'0'.repeat(64)}},400)).error,'STALE_PROJECT_RULE');
  const q=await intent(input),plan=link(q);
  assert.equal(q.intent.text,expectedBehavior.join('\n'));
  assert.equal(q.checks.length,2);
  assert.equal((await save({...plan,additionalAssertions:undefined},400)).error,'INVALID_BROWSER_INTENT');
  assert.equal((await save({...plan,intent:{...plan.intent,text:original},additionalAssertions:undefined},400)).error,'BROWSER_INTENT_CHANGED');
  const saved=await save(plan);
  const first=await run(plan);
  assert.equal(first.status,'pass');
  assert.equal(first.planHash,saved.planHash);
  for(const text of ['已确认项目规则','v1',rule.id,rule.contentHash,...expectedBehavior])assert.ok(browserReport(first).includes(text));
  const pending=await request(path+'/rules/'+rule.id+'/revise',{expectedRevision:1,expectedBehavior:[original],note:'调整预期'});
  assert.equal((await intent(input,400)).error,'STALE_PROJECT_RULE');
  assert.equal((await intent({kind:'rule',ruleRef:ref(pending)},400)).error,'RULE_CONFIRMATION_REQUIRED');
  assert.equal((await run(undefined,400,{parentRunId:first.id})).error,'BROWSER_INTENT_CHANGED');
  assert.equal((await save(plan,400)).error,'BROWSER_INTENT_CHANGED');
  const current=await request(path+'/rules/'+rule.id+'/confirm-version',{expectedRevision:2,version:2,confirmed:true});
  const next={kind:'rule',ruleRef:ref(current)};
  assert.equal((await intent(next)).checks.length,1);
  await writeFile(join(root,'src/orders.ts'),'export const changed = true;');
  assert.equal((await intent(next,400)).error,'STALE_SOURCE');
  assert.deepEqual(await request(path+'/browser-runs'),[first]);
  assert.equal((await request('/state')).runs.length,0);
  assert.equal(requests.length,2); // fixture discovery only
});

test('unrepresentable time limits prevent saving and executing a weaker linked plan',async t=>{
  const {intent,setNotes,save,run,request,path,requests}=await fixture(t);
  const text='点击“入库”后，库存应在 3 秒内增加 1 件。';
  await setNotes(text);
  for(const input of [{kind:'manual',text},{kind:'notes'}]){
    const q=await intent(input);
    assert.match(q.issues[0]?.reason??'',/时限/);
    const plan={...base,actions:[{by:'id',name:'accept',type:'click'}],
      assertion:{by:'id',name:'stock',type:'text',relation:'increase',expected:'1'},intent:{...q.intent,reviewed:true}};
    assert.equal((await save(plan,400)).error,'INVALID_BROWSER_INTENT');
    assert.equal((await run(plan,400)).error,'INVALID_BROWSER_INTENT');
  }
  assert.deepEqual(await request(path+'/browser-plans'),[]);
  assert.deepEqual(await request(path+'/browser-runs'),[]);
  assert.equal(requests.length,0);
});
