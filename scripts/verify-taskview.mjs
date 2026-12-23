// Opt-in acceptance against a pinned, self-contained MIT application.
// Only the private working copy is changed. Never change a checked-out upstream.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,copyFile,mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {startWorkbench} from '../apps/host/dist/api.js';
import {assembleIntent,mapProposal} from '../apps/ui/src/browserIntent.ts';
import {validateBrowserPlan} from '../apps/host/dist/browser/plan.js';
import {browserReport,planExpectations} from '@website-verification/contracts/browser';

const revision='aec53995426a903a91ad7d206e55cd6498577b67';
const hash=data=>createHash('sha256').update(data).digest('hex');
const fingerprint=x=>hash(JSON.stringify(x));
const files={
  'index.html':'6df03a16dbc8a4710b6b99cd4ed0869f3756fa4537161b4ec156c382a7fc4de6',
  'LICENSE':'c0e207151fa4a57a6476125241cd340575274af3c55d873f176990194264aa3a',
  'README.md':'65debeda2e533bf5b97ea0c44d65ee704be268e765f066f7883b1108cb80dbec'
};

// Acceptance criteria are fixed before the first browser run. The Chinese input
// and expected operations are separate so a misparsed sentence cannot set its own bar.
const id=name=>({by:'id',name});
const cls=(name,position)=>({by:'class',name,...(position?{position}:{})});
const click=target=>({...target,type:'click'});
const fill=(target,value)=>({...target,type:'fill',value});
const submit=(target,value)=>[fill(target,value),{...target,type:'enter'}];
const check=(target,type,expected)=>({...target,type,expected:String(expected)});
const value=(target,s)=>check(target,'value',s);
const text=(target,s)=>check(target,'text',s);
const contains=(target,s)=>check(target,'includes',s);
const count=(name,n)=>check(cls(name),'count',n);
const tally=s=>contains(id('tally'),s);
const pct=(position,n)=>text(cls('pct',position),n+'%');
const name=(position,s)=>value(cls('name',position),s);
const projectInput='在 #newProject 填写“网站改版”并按回车';
const addProject=submit(id('newProject'),'网站改版');
const openProject=projectInput+'，点击类名“caret”';
const openActions=[...addProject,click(cls('caret'))];
const one=openProject+'，在类名“task-adder”填写“设计”并按回车';
const oneActions=[...openActions,...submit(cls('task-adder'),'设计')];
const pair=one+'，在类名“task-adder”填写“联调”并按回车';
const pairActions=[...oneActions,...submit(cls('task-adder'),'联调')];
const due='在第 1 个类名“due”填写“2000-01-01”并按回车';
const past=submit(cls('due',1),'2000-01-01');
const firstDone=click(cls('tick',1)),secondDone=click(cls('tick',2));
const both=pair+'，点击第 1 个类名“tick”，点击第 2 个类名“tick”';
const bothActions=[...pairActions,firstDone,secondDone];
const scenarios=[
  ['due-project','项目改为逾期后，行与总览一致',projectInput+'，'+due+'，第 1 个类名“due”输入值为“2000-01-01”，类名“left”文字包含“late”，#tally 文字包含“1 LATE”',
    [...addProject,...past],[value(cls('due',1),'2000-01-01'),contains(cls('left'),'late'),tally('1 LATE')]],
  ['due-task','任务逾期计入所属项目',one+'，在第 2 个类名“due”填写“2000-01-01”并按回车，第 2 个类名“left”文字包含“late”，#tally 文字包含“1 LATE”，第 1 个类名“pct”显示“0%”',
    [...oneActions,...submit(cls('due',2),'2000-01-01')],[contains(cls('left',2),'late'),tally('1 LATE'),pct(1,0)]],
  ['reschedule','逾期项目改到未来后移出逾期统计',projectInput+'，'+due+'，点击类名“caret”，在第 1 个类名“due”填写“2099-12-31”并按回车，第 1 个类名“due”输入值为“2099-12-31”，#tally 文字包含“0 LATE”',
    [...addProject,...past,click(cls('caret')),...submit(cls('due',1),'2099-12-31')],[value(cls('due',1),'2099-12-31'),tally('0 LATE')]],
  ['project','新建项目并修改看板名称','在 #title 填写“本周计划”并按回车，'+projectInput+'，#title 输入值为“本周计划”，类名“name”输入值为“网站改版”，#tally 文字包含“1 PROJECT · 0 COMPLETED”，类名“pct”显示“0%”',
    [...submit(id('title'),'本周计划'),...addProject],[value(id('title'),'本周计划'),value(cls('name'),'网站改版'),tally('1 PROJECT · 0 COMPLETED'),text(cls('pct'),'0%')]],
  ['progress','两项任务完成其一，项目完成一半',pair+'，点击第 1 个类名“tick”，类名“task”可见数量为 2，第 1 个类名“pct”显示“50%”，第 2 个类名“pct”显示“100%”，第 3 个类名“pct”显示“0%”，#tally 文字包含“0 COMPLETED”',
    [...pairActions,firstDone],[count('task',2),pct(1,50),pct(2,100),pct(3,0),tally('0 COMPLETED')]],
  ['finish','所有任务完成后进入已完成区',both+'，#tally 文字包含“1 COMPLETED”，#list 文字包含“Nothing in progress”，第 1 个类名“pct”显示“100%”，类名“done”可见数量为 1',
    bothActions,[tally('1 COMPLETED'),contains(id('list'),'Nothing in progress'),pct(1,100),count('done',1)]],
  ['reopen','取消一项完成后恢复进行中',both+'，点击第 2 个类名“tick”，#tally 文字包含“0 COMPLETED”，第 1 个类名“pct”显示“50%”，#doneList 文字包含“Completed projects will go here”，第 3 个类名“name”输入值为“联调”',
    [...bothActions,secondDone],[tally('0 COMPLETED'),pct(1,50),contains(id('doneList'),'Completed projects will go here'),name(3,'联调')]],
  ['undo-task','删除首项后撤销，次序和进度恢复',pair+'，点击第 1 个类名“tick”，点击第 2 个类名“del”，点击第 2 个类名“del”，点击 #toastUndo，类名“task”可见数量为 2，第 2 个类名“name”输入值为“设计”，第 3 个类名“name”输入值为“联调”，第 1 个类名“pct”显示“50%”',
    [...pairActions,firstDone,click(cls('del',2)),click(cls('del',2)),click(id('toastUndo'))],[count('task',2),name(2,'设计'),name(3,'联调'),pct(1,50)]],
  ['undo-project','撤销删除项目后项目及任务一同恢复',one+'，点击第 1 个类名“del”，点击第 1 个类名“del”，点击 #toastUndo，类名“project”可见数量为 1，第 1 个类名“name”输入值为“网站改版”，第 2 个类名“name”输入值为“设计”',
    [...oneActions,click(cls('del',1)),click(cls('del',1)),click(id('toastUndo'))],[count('project',1),name(1,'网站改版'),name(2,'设计')]],
  ['undo-clear','清理已完成项目后撤销',both+'，点击 #clearDone，点击 #clearDone，点击 #toastUndo，#tally 文字包含“1 COMPLETED”，类名“task”可见数量为 2，第 1 个类名“pct”显示“100%”',
    [...bothActions,click(id('clearDone')),click(id('clearDone')),click(id('toastUndo'))],[tally('1 COMPLETED'),count('task',2),pct(1,100)]],
  ['priority','最高优先级仅统计未完成项目',projectInput+'，点击类名“pips”，点击类名“pips”，点击类名“tick”，#tally 文字包含“1 COMPLETED”，#tally 文字包含“0 AT LEVEL 4 STILL OPEN”，类名“pct”显示“100%”',
    [...addProject,click(cls('pips')),click(cls('pips')),click(cls('tick'))],[tally('1 COMPLETED'),tally('0 AT LEVEL 4 STILL OPEN'),text(cls('pct'),'100%')]],
  ['importance','两项任务均为四级时项目归为四级',pair+'，点击第 2 个类名“pips”，点击第 2 个类名“pips”，点击第 3 个类名“pips”，点击第 3 个类名“pips”，#tally 文字包含“1 AT LEVEL 4 STILL OPEN”，类名“task”可见数量为 2',
    [...pairActions,...[2,2,3,3].map(i=>click(cls('pips',i)))],[tally('1 AT LEVEL 4 STILL OPEN'),count('task',2)]],
  ['task-filter','筛选仅显示匹配的任务，汇总保留全项目进度',pair+'，点击第 1 个类名“tick”，在 #filter 填写“联调”，类名“task”可见数量为 1，第 2 个类名“name”输入值为“联调”，第 1 个类名“pct”显示“50%”',
    [...pairActions,firstDone,fill(id('filter'),'联调')],[count('task',1),name(2,'联调'),pct(1,50)]],
  ['note-filter','按备注查找项目',projectInput+'，点击类名“notebtn”，在“Note for project”填写“合同，三秒内；不能遗漏”，在 #newProject 填写“其他项目”并按回车，在 #filter 填写“合同”，类名“project”可见数量为 1，类名“name”输入值为“网站改版”，“Note for project”输入值为“合同，三秒内；不能遗漏”，#tally 文字包含“2 PROJECTS”',
    [...addProject,click(cls('notebtn')),fill({by:'label',name:'Note for project'},'合同，三秒内；不能遗漏'),...submit(id('newProject'),'其他项目'),fill(id('filter'),'合同')],[count('project',1),value(cls('name'),'网站改版'),value({by:'label',name:'Note for project'},'合同，三秒内；不能遗漏'),tally('2 PROJECTS')]],
  ['rename-area','分组改名后可按新名称筛选',projectInput+'，在类名“area”填写“开发”并按回车，点击类名“grename”，在类名“gname-edit”填写“产品”并按回车，在 #filter 填写“产品”，类名“gname”显示“产品”，类名“areapill”显示“产品”，类名“name”输入值为“网站改版”',
    [...addProject,...submit(cls('area'),'开发'),click(cls('grename')),...submit(cls('gname-edit'),'产品'),fill(id('filter'),'产品')],[text(cls('gname'),'产品'),text(cls('areapill'),'产品'),value(cls('name'),'网站改版')]],
  ['invalid-date','无效日期有提示且不计逾期',projectInput+'，在类名“due”填写“2025-02-29”并按回车，类名“left”显示“?”，#tally 文字包含“0 LATE”',
    [...addProject,...submit(cls('due'),'2025-02-29')],[text(cls('left'),'?'),tally('0 LATE')]],
  ['clear','清理已完成项目保留进行中的项目',projectInput+'，点击类名“tick”，在 #newProject 填写“保留”并按回车，点击 #clearDone，点击 #clearDone，#tally 文字包含“1 PROJECT · 0 COMPLETED”，类名“name”输入值为“保留”，#doneList 文字包含“Completed projects will go here”',
    [...addProject,click(cls('tick')),...submit(id('newProject'),'保留'),click(id('clearDone')),click(id('clearDone'))],[tally('1 PROJECT · 0 COMPLETED'),value(cls('name'),'保留'),contains(id('doneList'),'Completed projects will go here')]]
].map(([key,title,input,actions,checks])=>({key,title,input,actions,checks}));

function reviewedPlan(c,q){
  assert.deepEqual(q.issues,[],c.key+' '+JSON.stringify(q.issues));
  const targets=mapProposal(q,[],{}).map(x=>x.target);
  const plan=assembleIntent({title:c.title,entry:'index.html',assets:[],actions:[]},q,targets,true);
  assert(plan,c.key);
  assert.deepEqual(plan.actions,c.actions,c.key+' action changes');
  assert.deepEqual(planExpectations(plan),c.checks,c.key+' condition changes');
  return validateBrowserPlan(JSON.parse(JSON.stringify(plan)));
}

const base=resolve('output/ui-refresh/p0-20261215/taskview');
const original=join(base,'taskview-'+revision);
const root=await mkdtemp(join(base,'audit-'));
const site=join(root,'site');
console.log('Evidence directory',root);
await mkdir(site);
for(const [path,sha] of Object.entries(files)){
  const source=join(original,path);
  assert.equal(hash(await readFile(source)),sha,path);
  await copyFile(source,join(site,path));
}
const write=(p,data)=>writeFile(join(root,p),data,{flag:'wx'});
const json=(p,value)=>write(p,JSON.stringify(value,null,2)+'\n');
const hostSettings={directory:join(root,'history'),registryDirectory:join(root,'registry'),port:0};
const review=[];
const records=[];
let project,host;
async function request(path,body,expected=200){
  const res=await fetch(host.url+'/api'+path,{
    method:body?'POST':'GET',headers:{authorization:'Bearer '+host.token,'content-type':'application/json'},
    body:body?JSON.stringify(body):undefined
  });
  const result=await res.json();
  assert.equal(res.status,expected,path+' '+res.status+' '+JSON.stringify(result).slice(0,240));
  return result;
}
const scope=()=>({expectedRevision:project.revision,snapshotId:project.snapshot.id,scopeHash:project.scope.scopeHash});
const endpoint=suffix=>'/projects/'+project.id+'/browser-'+suffix;
async function openSite(){
  const previous=project;
  project=await request('/source-projects',{directory:site,...(previous?{id:previous.id,expectedRevision:previous.revision}:{})},201);
  if(previous)assert.equal(previous.id,project.id);
  assert.equal(project.snapshot.files.find(f=>f.path==='index.html')?.hash,hash(await readFile(join(site,'index.html'))));
  const entry=await request(endpoint('entry?entry=index.html'));
  assert.deepEqual(entry.dependencies,[]);
  assert.deepEqual(entry.issues,[]);
}
async function prepare(){
  // Reject every changed action or expectation before saving or opening any page.
  for(const c of scenarios){
    const q=await request(endpoint('intent'),{...scope(),input:{kind:'manual',text:c.input}});
    const plan=reviewedPlan(c,q);
    assert.equal(plan.intent.text,c.input);
    review.push({...c,plan,planHash:fingerprint(plan)});
  }
  const rejected=[];
  for(const clause of ['提示应在 3 秒内显示“已保存”','任务数至少增加 1','项目完成时进度增加 1','提示禁止显示“失败”']){
    const q=await request(endpoint('intent'),{...scope(),input:{kind:'manual',text:projectInput+'，'+clause}});
    assert(q.issues.some(i=>i.part===clause));
    rejected.push(q.issues);
  }
  assert.deepEqual(await request(endpoint('runs')),[]);
  assert.deepEqual(await request(endpoint('plans')),[]);
  await json('scope.json',{revision,files,projectId:project.id,review,rejected});
  for(const c of review){
    const saved=await request(endpoint('plans'),{...scope(),plan:c.plan},201);
    assert.equal(saved.planHash,c.planHash);
    assert.deepEqual(saved.plan,c.plan);
  }
  console.log('reviewed',review.length,'rejected',rejected.length);
}
async function evidence(run){
  const {image}=await request(endpoint('runs/'+run.id+'/screenshot'));
  const bytes=Buffer.from(image.split(',')[1],'base64');
  assert.equal(hash(bytes),run.screenshotHash);
  return bytes;
}
async function series(stage,parents){
  const current=[];
  const expectedFile=hash(await readFile(join(site,'index.html')));
  for(const [i,c] of review.entries()){
    const parent=parents?.[i];
    const payload={...scope(),confirmed:true,requestId:randomUUID(),...(parent?{parentRunId:parent.id}:{plan:c.plan})};
    const run=await request(endpoint('runs'),payload,201);
    const label=stage+'-'+c.key;
    await json(label+'.json',run);
    await write(label+'.md',browserReport(run));
    if(run.screenshotHash)await write(label+'.png',await evidence(run));
    console.log(label,run.status,run.reason,JSON.stringify(run.checks?.map(k=>[k.status,k.observed])));
    assert.equal(run.planHash,c.planHash);
    assert.deepEqual(run.plan,c.plan);
    assert.equal(run.parentRunId,parent?.id);
    assert.equal(run.manifest.length,1);
    assert.equal(run.manifest[0].hash,expectedFile);
    if(parent)assert.notEqual(run.sourceHash,parent.sourceHash);
    current.push(run);
    records.push({stage,key:c.key,run});
  }
  return current;
}
async function verifyHistory(){
  const history=await request(endpoint('runs'));
  const plans=await request(endpoint('plans'));
  assert.equal(history.length,records.length);
  assert.equal(plans.length,review.length);
  for(const c of review)assert.deepEqual(plans.find(p=>p.planHash===c.planHash)?.plan,c.plan);
  for(const {run} of records){
    assert.deepEqual(history.find(r=>r.id===run.id),run);
    if(run.screenshotHash)await evidence(run);
  }
  for(const [file,sha] of Object.entries(files))assert.equal(hash(await readFile(join(original,file))),sha);
}

try{
  host=await startWorkbench(hostSettings);
  await openSite();
  await prepare();
  const initial=await series('original');
  await verifyHistory();
  await json('baseline.json',initial.map(x=>({id:x.id,planHash:x.planHash,status:x.status})));
  console.log('baseline verified',initial.length);
  // The upstream date input updates the row but leaves the board summary stale.
  // Keep this control separate from the expectations used to generate the plans.
  const expectedDifferences={'due-project':2,'due-task':1,reschedule:1};
  for(const [i,r] of initial.entries()){
    const difference=expectedDifferences[review[i].key];
    assert.equal(r.status,difference===undefined?'pass':'fail',review[i].key);
    assert.equal(r.checks.length,review[i].checks.length);
    for(const [j,k] of r.checks.entries())assert.equal(k.status,j===difference?'fail':'pass',review[i].key);
    assert.equal(r.blocked,0);
    assert(r.screenshotHash);
  }
  await host.close();
  host=undefined;

  // Change only the isolated copy. Reopen the same history and reindex the site.
  const html=join(site,'index.html');
  const before=await readFile(html,'utf8');
  assert.equal(hash(before),files['index.html']);
  const anchor='      obj.due = input.value.trim();\n      refresh();\n';
  assert.equal(before.split(anchor).length,2);
  const after=before.replace(anchor,anchor+'      updateTally();\n');
  await write('date-tally.patch',['--- a/index.html','+++ b/index.html','@@ -1464,6 +1464,7 @@',
    ...before.split('\n').slice(1463,1466).map(l=>' '+l),'+      updateTally();',
    ...before.split('\n').slice(1466,1469).map(l=>' '+l),''].join('\n'));
  await writeFile(html,after);
  host=await startWorkbench(hostSettings);
  await verifyHistory();
  await openSite();
  const retests=await series('retest',initial);
  await verifyHistory();
  await host.close();
  host=await startWorkbench(hostSettings);
  await verifyHistory();
  assert.equal(hash(await readFile(html)),hash(after));
  const summary={revision,sourceSHA256:hash(before),localSHA256:hash(after),projectId:project.id,
    cases:review.map((c,i)=>({key:c.key,title:c.title,input:c.input,planHash:c.planHash,
      original:initial[i].id,retest:retests[i].id,before:initial[i].status,after:retests[i].status})),
    totals:[initial,retests].map(rows=>({checks:rows.flatMap(r=>r.checks).length,
      pass:rows.filter(r=>r.status==='pass').length,fail:rows.filter(r=>r.status==='fail').length,
      unknown:rows.filter(r=>r.status==='unknown').length,assertionsPassed:rows.flatMap(r=>r.checks).filter(k=>k.status==='pass').length}))};
  await json('summary.json',summary);
  console.log('History, screenshots and plan hashes verified after restart',summary.totals);
  for(const [i,r] of retests.entries()){
    assert.equal(r.status,'pass',review[i].key);
    assert(r.screenshotHash);
    assert.equal(r.blocked,0);
    assert.equal(r.checks.length,review[i].checks.length);
    assert(r.checks.every(k=>k.status==='pass'));
  }
}finally{await host?.close()}
