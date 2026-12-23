import test from 'node:test';
import assert from 'node:assert/strict';
import {languageSources} from '@website-verification/contracts/joint';
import {validateContract} from '@website-verification/contracts/validate';
import {validateTemplate} from '../../apps/core/dist/contract.js';
import {parseCatalog} from '../../apps/host/dist/joint/language/catalog.js';
import {understand} from '../../apps/host/dist/joint/language/parse.js';
import {compileLanguage,languageId} from '../../apps/host/dist/joint/language/compile.js';
import {localReturn} from '../../apps/host/dist/joint/language/forms.js';
import {short,prose,makeCatalog,resource} from '../helpers/language.mjs';

const read=(text=prose,c=makeCatalog())=>understand(text,parseCatalog(c));
const reject=(text,why=/JOINT_LANGUAGE/)=>assert.throws(()=>read(text),why,text);
test('one original passage compiles to source-linked obligations with separately held tabs and runtime IDs',()=>{
  const p=read(),v=compileLanguage(p);
  assert.equal(p.text,prose);
  assert.equal(p.lines.length,14);
  const {spec,capabilities,rule}=v;
  assert.deepEqual(validateContract('TemplateSpec',spec).issues,[]);
  assert.deepEqual(validateContract('RuleContract',rule).issues,[]);
  assert.deepEqual(validateTemplate(spec,capabilities).issues,[]);
  assert.deepEqual(p.sync,{mode:'within',ms:2000});
  const action=p.actions.find(a=>a.kind==='create');
  assert.equal(action.page,'/library/articles/add');
  assert.deepEqual(action.data,{title:'初稿',body:'首行，保留  空格。第二句',is_shared:false});
  assert.equal(p.actions.filter(a=>a.preference==='sharing').length,2);
  assert.deepEqual(p.display,['title','body']);
  const change=p.actions.find(a=>a.watch);
  assert.equal(change.role,'user1');
  assert.equal(change.watch.role,'user2');
  assert.equal(change.watch.field,'title');
  assert.equal(change.watch.view.page,'/library/articles/shared');
  assert.equal(p.actions.find(a=>a.id===change.watch.from).line,7);
  assert.equal(change.target.from,action.id);
  assert.equal(change.target.values.body,action.data.body);
  assert.equal(change.endpoint.path,'/v1/articles/{id}/');
  assert.equal(change.endpoint.method,'PATCH');
  assert.equal(p.actions.filter(a=>a.kind==='restart').length,1);
  assert.deepEqual(new Set(p.actions.flatMap(a=>[a.line,a.watch?.line]).filter(Boolean)),new Set(Array.from({length:13},(_,i)=>i+1)));
  assert.equal(spec.steps.find(s=>s.operationId==='denied').expectedAcceptance,'rejected');
  assert.equal(v.planHash,compileLanguage(read()).planHash);
  for(const [a,b] of [['2 秒内自动','3秒内自动'],['在 2 秒内自动','刷新后'],['在 2 秒内自动','立即'],['共0条','共2条'],
    ['校样','清样'],['校对员','复核人'],['，内容为','，内容是']]){
    assert.notEqual(compileLanguage(read(prose.replaceAll(a,b))).planHash,v.planHash);
  }
});
test('the same text resolves another owner, table, collection and form convention without a plan, mappings or selectors',()=>{
  const target=resource('WorkReport','reports');
  target.owner='submitted_by_id';
  const catalog=makeCatalog(target);
  const p=read(short,catalog);
  assert.equal(p.resource.table,'library_reports');
  assert.equal(p.resource.owner,'submitted_by_id');
  assert.equal(p.actions[2].page,'/library/reports/add');
  assert.equal(p.actions[3].view.api,'/v1/reports/');
  assert.equal(p.actions[4].visible,false);
  assert.deepEqual(p.actions[3].target,p.actions[4].target);
  assert.equal(p.bindings.find(x=>x.term==='名称').field,'name');
  const reversed=read(short.replace('负责人和经理','经理和负责人'),catalog);
  assert.equal(reversed.actions[2].role,'user2');
  assert.notEqual(compileLanguage(reversed).planHash,compileLanguage(p).planHash);
  catalog.resources.push(resource());
  assert.throws(()=>read(short,catalog),/多个候选（WorkReport、Article）.*模型名/);
  assert.equal(read(short.replaceAll('记录','WorkReport'),catalog).resource.table,target.table);
});
test('unsupported clauses, multiple candidates, omissions and conflicting observations block the entire passage',()=>{
  for(const [a,b] of [['共0条','共0条，除非已发布'],['共0条','最多共0条'],['共0条','共0条，重复3次'],['共0条','共0到1条'],
    ['2 秒内自动','499毫秒内自动'],['2 秒内自动','16秒内自动'],['2 秒内自动','稍后'],['两人','三人'],['投稿人和校对员','投稿人和投稿人'],
    ['2 秒内自动','2秒内自动并刷新'],['新标题','新内容'],['校对员能在','校对员不能在'],['将标题改成“校样”','将标题改成“送审稿”'],
    ['将标题改成“校样”','将标题改成“校样”，将内容改成“已定”'],['共 1 条','共0条'],
    ['校对员不能通过','新人不能通过'],['共享页要在','个人页要在'],['编号、标题和内容','编号和未读'],['个人页仍','旧页面仍'],
    ['将标题','将未知字段'],['校对员不能通过','投稿人不能通过'],['初稿”','初稿']]){
    let text=prose.replace(a,b);
    if(b.endsWith('将内容改成“已定”'))text=text.replace('编号、标题和内容','编号和内容');
    reject(text);
  }
  reject(prose.replace('校对员不能通过','重启服务后，所有人重新登录。校对员不能通过').replace('服务重启后，所有人重新登录。',''));
  reject(prose.replace('校对员不能通过','投稿人在编辑页将标题改成“中间稿”。校对员不能通过'));
  reject(prose.replace('投稿人用接口','校对员用接口'));
  reject(short.split('。').slice(0,-2).join('。'));
  reject(short+'另发通知。');
  reject(short.replace('审批中','密码'),/JOINT_SENSITIVE/);
  const item='负责人通过接口新增一条对照，名称为“次要”。';
  const two=short.replace('经理在个人页',item+'负责人在编辑页将名称改为“更正”。经理在个人页');
  reject(two,/待修改的记录存在多个候选/);
  const clear=read(two.replace('编辑页将','编辑页修改该记录，将'));
  assert.equal(clear.actions.find(a=>a.kind==='modify').target.from,clear.actions[2].id);
  const missing=makeCatalog();
  missing.pages=missing.pages.filter(p=>!p.endsWith('/shared'));
  assert.throws(()=>read(prose,missing),/列表页面/);
  const options=makeCatalog();
  options.pages.push('/settings/general');
  assert.throws(()=>read(prose,options),/个人设置页面存在多个候选/);
});
test('only explicitly writable typed fields, synthetic destinations, and a bounded set of safe settings are accepted',()=>{
  const v=short.replace('名称为','网址为“https://journal.example.invalid/entry”，名称为');
  assert.equal(read(v).actions[2].data.url,'https://journal.example.invalid/entry');
  for(const url of ['http://localhost','https://example.com/entry','file:///test','https://journal.example.invalid','//unknown','https://a.invalid/name?x=1']){
    reject(v.replace('https://journal.example.invalid/entry',url));
  }
  reject(short.replace('审批中','https://journal.example.invalid/entry'));
  reject(short.replace('审批中','password'),/JOINT_SENSITIVE/);
  reject(short.replace('名称为“审批中”','名称为是'));
  reject(prose.replace('两人都在个人设置里开启共享功能','投稿人在“Preferences”设置页开启“Enable public sharing”'));
  const c=makeCatalog();
  c.resources[0].fields.name.writable=false;
  assert.throws(()=>read(short,c),/不允许写入/);
  const missing=makeCatalog();
  missing.resources[0].endpoints=missing.resources[0].endpoints.filter(e=>e.operation!=='retrieve');
  assert.throws(()=>read(short,missing),/接口/);
  const many=short.replace('经理在个人页','负责人在个人页能看到该记录。'.repeat(32)+'经理在个人页');
  assert.throws(()=>compileLanguage(read(many)),/64 条条件/);
});
test('untrusted catalogs cannot smuggle columns, code, other collections or URLs into a generated plan',()=>{
  for(const change of [
    c=>c.command='script',c=>c.pages.push('/admin'),c=>c.login='https://other.invalid',
    c=>c.resources[0].owner='password',c=>c.resources[0].fields.title.column='writer_id',
    c=>c.resources[0].fields.title.column='name,other',c=>c.resources[0].fields.title.column='constructor',
    c=>c.resources[0].endpoints[0].path='/accounts/',c=>c.resources[0].endpoints[0].method='DELETE',
    c=>c.resources[0].endpoints[1].path='/v1/articles/../else',c=>c.resources[0].table=c.userTable,
    c=>c.resources[0].fields=JSON.parse('{"__proto__":{"column":"name","kind":"text","writable":true}}')
  ]){
    const c=makeCatalog();change(c);
    assert.throws(()=>parseCatalog(c),/JOINT_CATALOG/);
  }
  for(const [search,accepted] of [['',true],['?next=%2Flibrary%2Farticles',true],['?return_url=/other',false],
    ['?next=//test.invalid',false],['?next=/library/articles&next=/other',false],['?next=/library/articles#x',false]]){
    assert.equal(localReturn(new URL('http://127.0.0.1/view'+search),['/library/articles']),accepted);
  }
});
test('binding to a record requires a completed, unique creation by the correct role and the same logged-in identity',()=>{
  const plan=read(short),{actors,spec}=compileLanguage(plan);
  const receipts=plan.actions.slice(0,3).map(a=>{
    const username=actors[a.role];
    return {step:a.id,role:a.role,complete:true,acceptance:'accepted',identity:{web:username,api:username,database:username,userId:a.role==='user1'?21:53},result:{}};
  });
  receipts[2].result={fresh:true,added:1,accepted:true,id:84,detail:{id:84},stored:{id:84},owner:actors.user1};
  const run={plan,actors,receipts},action={stepId:'a4',actorRef:'user1',operationId:'observe',bindings:{origin:'a3'}};
  assert.equal(spec.steps[3].stepId,action.stepId);
  assert.deepEqual(languageId(action,run),{from:'a3',id:84});
  for(const change of [r=>r[2].result.fresh=false,r=>r[2].result.stored.id=85,r=>r[2].result.detail.id=85,r=>r[2].identity.userId=22,
    r=>r[2].result.owner=actors.user2,r=>r[2].result.added=2,r=>r[2].error='failed',r=>r[0].complete=false,r=>r[2].result.id=0]){
    const clone=structuredClone(run);change(clone.receipts);
    assert.throws(()=>languageId(action,clone),/JOINT_BINDING/);
  }
  assert.throws(()=>languageId({...action,bindings:{origin:'a2'}},run),/JOINT_BINDING/);
});

test('explicit database totals, per-user counts, detail status and spaced timing remain separate obligations',()=>{
  const counts='数据库中一共应有 1 条记录，其中投稿人有 1 条，校对员有 0 条。';
  const text=prose.replace('页面、接口',counts+'页面、接口').replace('读取这篇稿件。','读取这篇稿件，应返回 403。');
  const plan=read(text);
  assert.deepEqual(plan.actions.find(a=>a.kind==='tally').owners,{jslab1:1,jslab2:0});
  assert.equal(plan.actions.find(a=>a.kind==='denied').expectedStatus,403);
  const v=compileLanguage(plan);
  assert.equal(v.spec.assertions.some(x=>JSON.stringify(x).includes('"owners"')),true);
  assert.equal(v.spec.assertions.some(x=>JSON.stringify(x).includes('"value":403')),true);
  assert.notEqual(v.planHash,compileLanguage(read(text.replace('403','404'))).planHash);
  assert.deepEqual(read(text.replace('2 秒内自动','刷新后')).sync,{mode:'refresh'});
  reject(text.replace('校对员有 0','校对员有 2'));
  reject(text.replace('，校对员有 0 条',''));
  reject(text.replace('校对员有 0','投稿人有 0'));
  reject(text.replace('403','500'));
  const only=read(text.replace(counts,'数据库里只有 1 条。')).actions.find(a=>a.kind==='tally');
  assert.equal(only.owners,undefined);
  assert.equal(only.expectCount,1);
});

test('ordinary negative phrasings retain polarity and Chinese numerals never change quoted values',()=>{
  const negative=['经理在个人页看不到该记录','经理在个人页应该看不到该记录','经理不应在个人页看到该记录',
    '经理不应该在个人页看到该记录','经理不应该看到个人页上的这条记录','经理应该在个人页面看不到该记录',
    '经理应该看不到个人页上的这条记录','经理不能在列表页面看到该记录','经理在个人页不应看到该记录'];
  for(const text of negative){
    const view=read(short.replace('经理在个人页不应看到该记录',text)).actions.at(-1);
    assert.equal(view.role,'user2');
    assert.equal(view.view.api,'/v1/articles/');
    assert.equal(view.visible,false,text);
  }
  const p=read(prose.replace('2 秒','三秒').replace('共0条','共零条').replace('“初稿”','「共三条」')
    .replace('页面、接口和数据库','网页、API 和数据库'));
  assert.equal(p.actions.find(a=>a.kind==='create').data.title,'共三条');
  assert.equal(p.actions.find(a=>a.line===5).expectCount,0);
  assert.equal(p.sync.ms,3000);
  reject(prose.replace('2 秒内自动','二十三秒内自动'));
  reject(prose.replace('2 秒内自动','3 到 5 秒内自动'));
  reject(prose.replace('2 秒内自动','两三秒内自动'));
});
test('conflicting visibility and totals on the same unchanged view are rejected, even with different aliases',()=>{
  const insert=x=>short.replace('页面、接口',x+'页面、接口');
  reject(insert('经理在列表页应看到这条记录。'),/相互矛盾/);
  reject(insert('负责人在列表页应看到这条记录，共两条。'),/两个不同的总数/);
  reject(insert('负责人在列表页不应看到这条记录。'),/相互矛盾/);
  assert(read(insert('负责人在编辑页开启共享。经理应该在列表页看到这条记录。')));
  const extra='负责人通过接口新增一条样例，名称为“同名”。负责人在个人页应看到这条记录，共一条。负责人在列表页应看到该样例。';
  reject(insert(extra),/小于要求可见的记录数/);
  const c=makeCatalog(),another=resource('Memo','memos');
  delete another.fields.name;
  c.resources.push(another);
  assert.throws(()=>read(short.replaceAll('记录','Memo'),c),/没有可用映射/);
  reject(prose.replace('投稿人在新增','两人都在个人设置里启用共享。投稿人在新增'),/重复启用/);
});

test('review traces distinguish API-only creation, actual form visits and detail readbacks',()=>{
  const p=read(prose),q=read(prose.replace('在新增页面','通过接口'));
  assert.deepEqual(languageSources(p,p.actions.find(a=>a.kind==='create')),
    ['GET /library/articles/add','表单提交','GET /v1/articles/','GET /v1/articles/{id}/','GET /library/articles','library_articles']);
  assert.deepEqual(languageSources(q,q.actions.find(a=>a.kind==='create')),
    ['POST /v1/articles/','GET /v1/articles/','GET /v1/articles/{id}/','library_articles']);
  assert.deepEqual(languageSources(p,p.actions.find(a=>a.kind==='modify'&&!a.endpoint)),
    ['GET /library/articles/update/{id}','表单提交','GET /v1/articles/{id}/','library_articles']);
  reject(prose.replace('校对员的个人页','校对员在共享页不能看到这篇稿件。校对员的个人页'),/JOINT_LANGUAGE\|8\|.*相互矛盾/);
});

test('an empty list is an aggregate, not the absence of a particular record',()=>{
  const text=prose.replace('校对员在共享页看不到该稿件，共0条','校对员的共享列表应为空')
    .replace('校对员的个人页仍不应看到这篇稿件','校对员的个人列表里不应该有这篇稿件');
  const p=read(text),list=p.actions.find(a=>a.kind==='list');
  assert.equal(list.line,5);
  assert.equal(list.expectCount,0);
  assert.equal(list.target,undefined);
  assert.equal(p.actions.find(a=>a.line===8).visible,false);
  assert.deepEqual(languageSources(p,list),['GET /library/articles/shared','GET /v1/articles/shared/','library_articles']);
  const {spec}=compileLanguage(p);
  const step=spec.steps.find(v=>v.stepId===list.id);
  assert.deepEqual(step.bindings,{});
  const found=spec.assertions.find(v=>v.id.startsWith(list.id+'_'));
  assert.deepEqual(found.expr.args.map(a=>a.args[1].value),[0,0,undefined,true]);
  assert.equal(read(text.replace('列表应为空','列表中应当没有任何记录')).actions.find(a=>a.line===5).kind,'list');
  reject(text.replace('校对员的个人列表','校对员的共享列表应为空。校对员的个人列表'),/不同的总数/);
  reject(text.replace('应为空','应只看不到一条'));
});
test('free wording preserves role, status, comparison fields, data literals and explicit restart membership',()=>{
  const text=prose.replace('都在个人设置里开启共享功能','都开启个人设置里的共享功能')
    .replace('在新增页面添加','在新增页录入').replace('初稿','共享列表应为空')
    .replace('校对员不能通过详情接口读取这篇稿件','校对员通过详情接口查看该稿件时，应返回 404')
    .replace('服务重启后，所有人重新登录','把网站重启一次，再让上述两位用户重新登入')
    .replace('页面、接口和数据库中的编号、标题和内容要保持一致','网页、API 与数据库里的 ID、题目和内容应当完全一致');
  const p=read(text);
  assert.deepEqual(p.display,['title','body']);
  assert.equal(p.actions.find(a=>a.kind==='create').data.title,'共享列表应为空');
  assert.equal(p.actions.find(a=>a.kind==='denied').expectedStatus,404);
  assert.equal(p.actions.filter(a=>a.kind==='restart').length,1);
  reject(text.replace('两位','三位'),/重登人数/);
  reject(text.replace('404','200'));
  reject(text.replace('把网站重启一次','把网站重启两次'));
});
test('an omitted live page needs a single preceding positive view for this record and actor',()=>{
  const phrase='校对员已经打开的共享页要在 2 秒内自动显示新标题';
  const live='别让校对员手动刷新，三秒内让她看到改完的标题';
  const keep='保持校对员的共享列表开着，三秒之内新标题要自动出现';
  for(const value of [live,keep]){
    const p=read(prose.replace(phrase,value));
    const watch=p.actions.find(a=>a.watch).watch;
    assert.equal(watch.role,'user2');
    assert.equal(watch.view.page,'/library/articles/shared');
    assert.equal(watch.from,p.actions.find(a=>a.line===7).id);
    assert.deepEqual(p.sync,{mode:'within',ms:3000});
  }
  reject(prose.replace(phrase,live).replace('仍不应','应该'),/多个候选/);
  reject(prose.replace(phrase,live).replace('能在共享','不能在共享'),/没有可用映射/);
  reject(prose.replace(phrase,keep.replace('新标题','新名字')));
  reject(prose.replace(phrase,keep.replace('三秒','16秒')));
  const r=resource();
  delete r.fields.name;
  assert.equal(read(prose.replace(phrase,keep.replace('新标题','新名字')),makeCatalog(r)).actions.find(a=>a.watch).watch.field,'title');
});
test('sole and grouped ownership must account for every declared role without duplicates',()=>{
  const tally=x=>short.replace('页面、接口',x+'。页面、接口');
  const owners=x=>read(tally(x)).actions.find(a=>a.kind==='tally').owners;
  assert.deepEqual(owners('最后库里总共一条，归负责人所有'),{jslab1:1,jslab2:0});
  assert.deepEqual(owners('数据库共两条，各有一条的是经理和负责人'),{jslab1:1,jslab2:1});
  assert.deepEqual(owners('库里有一条，经理名下为空，负责人一条'),{jslab1:1,jslab2:0});
  assert.deepEqual(owners('库里有两条，经理和负责人各有一条'),{jslab1:1,jslab2:1});
  reject(tally('数据库共两条，各有一条的是经理和负责人，经理名下为空'),/两次/);
  reject(tally('数据库共一条，归负责人和经理所有'));
  reject(tally('库里有三条，经理和负责人各有一条'),/合计/);
  reject(tally('数据库中总共两条，归主管所有'));
});
