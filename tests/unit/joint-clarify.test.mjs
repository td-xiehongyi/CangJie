import test from 'node:test';
import assert from 'node:assert/strict';
import {businessClauses} from '@website-verification/contracts/business-ir';
import {languageSource,parseBusinessText} from '../../apps/host/dist/joint/language/chinese.js';
import {clarification,emptyChoice,proposal} from '../../apps/ui/src/jointClarification.ts';
import {short} from '../helpers/language.mjs';

const prepare=sentence=>clarification(short.replace('经理在个人页不应看到该记录',sentence),4);
const build=(ctx,extra)=>proposal(ctx,{...emptyChoice,...extra});
test('precise one-clause replacement respects quotes, non-BMP text, CRLF, and duplicate lines',()=>{
  const original='  甲和乙分别登录；\r\n 甲创建一条订单，名称为「第。二；𠃊」 ;一样。  一样  。\r\n三边对齐  ';
  const parts=businessClauses(original);
  assert.equal(parts.length,5);
  assert.equal(parts[1].text,'甲创建一条订单，名称为“第。二；𠃊”');
  assert.deepEqual(parts.map(p=>original.slice(p.start,p.end)),parts.map(p=>p.raw));
  assert.equal(clarification(original,4).replace('新句'),original.replace('  一样  ','  新句  '));
  assert.equal(clarification(original,0),undefined);
  for(const invalid of ['“不闭合','"不成对”','「跨\n行」','右引号”']){
    assert.throws(()=>businessClauses(invalid),/JOINT_LANGUAGE\|1/);
    assert.equal(clarification(invalid,1),undefined);
  }
});

test('no guessed owner, polarity, page, count, time or status and no loss of unsupported conditions',()=>{
  const ctx=prepare('自己的清单里现在就应该有且只有这一个新条目');
  const answer={kind:'observe',who:['负责人'],record:'记录',view:'个人页',visible:'应',count:'1'};
  for(const [key,value] of Object.entries({kind:'',who:[],record:'',view:'',visible:'',count:''}))
    assert.equal(build(ctx,{...answer,[key]:value}),'');
  assert.equal(build(ctx,{...answer,who:['别人']}),'');
  assert.equal(build(ctx,{...answer,count:'2'}),'');
  assert.equal(build(prepare('经理的清单共有两条记录'),{...answer,kind:'list',count:'3'}),'');
  for(const text of ['经理在3到5秒内自动看到标题','经理在3.5秒内自动看到标题','有1条或者2条','总计3条，每人1条','详情应该报403或404'])
    assert.deepEqual(prepare(text).kinds,[]);
  const hidden=prepare('它是私密的，别人现在从哪儿都看不到');
  const both=build(hidden,{...answer,who:['经理'],visible:'不应',view:'个人页和共享页',count:''});
  assert.deepEqual(parseBusinessText(languageSource(hidden.replace(both))).steps[3].views,['个人页','共享页']);
  const parsed=parseBusinessText(languageSource(ctx.replace(build(ctx,answer))));
  assert.deepEqual(parsed.steps[3],{...parsed.steps[2],line:4});
  const denied=prepare('经理点这条的个人详情应该报404');
  assert.equal(build(denied,{...answer,who:['经理'],kind:'denied',status:'403'}),'');
  const s=build(denied,{...answer,who:['经理'],kind:'denied',status:'404'});
  assert.equal(parseBusinessText(languageSource(denied.replace(s))).steps[3].status,404);
  const timed=clarification(short.replace('经理在个人页不应看到该记录','负责人通过接口把名称改为“新值”。经理要在三秒内自动看见新名称'),5);
  const visible={kind:'watch',who:['经理'],view:'个人页',fields:'名称',timing:'限时自动'};
  for(const ms of ['','100','15001','1e3'])assert.equal(build(timed,{...visible,ms}),'');
  for(const timing of ['立即','刷新后','限时自动'])assert.equal(build(timed,{...visible,timing,ms:'5000'}),'');
  const watch=build(timed,{...visible,ms:'3000'});
  assert.deepEqual(parseBusinessText(languageSource(timed.replace(watch))).steps[4].policy,{mode:'within',ms:3000});
  for(const s of ['如果未通过应看到记录','至少一条记录','重复检查3次列表','经理在页面看到“敏感值”','每隔1秒看记录','删除后有2条记录'])
    assert.deepEqual(prepare(s).kinds,[]);
});
test('login, sharing, counts and comparisons re-enter the exact same parser',()=>{
  const source=['让提交人和经理登录','大家都允许别人看自己分享出来的内容','从默认视图移走它，剩下的数量为零','三边对齐编号、题目'];
  const answers=[{kind:'login',fields:'提交人、经理'},{kind:'sharing',who:['提交人','经理']},
    {kind:'list',who:['经理'],view:'个人页',count:'0'},{kind:'compare',fields:'编号、标题'}];
  let text=source.join('。');
  for(const [index,choice] of answers.entries()){
    const ctx=clarification(text,index+1);
    const s=build(ctx,choice);
    assert.ok(s,text);
    text=ctx.replace(s);
  }
  const ir=parseBusinessText(languageSource(text.replace('经理在个人页','提交人创建一条记录，标题为“合成”。经理在个人页')));
  assert.deepEqual(ir.steps.map(s=>s.kind),['login','sharing','create','list','compare']);
  assert.equal(ir.steps[3].count,0);
});
