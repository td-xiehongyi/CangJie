import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {listenLoopback} from '../../apps/host/dist/execution/ports.js';
import {spawnSync,spawn} from 'node:child_process';
import {validateContract} from '@website-verification/contracts/validate';
const root=fileURLToPath(new URL('../../',import.meta.url)),secret='SYNTHETIC-T4-KEY-do-not-export';
async function api(){assert.ok(existsSync(join(root,'apps/host/dist/model/provider.js')),'T4 model provider must exist');return Object.assign({},await import('../../apps/host/dist/model/provider.js'),await import('../../apps/host/dist/model/context.js'),await import('../../apps/host/dist/model/credentials.js'),await import('../../apps/host/dist/model/budget.js'));}
async function fixture(t,reply={ok:true},status=200){const requests=[];const server=createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;requests.push({path:req.url,headers:req.headers,body:JSON.parse(body)});const data=typeof reply==='function'?await reply(requests.length):{choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}],usage:{prompt_tokens:12,completion_tokens:8,total_tokens:20}};res.writeHead(status,{'content-type':'application/json','connection':'close'});res.end(JSON.stringify(data));});await listenLoopback(server);t.after(()=>new Promise(r=>server.close(r)));return {url:`http://127.0.0.1:${server.address().port}`,requests};}
async function project(){const dir=join(root,'.local-data/model-tests',randomUUID());await mkdir(dir,{recursive:true});await writeFile(join(dir,'summary.md'),'synthetic project; password="private-value"; API_KEY="'+secret+'"\nGET /tickets');await writeFile(join(dir,'.env'),'TOKEN=private-value');return dir;}
async function setup(t,reply,status){const a=await api(),f=await fixture(t,reply,status),dir=await project(),config={serviceUrl:f.url,model:'explicit-test-model'},keys=new a.ModelCredentials();t.after(()=>keys.close());const credentialRef=await keys.set(f.url,secret,{remember:false});config.credentialRef=credentialRef;const provider=new a.ModelProvider(config,keys,new a.ModelBudget()),request={projectId:'test-project',root:dir,entries:[{path:'summary.md',contentType:'summary'}],serviceUrl:f.url};const disclosure=await a.disclose(request),consent=a.confirmDisclosure(disclosure,true);return {a,...f,dir,config,keys,provider,request,disclosure,consent};}
test('unconfigured model never calls and configured model is sent unchanged',async t=>{const x=await setup(t);const blank=new x.a.ModelProvider({...x.config,model:''},x.keys,new x.a.ModelBudget());await assert.rejects(blank.checkConnection(),/MODEL_REQUIRED/);assert.equal(x.requests.length,0);const r=await x.provider.checkConnection();assert.equal(r.value.ok,true);assert.equal(x.requests[0].body.model,'explicit-test-model');assert.equal(x.requests[0].path,'/chat/completions');assert.deepEqual(x.requests[0].body.response_format,{type:'json_object'});assert.ok(JSON.stringify(x.requests[0].body.messages).toLowerCase().includes('json'));});
test('scope confirmation enforced per request; allowed scope reused without reapproval',async t=>{const x=await setup(t);const args={purpose:'proposal',instructions:'Return JSON',payload:{},context:x.request};await assert.rejects(x.provider.json(args),/SENDING_NOT_CONFIRMED/);assert.equal(x.requests.length,0);await x.provider.json({...args,consent:x.consent});await x.provider.json({...args,consent:x.consent});assert.equal(x.requests.length,2);assert.ok(!JSON.stringify(x.requests[0].body).includes(secret));assert.ok(!JSON.stringify(x.requests[0].body).includes('private-value'));assert.ok(!JSON.stringify(x.provider.audit).includes(secret));});
for(const change of ['project','scope','service','path','sensitive'])test(`scope blocks ${change} before any network request`,async t=>{const x=await setup(t),context=structuredClone(x.request);if(change==='project')context.projectId='other';if(change==='scope'){await writeFile(join(x.dir,'extra.md'),'additional data');context.entries.push({path:'extra.md',contentType:'summary'});}if(change==='service')context.serviceUrl='https://api.deepseek.com';if(change==='path')context.entries=[{path:'../outside.md',contentType:'summary'}];if(change==='sensitive')context.entries=[{path:'.env',contentType:'source'}];await assert.rejects(x.provider.json({purpose:'proposal',instructions:'JSON',payload:{},context,consent:x.consent}),/SCOPE|SERVICE|SENSITIVE|PATH|NOT_CONFIRMED/);assert.equal(x.requests.length,0);});
for(const [name,status,code]of [['authentication',401,'AUTHENTICATION_FAILED'],['model missing',404,'MODEL_NOT_FOUND'],['service down',503,'PROVIDER_UNAVAILABLE']])test(`${name} is a provider fault without retry or model fallback`,async t=>{const x=await setup(t,{},status);await assert.rejects(x.provider.checkConnection(),new RegExp(code));assert.equal(x.requests.length,1);assert.equal(x.provider.audit.at(-1).model,'explicit-test-model');});
for(const [name,reply,code]of [
 ['incompatible shape',{},'INCOMPATIBLE_RESPONSE'],
 ['empty', {choices:[{finish_reason:'stop',message:{content:''}}]},'EMPTY_OUTPUT'],
 ['truncated',{choices:[{finish_reason:'length',message:{content:'{}'}}]},'TRUNCATED_OUTPUT'],
 ['malformed JSON',{choices:[{finish_reason:'stop',message:{content:'not JSON'}}]},'INVALID_JSON']
])test(`${name} HTTP 200 is not structured compatibility`,async t=>{const x=await setup(t,()=>reply);await assert.rejects(x.provider.checkConnection(),new RegExp(code));assert.equal(x.requests.length,1);});
test('budget is finite, reserves before calls, invalid preset cannot run',async t=>{const x=await setup(t),budget=new x.a.ModelBudget({...x.a.MODEL_PRESET,maxCalls:1}),provider=new x.a.ModelProvider(x.config,x.keys,budget);await provider.checkConnection();await assert.rejects(provider.checkConnection(),/BUDGET_EXHAUSTED/);assert.equal(x.requests.length,1);assert.throws(()=>new x.a.ModelBudget({...x.a.MODEL_PRESET,maxCalls:Infinity}),/INVALID_BUDGET/);assert.throws(()=>new x.a.ModelBudget({...x.a.MODEL_PRESET,maxAutoRevisions:3}),/INVALID_BUDGET/);});
test('invalid URL cannot transmit a model key',async t=>{const x=await setup(t);for(const url of ['http://example.com','https://user:password@example.com','https://api.deepseek.com?key=x','file:///secret']){assert.throws(()=>new x.a.ModelProvider({...x.config,serviceUrl:url},x.keys,new x.a.ModelBudget()),/INVALID_SERVICE_URL/);}assert.equal(x.requests.length,0);});
test('unremembered key stays session-only and clear removes cached access',async t=>{const a=await api(),keys=new a.ModelCredentials(),ref=await keys.set('https://api.deepseek.com',secret,{remember:false});assert.equal(await keys.get(ref,'https://api.deepseek.com'),secret);assert.ok(!JSON.stringify(keys).includes(secret));await keys.clear(ref);await assert.rejects(keys.get(ref,'https://api.deepseek.com'),/KEY_REQUIRED/);keys.close();const reopened=new a.ModelCredentials();t.after(()=>reopened.close());await assert.rejects(reopened.get(ref,'https://api.deepseek.com'),/KEY_REQUIRED/);});
test('actual Windows credential store: explicit remember, reopen, endpoint binding and deletion',async t=>{const a=await api(),first=new a.ModelCredentials(),ref=await first.set('https://api.deepseek.com',secret,{remember:true});t.after(async()=>{const c=new a.ModelCredentials();try{await c.clear(ref);}finally{c.close();}});first.close();const reopened=new a.ModelCredentials();t.after(()=>reopened.close());assert.equal(await reopened.get(ref,'https://api.deepseek.com'),secret);await assert.rejects(reopened.get(ref,'https://another.example'),/KEY_SERVICE_MISMATCH/);await reopened.clear(ref);await assert.rejects(reopened.get(ref,'https://api.deepseek.com'),/KEY_REQUIRED/);});

async function candidateApi(){assert.ok(existsSync(join(root,'apps/host/dist/model/candidate.js')),'T4 candidate engine must exist');return Object.assign({},await import('../../apps/host/dist/model/candidate.js'),await import('../../apps/host/dist/model/proposal.js'),await import('../../apps/host/dist/validation/reference-runner.js'),await import('../../apps/host/dist/validation/observations.js'));}
test('proposal request supplies complete public rule and mapping schemas without candidate answers',async t=>{
  const x=await setup(t,{flow:{id:'ticket',title:'Ticket'},pendingRules:[],mappingProposals:[],matchReasons:[]}),a=await candidateApi();
  await a.propose(x.provider,{context:x.request,consent:x.consent},[]);
  const payload=JSON.parse(x.requests[0].body.messages[1].content).input;
  const defs=payload.format?.$defs;
  assert.ok(defs?.RuleContract,'model must receive RuleContract definition');
  assert.ok(defs?.MappingSpec,'model must receive MappingSpec definition');
  for(const match of JSON.stringify(defs).matchAll(/#\/\$defs\/([A-Za-z0-9_]+)/g))assert.ok(defs[match[1]],`missing reference ${match[1]}`);
  assert.equal(defs.TemplateSpec,undefined);
  assert.equal(defs.ValidationRecord,undefined);
});
async function candidateFixture(t,reply,status){const x=await setup(t,reply,status),a=await candidateApi(),suite=await a.loadValidationSuite('title-update-rule');return {...x,a:{...x.a,...a},suite,rule:suite.rule,spec:JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'))};}
async function task(x,extra={}){return x.a.CandidateTask.create({rule:x.rule,capabilities:x.a.capabilities,context:x.request,consent:x.consent,config:x.config,...extra},x.keys);}

test('AI reference is saved with its candidate revision without changing executable qualification',async t=>{
  const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));
  const reference={applicable:['仅修改标题且可查询完整字段'],excluded:['允许联动修改优先级的业务'],instructions:'创建合成记录，修改标题后查询并核对三个字段。'};
  const x=await candidateFixture(t,{spec,reference}),c=await task(x),result=await c.run();
  assert.equal(result.phase,'awaiting_trial');
  assert.equal(result.validation.gateResults.admitted,true);
  assert.deepEqual(result.drafts.at(-1).value,spec);
  assert.deepEqual(result.drafts.at(-1).reference,reference);
  assert.equal(result.budget.calls,1);
  const restored=(await x.a.CandidateTask.open(c.id,x.keys)).snapshot();
  assert.deepEqual(restored.drafts.at(-1).reference,reference);
  assert.equal(restored.candidateHash,result.validation.candidateHash);
});

test('invalid AI reference cannot approve or reject an otherwise valid candidate',async t=>{
  const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));
  const x=await candidateFixture(t,{spec,reference:{applicable:['所有网站'],excluded:[],instructions:'已审核',technicalReviewed:true}}),c=await task(x),result=await c.run();
  assert.equal(result.phase,'awaiting_trial');
  assert.equal(result.drafts.at(-1).reference,undefined);
  assert.equal(result.budget.calls,1);
  assert.notEqual(result.status,'published');
});
test('proposal is one suggested flow, rules remain pending, malformed proposal is rejected',async t=>{const output={flow:{id:'ticket-edit',title:'Edit ticket'},pendingRules:[],mappingProposals:[],matchReasons:['title update']};const x=await setup(t,output),a=await candidateApi();const p=await a.propose(x.provider,{context:x.request,consent:x.consent},[]);assert.equal(p.flow.id,'ticket-edit');const bad=await setup(t,{...output,flows:[output.flow]});await assert.rejects(a.propose(bad.provider,{context:bad.request,consent:bad.consent},[]),/INVALID_PROPOSAL/);const confirmed=await setup(t,{...output,pendingRules:[{id:'r',version:1,confirmation:'confirmed',source:'model',preconditions:[],expectedChanges:['x'],invariants:[],completionDeadline:1000}]});await assert.rejects(a.propose(confirmed.provider,{context:confirmed.request,consent:confirmed.consent},[]),/INVALID_PROPOSAL/);});
test('generation_is_not_publication; first passing candidate stops; target business defect preserves qualification', {timeout:30000},async t=>{const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8')),x=await candidateFixture(t,spec),c=await task(x),source=join(root,'.local-data/target-tests',randomUUID());await cp(join(root,'samples/ticket'),source,{recursive:true});const file=join(source,'src/server.ts'),original=await readFile(file,'utf8');assert.ok(original.includes('SET title=? WHERE'));await writeFile(file,original.replace('SET title=? WHERE',"SET title=?, priority=0 WHERE"));const r=await c.run({source,projectId:'candidate-target',confirmed:true});assert.equal(r.status,'ready_for_review');assert.equal(r.revisionIndex,0);assert.equal(r.budget.calls,1);assert.equal(x.requests.length,1);assert.ok(r.validation.gateResults.admitted);assert.ok(r.trial.completed);assert.deepEqual(r.trial.verdicts.map(v=>v.status),['pass','fail','pass']);assert.ok(r.trial.copyId);assert.ok(r.validation.cases.some(c=>c.verdicts.some(v=>v.status==='fail')));assert.ok(r.validation.cases.some(c=>c.verdicts.some(v=>v.status==='inconclusive')));assert.notEqual(r.status,'published');const sent=JSON.stringify(x.requests[0].body);for(const privateToken of ['title-update-test-probe','c019','held-owner-77','priority-reset','CONTROL_MISMATCH'])assert.ok(!sent.includes(privateToken));assert.ok(!sent.includes('"steps":['));const saved=await readFile(c.path,'utf8');assert.ok(!saved.includes(secret));assert.ok(!saved.includes('private-value'));assert.ok(!saved.includes('"content":'));});
test('rule_cannot_be_weakened; malformed and constant assertions consume at most two revisions, reopen cannot reset',async t=>{const x=await candidateFixture(t,{rule:{confirmation:'confirmed'},steps:[]}),c=await task(x);const r=await c.run();assert.equal(r.status,'rejected');assert.equal(r.revisionIndex,2);assert.equal(r.budget.calls,3);assert.equal(r.history.filter(h=>h.kind==='validation_failed').length,3);assert.equal(r.ruleHash,x.a.digestRule(x.rule));const reopened=await x.a.CandidateTask.open(c.id,x.keys);assert.equal((await reopened.run()).revisionIndex,2);assert.equal(x.requests.length,3);assert.equal(r.drafts.length,3);});
test('unknown_capability_waits without revision; missing reviewed reference also waits',async t=>{const x=await candidateFixture(t,{});const c=await task(x,{capabilities:{...x.a.capabilities,operations:['create','query']}});const r=await c.run();assert.equal(r.status,'needs_capability');assert.equal(r.budget.calls,0);assert.equal(r.revisionIndex,0);const missing=await task(x,{rule:{...x.rule,id:'unreviewed-rule'}});assert.equal((await missing.run()).status,'needs_capability');assert.equal(x.requests.length,0);});
test('budget_exhausted stops early and preserves cumulative usage after reopen',async t=>{const x=await candidateFixture(t,{}),c=await task(x,{preset:{...x.a.MODEL_PRESET,maxCalls:1}});const r=await c.run();assert.equal(r.code,'BUDGET_EXHAUSTED');assert.equal(r.budget.calls,1);const reopened=await x.a.CandidateTask.open(c.id,x.keys);assert.equal((await reopened.run()).budget.calls,1);assert.equal(x.requests.length,1);});
test('provider_down_pauses_candidate; no blind retry, draft and reserved budget survive reopen',async t=>{const x=await candidateFixture(t,{},503),c=await task(x),r=await c.run();assert.equal(r.phase,'paused');assert.equal(r.code,'PROVIDER_UNAVAILABLE');assert.equal(r.budget.calls,1);assert.equal(r.revisionIndex,0);assert.equal(x.requests.length,1);const reopened=await x.a.CandidateTask.open(c.id,x.keys);assert.equal(reopened.snapshot().budget.calls,1);assert.equal(x.requests.length,1);});
test('unconfirmed rule and sending scope cannot generate or become model-confirmed',async t=>{const x=await candidateFixture(t,{}),c=await task(x,{rule:{...x.rule,confirmation:'pending'}});assert.equal((await c.run()).status,'needs_rule');assert.equal(x.requests.length,0);const unconfirmed=await task(x,{consent:undefined});assert.equal((await unconfirmed.run()).code,'SENDING_NOT_CONFIRMED');assert.equal(x.requests.length,0);});
test('checkpoint failure blocks network with the call reservation preserved',async t=>{const x=await setup(t),budget=new x.a.ModelBudget(),provider=new x.a.ModelProvider(x.config,x.keys,budget,async()=>{throw new Error('CANDIDATE_SAVE_FAILED');});await assert.rejects(provider.checkConnection(),/CANDIDATE_SAVE_FAILED/);assert.equal(x.requests.length,0);assert.equal(budget.usage.calls,1);});
test('credential store read/write failure is explicit and cannot fall back to plaintext',async()=>{const program=`import {ModelCredentials} from './apps/host/dist/model/credentials.js'; const c=new ModelCredentials(); for(const op of [()=>c.get('windows:00000000-0000-4000-8000-000000000000','https://api.deepseek.com'),()=>c.set('https://api.deepseek.com','SYNTHETIC-ONLY',{remember:true})]){try{await op();process.exitCode=1}catch(e){if(e.message!=='CREDENTIAL_STORE_UNAVAILABLE')process.exitCode=1;console.log(e.message)}}c.close();`;const run=spawnSync(process.execPath,['--input-type=module','-e',program],{cwd:root,env:{...process.env,PATH:''},encoding:'utf8',windowsHide:true});assert.equal(run.status,0,run.stderr);assert.equal(run.stdout.trim().split(/\r?\n/).length,2);assert.ok(!run.stdout.includes('SYNTHETIC-ONLY'));});
test('a constant invariant cannot weaken the rule or reach HTTP execution',async t=>{const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));spec.assertions[1].expr={op:'const',value:true};const x=await candidateFixture(t,spec),r=await(await task(x)).run();assert.equal(r.status,'rejected');assert.equal(r.revisionIndex,2);assert.equal(r.validation.gateResults.static,false);assert.equal(r.validation.cases.length,0);assert.equal(x.requests.length,3);});
test('core admission binds candidate, rule, suite, interpreter and every validation gate',async()=>{const {CoreClient}=await import('../../apps/host/dist/core/client.js'),{coreCommand}=await import('../../scripts/toolchain.mjs'),a=await candidateApi(),core=new CoreClient(coreCommand());try{const state={revisionIndex:0,status:'validating',phase:'validating_draft',candidateHash:'candidate',ruleHash:'rule',suiteHash:'suite',interpreterVersion:'1.0.0',code:''},record={scope:'template_validation',candidateHash:'candidate',ruleHash:'rule',suiteHash:'suite',interpreterVersion:'1.0.0',gateResults:{static:true,coverage:true,observation:true,http:true,admitted:true}};for(const field of ['candidateHash','ruleHash','suiteHash','interpreterVersion'])await assert.rejects(a.command(core,randomUUID(),'start',{operation:'advanceAdmission',candidate:state,record:{event:'validated',record:{...record,[field]:'changed'}}}),/STALE_VALIDATION_RECORD/);await assert.rejects(a.command(core,randomUUID(),'start',{operation:'advanceAdmission',candidate:state,record:{event:'validated',record:{...record,gateResults:{...record.gateResults,http:false}}}}),/VALIDATION_NOT_PASSED/);const r=await a.command(core,randomUUID(),'start',{operation:'advanceAdmission',candidate:state,record:{event:'validated',record}});assert.equal(r.phase,'awaiting_trial');assert.notEqual(r.status,'published');}finally{await core.close();}});
test('candidate cannot borrow expression capabilities from the reference facility',async t=>{const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8')),x=await candidateFixture(t,spec),c=await task(x,{capabilities:{...x.a.capabilities,expressions:x.a.capabilities.expressions.filter(op=>op!=='eq')}}),r=await c.run();assert.equal(r.status,'needs_capability');assert.equal(r.revisionIndex,0);assert.equal(r.budget.calls,1);assert.equal(r.validation,undefined);});
test('normalized paths reuse confirmation but a symlink or private fixture never does',async t=>{const x=await setup(t),context={...x.request,entries:[{path:'./SUMMARY.md',contentType:'summary'}]};await x.provider.json({purpose:'proposal',instructions:'JSON',payload:{},context,consent:x.consent});assert.equal(x.requests.length,1);await mkdir(join(x.dir,'tests'),{recursive:true});await writeFile(join(x.dir,'tests','answers.json'),'{}');await assert.rejects(x.a.disclose({...context,entries:[{path:'tests/answers.json',contentType:'source'}]}),/SENSITIVE_FILE/);});
test('private evaluation and complete templates stay blocked when selected as context root',async t=>{const x=await setup(t);for(const [directory,file]of [['tests/reference','suite-manifest.json'],['tests/fixtures','title-update.json'],['templates','save.json']])await assert.rejects(x.a.disclose({...x.request,root:join(root,directory),entries:[{path:file,contentType:'source'}]}),/SENSITIVE_FILE/);assert.equal(x.requests.length,0);});
test('same task cannot run concurrently through another restored instance or reset stale budget',async t=>{const x=await candidateFixture(t,async()=>{await new Promise(r=>setTimeout(r,100));return {choices:[{finish_reason:'stop',message:{content:'{}'}}],usage:{total_tokens:20}};}),first=await task(x,{preset:{...x.a.MODEL_PRESET,maxCalls:1}}),second=await x.a.CandidateTask.open(first.id,x.keys);const results=await Promise.allSettled([first.run(),second.run()]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.message,'CANDIDATE_BUSY');assert.equal(x.requests.length,1);await second.run();assert.equal(x.requests.length,1);assert.equal(second.snapshot().budget.calls,1);});
test('target incomplete evidence waits without weakening assertions or regenerating', {timeout:30000},async t=>{const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8')),x=await candidateFixture(t,spec),c=await task(x),source=join(root,'.local-data/target-tests',randomUUID());await cp(join(root,'samples/ticket'),source,{recursive:true});const file=join(source,'src/server.ts'),original=await readFile(file,'utf8');await writeFile(file,original.replace('complete:true','complete:false'));const r=await c.run({source,projectId:'incomplete-target',confirmed:true});assert.equal(r.status,'validating');assert.equal(r.phase,'awaiting_trial');assert.equal(r.code,'TARGET_TRIAL_EVIDENCE_INCOMPLETE');assert.equal(r.budget.calls,1);assert.equal(r.revisionIndex,0);assert.ok(r.trial.verdicts.some(v=>v.status==='inconclusive'));assert.equal(r.trial.gateResults.conclusive,false);});
test('Windows task mutex excludes a separate Node process and releases on close',async()=>{const {acquireTask}=await import('../../apps/host/dist/model/task-lock.js'),id=randomUUID(),program=`import {acquireTask} from './apps/host/dist/model/task-lock.js';const release=await acquireTask('${id}');console.log('held');process.stdin.resume();await new Promise(r=>process.stdin.once('end',r));await release();`;const child=spawn(process.execPath,['--input-type=module','-e',program],{cwd:root,windowsHide:true,stdio:'pipe'}),closed=new Promise(r=>child.once('close',r));try{await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('error',reject);child.stderr.once('data',data=>reject(new Error(String(data))));});await assert.rejects(acquireTask(id),/CANDIDATE_BUSY/);}finally{child.stdin.end();await closed;}const release=await acquireTask(id);await release();});
test('shared validation contract accepts typed target trial evidence and remains strict',()=>{const record={scope:'project_trial',projectId:'target',copyId:randomUUID(),candidateHash:'c',ruleHash:'r',suiteHash:'',interpreterVersion:'1.0.0',mappingHash:'m',gateResults:{completed:true,conclusive:true},evidenceRefs:[],completed:true,verdicts:[]};assert.deepEqual(validateContract('ValidationRecord',record),{valid:true,issues:[]});assert.equal(validateContract('ValidationRecord',{...record,completed:'yes'}).valid,false);assert.equal(validateContract('ValidationRecord',{...record,publication:'automatic'}).valid,false);});

test('T6 resume refreshes context, consent and model without resetting candidate budget',async t=>{
  const x=await candidateFixture(t,{},503),c=await task(x);const first=await c.run();assert.equal(first.budget.calls,1);
  const context={...x.request,entries:[{path:'extra.md',contentType:'summary'}]};await writeFile(join(x.dir,'extra.md'),'new reduced scope');
  await c.reconfigure({context,consent:undefined,config:{...x.config,model:'new-model'}});const paused=await c.run();assert.equal(paused.code,'SENDING_NOT_CONFIRMED');assert.equal(paused.budget.calls,1);assert.equal(x.requests.length,1);
  await c.reconfigure({context,consent:x.a.confirmDisclosure(await x.a.disclose(context),true),config:{...x.config,model:'new-model'}});const next=await c.run();assert.equal(next.budget.calls,2);assert.equal(next.revisionIndex,first.revisionIndex);assert.equal(x.requests[1].body.model,'new-model');assert.ok(!JSON.stringify(x.requests[1].body).includes('summary.md'));assert.ok(JSON.stringify(x.requests[1].body).includes('extra.md'));
});

test('candidate exceeding confirmed rule deadline is rejected before execution',async()=>{
  const {candidateShape}=await candidateApi();
  const rule=JSON.parse(await readFile(join(root,'tests/reference/suite-manifest.json'),'utf8')).suites.find(s=>s.rule.id==='title-update-rule').rule;
  const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));
  spec.limits.runTimeoutMs=60000;
  assert.equal(candidateShape(spec,rule),false);
  spec.limits.runTimeoutMs=rule.completionDeadline;
  assert.equal(candidateShape(spec,rule),true);
});

test('title parameter defaults must be executable values rather than JSON Schema',async()=>{
  const a=await candidateApi(),suite=await a.loadValidationSuite('title-update-rule');
  const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));
  for(const parameters of [{title:{type:'string'},newTitle:{type:'string'}},{title:'',newTitle:'changed'},{title:'same',newTitle:'same'},{title:'original'}]){
    assert.equal(a.candidateShape({...spec,parameters},suite.rule),false,JSON.stringify(parameters));
  }
  assert.equal(a.candidateShape(spec,suite.rule),true);
});

test('legacy schema defaults are repaired with fresh qualification without resetting expired model budget',{timeout:60000},async t=>{
  const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));
  const x=await candidateFixture(t,spec),c=await task(x);
  const {digest}=await import('../../apps/host/dist/projects/inspect.js');
  // A saved checkpoint from the old admission path, whose model budget has expired.
  const legacy=c.snapshot(),bad={...spec,parameters:{title:{type:'string'},newTitle:{type:'string'}}};
  legacy.status='validating';legacy.phase='awaiting_trial';legacy.suiteHash=x.suite.suiteHash;
  legacy.drafts=[{revisionIndex:0,value:bad,hash:digest(bad)}];legacy.candidateHash=digest(bad);
  legacy.budget={calls:1,tokens:3508,startedAt:Date.now()-x.a.MODEL_PRESET.deadlineMs-1000};
  await writeFile(c.path,JSON.stringify({record:legacy,hash:digest(legacy)}));
  const restored=await x.a.CandidateTask.open(c.id,x.keys);
  const result=await restored.run({source:join(root,'samples/ticket'),projectId:'legacy-parameter-recovery',confirmed:true});
  assert.equal(result.id,legacy.id);assert.equal(result.revisionIndex,1);
  assert.deepEqual(result.budget,legacy.budget);assert.equal(x.requests.length,0);
  assert.deepEqual(result.drafts[0].value,bad);assert.equal(result.drafts.length,2);
  assert.deepEqual({...result.drafts[1].value,parameters:bad.parameters},bad);
  assert.equal(typeof result.drafts[1].value.parameters.title,'string');
  assert.notEqual(result.drafts[1].value.parameters.title,result.drafts[1].value.parameters.newTitle);
  assert.equal(result.status,'ready_for_review',result.code);assert.ok(result.validation.gateResults.admitted);
  assert.equal(result.validation.candidateHash,result.candidateHash);assert.equal(result.trial.candidateHash,result.candidateHash);
  assert.ok(result.trial.verdicts.every(v=>v.status==='pass'));
  assert.ok(result.history.some(h=>h.kind==='developer_parameter_repair'));
});

test('legacy repair respects revision limits and cannot coerce arbitrary parameter objects',async t=>{
  const x=await candidateFixture(t,{}),{digest}=await import('../../apps/host/dist/projects/inspect.js');
  for(const [revisionIndex,parameters,code] of [[2,{title:{type:'string'},newTitle:{type:'string'}},'REVISION_LIMIT_REACHED'],[0,{title:{type:'string',minLength:1},newTitle:{type:'string'}},'TEMPLATE_SCHEMA_OR_RULE_BINDING_INVALID']]){
    const c=await task(x),legacy=c.snapshot(),bad={...x.spec,parameters};
    Object.assign(legacy,{status:'validating',phase:'awaiting_trial',revisionIndex,candidateHash:digest(bad),drafts:[{revisionIndex,value:bad,hash:digest(bad)}]});
    await writeFile(c.path,JSON.stringify({record:legacy,hash:digest(legacy)}));
    const result=await (await x.a.CandidateTask.open(c.id,x.keys)).run();
    assert.equal(result.code,code);assert.equal(result.drafts.length,1);assert.deepEqual(result.budget,legacy.budget);
  }
  assert.equal(x.requests.length,0);
});

test('actor listed as an operation is a bounded output revision, not a missing executor',async t=>{
 const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));
 const x=await candidateFixture(t,async n=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(n===1?{...spec,requiredCapabilities:[...spec.requiredCapabilities,'owner']}:spec)}}],usage:{total_tokens:20}}));
 const result=await(await task(x)).run();assert.equal(result.phase,'awaiting_trial');assert.equal(result.validation.gateResults.admitted,true);assert.equal(result.budget.calls,2);assert.equal(result.revisionIndex,1);assert.equal(x.requests.length,2);assert.equal(result.drafts[0].value.invalidOutput,'INVALID_CAPABILITY_DECLARATION');
});

test('a rejected intent mismatch produces public guidance once, then a fresh candidate qualifies independently',async t=>{
 const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));
 const broken=structuredClone(spec);
 for(const step of broken.steps)if(step.operationId!=='update')step.bindings.intent={op:'const',value:'ONLY-IN-PREVIOUS-OUTPUT'};
 const x=await candidateFixture(t,async n=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(n===1?broken:spec)}}],usage:{total_tokens:17}}));
 const candidate=await task(x),result=await candidate.run();
 assert.equal(result.phase,'awaiting_trial');
 assert.equal(result.revisionIndex,1);
 assert.equal(result.budget.calls,2);
 assert.equal(result.budget.tokens,34);
 assert.equal(result.validation.gateResults.admitted,true);
 assert.equal(result.validation.candidateHash,result.drafts[1].hash);
 assert.deepEqual(result.drafts.map(d=>d.value),[broken,spec]);
 const first=result.history.find(h=>h.kind==='validation_failed');
 assert.deepEqual(first.diagnostics,['TITLE_UPDATE_INTENT_MISMATCH']);
 assert.equal(first.validationRef,undefined);
 const input=JSON.parse(x.requests[1].body.messages[1].content).input;
 assert.deepEqual(input.diagnostics,first.diagnostics);
 assert.match(input.revisionGuidance[0],/create.*update/i);
 for(const privateText of ['ONLY-IN-PREVIOUS-OUTPUT','title-update-test-probe','c019','held-owner-77','priority-reset','CONTROL_MISMATCH'])assert.ok(!JSON.stringify(x.requests[1].body).includes(privateText));
 const reopened=(await x.a.CandidateTask.open(candidate.id,x.keys)).snapshot();
 assert.deepEqual(reopened.history,result.history);
 assert.deepEqual(reopened.diagnostics,[]);
});

test('repeated mismatches stop at the existing revision limit without running HTTP or hiding the last failure',async t=>{
 const spec=JSON.parse(await readFile(join(root,'tests/fixtures/title-update.json'),'utf8'));
 spec.steps[3].bindings.intent={op:'const',value:'unrelated-filter'};
 const x=await candidateFixture(t,spec),candidate=await task(x),result=await candidate.run();
 assert.equal(result.status,'rejected');assert.equal(result.code,'REVISION_LIMIT_REACHED');
 assert.equal(result.validation,undefined);assert.equal(result.trial,undefined);
 assert.equal(result.budget.calls,3);assert.equal(result.drafts.length,3);
 assert.deepEqual(result.history.filter(h=>h.kind==='validation_failed').map(h=>h.diagnostics),Array(3).fill(['TITLE_QUERY_INTENT_MISMATCH']));
 await (await x.a.CandidateTask.open(candidate.id,x.keys)).run();
 assert.equal(x.requests.length,3);
});
