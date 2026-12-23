import test from 'node:test';
import assert from 'node:assert/strict';
import {jointDefaults} from '@website-verification/contracts/joint';
import {jointRepair,repairMarkdown,browserRepair} from '@website-verification/contracts/repair';
import {repairRecord} from '../../apps/host/dist/report.js';

const base={id:'run',projectId:'project',sourceHash:'source',planHash:'plan',startedAt:'now',status:'fail',reason:'ASSERTION_FALSE'};
test('the joint handoff reports only divergent fields, preserves unknowns, collapses repeated requests and excludes private data',()=>{
  const expected={id:2,title:'新值'},observed={id:2,title:'旧值'};
  const observation={step:'change',role:'owner',result:{web:observed,api:expected,db:expected,sessionid:'DO_NOT_SEND',unexpected:'RAW'},
    complete:true,acceptance:'accepted',network:Array.from({length:3},()=>({method:'GET',path:'/records/2?key=DO_NOT_SEND',status:200})),
    queries:[{table:'records',rows:1}],samples:[{elapsedMs:3001,reloaded:false}],images:[{name:'measured-page',sha256:'abc',data:'DO_NOT_SEND'}]};
  const r={...base,plan:jointDefaults('ticket'),stopped:true,
    stages:[{label:'核对',conditions:[{id:'title',title:'核对标题'},{id:'count',title:'核对数量'}],steps:[{id:'change',role:'owner',label:'修改名称'}]}],
    checks:[{id:'title',status:'fail',reason:'ASSERTION_FALSE',evidence:['change#sha256=test'],comparisons:[
      {field:'change.web',expected,observed,reference:'change.db'},{field:'change.api',expected,observed:expected},
      {field:'change.hidden',expected:{token:'DO_NOT_SEND'},observed:{authorization:'DO_NOT_SEND'}}]}],
    receipts:[observation],reason:'JOINT_GUARD',approval:'DO_NOT_SEND',files:['DO_NOT_SEND']};
  r.stages.push({label:'后续',steps:[{id:'follow',role:'owner',label:'再次读取'}],conditions:[{id:'final',title:'最终回读'}]});
  const b=jointRepair(r);
  assert.equal(b.issues[0].differences[0].field,'change.web.title');
  assert.ok(!b.issues[0].differences.some(x=>x.field==='change.api'));
  assert.equal(b.issues[1].status,'inconclusive');
  assert.equal(b.issues[1].reason,'NO_VERDICT');
  assert.equal(b.issues[2].reason,'NOT_RUN');
  assert.equal(b.reason,'JOINT_GUARD');
  assert.match(repairMarkdown(b),/明确失败 1 项 · 证据不足 1 项 · 未执行 1 项/);
  assert.deepEqual(b.steps[0].requests,[{method:'GET',path:'/records/2',status:200,count:3}]);
  assert.equal(b.steps[0].timing.lastMs,3001);
  assert.equal(b.steps[0].screenshots[0].sha256,'abc');
  assert.doesNotMatch(JSON.stringify(b)+repairMarkdown(b),/DO_NOT_SEND|RAW/);
  assert.match(repairMarkdown(b),/新值.*旧值/);
});
test('browser handoff uses the observed before and after values without a local address or image',()=>{
  const b=browserRepair({...base,plan:{entry:'http://127.0.0.1:4317/',mode:'local',actions:[],
    assertion:{type:'text',by:'id',name:'stock',relation:'transition',from:'1',expected:'2'}},
    evidence:[{step:1,description:'库存',outcome:'completed'}],before:'1',observed:'0',screenshotHash:'abc',screenshot:'DO_NOT_SEND'});
  assert.equal(b.issues[0].differences[0].observed,'0');
  assert.equal(b.issues[0].differences[0].reference,'初值 1');
  assert.doesNotMatch(JSON.stringify(b),/127\.0|DO_NOT_SEND/);
});
test('API handoff resolves a value through its cited action, with the historical parameter and no secrets',()=>{
  const r={...base,plan:{sourceHash:'s',mapping:{credentials:'DO_NOT_SEND'}},uncovered:['仅本次'],
    checks:[{rule:{id:'stock',expectedChanges:['库存减少'],invariants:[]},
      template:{parameters:{after:7},steps:[{stepId:'read',output:'saved'}],assertions:[{id:'stock',checkId:'b',
        expr:{op:'eq',args:[{op:'field',var:'saved',path:['stock']},{op:'field',var:'params',path:['after']}]}}]},
      actions:[{actionId:'a1',operationId:'get',actorRef:'worker',checkId:'b',stepId:'read'}],
      observations:[{actionId:'a1',result:{stock:8,password:'DO_NOT_SEND'},evidenceRefs:['proof']}],
      verdicts:[{assertionRef:'stock',checkId:'b',evidenceRefs:['proof'],status:'fail',reasonCode:'ASSERTION_FALSE'}]}]};
  const b=repairRecord(r);
  assert.deepEqual(b.issues[0].differences,[{field:'saved.stock',observed:8,expected:7,reference:'应等于 params.after'}]);
  assert.doesNotMatch(JSON.stringify(b),/DO_NOT_SEND/);
  r.checks[0].observations[0].evidenceRefs=['different'];
  assert.equal(repairRecord(r).issues[0].differences[0].observed,undefined);
});
