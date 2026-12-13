import test from 'node:test';
import assert from 'node:assert/strict';
import {metrics} from '../../apps/host/dist/load/metrics.js';

test('latency distribution excludes preflight and unfinished entries, and reports per-rule uncertainty',()=>{
 const items=Array.from({length:100},(_,i)=>({ruleId:i%2?'b':'a',phase:'target',durationMs:i+1,status:i===0?'fail':i===1?'unknown':'pass',actions:[],observations:[]}));
 items.push({...items[0],phase:'preflight',durationMs:5000},{...items[0],status:'running',durationMs:9999});
 const result=metrics(items);
 assert.equal(result.started,101);
 assert.equal(result.completed,100);
 assert.equal(result.errorRate,.02);
 assert.equal(result.p95Ms,95);
 assert.deepEqual(result.distribution,{samples:100,p50Ms:50,p99Ms:99});
 assert.deepEqual(result.byRule,[{ruleId:'a',completed:50,passed:49,failed:1,unknown:0,p95Ms:95},{ruleId:'b',completed:50,passed:49,failed:0,unknown:1,p95Ms:96}]);
 assert.deepEqual(metrics([]).byRule,[]);
 assert.equal(metrics(items,false).byRule,undefined);
});
test('missing timings never create artificial zero-latency samples',()=>{
 const row={phase:'target',ruleId:'a',status:'unknown',actions:[],observations:[]};
 const result=metrics([row,{...row,durationMs:123}]);
 assert.deepEqual(result.distribution,{samples:1,p50Ms:123,p99Ms:123});
 assert.equal(metrics([row]).byRule[0].p95Ms,null);
});

test('load comparison requires complete timings, generator throughput, identity and data equivalence',async()=>{
 const {comparableLoads}=await import('../../apps/ui/src/reportEvidence.ts');
 const {summarizeLoad}=await import('../../apps/host/dist/load/runner.js');
 const hash='3'.repeat(64),actor={actorRef:'owner',userId:'synthetic-private-id',role:'user'};
 const env={baseline:{summary:{hash}},accounts:[actor]};
 const full={projectId:'p',id:'l1',status:'completed',verdict:'pass',sourceHash:hash,mappingHash:hash,
  data:{count:3,seedVersion:'1'},environment:env,ledger:['local'],evidence:{internal:1},
  checks:[{mode:'verify',rule:{id:'r'},templateRef:{hash}}],target:{rate:2,durationSeconds:1},
  settlement:{unknown:0,unfinished:[]},generator:{iterations:2,limited:false,dropped:0},
  metrics:{started:2,completed:2,distribution:{samples:2},p95Ms:30,errorRate:0}};
 const before=summarizeLoad(full), after={...before,id:'l2',metrics:{...before.metrics,p95Ms:31}};
 assert.match(before.conditionHash,/^[a-f0-9]{64}$/);
 assert.doesNotMatch(JSON.stringify(before),/synthetic-private-id|internal|ledger|environment/);
 assert.equal(comparableLoads(before,after),true);
 const changed=summarizeLoad({...full,environment:{...env,accounts:[{...actor,userId:'other'}]}});
 for(const patch of [
   {conditionHash:changed.conditionHash},{conditionHash:undefined},{data:{count:5}},{verdict:'unknown'},
   {settlement:{unknown:1,unfinished:[]}},{generator:{...after.generator,dropped:1}},
   {metrics:{...after.metrics,distribution:{samples:1}}},{checks:[]},{status:'running'},
   {mappingHash:'5'.repeat(64)},{sourceHash:'8'.repeat(64)},{target:{durationSeconds:2,rate:1}}
 ])assert.equal(comparableLoads(before,{...after,...patch}),false);
});
