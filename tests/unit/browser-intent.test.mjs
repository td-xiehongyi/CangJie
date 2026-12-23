import test from 'node:test';
import assert from 'node:assert/strict';
import {proposeIntent} from '../../apps/host/dist/browser/intent.js';
import {validateBrowserPlan} from '../../apps/host/dist/browser/plan.js';
import {assembleIntent,mapIntent,mapProposal} from '../../apps/ui/src/browserIntent.ts';
import {browserReport} from '@website-verification/contracts/browser';

const propose=text=>proposeIntent({version:1,kind:'manual',text});
const valid=text=>{
  const proposal=propose(text);
  assert.deepEqual(proposal.issues,[],text+' '+JSON.stringify(proposal.issues));
  return proposal;
};
const cart='点击“加入购物车”后，购物车数量应增加 1 件。';
const sourcePlan={title:'购物车',entry:'index.html',assets:[],actions:[{type:'click',by:'id',name:'add'}],
  assertion:{by:'id',name:'cart-count',type:'text',relation:'increase',expected:'1'}};

test('extract only the stated actions, literal data and changes, preserving punctuation inside quotes',()=>{
  const proposal=valid('在“经办人”中填写“小林，甲；乙”，点击“入库”后，库存应增加 1 件，状态从“待入库”变为“已入库”，负责人保持不变。');
  assert.deepEqual(proposal.actions,[{subject:'经办人',type:'fill',value:'小林，甲；乙'},{subject:'入库',type:'click'}]);
  assert.deepEqual(proposal.checks,[{subject:'库存',type:'text',relation:'increase',expected:'1'},
    {subject:'状态',type:'text',relation:'transition',from:'待入库',expected:'已入库'},
    {subject:'负责人',type:'text',relation:'unchanged'}]);
  assert.deepEqual(valid(cart).checks,[{subject:'购物车数量',type:'text',relation:'increase',expected:'1'}]);
  assert.deepEqual(valid('点击“保存”后提示应显示“已完成”').checks,[{subject:'提示',type:'text',expected:'已完成'}]);
  const search=valid('在“搜索框”输入 "青柠"；按回车\n“结果”文字包含“青柠”，类名“row”可见数量为 3');
  assert.deepEqual(search.actions,[{type:'fill',subject:'搜索框',value:'青柠'},{type:'enter',subject:'搜索框',afterFill:true}]);
  assert.deepEqual(search.checks,[{subject:'结果',type:'includes',expected:'青柠'},
    {subject:'row',fixed:{by:'class',name:'row'},type:'count',expected:'3'}]);
});

test('support direct local identifiers, form state and exact decimal amounts without numeric coercion',()=>{
  const q=valid('在 #qty 填写“2”，在 #qty 按回车，点击 测试ID“buy” 后，#qty 输入值为“2”，#total 减少 0.0120，#ok 应勾选，#skip 应未勾选');
  assert.deepEqual(q.actions.map(a=>a.fixed),[{by:'id',name:'qty'},{by:'id',name:'qty'},{by:'testId',name:'buy'}]);
  assert.deepEqual(q.checks.map(a=>[a.type,a.expected,a.fixed.name]),[
    ['value','2','qty'],['text','0.0120','total'],['checked','true','ok'],['checked','false','skip']]);
  assert.equal(valid('点击“加入购物车”后，购物车应增加一件商品').checks[0].expected,'1');
  assert.equal(valid('“同意”从未勾选变为已勾选').checks[0].type,'checked');
  assert.equal(valid('“合计”输入值减少 3.5').checks[0].type,'value');
  assert.equal(valid('“状态”应显示“未勾选”').checks[0].type,'text');
});

test('everyday wording keeps the full target and preserves the order of operations',()=>{
  const q=valid('用户点击“加入购物车”按钮后，当前库存应比操作前减少一件，且购物车数量应该增加 1 件');
  assert.deepEqual(q.actions,[{type:'click',subject:'加入购物车'}]);
  assert.deepEqual(q.checks.map(c=>[c.subject,c.relation]),[['当前库存','decrease'],['购物车数量','increase']]);
  assert.equal(valid('点击按钮「确认」后，状态由待付款变为已付款').checks[0].from,'待付款');
  const search=valid('在“搜索框”输入“中文 并且 逗号，均是文字”并按回车，结果的文字应包含“中文”');
  assert.equal(search.actions[0].value,'中文 并且 逗号，均是文字');
  assert.deepEqual(search.actions[1],{type:'enter',subject:'搜索框',afterFill:true});
  assert.equal(valid('再购数量增加 1').checks[0].subject,'再购数量');
  assert.equal(valid('“同意”的勾选状态保持不变').checks[0].type,'checked');
  assert.equal(valid('“同意”勾选状态应为未勾选').checks[0].expected,'false');
  assert.equal(valid('“同意”为已勾选').checks[0].type,'checked');
  assert.equal(valid('点击一次加入购物车，购物车需增加 1 件').actions[0].subject,'加入购物车');
  const qty=valid('在“数量”中输入 2.50 后按回车，订单金额增加 2.50 元');
  assert.equal(qty.actions[0].value,'2.50');
  assert.equal(qty.actions[1].afterFill,true);
  assert.match(propose('余额减少 0').issues[0].reason,/正数/);
  assert.equal(valid('填写“城市”为“长沙”，#city 输入值为“长沙”').actions[0].value,'长沙');
  assert.equal(valid('点击一次“提交”后，提示显示成功').checks[0].expected,'成功');
  assert.equal(valid('订单状态由“待支付”变为“完成”并且“订单号”保持不变').checks.length,2);
});

test('any unsupported clause, mixed timing, negation, invalid amount or excess step blocks the entire proposal',()=>{
  for(const text of [
    '若库存充足金额减少 1','商品价格大于20时订单数量增加1','库存始终保持不变','库存立即增加1',
    '库存没增加 1','库存可能增加 1','已经付款时库存减少 1','订单提交成功后库存增加 1',
    '点击加入购物车两次，数量增加2','点击加入购物车2次，数量增加 2','库存增加 1 2','库存增加1并且',
    '“同意”勾选状态增加 1','库存不'+ ' '.repeat(7000)+'增加 1',
    '点击“购买”','按回车，提示显示“成功”','库存增加 0','库存减少 -2','库存至少增加 1','库存不应增加 1',
    '库存不增加 1','库存应增加 1 或 2','点击“下单”后，库存增加 1 且余额减少 2',
    '如果余额充足，点击“下单”，提示显示“成功”','仅管理员点击“确认”后，状态显示“成功”',
    '点击“保存”，#result 显示“已保存”，并持久化到数据库','库存从“1”变为“1”','库存增加 0.1234567890123',
    '“提示”包含“完成”后，点击“返回”','“提示”包含“完成”，点击“返回”，#a 显示“好”',
    '点击“失配"，库存增加 1','点击“保存，库存增加 1','点击“”，库存增加 1',
    '类名“row”可见数量为 0','类名“row”可见数量增加 1.5','库存为“”','点击 #a.b，#x 显示“好”',
    '库存显示“成功”且数据库显示“成功”','库存应增加 1；库存回写成功','点击“保存”，应显示“成功”',
    '点击“购买”，余额减少1元并提示扣款','点击“提交”后，订单数据库状态为“成功”',
    '点击“加入”，'.repeat(13)+'总数增加 1','库存保持不变，'.repeat(9)
  ]){
    const q=propose(text);
    assert.ok(q.issues.length>0,text);
    assert.ok(q.issues.every(x=>typeof x.part==='string'&&x.reason));
    assert.throws(()=>validateBrowserPlan({...sourcePlan,intent:{...q.intent,reviewed:true}}),/INVALID_BROWSER_INTENT/,text);
  }
});

test('validate linked steps, values, ordering and fixed locators again on the host, keeping legacy plans intact',()=>{
  assert.deepEqual(validateBrowserPlan(sourcePlan),sourcePlan);
  const intent={...valid('点击 #add 后，#cart-count 增加 1').intent,reviewed:true};
  const linked={...sourcePlan,intent};
  assert.deepEqual(validateBrowserPlan(linked),linked);
  for(const edit of [
    {actions:[{...linked.actions[0],name:'pay'}]},{actions:[{...linked.actions[0],type:'enter'}]},
    {actions:[...linked.actions,...linked.actions]},
    {assertion:{...linked.assertion,name:'other'}},{assertion:{...linked.assertion,expected:'2'}},
    {assertion:{...linked.assertion,relation:'decrease'}},{additionalAssertions:[linked.assertion]},
    {intent:{...intent,reviewed:false}},{intent:{...intent,reviewed:undefined}},
    {intent:{...intent,version:2}},{intent:{...intent,kind:'rule'}},{intent:{...intent,extra:true}},
    {intent:{...intent,text:'在 #add 填写“数据”，#cart-count 增加 1'},actions:[{type:'fill',by:'id',name:'add',value:'篡改'}]}
  ])assert.throws(()=>validateBrowserPlan({...linked,...edit}),/INVALID_BROWSER_(INTENT|PLAN)/);
  assert.ok(validateBrowserPlan({...sourcePlan,intent:{...valid('购物车数量增加 1').intent,reviewed:true}}));
  const report=browserReport({plan:linked,status:'fail',reason:'MISMATCH',manifest:[],evidence:[],blocked:0});
  assert.ok(report.includes(intent.text));
  assert.match(report,/手动输入/);
});

const pick=(name,role,hint)=>({target:{by:'id',name},hints:[hint],role,
  type:role==='field'?'value':role==='toggle'?'checked':'text'});
test('match only unique compatible labels, let users resolve duplicates and keep observation values out of expectations',()=>{
  const q=valid(cart),submit=pick('add','button','加入购物车'),count=pick('cart-count','output','购物车');
  const picks=[submit,count,pick('value','field','购物车数量')];
  const targets=[...q.actions,...q.checks].map(item=>mapIntent(item,picks).target);
  assert.deepEqual(targets,[submit.target,count.target]);
  assert.equal(assembleIntent(sourcePlan,q,targets,false),undefined);
  const plan=assembleIntent({...sourcePlan,title:'',mode:'build',buildDirectory:'dist'},q,targets,true);
  assert.equal(plan.buildDirectory,'dist');
  assert.equal(plan.title,'点击“加入购物车” · 核对购物车数量');
  assert.equal(plan.actions.length,1);
  assert.equal(plan.assertion.expected,'1');
  assert.equal(validateBrowserPlan(JSON.parse(JSON.stringify(plan))).intent.text,cart);
  const duplicated=[...picks,pick('shop2','button','加入购物车')];
  assert.equal(mapIntent(q.actions[0],duplicated).target,undefined);
  assert.equal(mapIntent(q.actions[0],duplicated,{selection:'3'}).target.name,'shop2');
  assert.equal(mapIntent(q.checks[0],[],{selection:'id',name:'bad.name'}).target,undefined);
  assert.equal(mapIntent(q.checks[0],[],{selection:'testId',name:'count'}).target.name,'count');
  assert.deepEqual(mapIntent(q.actions[0],[]).target,{by:'button',name:'加入购物车'});
  assert.equal(mapIntent(q.actions[0],[count]).target,undefined);
  assert.equal(mapIntent(q.checks[0],[pick('sum','field','购物车数量')]).target,undefined);
  assert.equal(mapIntent(valid('“数量”可见数量为 3').checks[0],[pick('row','output','数量')]).target,undefined);
  assert.equal(assembleIntent(plan,q,[undefined,count.target],true),undefined);
  assert.equal(assembleIntent(plan,propose(cart+'同时写入数据库'),targets,true),undefined);
});

test('outcomes without actions keep the current sequence only, relative checks require a step',()=>{
  const q=valid('库存应增加 1，状态应显示“已入库”');
  const targets=[{by:'id',name:'qty'},{by:'testId',name:'status'}];
  assert.equal(assembleIntent({...sourcePlan,actions:[]},q,targets,true),undefined);
  assert.equal(assembleIntent({...sourcePlan,actions:[{type:'click',by:'id',name:''}]},q,targets,true),undefined);
  const plan=validateBrowserPlan(assembleIntent(sourcePlan,q,targets,true));
  assert.deepEqual(plan.actions,sourcePlan.actions);
  assert.equal(plan.additionalAssertions[0].name,'status');
  assert.equal(plan.additionalAssertions[0].expected,'已入库');
  assert.equal(plan.assertion.relation,'increase');
});

test('an implicit Enter stays bound to the reviewed field when two inputs share the same caption',()=>{
  const q=valid('在“查询”中填写“青柠”并按回车，#result 应显示“有货”');
  const fields=[pick('filter1','field','查询'),pick('filter2','field','查询')];
  assert.equal(mapProposal(q,fields,{})[1].target,undefined);
  const targets=mapProposal(q,fields,{0:{selection:'1'}}).map(m=>m.target);
  assert.deepEqual(targets.slice(0,2),[fields[1].target,fields[1].target]);
  const plan=validateBrowserPlan(assembleIntent(sourcePlan,q,targets,true));
  plan.actions[1].name='filter1';
  assert.throws(()=>validateBrowserPlan(plan),/INVALID_BROWSER_INTENT/);
});

test('fixed class positions and tags reuse the approved locator vocabulary and freeze indices',()=>{
  const q=valid('点击第 2 个类名“cup-small”后，标签名“span”应显示“青柠”');
  assert.deepEqual(q.actions[0].fixed,{by:'class',name:'cup-small',position:2});
  assert.deepEqual(q.checks[0].fixed,{by:'tag',name:'span'});
  const plan=validateBrowserPlan(assembleIntent(sourcePlan,q,mapProposal(q,[],{}).map(m=>m.target),true));
  plan.actions[0].position=1;
  assert.throws(()=>validateBrowserPlan(plan),/INVALID_BROWSER_INTENT/);
  for(const text of ['第2个类名“row”可见数量为 2','标签名“script”显示“文本”','第0个标签名span显示“结果”',
    '点击第101个类名“cup”，库存增加 1','第1个 #id 显示“结果”','类名“a:has(div)”可见数量为 2']){
    assert.ok(propose(text).issues.length,text);
  }
});

test('form labels work without preview, and automatic titles do not reuse field contents',()=>{
  const q=valid('在“负责人”填写“测试数据甲”，负责人输入值为“测试数据甲”，“可见”应勾选');
  const matches=mapProposal(q,[],{});
  assert.deepEqual(matches.map(m=>m.target),[{by:'label',name:'负责人'},{by:'label',name:'负责人'},{by:'label',name:'可见'}]);
  const plan=validateBrowserPlan(assembleIntent({...sourcePlan,title:''},q,matches.map(m=>m.target),true));
  assert.equal(plan.title,'填写“负责人” · 核对负责人');
  assert.doesNotMatch(plan.title,/测试数据甲/);
  assert.equal(plan.actions[0].value,'测试数据甲');
});

test('unrepresented constraints cannot turn into target names, even after manual binding',()=>{
  const examples=[
    ['提示应在 3 秒内显示“已保存”',/时限/],
    ['应在三秒钟内显示“已保存”',/时限/],
    ['提示须在500ms内显示“已保存”',/时限/],
    ['提示 0.5 秒内显示“已保存”',/时限/],
    ['在半分钟内状态变为“已保存”',/时限/],
    ['提示立即显示“已保存”',/时限/],
    ['提示需持续 2 分钟显示“已保存”',/时限/],
    ['提示应在 3s 内显示“已保存”',/时限/],
    ['余额应在两秒内减少 5 元',/时限/],
    ['库存减少不超过 2 件',/数量|限量/],
    ['库存上限为 3',/数量|限量/],
    ['购物车数量应正好增加1',/数量/],
    ['库存3个工作日内增加1',/时限/],
    ['直到订单生效余额减少1',/条件/],
    ['无论有无库存订单数增加1',/条件/],
    ['在库存充足的情形下订单数增加1',/条件/],
    ['列表至多显示“已保存”',/数量|限量/],
    ['订单数量不得增加 1',/否定/],
    ['提示禁止显示“成功”',/否定/],
    ['提示无需显示“成功”',/否定/],
    ['提示请勿显示“成功”',/否定/],
    ['库存充足时余额减少 1',/条件/],
    ['在余额充足的情况下库存减少 1',/条件/],
    ['除非已付款否则库存减少 1',/条件/],
    ['库存和余额减少 1',/分别/],
    ['工作日内订单数增加1',/时限/],
    ['如库存充足订单数增加1',/条件/],
    ['库存充足方能显示“下单”',/条件/],
    ['已登录用户余额减少10',/条件/],
    ['未登录用户余额增加1',/条件/],
    ['订单数一共增加 1',/数量/],
    ['提示总共显示“成功”',/数量/],
    ['订单数约增加1',/约数/],
    ['订单数最好增加1',/限定词/],
    ['订单数可以增加1',/限定词/]
  ];
  for(const [clause,reason] of examples){
    const text='点击“保存”后，#ok 应勾选，'+clause+'。';
    const q=propose(text);
    assert.equal(q.issues.length,1,text);
    assert.equal(q.issues[0].part,clause);
    assert.match(q.issues[0].reason,reason,text);
    assert.equal(assembleIntent(sourcePlan,q,[...q.actions,...q.checks].map(()=>({by:'id',name:'chosen'})),true),undefined);
  }
  for(const text of ['点击提交两次后，#ok 应勾选','点击保存 3 秒内，#ok 应勾选','点击保存两遍，#ok 应勾选',
    '点击提交三回，订单数增加1','点击提交 ３ 回，订单数增加1',
    '点击“提交”后提示应在 3 秒内显示“已保存”','点击“提交”后，提示应在 ３ 秒内显示“已保存”',
    '点击“提交”后，提示应在3秒内显示“已保存”','点击“提交”后，提示应一直显示“已保存”'])assert.ok(propose(text).issues.length,text);
  const text='点击“保存”后，提示应在 3 秒内显示“已保存”。';
  assert.throws(()=>validateBrowserPlan({...sourcePlan,intent:{version:1,kind:'manual',text,reviewed:true},
    actions:[{type:'click',by:'button',name:'保存'}],assertion:{type:'text',by:'id',name:'notice',expected:'已保存'}}),/INVALID_BROWSER_INTENT/);
});

test('quoted names and values stay literal even when they contain timing, negations or limits',()=>{
  const q=valid('在“限量”填写“禁止，3秒内；最多2次”，点击“3秒内保存”后，“倒计时”显示“至少 3 秒”，“无需通知”应未勾选，库存应减少 2 件');
  assert.equal(q.actions[0].value,'禁止，3秒内；最多2次');
  assert.equal(q.actions[1].subject,'3秒内保存');
  assert.deepEqual(q.checks.map(x=>[x.subject,x.expected]),[['倒计时','至少 3 秒'],['无需通知','false'],['库存','2']]);
  assert.equal(valid('点击 #save3s 后，#wait3s 显示“3秒内”').checks[0].fixed.name,'wait3s');
  assert.equal(valid('点击预约后，“未登录用户余额”应显示“先登录”').checks[0].subject,'未登录用户余额');
  assert.equal(valid('状态显示已登录').checks[0].expected,'已登录');
  assert.deepEqual(valid('倒计时显示“03:00”，计时器显示“180”，支付时间显示“10:00”').checks.map(c=>c.subject),['倒计时','计时器','支付时间']);
  assert.equal(valid('点击“确认”后，当前库存应比操作前减少一件，且订单状态应显示“已入库”').checks.length,2);
});
