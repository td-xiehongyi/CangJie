import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {candidateShape,generateCandidate,inspectCandidate,propose} from '../../apps/host/dist/model/proposal.js';
import {capabilities} from '../../apps/host/dist/validation/observations.js';
import {loadValidationSuite} from '../../apps/host/dist/validation/reference-runner.js';

const {rule}=await loadValidationSuite('title-update-rule');
const fixture=JSON.parse(await readFile(new URL('../fixtures/title-update.json',import.meta.url),'utf8'));
const constant=value=>({op:'const',value});
const field=(name='intent')=>({op:'field',var:'params',path:[name]});
function linked(...sources){
  const spec=structuredClone(fixture);
  for(const [i,source] of sources.entries())if(source!==undefined)spec.steps[i].bindings.intent=source;
  return spec;
}

test('title checks accept automatic correlation and consistent custom writes, including ID-only reads',()=>{
  const shared=constant('ticket-edit');
  for(const spec of [linked(),linked(shared,shared,shared,shared),linked(shared,undefined,shared),linked(field(),field(),field(),field())]){
    if(spec.steps[0].bindings.intent?.op==='field')spec.parameters.intent='chosen';
    const original=structuredClone(spec);
    assert.equal(candidateShape(spec,rule),true);
    assert.deepEqual(spec,original);
  }
});

test('title checks reject different write intents, query-only filters, and unusable or changing parameters',()=>{
  const a=constant('first'),b=constant('other');
  for(const spec of [linked(a,a,undefined,a),linked(a,a,b,a),linked(undefined,undefined,b),linked(a,b,a,a),linked(a,a,a,b),linked(undefined,a),
    ...[constant('   '),constant(7),field(),{op:'field',var:'params',path:['notDeclared']}].map(x=>linked(x,x,x,x))]){
    assert.equal(candidateShape(spec,rule),false);
  }
  const sameToday=linked(field(),field(),field('different'),field());
  Object.assign(sameToday.parameters,{intent:'one',different:'one'});
  assert.equal(candidateShape(sameToday,rule),false,'different sources can diverge under runtime parameter overrides');
});

test('title generation requests automatic correlation without exposing other drafts or execution evidence',async()=>{
  let request;
  await generateCandidate({async json(r){request=r;return {value:fixture}}},rule,capabilities,{context:{}},1,
    ['TITLE_UPDATE_INTENT_MISMATCH','UNTRUSTED_DIAGNOSTIC_OR_VALUE','__proto__','toString']);
  const {operationFormat,diagnostics,revisionGuidance}=request.payload;
  assert.deepEqual(diagnostics,['TITLE_UPDATE_INTENT_MISMATCH']);
  assert.match(revisionGuidance.join(' '),/create.*update/i);
  assert.match(request.instructions,/omit intent/i);
  for(const op of ['create','query','update']){
    assert.ok(operationFormat[op].optionalInput.includes('intent'));
    assert.ok(!operationFormat[op].input.includes('intent'));
  }
  for(const word of ['UNTRUSTED_DIAGNOSTIC_OR_VALUE','__proto__','title-update-test-probe','CONTROL_MISMATCH','suite-manifest','c019'])assert.ok(!JSON.stringify(request).includes(word));
});

test('other rules retain explicit duplicate intent and status-transition formats',async()=>{
  for(const name of ['save-rule','duplicate-rule','permission-rule','status-transition-rule']){
    const {rule:other}=await loadValidationSuite(name);let request;
    await generateCandidate({async json(r){request=r;return {value:{}}}},other,capabilities,{context:{}},0);
    assert.doesNotMatch(request.instructions,/omit intent/i);
    assert.deepEqual(request.payload.operationFormat.update.input,name==='status-transition-rule'?['id','status']:['id','title']);
    if(name==='duplicate-rule')assert.ok(request.payload.executionRequirements.parameters.includes('intent'));
  }
});

test('proposal distinguishes invariants, injected attempt IDs and unconfirmed time estimates',async()=>{
  let request;
  const value={flow:{id:'flow',title:'Flow'},pendingRules:[],mappingProposals:[],matchReasons:[]};
  assert.deepEqual(await propose({async json(r){request=r;return {value}}},{context:{}},[]),value);
  assert.match(request.instructions,/before and after/i);
  assert.match(request.instructions,/attemptId/);
  assert.match(request.instructions,/completionDeadline/);
  assert.match(request.instructions,/matchReasons/);
  assert.ok(!JSON.stringify(request).includes('title-update-rule'));
});

test('title checks trace record IDs through reads and reject IDs from unrelated sources',()=>{
  const good=structuredClone(fixture);
  good.steps[2].bindings.id={op:'field',var:good.steps[1].output,path:['id']};
  assert(candidateShape(good,rule));
  for(const expr of [constant('fixed-id'),field('title'),{op:'field',var:good.steps[0].output,path:['title']}]){
    const bad=structuredClone(good);bad.steps[3].bindings.id=expr;
    assert.equal(candidateShape(bad,rule),false);
  }
});

test('title checks reject transport names as step bindings and keep private values out of advice',async()=>{
  for(const step of [0,1,2,3])for(const name of ['attemptId','intentId']){
    const spec=linked();
    spec.steps[step].bindings[name]=constant('PRIVATE_WRONG_VALUE');
    const outcome=inspectCandidate(spec,rule);
    assert.deepEqual(outcome,{ok:false,diagnostics:['TITLE_TRANSPORT_BINDING']});
    let request;
    await generateCandidate({async json(r){request=r;return {value:fixture}}},rule,capabilities,{context:{}},1,outcome.diagnostics);
    assert.match(request.payload.revisionGuidance[0],/attemptId.*intentId/);
    assert.doesNotMatch(JSON.stringify(request),/PRIVATE_WRONG_VALUE/);
  }
});

test('title checks preserve variable inputs when runtime values change',()=>{
  for(const [index,expr]of [[0,constant(fixture.parameters.title)],[2,constant(fixture.parameters.newTitle)],[0,field('newTitle')],[2,field('title')],[2,undefined]]){
    const spec=linked();
    if(expr)spec.steps[index].bindings.title=expr;
    else delete spec.steps[index].bindings.title;
    assert.deepEqual(inspectCandidate(spec,rule),{ok:false,diagnostics:['TITLE_INPUT_MISMATCH']});
  }
  const changed=linked();
  Object.assign(changed.parameters,{title:'另一个标题',newTitle:'新内容'});
  assert.equal(candidateShape(changed,rule),true);
});
