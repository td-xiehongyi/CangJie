import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import React from 'react';
import {renderToStaticMarkup,transpileUi} from '../support/render-ui.mjs';
const root=resolve('.'),source=join(root,'apps/ui/src'),output=await mkdtemp(join(tmpdir(),'workflow-view-'));
await symlink(join(root,'node_modules'),join(output,'node_modules'),process.platform==='win32'?'junction':'dir');
test.after(()=>rm(output,{recursive:true,force:true}));
await transpileUi(source,output);
const {default:Report}=await import(pathToFileURL(join(output,'ReportView.mjs')));

test('03 permits confirmed project business before compilation while pending or stale business stays blocked',async()=>{
 const {default:Verify}=await import(pathToFileURL(join(output,'VerifyView.mjs')));
 const rule={id:'r',projectId:'p',version:1,contentHash:'h',flow:'报名业务',expectedBehavior:['提交后保存报名内容'],answers:{},confirmation:{status:'confirmed'},sourceCurrent:true,suggestionRef:{discoveryId:'d',suggestionId:'s'}};
 for(const [changes,disabled] of [[{},false],[{sourceCurrent:false},true],[{confirmation:{status:'pending'}},true]]){
  const html=renderToStaticMarkup(React.createElement(Verify,{step:3,project:{id:'p',sourceOnly:true},state:{settings:{},rules:[],catalog:{matches:[]},projectRules:{p:{revision:1,versions:[{...rule,...changes}]}}},refresh:async()=>{},act:()=>{},select:()=>{}}));
  const button=html.match(/<button[^>]*>保存并继续：运行检查<\/button>/)?.[0];
  assert.ok(button);assert.equal(button.includes('disabled'),disabled);
 }
});

test('02 presents project AI and manual entry with collapsed file scope and no free-form prompt, including after a failed analysis',async()=>{
 const {default:Discovery}=await import(pathToFileURL(join(output,'components/BusinessDiscovery.mjs')));
 const props={project:{id:'p',name:'project'},state:{settings:{}},refresh:async()=>{},select:()=>{}};
 for(const session of [undefined,{id:'s',status:'failed',budget:{calls:1,tokens:20},reads:[],unresolved:['TRUNCATED_OUTPUT'],recovery:{allowed:true,message:'可继续'}}]){
  const html=renderToStaticMarkup(React.createElement(Discovery,{...props,project:{...props.project,discovery:session}}));
  assert.match(html,/>AI读取项目分析<\/h2>/);assert.match(html,/>自行填写业务<\/h2>/);
  assert.match(html,/>读取项目<\/button>/);assert.match(html,/>自行填写并确认业务<\/button>/);
  assert.match(html,/<details class="scope-options">/);
  assert.match(html,/允许的目录或文件<textarea/);
  assert.match(html,/排除的目录或文件<textarea/);
  assert.equal(html.match(/<textarea/g)?.length,2);
  assert.doesNotMatch(html,/重点关注什么/);
 }
});

test('saved response recovery is explicitly local and enabled without a model key',async()=>{
 const {default:Discovery}=await import(pathToFileURL(join(output,'components/BusinessDiscovery.mjs')));
 const session={id:'s',status:'failed',budget:{calls:1,tokens:20},reads:[],unresolved:['INVALID_DISCOVERY_OUTPUT'],recovery:{allowed:true,reason:'saved_response',message:'已保存响应'}};
 const html=renderToStaticMarkup(React.createElement(Discovery,{project:{id:'p',name:'project',discovery:session},state:{settings:{}},refresh:async()=>{},select:()=>{}}));
 const button=html.match(/<button[^>]*>恢复已保存的业务草稿（不调用模型）<\/button>/)?.[0];
 assert.ok(button);assert.doesNotMatch(button,/disabled/);assert.doesNotMatch(html,/>继续原分析（调用模型）<\/button>/);
});

test('completed analysis has one next action and keeps its report behind a detail control',async()=>{
 const {default:Discovery}=await import(pathToFileURL(join(output,'components/BusinessDiscovery.mjs')));
 const session={id:'s',status:'completed',budget:{calls:1,tokens:20},reads:[],unresolved:[],result:{summary:'报名系统',objects:[],roles:[],flows:[],suggestions:[],limitations:[]}};
 const html=renderToStaticMarkup(React.createElement(Discovery,{project:{id:'p',name:'报名系统',discovery:session},state:{settings:{}},refresh:async()=>{},select:()=>{}}));
 assert.match(html,/>继续：确认范围与预期<\/button>/);
 assert.match(html,/查看业务分析报告/);
 assert.doesNotMatch(html,/>AI读取项目分析<\/h2>|>自行填写业务<\/h2>|>核对这项业务<\/button>|>建议核对的业务<\/h2>/);
});

test('plan preparation does not repeat business editing or version selection',async()=>{
 const {default:Card}=await import(pathToFileURL(join(output,'components/ProjectRuleCard.mjs')));
 const rule={id:'r',projectId:'p',version:1,contentHash:'h',flow:'报名业务',expectedBehavior:['仅本人可查看'],answers:{},openQuestions:[],facts:[],expectations:[],sourceRefs:[],corrections:[],confirmation:{status:'confirmed'},sourceCurrent:true,suggestionRef:{discoveryId:'d',suggestionId:'s'}};
 const html=renderToStaticMarkup(React.createElement(Card,{projectId:'p',stage:'plan',collection:{revision:1,versions:[rule],readiness:[]},prepareAction:()=>React.createElement('button',{},'准备这项业务的检查')}));
 assert.match(html,/准备已确认业务的检查/);
 assert.match(html,/准备这项业务的检查/);
 assert.doesNotMatch(html,/契约绑定与版本管理|选择此版本|项目规则草稿|修订业务预期|追加纠正记录|<textarea/);
});
test('step11 does not mount a hidden second load-execution form',()=>{
 const run={id:'r',projectId:'p',status:'completed',kind:'verification',flow:{title:'示例'},plan:{sourceHash:'h',mapping:{}},checks:[],uncovered:[],startedAt:'2026-10-15',events:[]};
 const props={step:11,project:{id:'p',sourceHash:'h',mapping:{}},run,state:{runs:[run],loads:[],catalog:{matches:[]}},refresh:async()=>{},act:()=>{},select:()=>{}};
 const html=renderToStaticMarkup(React.createElement(Report,props));
 assert.match(html,/导出与保存/);assert.match(html,/修复与复测/);
 assert.doesNotMatch(html,/本轮存在失败、未知、待定项或未完成，不能开始目标负载验证/);
 assert.doesNotMatch(html,/执行目标负载检查|核对目标与限制/);
});

test('selected report keeps history collapsed while an unselected report keeps the picker first',()=>{
 const run={id:'r',projectId:'p',status:'completed',kind:'verification',flow:{title:'示例'},plan:{sourceHash:'h',mapping:{}},checks:[],uncovered:[],startedAt:'2026-10-15',events:[]};
 const props={step:11,project:{id:'p',sourceHash:'h',mapping:{}},state:{runs:[run],loads:[],catalog:{matches:[]}},refresh:async()=>{},act:()=>{},select:()=>{}};
 for(const selected of [true,false]){
  const html=renderToStaticMarkup(React.createElement(Report,{...props,run:selected?run:undefined}));
  const history=html.indexOf('aria-label="运行记录"'),panel=html.indexOf('id="report-panel-result"');
  assert.ok(panel>=0&&history>=0);
  if(selected){
   assert.match(html,/<details class="history-drop"><summary>查看运行历史<\/summary><aside/);
   assert.ok(html.indexOf('</details>',history)<panel);
  }else{
   assert.doesNotMatch(html,/history-drop/);
   assert.ok(history<panel);
  }
 }
});

test('actual runtime import handler remains on04 instead of jumping to01',async()=>{
 await writeFile(join(output,'hooks.mjs'),"let i=0,s=[];export function reset(){i=0}export function useState(v){let n=i++;if(!(n in s))s[n]=typeof v==='function'?v():v;return[s[n],x=>s[n]=typeof x==='function'?x(s[n]):x]}export function useRef(v){return{current:v}}export function useEffect(){}");
 await writeFile(join(output,'nav-stub.mjs'),"export const useLeaveGuard=()=>({});");
 await writeFile(join(output,'client-stub.mjs'),"export async function api(path,body){if(path!=='/projects')throw new Error('Unexpected '+path);return{projectId:'new-project'}}export const download=()=>{};export const statusNames={};export const friendlyError=x=>x;");
 const original=await readFile(join(output,'ProjectView.mjs'),'utf8');
 await writeFile(join(output,'InteractiveProjectView.mjs'),original.replace("from 'react'","from './hooks.mjs'").replace("from './navigation.mjs'","from './nav-stub.mjs'").replace("from './api/client.mjs'","from './client-stub.mjs'"));
 const {default:Project}=await import(pathToFileURL(join(output,'InteractiveProjectView.mjs')));
 const {reset}=await import(pathToFileURL(join(output,'hooks.mjs')));
 const nodes=t=>Array.isArray(t)?t.flatMap(nodes):t&&typeof t==='object'?[t,...nodes(t.props?.children)]:[];
 const text=t=>Array.isArray(t)?t.map(text).join(''):t&&typeof t==='object'?text(t.props?.children):t??'';
 const selected=[];let pending;
 const props={step:4,state:{runs:[],projects:[],settings:{},catalog:{matches:[]}},refresh:async()=>{},act:fn=>pending=fn(),select:(...args)=>selected.push(args)};
 const shell=Project(props),runtime=nodes(shell).find(n=>typeof n.type==='function'&&n.type.name==='RuntimeProjectView');
 assert.ok(runtime);
 const render=()=>{reset();return runtime.type(runtime.props)};
 let tree=render();const input=nodes(tree).find(n=>n.type==='input'&&n.props.placeholder?.startsWith('粘贴完整路径'));
 input.props.onChange({target:{value:'synthetic-project'}});tree=render();
 const button=nodes(tree).find(n=>n.type==='button'&&text(n)==='检查并准备环境');
 assert.ok(button);assert.equal(button.props.disabled,false);button.props.onClick();await pending;
 assert.deepEqual(selected,[['new-project',undefined,'step:4']]);
});

test('primary navigation has three workspaces and check tasks share the business workspace',async()=>{
 const {default:Journey}=await import(pathToFileURL(join(output,'components/WorkflowJourney.mjs')));
 const {default:Tasks}=await import(pathToFileURL(join(output,'components/WorkflowTasks.mjs')));
 const html=renderToStaticMarkup(React.createElement(Journey,{step:5}));
 assert.equal((html.match(/aria-current="step"/g)??[]).length,1);
 for(const title of ['项目概览','业务检查','结果与复测'])assert.match(html,new RegExp(title));
 assert.equal((html.match(/<button /g)??[]).length,3);
 assert.doesNotMatch(html.replace(/<[^>]+>/g,''),/06|07|08|独立验证方案|已完成|业务通过/);
 const tasks=renderToStaticMarkup(React.createElement(Tasks,{step:5,state:{},project:{id:'p'}}));
 assert.match(tasks,/运行条件/);assert.match(tasks,/检查方法/);assert.match(tasks,/方案审核/);assert.match(tasks,/开始检查/);
 assert.match(tasks,/业务来源/);assert.match(tasks,/检查范围/);
 assert.equal((tasks.match(/data-step=/g)??[]).length,6);
 assert.equal(renderToStaticMarkup(React.createElement(Tasks,{step:11,state:{}})),'');
});

test('failed report prioritizes external repair and nests format exports',()=>{
 const run={id:'r',projectId:'p',status:'completed',kind:'verification',flow:{title:'示例'},plan:{sourceHash:'h',mapping:{}},checks:[{mode:'verify',rule:{id:'r',expectedChanges:['x'],invariants:[]},templateRef:{id:'t',version:1},observations:[],actions:[],verdicts:[{status:'fail',assertionRef:'a',evidenceRefs:[]}]}],uncovered:[],startedAt:'2026-10-15',events:[]};
 const html=renderToStaticMarkup(React.createElement(Report,{step:11,project:{id:'p',sourceHash:'h',mapping:{}},run,state:{runs:[run],loads:[],catalog:{matches:[]}},refresh:async()=>{},act:()=>{},select:()=>{}}));
 assert.match(html,/预览修复材料/);assert.doesNotMatch(html,/交给其他agent修复（下载报告）/);assert.match(html,/<summary>更多导出格式与备份<\/summary>/);
});

test('result differences show before, expectation and observed values with escaped content and separate passing evidence',async()=>{
 const {default:Checks}=await import(pathToFileURL(join(output,'components/ResultChecks.mjs')));
 const c={mode:'verify',rule:{id:'edit',expectedChanges:['只改标题'],invariants:['归属不变']},actions:[{stepId:'before',actionId:'before',checkId:'edit'},{stepId:'after',actionId:'after',checkId:'edit'}],observations:[{actionId:'before',result:{ownerId:'owner'},evidenceRefs:['e:before']},{actionId:'after',result:{ownerId:'<script>other</script>'},evidenceRefs:['e:after']}],template:{steps:[{stepId:'before',output:'before'},{stepId:'after',output:'after'}],assertions:[{id:'owner',expr:{op:'eq',args:[{op:'field',var:'after',path:['ownerId']},{op:'field',var:'before',path:['ownerId']}]}}]},verdicts:[{assertionRef:'owner',checkId:'edit',status:'fail',reasonCode:'ASSERTION_FALSE',evidenceRefs:['e:before','e:after']}]};
 const render=()=>renderToStaticMarkup(React.createElement(Checks,{run:{checks:[c]}}));
 const html=render();assert.match(html,/操作前/);assert.match(html,/操作后／实际观察/);assert.match(html,/&lt;script&gt;other/);assert.doesNotMatch(html,/<script>/);assert.match(html,/e:before/);
 c.verdicts[0].status='pass';assert.match(render(),/<summary>查看通过项的结果对照<\/summary>/);
 c.verdicts[0].status='inconclusive';assert.match(render(),/证据不足，局部值无法证明通过或失败/);
 c.mode='observe';assert.doesNotMatch(render(),/result-differences|操作后／实际观察/);
});

test('04 reuses imported directory and has one runtime preparation action',async()=>{
 const {default:Project}=await import(pathToFileURL(join(output,'ProjectView.mjs')));
 const html=renderToStaticMarkup(React.createElement(Project,{step:4,project:{id:'p',name:'project',directory:'sample',sourceOnly:true,journey:{businessNotes:'已确认的业务'}},state:{runs:[],projects:[],settings:{},catalog:{matches:[]}},refresh:async()=>{},act:()=>{},select:()=>{}}));
 const runtime=html.slice(html.indexOf('沿用已选项目'));
 assert.match(runtime,/已确认的业务/);assert.match(runtime,/检查并准备环境/);
 assert.doesNotMatch(runtime,/>导入源码<\/button>|>网站用途<textarea/);
 assert.match(runtime,/方案生成材料（与业务分析分别授权）/);
});


test('preparation keeps the current blocker visible and folds technical progress',async()=>{
 const {default:Preparation}=await import(pathToFileURL(join(output,'components/PlanPreparation.mjs')));
 const html=renderToStaticMarkup(React.createElement(Preparation,{selected:1,reusable:0,candidate:{status:'paused',code:'SYNTHETIC_BLOCKER'},onReview:()=>{}}));
 assert.match(html,/<details><summary>查看方案准备过程<\/summary><ol/);
 assert.match(html,/方案准备受阻/);
 assert.ok(html.indexOf('方案准备受阻')<html.indexOf('查看方案准备过程'));
 assert.doesNotMatch(html,/<details open/);
});

test('a finalizing task is not offered for review or displayed as a rejected job',async()=>{
 const {default:Preparation}=await import(pathToFileURL(join(output,'components/PlanPreparation.mjs')));
 for(const code of ['REVISION_LIMIT_REACHED','REVIEW_REQUIRED']){
  const html=renderToStaticMarkup(React.createElement(Preparation,{selected:1,reusable:0,
    candidate:{status:'validating',phase:'finalizing',code},onReview:()=>{}}));
  assert.match(html,/收尾中/);
  assert.doesNotMatch(html,/审核新生成的方案|方案准备受阻|class="notice"/);
 }
});

test('published preparation drops expired review guidance but keeps other blockers visible',async()=>{
 const {default:Preparation}=await import(pathToFileURL(join(output,'components/PlanPreparation.mjs')));
 const props={selected:1,reusable:1,candidate:{status:'ready_for_review',code:'REVIEW_REQUIRED'},onReview:()=>{}};
 const pending=renderToStaticMarkup(React.createElement(Preparation,props));
 assert.match(pending,/请先保存当前方案的审核材料/);
 const published=renderToStaticMarkup(React.createElement(Preparation,{...props,published:true}));
 assert.match(published,/已发布/);assert.match(published,/已有合格方案/);
 assert.doesNotMatch(published,/请先保存当前方案的审核材料/);
 const unmatched=renderToStaticMarkup(React.createElement(Preparation,{...props,published:true,reusable:0}));
 assert.doesNotMatch(unmatched,/请先保存当前方案的审核材料|方案准备受阻/);
 const blocked=renderToStaticMarkup(React.createElement(Preparation,{...props,published:true,candidate:{status:'paused',code:'SYNTHETIC_BLOCKER'}}));
 assert.match(blocked,/SYNTHETIC_BLOCKER/);
});

test('retest comparison exposes both recorded actual values and evidence',async()=>{
 const {default:Comparison}=await import(pathToFileURL(join(output,'components/RunComparison.mjs')));
 const makeCheck=value=>({rule:{id:'r',confirmation:'confirmed',expectedChanges:['保存预期内容'],invariants:[]},templateRef:{id:'t',version:'1',hash:'a'.repeat(64)},mode:'verify',status:'completed',template:{parameters:{title:'expected'},steps:[{stepId:'query',output:'saved'}],assertions:[{id:'a',expr:{op:'eq',args:[{op:'field',var:'saved',path:['title']},{op:'field',var:'params',path:['title']}]}}]},actions:[{actionId:'query',stepId:'query',checkId:'save'}],observations:[{actionId:'query',result:{title:value},evidenceRefs:['e']}],verdicts:[{status:value==='expected'?'pass':'fail',checkId:'save',assertionRef:'a',evidenceRefs:['e']}]});
 const old={id:'old',projectId:'p',flow:{title:'保存'},startedAt:'2026-10-17',status:'completed',plan:{sourceHash:'a',mapping:{}},checks:[makeCheck('wrong')],uncovered:[]},next={...old,id:'next',parentRunId:'old',checks:[makeCheck('expected')]};
 const html=renderToStaticMarkup(React.createElement(Comparison,{run:next,state:{runs:[old,next]},select:()=>{}}));
 assert.match(html,/上次实际值/);assert.match(html,/本次实际值/);assert.match(html,/wrong/);assert.match(html,/expected/);assert.match(html,/证据引用/);
});

test('revision evidence shows safe per-version reasons even when a model returned an unusable draft',async()=>{
 const {default:Evidence}=await import(pathToFileURL(join(output,'components/CandidateEvidence.mjs')));
 const candidate={ruleId:'title-update-rule',spec:{invalidOutput:'INVALID_JSON'},status:'rejected',revisionIndex:2,
  revisionIssues:[{revisionIndex:0,codes:['TITLE_UPDATE_INTENT_MISMATCH']},{revisionIndex:1,codes:['TITLE_QUERY_INTENT_MISMATCH']},{revisionIndex:2,codes:['INVALID_JSON']}]};
 const html=renderToStaticMarkup(React.createElement(Evidence,{candidate,inPanel:true}));
 assert.match(html,/第 1 版/);assert.match(html,/第 3 版/);
 assert.match(html,/创建与修改使用了不同的提交意图/);assert.match(html,/查询使用的提交意图/);
 assert.match(html,/无法解析为完整 JSON/);assert.doesNotMatch(html,/方案准入检查已通过/);
});

test('proposed rules display their basis and unconfirmed time estimate alongside the suggested business',async()=>{
 const {default:Verify}=await import(pathToFileURL(join(output,'VerifyView.mjs')));
 const proposal={flow:{title:'修改标题'},pendingRules:[{id:'proposal',preconditions:['已取得原工单'],source:'README.md',expectedChanges:['新标题已保存'],invariants:['优先级保持不变'],completionDeadline:12700}],matchReasons:['时限是待确认的执行预算']};
 const project={id:'p',workflow:{revision:1,flow:'proposal',flows:{}},analysis:{proposal,status:'completed'}};
 const html=renderToStaticMarkup(React.createElement(Verify,{step:3,project,state:{settings:{},rules:[],catalog:{matches:[]}},refresh:async()=>{},act:()=>{},select:()=>{}}));
 for(const item of ['前提条件','预期变化','应保持不变','已取得原工单','README.md','12700 毫秒','时限是待确认的执行预算','优先级保持不变'])assert.ok(html.includes(item),item);
});

test('review shows the executable sequence next to model guidance without rewriting it',async()=>{
 const {default:Review}=await import(pathToFileURL(join(output,'components/CandidateReviewCard.mjs')));
 const steps=['create','query','update','query'].map(operationId=>({operationId,actorRef:'owner'}));
 const candidate={id:'review-1',ruleId:'title-update-rule',candidateHash:'a'.repeat(64),status:'ready_for_review',
  spec:{id:'edit',steps},validation:{gateResults:{admitted:true}},trial:{completed:true,verdicts:[]},
  reference:{applicable:['新增记录'],excluded:['只允许创建，排除其他写入'],instructions:'等待人工核对'}};
 const props={stage:9,project:{id:'p',candidate},state:{catalog:{matches:[]}},refresh:async()=>{},select:()=>{}};
 const html=renderToStaticMarkup(React.createElement(Review,props));
 assert.match(html,/本版执行步骤/);
 assert.match(html,/创建合成记录.*查询实际保存结果.*修改标题.*查询实际保存结果/s);
 assert.match(html,/只允许创建，排除其他写入/);
 assert.match(html,/核对适用条件和排除条件/);
 const failed={...candidate,status:'rejected',validation:undefined,spec:{invalidOutput:'INVALID_JSON'}};
 assert.doesNotMatch(renderToStaticMarkup(React.createElement(Review,{...props,project:{...props.project,candidate:failed}})),/本版执行步骤/);
});

test('candidate steps tolerate malformed drafts and preserve actor identities',async()=>{
 const {default:Evidence}=await import(pathToFileURL(join(output,'components/CandidateEvidence.mjs')));
 const candidate={ruleId:'permission-rule',revisionIndex:0,spec:{steps:[null,{}, {operationId:'__proto__',actorRef:'owner'},{operationId:'query',actorRef:'other'}]}};
 const html=renderToStaticMarkup(React.createElement(Evidence,{candidate,inPanel:true}));
 assert.match(html,/查询实际保存结果.*用户乙/);
 assert.doesNotMatch(html,/修改标题|本版执行步骤/);
});

test('flagged proposal clauses show local guidance alongside verbatim model text',async()=>{
 const {default:Verify}=await import(pathToFileURL(join(output,'VerifyView.mjs')));
 const proposal={flow:{title:'查询'},pendingRules:[{id:'r',preconditions:['title 类型为字符串所以不能为空'],expectedChanges:['只要 complete 为真就表示读全'],invariants:['切换账号后记录集合不变'],source:'接口',completionDeadline:10000}],matchReasons:[]};
 const issues=['STRING_BOUNDARY_UNCLEAR','PAGE_COMPLETENESS_UNPROVEN','ACCOUNT_VIEW_CONFLATED'].map((code,i)=>({code,ruleIndex:0,field:['preconditions','expectedChanges','invariants'][i],index:0}));
 const project={id:'p',workflow:{revision:1,flow:'proposal',flows:{}},analysis:{proposal,status:'completed',issues}};
 const html=renderToStaticMarkup(React.createElement(Verify,{step:3,project,state:{settings:{},rules:[],catalog:{matches:[]}},refresh:async()=>{},act:()=>{},select:()=>{}}));
 for(const token of ['只要 complete 为真就表示读全','本机核对','hasMore','切换账号后记录集合不变','可见集合','空字符串'])assert.ok(html.includes(token),token);
 assert.doesNotMatch(html,/PAGE_COMPLETENESS_UNPROVEN/);
});

test('an excluded required write remains inspectable but never replaces saved reviewer text',async()=>{
 const {default:Review}=await import(pathToFileURL(join(output,'components/CandidateReviewCard.mjs')));
 const steps=['create','query','update','query'].map(operationId=>({operationId,actorRef:'owner'}));
 const reference={applicable:['允许创建测试记录'],excluded:['创建之外的任何写入操作'],instructions:'先创建再更新'};
 const candidate={id:'advice-1',candidateHash:'c'.repeat(64),ruleId:'title-update-rule',status:'ready_for_review',
  spec:{id:'edit',steps},validation:{gateResults:{admitted:true}},trial:{completed:true,verdicts:[]},reference,
  referenceReview:{issues:[{field:'excluded',index:0,code:'REQUIRED_WRITE_EXCLUDED'}],prefill:{...reference,excluded:[]}}};
 const render=c=>renderToStaticMarkup(React.createElement(Review,{stage:9,project:{id:'p',candidate:c},state:{catalog:{matches:[]}},refresh:async()=>{},select:()=>{}}));
 const html=render(candidate);assert.match(html,/创建之外的任何写入操作/);assert.match(html,/暂未预填/);
 assert.doesNotMatch(html,/<textarea[^>]*>创建之外的任何写入操作/);assert.match(html,/<textarea[^>]*>允许创建测试记录/);
 assert.match(html,/<button[^>]*disabled=""[^>]*>保存本版审核材料/);
 const saved=render({...candidate,metadata:{...reference,version:'1.1.0',excluded:['审核人自己的说明']}});
 assert.match(saved,/<textarea[^>]*>审核人自己的说明/);assert.doesNotMatch(saved,/暂未预填/);
});
