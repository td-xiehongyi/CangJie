import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {generateCandidate,propose} from '../../apps/host/dist/model/proposal.js';
import {capabilities} from '../../apps/host/dist/validation/observations.js';
import {loadValidationSuite} from '../../apps/host/dist/validation/reference-runner.js';

const reviews=()=>import('../../apps/host/dist/model/business-review.js');
const {rule}=await loadValidationSuite('title-update-rule');
const spec=JSON.parse(await readFile(new URL('../fixtures/title-update.json',import.meta.url),'utf8'));
const proposal={flow:{id:'one-flow',title:'提交与更新'},pendingRules:[],mappingProposals:[],matchReasons:[]};
const pending=(values={})=>({id:'one',version:1,confirmation:'pending',source:'src/example.ts',
  preconditions:[],expectedChanges:['标题更新后重新查询'],invariants:[],completionDeadline:10000,...values});
const sample=(...rules)=>({...proposal,pendingRules:rules});
const ref={applicable:['测试账号可以创建、查询并修改自己的记录'],excluded:['需要变更优先级或转移归属的场景'],
  instructions:'创建一条合成记录，查出当前标题，修改标题，再查询相同记录。'};

test('the public proposal prompt asks for boundary evidence without adding fields, examples from the evaluator or extra calls',async()=>{
  const sent=[];
  const result=await propose({async json(request){sent.push(request);return {value:structuredClone(proposal)}}},{context:{}},[]);
  assert.deepEqual(result,proposal);assert.equal(sent.length,1);
  const [{instructions,payload}]=sent;
  for(const part of ['hasMore','complete','total','items.length','可见集合','记录归属','空字符串','非字符串','测试参数'])assert.ok(instructions.includes(part),part);
  assert.deepEqual(Object.keys(payload).sort(),['catalog','format']);
  assert.doesNotMatch(JSON.stringify(sent),/title-update-rule|c019|reference-runner|business-facts|one-per-page|owner-list|fixture|held-owner|suite-manifest/);
});

test('title reference reconciles exclusions with setup and all operations while retaining the executable format',async()=>{
  const sent=[];
  const result=await generateCandidate({async json(request){sent.push(request);return {value:{spec,reference:ref}}}},rule,capabilities,{context:{}},0);
  assert.equal(sent.length,1);
  const [{instructions,payload}]=sent;
  for(const part of ['排除条件','创建','修改标题','预先存在','空字符串'])assert.ok(instructions.includes(part),part);
  assert.deepEqual(payload.executionRequirements.steps.map(x=>x.operationId),['create','query','update','query']);
  assert.deepEqual(result,{spec,reference:ref});
  assert.doesNotMatch(instructions,/已审核通过|title-update-test-probe|held-owner|c019|business-facts/);
});

test('business review locates the three original claim types and preserves raw text',async()=>{
  const {reviewProposal}=await reviews();
  const value=sample(pending({expectedChanges:['隔离结果','返回 total、hasMore、complete 字段，complete 为 true 表示服务端已返回其筛选后的完整列表。'],
    invariants:['owner 与 other 账号互不可见对方工单；切换账号前后，同一查询的 ownerId 集合不变。']}),
    pending({id:'two',preconditions:['请求体 title 为非空字符串以外的任意字符串时接口接受；非字符串返回 400。']}));
  const copy=structuredClone(value);
  assert.deepEqual(reviewProposal(value),[
    {ruleIndex:0,field:'expectedChanges',index:1,code:'PAGE_COMPLETENESS_UNPROVEN'},
    {ruleIndex:0,field:'invariants',index:0,code:'ACCOUNT_VIEW_CONFLATED'},
    {ruleIndex:1,field:'preconditions',index:0,code:'STRING_BOUNDARY_UNCLEAR'}
  ]);
  assert.deepEqual(value,copy);
});

test('pagination review handles reworded flag-only claims, including a misleading field list',async()=>{
  const {reviewProposal}=await reviews();
  for(const statement of ['只要 complete=true 就已读全所有记录','complete 为真说明没有下一页','返回了 total 和 hasMore，complete=true 即代表列表完整','complete=true means the full list was returned']){
    const found=reviewProposal(sample(pending({expectedChanges:[statement]})));
    assert.equal(found[0]?.code,'PAGE_COMPLETENESS_UNPROVEN',statement);
  }
});

test('visibility is checked against the current viewer, not a frozen result set',async()=>{
  const {reviewProposal}=await reviews();
  for(const text of ['更换用户后可见列表必须一致','不同账号看到的工单集合保持相同','切换账户后，查询结果不应变化']){
    assert.equal(reviewProposal(sample(pending({invariants:[text]})))[0]?.code,'ACCOUNT_VIEW_CONFLATED',text);
  }
});

test('string type alone cannot establish a nonempty field requirement',async()=>{
  const {reviewProposal}=await reviews();
  for(const title of ['title 只校验字符串类型，因此不允许空字符串','因为 typeof title === "string" 所以标题必须非空','标题为非空字符串之外的任意字符串才接受']){
    assert.equal(reviewProposal(sample(pending({preconditions:[title]})))[0]?.code,'STRING_BOUNDARY_UNCLEAR',title);
  }
});

test('qualifiers, explicit business validation and evidence gaps do not become false alarms',async()=>{
  const {reviewProposal}=await reviews();
  const value=sample(pending({preconditions:['接口支持空字符串和普通字符串，非字符串返回 400。','测试参数必须是不同的非空字符串。','标题经 trim 后长度必须大于 0，空字符串不能通过。'],
    expectedChanges:['complete=true 不能说明已返回完整列表。','仅当 complete=true、hasMore=false 且 items.length 等于 total，才能判定列表完整。',
      'hasMore=true 时即便 complete=true 也不能据此判定全量。','Complete is true but the response may be truncated.'],
    invariants:['切换账号后原记录归属不变，当前可见集合可能不同。','切换用户不代表查询结果必须一致。','同一账号、同一批次且没有写入时，刷新结果集合保持一致。','切换账号前后，不能假定 ownerId 集合不变。']}));
  assert.deepEqual(reviewProposal(value),[]);
  assert.deepEqual(reviewProposal(undefined),[]);assert.deepEqual(reviewProposal({pendingRules:[null,{}]}),[]);
});

test('mixed suggestions keep the exact affected positions even if identifiers repeat',async()=>{
  const {reviewProposal}=await reviews();
  const clean=pending(),bad=pending({invariants:['保持原记录归属','切换账号后可见集合不变']});
  assert.deepEqual(reviewProposal(sample(clean,bad)),[{ruleIndex:1,field:'invariants',index:1,code:'ACCOUNT_VIEW_CONFLATED'}]);
});

test('review keeps an untouched complete explanation and removes only conflicting draft lines from prefill',async()=>{
  const {reviewReference}=await reviews();
  const value={...ref,applicable:['owner 账号已创建工单，并能在更新前后分别读取同一记录。',...ref.applicable],
    excluded:['创建工单之外的任何写入操作，或需要修改优先级、所有者的场景。',...ref.excluded]};
  const copy=structuredClone({value,spec}),review=reviewReference(spec,value);
  assert.deepEqual(review.issues,[
    {field:'applicable',index:0,code:'RECORD_CREATED_BY_PLAN'},
    {field:'excluded',index:0,code:'REQUIRED_WRITE_EXCLUDED'}]);
  assert.deepEqual(review.prefill,ref);assert.deepEqual({value,spec},copy);
});

test('incompatible title guidance cannot silently prefill a wholly conflicting field',async()=>{
  const {reviewReference}=await reviews();
  for(const text of ['除创建记录外的一切写操作','禁止修改标题','只允许创建，排除其他写入','创建以外的所有写入','需要修改标题的场景']){
    const review=reviewReference(spec,{...ref,excluded:[text]});
    assert.deepEqual(review?.prefill.excluded,[],text);assert.equal(review.issues[0].code,'REQUIRED_WRITE_EXCLUDED');
  }
});

test('legitimate exclusions, synthetic setup, other rules and absent guidance stay unchanged',async()=>{
  const {reviewReference}=await reviews();
  assert.equal(reviewReference(spec,{...ref,applicable:['首次创建完成后，读取刚创建的记录','不要求预先存在工单','能查询自己已创建的记录'],
    excluded:['禁止修改标题的项目','仅支持创建而不能修改标题的接口','需要修改标题以外字段的操作','除创建和修改标题外的其他写入','需要修改优先级的场景']}),undefined);
  assert.equal(reviewReference(spec,undefined),undefined);
  const conflict={...ref,excluded:['除创建记录外的一切写操作']};
  for(const other of [null,{invalidOutput:'INVALID_JSON'},{...spec,ruleRef:{id:'save-rule',version:1}},{...spec,steps:spec.steps.slice(0,2)}]){
    assert.equal(reviewReference(other,conflict),undefined);
  }
});

test('scope qualifiers and unresolved questions are not claims of completeness or equal visibility',async()=>{
  const {reviewProposal}=await reviews();
  const value=sample(pending({expectedChanges:[
    'complete 字段为真是否意味着已读全？','complete=true 只表示本页数据完整。','incomplete=true 表示列表完整性未知。',
    '若 complete=true、hasMore=false 且 items 数量与 total 匹配，即可判定全量。'],
    invariants:['切换账号后查询结果不变吗？','不同账号不应看到相同的记录列表。','切换账户时如果两边都没有数据，则返回列表相同。',
      '供所有人阅读的公开目录，换用账号时查询结果相同。']}));
  assert.deepEqual(reviewProposal(value),[]);
});

test('role and type reminders are scoped to the individual assertion, even after an unrelated question',async()=>{
  const {reviewProposal}=await reviews();
  const check=sample(pending({invariants:['账号切换会影响结果吗？用户切换后记录列表应相同。'],
    preconditions:['只检查 title 是否是字符串，因此空串会被拒绝。','业务期望标题不能为空，但实现仅有字符串类型检查。']}));
  assert.deepEqual(reviewProposal(check).map(i=>i.code),['STRING_BOUNDARY_UNCLEAR','ACCOUNT_VIEW_CONFLATED']);
});

test('requiring a preexisting record differs from a permission to view a record',async()=>{
  const {reviewReference}=await reviews();
  const value={...ref,applicable:['要先有一条已存在的工单','可以查询已存在的记录','是否需要预先创建记录？'],
    excluded:['不允许除创建外的任何写入操作的系统','任何更新操作。']};
  const review=reviewReference(spec,value);
  assert.deepEqual(review.prefill.applicable,value.applicable.slice(1));
  assert.deepEqual(review.prefill.excluded,[value.excluded[0]]);
});

test('a warning against treating the completion flag as proof is never the claim it refutes',async()=>{
  const {reviewProposal}=await reviews();
  const safe=[
    'complete 恒为 true，即使 hasMore 为真也可能只拿到一页。因此 complete 为真不能单独证明单次读全。',
    'complete=true 不能单凭此标记认定结果完整。',
    '单凭 complete=true 不能直接断定读全。',
    'complete 为真本身并不足以证明列表完整。',
    '即便 complete 为真，也不能只看这个标记就认为读全。',
    'complete=true 不足以单独证明结果完整。',
    'complete 为真并非已读全的充分条件。'
  ];
  for(const line of safe)assert.deepEqual(reviewProposal(sample(pending({invariants:[line]}))),[],line);
  const mixed=pending({expectedChanges:['complete=true 不足以证明已读全。另一分支却规定 complete 为真即可认定列表完整。']});
  assert.equal(reviewProposal(sample(mixed))[0]?.code,'PAGE_COMPLETENESS_UNPROVEN');
});

test('direct assertions are not excused by an unrelated negative phrase in the same rule',async()=>{
  const {reviewProposal}=await reviews();
  for(const line of ['完整性不能忽视。complete=true 即可认定列表完整。','complete=true 足以单独证明已读全，不需要核对 hasMore。','响应有 3 个字段，complete 为真代表完整列表。']){
    assert.equal(reviewProposal(sample(pending({invariants:[line]})))[0]?.code,'PAGE_COMPLETENESS_UNPROVEN',line);
  }
});

test('paraphrased completeness, visibility and type claims need review without flagging cautions',async()=>{
  const {reviewProposal}=await reviews();
  const check=text=>reviewProposal(sample(pending({invariants:[text]}))).map(x=>x.code);
  for(const text of ['只要 complete 为 true，就可以确认没有遗漏任何工单。','如果 complete 为 true，即使还有下一页，数据也已经全部拿到了。'])
    assert.deepEqual(check(text),['PAGE_COMPLETENESS_UNPROVEN'],text);
  assert.deepEqual(check('切换账号后，两个人看到的工单应该完全一样。'),['ACCOUNT_VIEW_CONFLATED']);
  assert.deepEqual(check('只要 title 是 string，这个字段就一定有内容。'),['STRING_BOUNDARY_UNCLEAR']);
  for(const text of ['只看 complete 为 true 不能确认没有遗漏任何工单。','complete=true 时仍可能遗漏工单。',
    '切换账号后，看到的工单可能一样。','切换账号后，看到的工单不一定一样。','title 是 string 不能保证一定有内容。'])
    assert.deepEqual(check(text),[],text);
});
