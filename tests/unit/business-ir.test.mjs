import test from 'node:test';
import assert from 'node:assert/strict';
import {readBusinessIR} from '@website-verification/contracts/business-ir';
import {languageSource,parseBusinessText} from '../../apps/host/dist/joint/language/chinese.js';
import {bindBusinessIR} from '../../apps/host/dist/joint/language/bind.js';
import {compileLanguage} from '../../apps/host/dist/joint/language/compile.js';
import {short,prose,makeCatalog,resource,isolation} from '../helpers/language.mjs';

import {proposalInput,verifyProposal} from '../../apps/host/dist/joint/language/proposal.js';
import {complete,informal,nowLocal} from '../helpers/business-model.mjs';

const source=languageSource(prose);
test('sparse model output fills only disclosed holes and still rejects a changed obligation',()=>{
  const s=languageSource(informal);
  const {instructions,payload}=proposalInput(s);
  assert.match(instructions,/additions/);
  const all=complete(payload.clauses);
  const additions=all.steps.filter(step=>!payload.clauses[step.line-1].locked);
  const patch={version:1,additions};
  assert.deepEqual(verifyProposal(s,patch),verifyProposal(s,all));
  assert.deepEqual(verifyProposal(s,patch).ir.steps[2],payload.clauses[2].locked);
  for(const broken of [{...patch,steps:all.steps},{...patch,version:2},{...patch,additions:null},
    ...[[],[additions[0]],additions.toReversed(),[additions[0],additions[0]],
      [all.steps[2],additions[1]],[...additions,all.steps[2]],
      [additions[0],{...additions[1],visible:true}],[{...additions[0],fields:[{term:'名称',value:'错误'}]},additions[1]]]
      .map(additions=>({version:1,additions}))])
    assert.throws(()=>verifyProposal(s,broken),/JOINT_LANGUAGE/);
});
const parse=()=>parseBusinessText(source);
test('an earlier addition can disambiguate a page but cannot change its visibility or identity',()=>{
  const s=languageSource(short.replace('负责人在新增页创建一条记录，名称为','请由负责人新建一条记录，名称填入'));
  const ref=parseBusinessText(languageSource(short.replace('在新增页','')));
  const additions=ref.steps.slice(1,-1).map(x=>x.kind==='observe'?{...x,views:['个人']}:x);
  const patch={version:1,additions};
  const result=verifyProposal(s,patch);
  assert.deepEqual(result.assistedLines,[2]);
  assert.deepEqual(result.ir,ref);
  assert.deepEqual(verifyProposal(s,result.ir,result.assistedLines),result);
  for(const alter of [{visible:false},{views:['共享']},{count:2}]){
    const x=structuredClone(patch);Object.assign(x.additions[1],alter);
    assert.throws(()=>verifyProposal(s,x),/JOINT_LANGUAGE/);
  }
});
const bind=(ir,catalog=makeCatalog())=>bindBusinessIR(ir,source,catalog);
const reject=(mutate,why=/JOINT_LANGUAGE/)=>{
  const ir=parse();
  mutate(ir.steps,ir);
  assert.throws(()=>bind(ir),why);
};

test('creator-qualified references and isolation use origin IDs even across edits, identical names and restart',()=>{
  const s=languageSource(isolation),ir=parseBusinessText(s),plan=bindBusinessIR(ir,s,makeCatalog());
  assert.deepEqual(ir.steps[3],{kind:'isolation',line:4,view:'个人页',mode:'exact'});
  const at=line=>plan.actions.filter(a=>a.line===line);
  const matrix=line=>at(line).map(a=>[a.role,a.target.from,a.visible,a.expectCount]);
  assert.deepEqual(matrix(4),[
    ['user1','a4',true,1],['user1','a5',false,1],['user2','a4',false,1],['user2','a5',true,1],
    ['user3','a4',false,0],['user3','a5',false,0]
  ]);
  assert.deepEqual(matrix(8),matrix(4));
  assert.deepEqual(at(4).map(a=>a.target.values.name),Array(6).fill('同名'));
  assert.deepEqual(at(8).map(a=>a.target.values.name),Array(3).fill(['已核准','同名']).flat());
  assert.equal(at(5)[0].expectedStatus,404);
  assert.equal(at(5)[0].target.from,'a4');
  assert.equal(at(6)[0].endpoint.method,'PATCH');
  assert.equal(at(2)[0].page,'/library/articles/add');
  const compiled=compileLanguage(plan);
  for(const a of at(8)){
    const step=compiled.spec.steps.find(s=>s.stepId===a.id);
    assert.deepEqual(step.bindings.origin,{op:'const',value:a.target.from});
  }
  const different=structuredClone(ir);
  different.steps[3].mode='hideOthers';
  assert.throws(()=>verifyProposal(s,different),/模型改动/);
  for(const change of [{mode:'ignore'},{actors:['提交人']},{view:'共享页'},{count:0}]){
    const raw=structuredClone(ir);Object.assign(raw.steps[3],change);
    assert.throws(()=>readBusinessIR(raw,s.lines.length),/JOINT_LANGUAGE\|4/);
  }
});

test('a privacy requirement adds no counts or positive checks, and a separate list total targets no record',()=>{
  const text=isolation.replace('每个人的个人列表里应有且仅有自己创建的全部记录',
    '每个人在个人列表里都看不到其他人创建的记录。提交人的个人列表应该有一条记录');
  const s=languageSource(text),ir=parseBusinessText(s),p=bindBusinessIR(ir,s,makeCatalog());
  const checks=p.actions.filter(a=>a.line===4);
  assert.equal(checks.length,4);
  assert(checks.every(a=>a.role!==a.target.author&&!a.visible&&a.expectCount===undefined));
  assert.deepEqual(ir.steps[4],{kind:'list',actors:['提交人'],view:'个人页',count:1,line:5});
  assert.equal(p.actions.find(a=>a.line===5).target,undefined);
  for(const phrase of ['每位用户在个人列表里只能看到自己创建的记录','各账号在个人页不应看到别人的记录',
    '每个用户在个人列表中看不见其他人创建的记录']){
    const input=languageSource(text.replace('每个人在个人列表里都看不到其他人创建的记录',phrase));
    assert.deepEqual(parseBusinessText(input),ir,phrase);
  }
});

test('references stay bound to their creator and do not guess the last created ID',()=>{
  for(const alias of ['自己创建的申请','提交人创建的申请','本人创建的记录']){
    const s=languageSource(isolation.replace('提交人把申请','提交人把'+alias));
    assert.equal(parseBusinessText(s).steps[5].record,'申请');
  }
  const text=short.replace('一条记录','一条申请');
  const ir=parseBusinessText(languageSource(text));
  assert.deepEqual(ir.steps.slice(2,4).map(s=>s.record),['申请','申请']);
  assert.throws(()=>parseBusinessText(languageSource(isolation.replace('提交人把申请','提交人把这条记录'))),/多个候选/);
  assert.throws(()=>parseBusinessText(languageSource(isolation.replace('提交人把申请','审核员把提交人创建的申请'))),/只允许创建者/);
});

test('unknown owners, ambiguous references, contradictions and extra obligations block the whole local plan',()=>{
  for(const text of [
    isolation.replace('提交人创建的申请','审核员创建的申请'),
    isolation.replace('提交人创建的申请','陌生人创建的申请'),
    isolation.replace('审核员在新增页','提交人在新增页').replace('提交人创建的申请','提交人创建的记录'),
    isolation.replace('提交人把申请','审核员把申请'),
    isolation.replace('提交人把申请','提交人把审核员创建的复核单'),
    isolation.replace('提交人把申请','提交人和审核员把申请'),
    isolation.replace('已核准”','已核准”，并发送通知'),
    isolation.replace('自己创建的全部记录','自己创建的全部记录，除非状态已关闭'),
    isolation.replace('自己创建的全部记录','自己创建的全部记录，三秒内自动刷新'),
    isolation.replace('审核员通过详情','旁观者在个人页应看到提交人创建的申请。审核员通过详情'),
    isolation.replace('审核员通过详情','旁观者的个人列表应有一条记录。审核员通过详情'),
    isolation.replace('审核员通过详情','提交人和审核员在个人页应看到自己创建的记录。审核员通过详情')
  ]){
    assert.throws(()=>{const s=languageSource(text);bindBusinessIR(parseBusinessText(s),s,makeCatalog());},/JOINT_LANGUAGE/,text);
  }
});

test('formerly assisted edits and lookups now lock locally while frozen provenance and order survive',()=>{
  const s=languageSource(nowLocal),ir=parseBusinessText(s);
  assert(proposalInput(s).payload.clauses.every(c=>c.locked));
  assert.equal(ir.steps[3].via,'auto');
  assert.equal(ir.steps[4].visible,false);
  const archived=structuredClone(ir);
  archived.steps[3]=Object.fromEntries(Object.entries(archived.steps[3]).reverse());
  assert.deepEqual(verifyProposal(s,archived).assistedLines,[]);
  const replay=verifyProposal(s,archived,[4,5]);
  assert.deepEqual(replay.assistedLines,[4,5]);
  assert.equal(JSON.stringify(replay.ir),JSON.stringify(archived));
  archived.steps[4].visible=true;
  assert.throws(()=>verifyProposal(s,archived,[4,5]),/模型改动/);
  const form=makeCatalog();
  form.resources[0].endpoints=form.resources[0].endpoints.filter(e=>e.method!=='PATCH');
  assert.equal(bindBusinessIR(ir,s,form).actions[4].page,'/library/articles/update/{id}');
  const explicit=languageSource(nowLocal.replace('由负责人把','负责人通过接口把'));
  assert.throws(()=>bindBusinessIR(parseBusinessText(explicit),explicit,form),/接口/);
});

test('only later fields on the same record can distinguish otherwise identical resources',()=>{
  const c=makeCatalog(resource('Bundle','bundles'));
  c.resources[0].fields.search={kind:'text',column:'search_text',writable:true};
  c.resources.push(resource('Tag','tags'));
  c.pages.push('/library/tags','/library/tags/add');
  const parse=text=>{const s=languageSource(text);return bindBusinessIR(parseBusinessText(s),s,c);};
  const change='负责人把记录的搜索词改为“周报”。';
  const text=short.replace('经理在个人页',change+'经理在个人页');
  const result=parse(text);
  assert.equal(result.resource.name,'Bundle');
  assert.equal(result.actions.find(a=>a.kind==='modify').target.from,'a3');
  assert.throws(()=>parse(short),/多个候选/);
  assert.throws(()=>parse(text.replace('搜索词','备注')),/同时具备/);
  assert.throws(()=>parse(text.replaceAll('记录','Tag')),/没有可用映射/);
  assert.throws(()=>parse(text.replace(change,'经理创建一条对照，名称为“次要”。经理把对照的搜索词改为“周报”。')),/多个候选/);
  c.resources[1].fields.search={kind:'text',column:'other_search',writable:false};
  assert.throws(()=>parse(text),/多个候选/);
});

test('Chinese clauses yield a serializable scenario before any deployment is selected',()=>{
  const ir=parse();
  assert.equal(ir.version,1);
  assert.deepEqual(ir.steps.map(s=>s.kind),['login','sharing','create','observe','observe','modify','observe','observe','denied','modify','watch','restart','observe','compare']);
  assert.deepEqual(ir.steps.map(s=>s.line),source.lines.map((_,i)=>i+1));
  assert.deepEqual(ir.steps[5],{kind:'modify',line:6,actor:'投稿人',record:'稿件',via:'form',fields:[{term:'标题',value:'送审稿'},{term:'共享',value:true}]});
  assert.deepEqual(ir.steps[10].policy,{mode:'within',ms:2000});
  assert.equal(ir.steps[2].fields[1].value,'首行，保留  空格。第二句');
  assert.doesNotMatch(JSON.stringify(ir),/jslab|library_|userTable|endpoint|selector|sql|verdict|\/v1\//i);
  const copy=JSON.parse(JSON.stringify(ir));
  assert.deepEqual(readBusinessIR(copy,14),ir);
  assert.deepEqual(bind(copy),bind(ir));
  assert.deepEqual(copy,ir,'binding must not mutate the scenario');
});

test('the same symbolic IR binds to different tables, owner columns, routes and channels',()=>{
  const s=languageSource(short.replace('经理在个人页','经理在共享页'));
  const ir=parseBusinessText(s);
  ir.steps[1].via='auto';
  const other=makeCatalog(resource('WorkReport','reports'));
  other.resources[0].owner='submitted_by';
  other.resources[0].fields.name.column='subject';
  other.pages=other.pages.filter(p=>!p.endsWith('/add'));
  const a=bindBusinessIR(ir,s,makeCatalog()),b=bindBusinessIR(ir,s,other);
  assert.equal(a.actions[2].page,'/library/articles/add');
  assert.equal(b.actions[2].endpoint.path,'/v1/reports/');
  assert.equal(b.resource.owner,'submitted_by');
  assert.equal(b.resource.fields.name.column,'subject');
  assert.notEqual(compileLanguage(a).planHash,compileLanguage(b).planHash);
  ir.steps[1].via='form';
  assert.throws(()=>bindBusinessIR(ir,s,other),/新增页/);
  const a2=makeCatalog();
  a2.pages.push('/library/articles/new');
  ir.steps[1].via='auto';
  assert.throws(()=>bindBusinessIR(ir,s,a2),/多个候选/);
});

test('version, source coverage, exact nested shapes and finite data types are checked at the IR boundary',()=>{
  reject((_,ir)=>ir.version=2);
  reject((_,ir)=>ir.plan={});
  reject(s=>s.splice(5,1));
  reject(s=>s[1].line=3);
  reject(s=>s[1].kind='script');
  reject(s=>s[3].visible='true');
  reject(s=>s[2].fields[0].value=5);
  reject(s=>s[2].fields[0].sql='select 1');
  reject(s=>s[2].fields[0].term='__proto__');
  reject(s=>s[0].actors.push('投稿人'));
  reject(s=>s[10].policy.ms=450);
  reject(s=>s[10].policy={mode:'refresh',ms:2000});
  reject(s=>s[8].status=200);
  reject(s=>s[4].count=-1);
  reject(s=>s[12].views=['/other/']);
  reject(s=>s[9].endpoint={method:'PATCH'});
  reject(s=>s[11].verdict='pass');
  reject(s=>s[13].sources=['api','web']);
});

test('a valid JSON shape cannot invent actors, objects, privileged fields, ownership or unsupported evidence',()=>{
  reject(s=>s[4].actors=['owner'],/未声明/);
  reject(s=>s[4].record='未知',/此前/);
  reject(s=>s[9].actor='校对员',/创建者/);
  reject(s=>s[8].actors=['投稿人'],/本人/);
  reject(s=>s[10].term='内容',/接口文本修改/);
  reject(s=>s[2].fields.push({term:'url',value:'https://example.com/live'}),/保留域名/);
  reject(s=>s[5].fields[1].term='not_in_catalog',/没有可用映射/);
  reject(s=>s[10].actor='投稿人',/旧记录/);
  reject(s=>s[1]={kind:'option',line:2,actors:['投稿人'],section:'Preferences',label:'Enable public sharing'});
  const c=makeCatalog(),ir=parse();
  c.resources[0].fields.role={kind:'text',writable:true,column:'role'};
  ir.steps[2].fields.push({term:'role',value:'admin'});
  assert.throws(()=>bind(ir,c),/不允许写入/);
});

test('owner counts use declared symbols until binding, and every member is accounted for',()=>{
  const input=languageSource(short.replace('页面、接口','数据库共1条，归负责人所有。页面、接口'));
  const ir=parseBusinessText(input);
  assert.deepEqual(ir.steps[4].owners,[{actor:'负责人',count:1},{actor:'经理',count:0}]);
  assert.deepEqual(bindBusinessIR(ir,input,makeCatalog()).actions.at(-1).owners,{jslab1:1,jslab2:0});
  ir.steps[4].owners[1].count=1;
  assert.throws(()=>readBusinessIR(ir,input.lines.length),/合计/);
  ir.steps[4].owners[1].actor='负责人';
  assert.throws(()=>readBusinessIR(ir,input.lines.length),/两次/);
});

test('a proposed reading may resolve wording, but cannot omit a second obligation or invent attributes',()=>{
  const original=languageSource(informal);
  const raw=complete(proposalInput(original).payload.clauses);
  assert.deepEqual(verifyProposal(original,raw).assistedLines,[4,5]);
  for(const [from,to] of [
    ['名称换成','名称和备注换成'],['名称换成','名称换成“另一项”，标题换成'],
    ['名称换成','名称删除并换成'],['由负责人','由负责人和经理'],['由负责人','由负责人通过接口'],
    ['换成','换成并提交审核'],['看不见','看得见'],['看不见','看不见，给所有人发消息'],
    ['看不见','看不见，共2条'],['看不见','看不见，3秒后再看一次'],['个人页','个人页和归档页'],
    ['经理打开','经理和第三个人打开'],['看不见','看不见，收到404']
  ]){
    const changed=languageSource(informal.replaceAll(from,to));
    assert.throws(()=>verifyProposal(changed,raw),/JOINT_LANGUAGE/,to);
  }
});

test('explicit independent sign-ins and field-first comparisons stay local without guessing exclusions or actors',()=>{
  const ref=parseBusinessText(languageSource(short));
  const rewritten=short.replace('负责人和经理分别登录','请负责人和经理登录，各自独立')
    .replace('页面、接口和数据库的编号和名称应一致','编号和名称在网页、API 及数据库中必须完全相同');
  assert.ok(rewritten.startsWith('请负责人')&&rewritten.includes('必须完全相同'));
  const local=languageSource(rewritten);
  assert.deepEqual(parseBusinessText(local),ref);
  assert.ok(proposalInput(local).payload.clauses.every(c=>!!c.locked));
  assert.deepEqual(parseBusinessText(languageSource(rewritten.replace('各自独立','使用各自的账号').replace('网页、API 及数据库','界面、接口与原表'))),ref);
  for(const [from,to] of [['请负责人','请勿让负责人'],['经理登录','经理不登录'],['各自独立','共用一个账号'],
    ['必须完全相同','必须不相同'],['必须完全相同','可以相同'],['网页、API 及数据库','网页、API'],['编号和名称','编号和名称除外']])
    assert.throws(()=>parseBusinessText(languageSource(rewritten.replace(from,to))),/JOINT_LANGUAGE/);
});

test('source-anchored free wording supports symbolic creation, reads, list counts, denied detail and comparison',()=>{
  const s=languageSource([
    '请负责人和经理登录，各自独立',
    '请由负责人新建一条申请，名称填入「等候审核」',
    '负责人打开个人列表查找申请，应该能看到，共一条',
    '经理打开个人列表，结果应该为空',
    '经理打开个人页查找申请，结果应当看不见',
    '经理通过详情接口查询申请，状态码应当是404',
    '编号和名称在网页、API 及数据库中必须完全相同'
  ].join('。'));
  const ir={version:1,steps:[
    {line:1,kind:'login',actors:['负责人','经理']},
    {line:2,kind:'create',actor:'负责人',record:'申请',via:'auto',fields:[{term:'名称',value:'等候审核'}]},
    {line:3,kind:'observe',actors:['负责人'],record:'申请',views:['个人'],visible:true,count:1},
    {line:4,kind:'list',actors:['经理'],view:'个人',count:0},
    // The only previously local line uses the historical parser's key order.
    {line:5,kind:'observe',actors:['经理'],views:['个人'],record:'申请',visible:false},
    {line:6,kind:'denied',actors:['经理'],record:'申请',status:404},
    {line:7,kind:'compare',fields:['编号','名称'],sources:['web','api','database']}
  ]};
  const result=verifyProposal(s,ir);
  assert.deepEqual(result.assistedLines,[2,3,4,6]);
  const archived=[1,2,3,4,6,7];
  const historical=verifyProposal(s,ir,archived);
  assert.deepEqual(historical.assistedLines,archived);
  assert.equal(JSON.stringify(historical.ir),JSON.stringify(ir));
  const bound=bindBusinessIR(result.ir,s,makeCatalog());
  assert.equal(bound.actions.at(-1).expectedStatus,404);
  assert.equal(bound.actions[2].page,'/library/articles/add');
  for(const replace of ['403','200','404或403','不能返回404']){
    assert.throws(()=>verifyProposal(languageSource(s.text.replace('404',replace)),ir),/JOINT_LANGUAGE/);
  }
  assert.throws(()=>verifyProposal(languageSource(s.text.replace('编号和名称','编号、名称和标题')),ir),/JOINT_LANGUAGE/);
});
