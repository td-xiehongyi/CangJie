import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {CoreClient} from '../../apps/host/dist/core/client.js';
import {coreCommand} from '../../scripts/toolchain.mjs';

const seed = JSON.parse(readFileSync('packages/contracts/fixtures/save-result.json','utf8'));
const capabilities = {operations:['create','query'],actorRefs:['owner'],expressions:['field','const','exists','eq','neq','count','contains','all','any','not']};
const rule = {id:'save-rule',version:1,confirmation:'confirmed',source:'parity',preconditions:[],expectedChanges:['save title'],invariants:[],completionDeadline:10000};
const scope = {kind:'observation_validation',confirmed:true,validationRef:'parity'};
function pair(t) {
  const clients = ['cangjie','typescript'].map(engine => new CoreClient({...coreCommand(engine),timeoutMs:5000}));
  t.after(() => Promise.all(clients.map(c=>c.close())));
  let seq = 0;
  return async (payload,kind='start',runId='对照',messageId='p'+(++seq)) => {
    const frame = {schemaVersion:1,kind,runId,messageId,payload};
    const [old,next] = await Promise.all(clients.map(c=>c.send(frame)));
    assert.deepStrictEqual(next,old,JSON.stringify(frame));
    return next.at(-1).payload;
  };
}
test('same recorded input yields the same actions, evidence and outcomes',async t=>{
  const send = pair(t);
  const start = {operation:'runTemplate',spec:seed,rule,capabilities,scope};
  const observe = (a,result,edit={}) => ({observation:{actionId:a.actionId,intentId:a.intentId,attemptId:a.attemptId,
    identityVerified:true,transportStatus:'ok',acceptance:'accepted',queryComplete:true,result,evidenceRefs:[a.actionId],...edit}});
  for (const [id,title,extra,expected] of [
    ['normal','测试工单',{},'pass'],['defect','错误标题',{},'fail'],['incomplete','测试工单',{queryComplete:false},'inconclusive'],
    ['identity','测试工单',{identityVerified:false},'inconclusive'],['timeout','',{transportStatus:'timeout'},'inconclusive'],
    ['type',null,{},'inconclusive'],['no-proof','测试工单',{evidenceRefs:[]},'inconclusive']
  ]) {
    const a = (await send(start,'start',id,'first')).data.actions[0];
    const created = observe(a,{id:'42'});
    const b = (await send(created,'observation',id,'created')).data.actions[0];
    assert.equal((await send(start,'start',id,'first')).data.code,'DUPLICATE_MESSAGE');
    assert.equal((await send(created,'observation',id)).data.code,'DUPLICATE_OBSERVATION');
    const result = (await send(observe(b,{title},extra),'observation',id)).data;
    assert.equal(result.verdicts[0].status,expected);
  }
  await send(start,'start','cancel');
  assert.equal((await send({},'cancel','cancel')).data.state,'cancelled');
  const spec = structuredClone(seed);
  spec.limits.actionTimeoutMs = 50;
  await send({...start,spec},'start','deadline');
  await sleep(100);
  assert.equal((await send({operation:'tick'},'start','deadline')).data.verdicts[0].reasonCode,'ACTION_DEADLINE');
});
test('template validation, matching, admission, review and load decisions agree',async t=>{
  const send = pair(t);
  for (const edit of [{revision:0},{checks:[]},{checks:['a','a']},{requiredCapabilities:['unknown']},{extra:true},{}]) {
    await send({operation:'validateTemplate',spec:{...seed,...edit},capabilities});
  }
  await send({operation:'matchTemplate',ruleHashes:['r'],ruleHash:'r',spec:seed,capabilities});
  const keys = {candidateHash:'c',ruleHash:'r',interpreterVersion:'1.0.0',suiteHash:'s'};
  const candidate = {...keys,revisionIndex:0,status:'validating',phase:'validating_draft',code:''};
  for (const event of ['needs_rule','provider_fault','validation_failed','budget_exhausted','capability_gap']) {
    await send({operation:'advanceAdmission',candidate,record:{event,canRevise:true,code:'OFFLINE'}});
  }
  const validation = {...keys,scope:'template_validation',recordRef:'v',evidenceRefs:['test:v'],
    gateResults:{static:true,coverage:true,observation:true,http:true,admitted:true}};
  const trial = {...keys,scope:'project_trial',projectId:'p',mappingHash:'m',evidenceRefs:['test:t'],gateResults:{completed:true,conclusive:true}};
  const draft = {...keys,draftHash:'d',rule,spec:seed,capabilities,validation,trial};
  const review = {scope:'d',decision:'approve',validationRef:'v',businessConfirmation:'parity-business',technicalReviewer:'parity-tech',time:'test'};
  assert.equal((await send({operation:'publishCandidate',draft,review})).data.status,'published');
  assert.equal((await send({operation:'publishCandidate',draft,review:{...review,scope:'old'}})).status,'error');
  await send({operation:'checkQualification',draft,review,disabled:true});
  for (const changes of [{},{failed:1},{unknown:1},{generatorLimited:true},{completed:false},{withinThresholds:false}]) {
    await send({operation:'loadDecision',failed:0,unknown:0,completed:true,targetReached:true,thresholdsConfirmed:true,generatorLimited:false,withinThresholds:true,...changes});
  }
});

async function sequence(send,spec,runId,results) {
  const caps={...capabilities,actorRefs:['owner','other']};
  const start={operation:'runTemplate',spec,rule:{...rule,id:spec.ruleRef.id},capabilities:caps,scope};
  let state=(await send(start,'start',runId)).data;
  for(const result of results) {
    assert.equal(state.actions.length,1,runId);
    const a=state.actions[0];
    const observation={actionId:a.actionId,intentId:a.intentId,attemptId:a.attemptId,
      identityVerified:true,transportStatus:'ok',acceptance:'accepted',queryComplete:true,result,evidenceRefs:[a.actionId]};
    state=(await send({observation},'observation',runId)).data;
  }
  assert.equal(state.actions.length,0);
  return state.verdicts[0].status;
}

test('duplicate and permission fixtures agree with and without a proved violation',async t=>{
  const send=pair(t);
  for(const [name,creations,expected] of [['duplicate-submit',2,1],['permission-isolation',1,0]]){
    const spec=JSON.parse(readFileSync('packages/contracts/fixtures/'+name+'.json','utf8'));
    for(const [suffix,items,status] of [
      ['ok',Array(expected).fill({id:'1'}),'pass'],
      ['wrong',Array(expected+1).fill({id:'2'}),'fail'],
      ['missing',undefined,'inconclusive'],
      ['mismatch','not an array','inconclusive']
    ])assert.equal(await sequence(send,spec,name+'-'+suffix,[...Array(creations).fill({id:'1'}),{items}]),status);
  }
});
test('nested values and combinations preserve three-valued interpretation and evidence',async t=>{
  const send=pair(t);
  const read=key=>({op:'field',var:'saved',path:[key]});
  const value=v=>({op:'const',value:v});
  const equal=(key,v)=>({op:'eq',args:[read(key),value(v)]});
  const exists=key=>({op:'exists',arg:read(key)});
  const check=equal('flag',true), absent=equal('absent',true);
  const cases=[
    [equal('nested',[{a:1,b:'二'}]),{nested:[{b:'二',a:1}]},'pass'],
    [equal('nested',[{a:1,b:'二'}]),{nested:[{a:1}]},'inconclusive'],
    [equal('nested',[{a:1}]),{nested:[{a:'1'}]},'inconclusive'],
    [{op:'contains',args:[read('list'),value(7)]},{list:[1,7]},'pass'],
    [{op:'contains',args:[read('list'),value(7)]},{list:[1,8]},'fail'],
    [{op:'neq',args:[read('flag'),value(false)]},{flag:true},'pass'],
    [{op:'all',args:[check,absent]},{flag:false},'fail'],
    [{op:'not',arg:{op:'all',args:[check,absent]}},{flag:false},'inconclusive'],
    [{op:'any',args:[check,absent]},{flag:true},'inconclusive'],
    [{op:'any',args:[check,exists('absent')]},{flag:true},'pass'],
    [exists('flag'),{flag:null},'pass'],
    [{op:'not',arg:exists('flag')},{},'pass']
  ];
  for(const [index,[expr,observed,status]] of cases.entries()){
    const spec=structuredClone(seed);spec.assertions[0].expr=expr;
    assert.equal(await sequence(send,spec,'expr-'+index,[{id:'j'},observed]),status,JSON.stringify(expr));
  }
});
test('schema-level and semantic rejections are consistent across both processes',async t=>{
  const send=pair(t);
  for(const change of [
    s=>{delete s.limits;},s=>{s.steps[0].output='params';},
    s=>{s.limits.actionTimeoutMs=0;},s=>{s.limits.runTimeoutMs=300001;},
    s=>{s.steps[0].actorRef='other';},s=>{s.ruleRef.version=-1;},
    s=>{s.steps[0].expectedAcceptance='pending';},s=>{s.assertions[0].expr.args[0].path=['constructor'];},
    s=>{s.assertions[0].expr.args[0].var='undeclared';},s=>{s.evidenceRequirements.queryComplete=false;},
    s=>{s.assertions[0].expr={op:'const',value:true};},
    s=>{const e=s.assertions[0].expr;e.args[1]=e.args[0];},
    s=>{s.parameters.extra='groundtruth';},s=>{s.steps[0].duplicate=true;}
  ]){
    const spec=structuredClone(seed);change(spec);
    const result=await send({operation:'validateTemplate',spec,capabilities});
    assert.equal(result.data.valid,false);
  }
});
