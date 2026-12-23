// Run only on a trusted, explicitly enrolled disposable application.
// This client supplies plain text to the real workbench. All planning, business
// actions, observations, decisions and retest links are owned by the product.
// Usage: node scripts/verify-language-workbench.mjs LAB FILE.txt ... [--blocked FILE.txt]
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdtemp,mkdir,stat} from 'node:fs/promises';
import {extname,resolve,join,basename} from 'node:path';
import {jointReport,retestDelta,languageOutline} from '@website-verification/contracts/joint';
import {launchEdge} from '../apps/host/dist/browser/edge.js';
import {openJointTest,route} from '../tests/helpers/joint.mjs';

const sha=x=>createHash('sha256').update(x).digest('hex');
const json=(p,v)=>writeFile(p,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const original=process.argv.slice(2);
assert(original.length>=2&&process.env.JIANSHI_LAB_PYTHON&&process.env.JIANSHI_LAB_SHA256,'Provide a trusted enrolled directory and plain-text files');
const lab=resolve(original.shift()),inputs=[];
assert.equal(sha(await readFile(join(lab,'jianshi-lab.json'))),process.env.JIANSHI_LAB_SHA256);
while(original.length){
  const blocked=original[0]==='--blocked';
  if(blocked)original.shift();
  const file=resolve(original.shift());
  const info=await stat(file);
  assert(extname(file)==='.txt'&&info.isFile()&&info.size<=20000);
  const text=(await readFile(file,'utf8')).replace(/\r\n?/g,'\n');
  assert(text.trim()&&text.length<=4000);
  inputs.push({blocked,text,filename:basename(file)});
}
assert(inputs.length<=16);
const out=resolve('output/ui-refresh');
await mkdir(out,{recursive:true});
const root=await mkdtemp(join(out,'language-check-'));
const proof=join(root,'proof');
await mkdir(proof);
console.log('Workbench',root);
const mainViewport={width:1424,height:980};

// A second SQLite reader opens only after the app has exited. Importantly,
// this check never participates in selecting a project or generating the plan.
function inspectStore(run){
  const {plan}=run,r=plan.resource;
  assert(/^[a-f0-9-]{36}$/.test(run.instanceId));
  const db=new DatabaseSync(join(root,'workbench','language-instances',run.instanceId,'test.sqlite3'),
    {readOnly:true,allowExtension:false,enableDoubleQuotedStringLiterals:false});
  function q(k){assert(/^[A-Za-z][A-Za-z0-9_]*$/.test(k));return '"'+k+'"';}
  try{
    db.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON');
    const integrity=db.prepare('PRAGMA integrity_check').get().integrity_check;
    const users=db.prepare('SELECT id, username, is_active, is_staff, is_superuser FROM '+q(plan.userTable)+' WHERE username IN ('+
      plan.people.map(()=>'?').join(',')+') ORDER BY id').all(...plan.people.map(x=>x.username));
    const login=plan.people.map(p=>run.receipts.find(x=>x.role===p.role&&x.step===plan.actions.find(a=>a.role===p.role&&a.kind==='login').id));
    const accountsVerified=users.length===plan.people.length&&users.every(u=>u.is_active===1&&!u.is_staff&&!u.is_superuser&&
      login.some(x=>x.identity.userId===u.id&&x.identity.database===u.username));
    const final=new Map();
    for(const a of plan.actions)if(a.target&&['create','modify','command'].includes(a.kind)){
      const id=run.receipts.find(x=>x.step===a.target.from)?.result.id;
      final.set(id,{owner:run.actors[a.target.author],values:a.target.values});
    }
    const fields=[...new Set([...final.values()].flatMap(v=>Object.keys(v.values)))].sort();
    const columns=['id',r.owner,...fields.map(k=>r.fields[k].column)];
    const rows=db.prepare('SELECT '+columns.map(q).join(',')+' FROM '+q(r.table)+' ORDER BY id LIMIT 51').all();
    const matched=rows.length===final.size&&rows.every(row=>{
      const v=final.get(row.id);
      return v&&users.find(u=>u.id===row[r.owner])?.username===v.owner&&Object.entries(v.values).every(([k,value])=>
        row[r.fields[k].column]===(typeof value==='boolean'?Number(value):value));
    });
    return {integrity,table:r.table,owner:r.owner,users,accountsVerified,columns,rows,matchesFinalWrites:matched};
  }finally{db.close();}
}
const store=await openJointTest(root);
const evidence=[],cases=[],errors=[],instances=new Set();
const browser=await launchEdge();
const page=await browser.newPage({viewport:mainViewport,acceptDownloads:true,locale:'zh-CN'});
page.setDefaultTimeout(15000);
const button=name=>page.getByRole('button',{name,exact:true});
const review=page.getByRole('region',{name:'核对联合方案'});
const result=page.getByRole('article',{name:'本轮联合结果'});
const textBox=page.getByRole('textbox',{name:'中文业务预期',exact:true});
const history=button('核对原方案并复测');
const launches=[];
page.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/joint-runs'))launches.push(req.postDataJSON().requestId);});
page.on('pageerror',e=>errors.push(e.name));
async function shot(path,focus){
  if(focus)await focus.evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));
  assert(await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth<=1),'horizontal overflow');
  await page.screenshot({path,animations:'disabled'});
}
async function post(end,label){
  const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(end)),button(label).click()]);
  return {status:res.status(),data:await res.json(),sent:res.request().postDataJSON()};
}
async function download(label,path){
  const [d]=await Promise.all([page.waitForEvent('download'),button(label).click()]);
  await d.saveAs(path);return readFile(path,'utf8');
}
let project;
async function exercise(entry,directory,parent){
  const suffix=parent?'retest':'first';
  const dest=join(directory,suffix);
  await mkdir(dest);
  const count=launches.length;
  if(!parent){
    await textBox.fill(entry.text);
    assert.equal(await textBox.inputValue(),entry.text);
  }
  const {sent,status,data}=await post('/joint-preview',parent?'核对原方案并复测':'从原文生成联合方案');
  const key=parent?'parentRunId':'expectation';
  assert.deepEqual(Object.keys(sent).sort(),['expectedRevision','scopeHash','snapshotId',key].sort());
  assert.equal(sent[key],parent?.id??entry.text);
  assert.equal(launches.length,count);
  if(entry.blocked){
    assert.equal(status,400);assert.match(data.error,/^JOINT_LANGUAGE\|\d+\|/);
    assert(!data.approval);
    const alert=page.getByRole('alert').filter({hasText:'未启动验收'});
    await alert.waitFor();
    assert.equal(await review.count(),0);
    await json(join(dest,'blocked.json'),{status,code:data.error,message:await alert.innerText(),launches:launches.length-count});
    await shot(join(dest,'blocked.png'),alert);
    return;
  }
  if(status!==200)throw Error('Preview '+status+' '+data.error);
  assert.equal(data.plan.site,'language');
  assert.equal(data.plan.text,entry.text);
  if(parent){assert.equal(data.parentRunId,parent.id);assert.equal(data.planHash,parent.planHash);}
  const {approval,expiresAt,...safePreview}=data;
  assert(approval&&expiresAt);
  await json(join(dest,'preview.json'),safePreview);
  const runLabel=parent?'按原方案运行联验复测':'运行联合验收';
  await review.waitFor();
  const consent=review.getByRole('checkbox');
  assert(!await consent.isChecked()&&await button(runLabel).isDisabled());
  const outline=await download('保存验收方案',join(dest,'plan.md'));
  assert.equal(outline,languageOutline(safePreview));
  assert(outline.includes(entry.text)&&!outline.includes(approval));
  if(parent)assert.equal(outline,await readFile(join(directory,'first','plan.md'),'utf8'));
  if(!parent){
    await shot(join(dest,'input.png'),textBox);
    await review.getByText('原文逐句对照',{exact:true}).click();
    assert.equal(await review.locator('ol li').count(),data.plan.lines.length);
    await shot(join(dest,'mapping.png'),review);
    await review.getByText('原文逐句对照',{exact:true}).click();
    await page.setViewportSize({width:390,height:844});
    await shot(join(dest,'narrow.png'),review);
    await page.setViewportSize(mainViewport);
  }
  await shot(join(dest,'confirm.png'),review);
  await consent.check();
  const launch=await post('/joint-runs',runLabel);
  assert.equal(launch.status,202);
  assert(launch.sent.approval===approval);
  assert.equal(launch.sent.confirmed,true);
  assert.deepEqual(Object.keys(launch.sent).sort(),['approval','confirmed','expectedRevision','requestId','scopeHash','snapshotId']);
  const {id}=launch.data;
  assert.equal(launches.length,count+1);assert.equal(launches.at(-1),id);
  await page.waitForURL(u=>u.searchParams.get('run')===id);
  const run=await store.poll(project,id);
  await history.waitFor();
  if(parent)await result.getByText(/来源版本相同/).waitFor();
  const record=await download('保存证据记录',join(dest,'run.json'));
  assert.deepEqual(JSON.parse(record),run);
  const md=await download('下载联验报告',join(dest,'report.md'));
  assert.equal(md,jointReport(run));
  assert.equal(run.planHash,data.planHash);
  assert.equal(run.sourceHash,data.sourceHash);
  assert.deepEqual(run.plan,data.plan);
  assert.equal(run.parentRunId,parent?.id);
  const fail=run.checks.filter(c=>c.status==='fail').map(c=>c.id);
  if(fail.length)await result.getByText('查看 '+fail.length+' 条差异',{exact:true}).click();
  await shot(join(dest,'result.png'),result);
  const samples=page.getByRole('region',{name:'同步采样'});
  if(await samples.count()){
    await shot(join(dest,'comparison.png'),samples);
    const retained=samples.getByRole('button',{name:'变更前 · 保留页'});
    await retained.click();
    await samples.getByRole('img',{name:'本机截图 · hold-page'}).waitFor();
    await retained.click();
    await samples.getByRole('combobox').selectOption('0');
    await shot(join(dest,'earliest.png'),samples);
  }
  console.log(entry.filename,suffix,id,run.status,run.reason??'',run.checks.length,'conditions, differences',fail.join(','));
  if(!run.stopped||run.reason||!['pass','fail'].includes(run.status))throw Error('Incomplete run '+(run.reason??run.status));
  assert(!instances.has(run.instanceId));instances.add(run.instanceId);
  assert.equal(run.receipts.length,run.plan.actions.length);
  assert.equal(run.checks.length,run.stages.flatMap(g=>g.conditions).length);
  const refs=new Set(run.receipts.map(r=>r.step+'#sha256='+sha(JSON.stringify(r))));
  assert(run.checks.every(c=>c.evidence.length&&c.evidence.every(ref=>refs.has(ref))));
  const independent=inspectStore(run);
  await json(join(dest,'database.json'),independent);
  assert(independent.integrity==='ok'&&independent.accountsVerified);
  const images=run.receipts.flatMap(r=>r.images??[]);
  await mkdir(join(dest,'images'));
  for(const img of images){
    assert(/^[a-zA-Z0-9_-]+$/.test(img.name));
    const {image}=await store.api(route(project)+'runs/'+id+'/images/'+img.name);
    const buffer=Buffer.from(image.split(',')[1],'base64');
    assert.equal(sha(buffer),img.sha256);
    await writeFile(join(dest,'images',img.name+'.png'),buffer,{flag:'wx'});
  }
  const hash=sha(JSON.stringify(run));
  evidence.push({id,hash});
  const summary={id,instanceId:run.instanceId,status:run.status,passed:run.checks.filter(c=>c.status==='pass').length,failed:fail,
    checks:run.checks.length,steps:run.receipts.length,images:images.length,hash,matchesFinalWrites:independent.matchesFinalWrites};
  return {run,summary};
}

try{
  await page.goto(store.host.url);
  await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(lab);
  const response=await post('/source-projects','导入源码');
  assert.equal(response.status,201);project={id:response.data.id};assert(project.id);
  await button('多角色联合验收').click();
  for(const [index,entry] of inputs.entries()){
    const key=String(index+1).padStart(2,'0'),directory=join(proof,key);
    await mkdir(directory);
    if(!await textBox.isVisible()&&index>0)await button('新建联合验收').click();
    const first=await exercise(entry,directory);
    await writeFile(join(directory,'input.txt'),entry.text,{flag:'wx'});
    const info={key,label:entry.filename,textHash:sha(entry.text)};
    if(!first){
      assert(entry.blocked);cases.push({...info,blocked:true});
      console.log(entry.filename,'blocked at preview');continue;
    }
    const repeated=await exercise(entry,directory,first.run);
    const {run}=repeated;
    assert.deepEqual(run.plan,first.run.plan);
    assert.equal(run.sourceHash,first.run.sourceHash);
    assert.equal(run.planHash,first.run.planHash);
    assert.deepEqual(run.stages,first.run.stages);
    const initialRow=(await store.api(route(project)+'runs')).find(row=>row.id===first.run.id);
    const delta=retestDelta(initialRow,run);
    assert(delta);
    cases.push({...info,planHash:run.planHash,sourceHash:run.sourceHash,first:first.summary,retest:repeated.summary,
      delta});
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(launches,evidence.map(r=>r.id));
}finally{await browser.close();await store.host.close();}

// Verify durability through a new host and a new loopback session.
const again=await openJointTest(root);
try{
  const rows=await again.api(route(project)+'runs');
  assert.equal(rows.length,evidence.length);
  for(const {id,hash} of evidence){
    const run=await again.api(route(project)+'runs/'+id);
    assert.equal(sha(JSON.stringify(run)),hash);
    assert(!run.running&&run.stopped);
  }
  await json(join(proof,'index.json'),{schema:1,projectId:project.id,browser:browser.version(),catalog:process.env.JIANSHI_LAB_SHA256,
    previewOnly:cases.filter(c=>c.blocked).length,launches:launches.length,instances:instances.size,reopened:evidence.length,cases});
  console.log('Reopened',evidence.length,'immutable records,',instances.size,'isolated instances');
}finally{await again.host.close();}
