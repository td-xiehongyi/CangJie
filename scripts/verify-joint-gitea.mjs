// Opt-in, real workbench acceptance. Supply a dedicated folder with the published
// Windows 1.26.4 gitea.exe. No download, existing service or credentials involved.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {startWorkbench} from '../apps/host/dist/api.js';
import {launchEdge} from '../apps/host/dist/browser/edge.js';
import {binary} from '../apps/host/dist/joint/gitea-service.js';
import {giteaSha} from '../apps/host/dist/joint/gitea-version.js';
import {jointReport} from '@website-verification/contracts/joint';

if(process.argv.length!==3)throw new Error('Usage: node scripts/verify-joint-gitea.mjs <Gitea directory>');
const source=resolve(process.argv[2]);
await binary(source);
const directory=resolve('output/ui-refresh/joint-gitea',randomUUID());
const hostOptions={directory:join(directory,'workbench'),registryDirectory:join(directory,'registry'),port:0};
const out=join(directory,'evidence');
await mkdir(out,{recursive:true});
console.log('Local evidence',out);
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=x=>hash(JSON.stringify(x));
const save=(name,data)=>writeFile(join(out,name),typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'});
let host=await startWorkbench(hostOptions),browser,project,previousUrl;
const runs=[],errors=[],layouts=[];
const get=async path=>{
  const res=await fetch(host.url+'/api/projects/'+project+'/joint-runs'+path,{headers:{authorization:'Bearer '+host.token}});
  assert.equal(res.status,200);return res.json();
};
function independent(run){
  const db=new DatabaseSync(join(hostOptions.directory,'joint-instances',run.instanceId,'test.sqlite'),{readOnly:true});
  try{
    db.exec('PRAGMA query_only=ON');
    const integrity=db.prepare('PRAGMA integrity_check').get().integrity_check;
    const users=db.prepare('SELECT name,is_admin FROM user ORDER BY name').all();
    const issues=db.prepare('SELECT [index] AS number,name,is_closed,num_comments FROM issue ORDER BY [index]').all();
    const rights=db.prepare('SELECT name,mode FROM user u JOIN collaboration c ON u.id=c.user_id ORDER BY name').all();
    const events=db.prepare('SELECT i.[index] AS number,c.type,u.name FROM issue i JOIN comment c ON c.issue_id=i.id JOIN user u ON u.id=c.poster_id ORDER BY c.id').all();
    assert.equal(integrity,'ok');
    assert.deepEqual(users.map(u=>[u.name,u.is_admin]),[['jsoutside',0],['jsowner',0],['jsreader',0],['jswriter',0]]);
    assert.deepEqual(issues.map(i=>[i.number,i.name,i.is_closed,i.num_comments]),[[1,'对照工单 保留原始信息',0,0],[2,run.plan.after,1,1]]);
    assert.deepEqual(rights.map(r=>[r.name,r.mode]),[['jsoutside',1],['jsreader',1],['jswriter',2]]);
    assert.deepEqual(events.map(c=>[c.number,c.type,c.name]),[[2,9,'jswriter'],[2,0,'jsreader'],[2,10,'jswriter'],[2,2,'jswriter'],[2,1,'jswriter'],[2,2,'jswriter']]);
    return {integrity,users,issues,rights,events};
  }finally{db.close();}
}
async function validate(run,tag,mode,parent){
  assert.equal(run.stopped,true);
  assert.equal(run.scope,'observation_validation');
  assert.equal(run.sourceHash,giteaSha);
  assert.equal(run.receipts.length,31);
  assert.equal(run.stages.length,12);
  assert.equal(run.checks.length,63);
  assert.equal(run.plan.sync.mode,mode);
  assert.equal(run.parentRunId,parent?.id);
  assert(!run.reason);
  assert(!runs.some(previous=>previous.id===run.id||previous.instanceId===run.instanceId));
  if(parent){
    assert.equal(parent.planHash,run.planHash);assert.deepEqual(run.plan,parent.plan);
    assert.deepEqual(run.stages,parent.stages);
  }
  const step=name=>run.receipts.find(r=>r.step===name);
  const proof=new Map();
  for(const r of run.receipts){
    const actor=run.actors[r.role];
    assert.equal(r.identity.web,actor);assert.equal(r.identity.api,actor);assert.equal(r.identity.database,actor);
    assert(r.complete&&!r.error);
    if(r.link){
      assert(['submit','control'].includes(r.link.from));
      assert.equal(r.link.id,step(r.link.from).result.id);assert.equal(r.result.bound,r.link.id);
    }
    for(const image of r.images??[]){
      const payload=await get('/'+run.id+'/images/'+image.name);
      const bytes=Buffer.from(payload.image.split(',')[1],'base64');
      assert.equal(hash(bytes),image.sha256);
      await save(tag+'/'+image.name+'.png',bytes);
    }
    proof.set(r.step,r.step+'#sha256='+digest(r));
  }
  for(const v of run.checks){
    const group=run.stages.find(s=>s.id===v.stage);
    assert.deepEqual(v.evidence,group.steps.map(s=>proof.get(s.id)));
    assert.notEqual(v.status,'inconclusive');
  }
  assert.equal(step('control').result.id,1);assert.equal(step('submit').result.id,2);
  assert.equal(step('blockedPage').result.status,404);assert.equal(step('blockedApi').result.status,404);
  for(const name of ['blockedPage','blockedApi']){
    assert.equal(step(name).result.referenceStatus,404);assert.equal(step(name).result.exposed,false);
  }
  assert.equal(step('denyEdit').result.status,403);
  assert.deepEqual(step('pages').result.sizes,[1,1]);assert.deepEqual(step('pages').result.next,[true,false]);
  assert.equal(step('restart').result.code,0);
  assert.deepEqual(step('change').observer,step('login_reader').identity);
  assert.deepEqual(step('change').identity,step('login_writer').identity);
  assert.equal(step('change').network.filter(n=>n.method==='PATCH').length,1);
  const samples=step('change').samples,first=samples[0],last=samples.at(-1);
  assert.equal(first.reloaded,false);
  assert.equal(first.values.web.title,run.plan.before);assert.equal(first.values.web.state,'open');
  for(const s of samples){
    assert.deepEqual(s.values.api,s.values.db);
    assert.equal(s.values.api.title,run.plan.after);assert.equal(s.values.api.state,'closed');
  }
  for(const s of samples){
    assert.deepEqual(s.values.apiLists,s.values.dbLists);
    assert.deepEqual(s.values.apiLists.map(rows=>rows.map(row=>row.id)),[[1],[2]]);
    assert.deepEqual(s.values.apiCounts,[1,1]);assert.deepEqual(s.values.stored,[1,1]);
  }
  for(const filter of ['open','closed']){
    const lookups=step('change').network.filter(n=>n.path.endsWith('/issues?state='+filter+'&type=issues&limit=25&page=1'));
    assert.equal(lookups.length,samples.length);
    assert(lookups.every(n=>n.role==='reader'&&n.method==='GET'&&n.status===200));
  }
  const failed=run.checks.filter(v=>v.status==='fail').map(v=>v.id);
  if(mode!=='refresh'){
    assert(samples.every(s=>!s.reloaded&&s.values.web.state==='open'));
    if(mode==='within'){assert.equal(run.plan.sync.ms,3000);assert(last.elapsedMs>=3000);}
    else assert.equal(samples.length,1);
    assert.equal(run.status,'fail');
    assert.deepEqual(failed,['sameDetail','sameOpen','sameClosed','sameTabs']);
  }else{
    assert.equal(samples.length,2);assert.equal(last.reloaded,true);assert.deepEqual(last.values.web,last.values.api);
    assert.equal(run.status,'pass');assert.deepEqual(failed,[]);
  }
  const db=independent(run);
  await save(tag+'/database.json',db);
  await save(tag+'/run.json',run);
  await save(tag+'/report.md',jointReport(run));
  runs.push({tag,mode,id:run.id,parent:parent?.id,instanceId:run.instanceId,planHash:run.planHash,recordHash:digest(run),
    status:run.status,count:run.checks.length,failed,first:first.elapsedMs,last:last.elapsedMs,samples:samples.length,
    images:run.receipts.flatMap(r=>r.images??[]).length});
  console.log('Verified',tag,run.id,run.status,failed,samples.length,first.elapsedMs,last.elapsedMs);
}
try{
  browser=await launchEdge();
  const page=await browser.newPage({viewport:{width:1440,height:1000},locale:'zh-CN'});
  page.setDefaultTimeout(18000);
  page.on('pageerror',e=>errors.push(e.name+' '+e.message.slice(0,120)));
  page.on('response',res=>{if(res.status()>=400&&res.url().includes('/joint-'))errors.push(new URL(res.url()).pathname+' '+res.status());});
  const button=name=>page.getByRole('button',{name,exact:true});
  async function capture(label,width=1440){
    await page.setViewportSize({width,height:width===390?840:1000});
    await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0);});
    const size=await page.evaluate(()=>({viewport:innerWidth,doc:document.documentElement.scrollWidth}));
    await page.screenshot({path:join(out,label+'.png'),animations:'disabled',fullPage:false});
    layouts.push({label,...size});
    assert(size.doc<=size.viewport+1,'layout overflow '+label);
  }
  try{
    await page.goto(host.url);
    await page.getByRole('textbox',{name:'项目目录',exact:true}).fill(source);
    await button('导入源码').click();
    await button('手动选择检查').waitFor();
    if(await button('多角色联合验收').count())await button('多角色联合验收').click();
    else{await button('手动选择检查').click();await button('多角色联验').click();}
    await page.getByRole('heading',{name:'选择业务流程'}).waitFor();
    project=new URL(page.url()).searchParams.get('project');
    assert.equal(await page.getByLabel('验收对象').inputValue(),'gitea');
    await capture('editor');await capture('editor-mobile',390);await capture('editor-tablet',820);
    await page.setViewportSize({width:1440,height:1000});
    for(const mode of ['immediate','within','refresh']){
      if(mode!=='immediate')await button('新建联合验收').click();
      await page.locator('input[name=sync][value='+mode+']').check();
      let parent;
      for(const stage of ['first','retest']){
        const tag=mode+'-'+stage;
        await mkdir(join(out,tag));
        await button(parent?'核对原方案并复测':'预览联合方案').click();
        const review=page.getByRole('region',{name:'核对联合方案'});
        await review.waitFor();
        const confirm=review.getByRole('checkbox'),start=review.getByRole('button',{name:parent?'按原方案运行联验复测':'运行联合验收'});
        assert(!await confirm.isChecked());assert(await start.isDisabled());
        assert((await review.innerText()).includes('63 条条件'));
        await confirm.check();
        const [res]=await Promise.all([page.waitForResponse(v=>v.request().method()==='POST'&&v.url().endsWith('/joint-runs')),start.click()]);
        assert.equal(res.status(),202);
        const {id}=await res.json();
        console.log('Started',tag,id);
        await page.waitForURL(u=>u.searchParams.get('run')===id&&u.searchParams.get('mode')==='joint');
        await button('核对原方案并复测').waitFor({timeout:160000});
        const run=await get('/'+id);
        if(run.reason)console.log('Unexpected end',run.reason,run.receipts.at(-1)?.step);
        await validate(run,tag,mode,parent);
        const region=page.getByRole('article',{name:'本轮联合结果'});
        assert((await region.innerText()).includes(mode!=='refresh'?'59 / 63':'63 / 63'));
        if(parent){
          const text=await region.innerText();
          assert(text.includes('同一方案'));assert(text.includes('仍有差异 '+(mode!=='refresh'?4:0)));
        }
        await capture(tag+'-result');
        if(!parent){
          await capture(tag+'-mobile',390);await capture(tag+'-tablet',820);
          await page.setViewportSize({width:1440,height:1000});
          const samples=page.getByRole('region',{name:'同步采样'});
          await samples.getByRole('button',{name:mode!=='refresh'?'采样后 · 详情':'刷新后 · 详情'}).click();
          await samples.getByRole('img').waitFor();
          await samples.getByRole('combobox').selectOption('0');
          assert((await samples.innerText()).includes(run.plan.before));
          const [file]=await Promise.all([page.waitForEvent('download'),button('下载联验报告').click()]);
          const exported=await readFile(await file.path(),'utf8');
          assert.equal(exported.replaceAll('\r\n','\n'),jointReport(run));
        }
        previousUrl=new URL(page.url()).search;
        parent=run;
      }
    }
    await host.close();host=await startWorkbench(hostOptions);
    await page.goto(host.url+'/'+previousUrl);
    await button('核对原方案并复测').waitFor();
    assert.equal((await get('')).length,6);
    for(const r of runs)assert.equal(digest(await get('/'+r.id)),r.recordHash);
    assert.equal(await button('按原方案运行联验复测').count(),0);
    await button('查看原联验记录').click();
    await page.waitForURL(u=>u.searchParams.get('run')===runs.at(-2).id);
    assert.deepEqual(errors,[]);
    await save('summary.json',{project,runs,layouts,errors,historyReopened:true});
    console.log('Verified independent starts, same-plan links, all raw data, reports, layouts and history');
  }catch(e){
    await page.screenshot({path:join(directory,'review.png')}).catch(()=>{});
    console.log('UI failures',errors,await page.getByRole('alert').allInnerTexts().catch(()=>[]));
    throw e;
  }
}finally{await browser?.close();await host.close();}
