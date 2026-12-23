import test from 'node:test';
import assert from 'node:assert/strict';
import {teamSummary,pageTeamSummary} from '../../apps/ui/src/reportEvidence.ts';

const privateText='PRIVATE-synthetic-fixture-value';
const hash='a'.repeat(64);
const check={rule:{id:privateText,expectedChanges:[privateText]},mode:'verify',templateRef:{id:privateText,hash,version:2},preparation:{accounts:[{actorRef:privateText}],data:{name:privateText},baseline:{summary:{hash}}},verdicts:[{status:'fail',actual:privateText}]};
const run={id:'before',projectId:privateText,status:'completed',checks:[check],plan:{checks:[check],sourceHash:hash,mapping:{path:privateText}}};
test('team summary keeps evidence classifications, only matching loads, and no arbitrary strings',()=>{
 const next={...run,parentRunId:run.id,id:'after',checks:[{...check,verdicts:[{status:'pass'}]}]};
 const load={projectId:privateText,sourceRunId:'after',status:'completed',metrics:{completed:9,distribution:{samples:9},p95Ms:32}};
 const summary=teamSummary(next,run,[load,{...load,projectId:'other',metrics:{completed:756}},{...load,sourceRunId:'before',metrics:{completed:954}}]);
 assert.doesNotMatch(summary,/PRIVATE|756|954|aaaaaa/);assert.match(summary,/自定义检查 1 v2/);
 assert.match(summary,/原问题在本次条件下未复现/);assert.match(summary,/P95 32 ms/);
 assert.match(teamSummary({...next,checks:[],status:'interrupted'},run),/未执行/);
 assert.match(teamSummary({...next,checks:[{...check,templateRef:{...check.templateRef,version:3}}]},run),/标准已变化/);
 assert.doesNotMatch(teamSummary(run,undefined,[{...load,sourceRunId:'before',metrics:{completed:0,p95Ms:0}}]),/P95 0/);
});
test('page team summary excludes all plan inputs and compares only a matching parent and plan',()=>{
 const page={...run,plan:{title:privateText},status:'fail',planHash:hash,evidence:[privateText],observed:privateText,elapsedMs:921};
 const next={...page,id:'after',parentRunId:'before',status:'pass'};
 const report=pageTeamSummary(next,page);
 assert.match(report,/发现问题 → 通过/);assert.doesNotMatch(report,/PRIVATE|aaaaa/);
 assert.match(pageTeamSummary({...next,planHash:'b'.repeat(64)},page),/无法直接比较/);
 assert.match(pageTeamSummary({...next,status:privateText},page),/证据不足/);
});

test('page summaries distinguish final values and incomplete checks without exposing private observations',()=>{
 const summary=pageTeamSummary({plan:{intent:{kind:'rule',text:privateText,ruleRef:{id:privateText,contentHash:hash}},
   assertion:{name:privateText,expected:privateText},
   additionalAssertions:[{relation:'unchanged',name:privateText}]},status:'unknown',evidence:[],elapsedMs:15,
   checks:[{status:'pass',observed:privateText},{status:'unknown',before:privateText}]});
 assert.match(summary,/2 项条件，其中 1 项仅核对最终值/);
 assert.match(summary,/条件 2 · 证据不足/);
 assert.doesNotMatch(summary,/PRIVATE|aaaaa/);
});
