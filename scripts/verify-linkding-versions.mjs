// Opt-in offline regression for the frozen 193-file linkding lab.
// Only use a trusted prebuilt test lab and its dedicated Python environment.
// The picker is supplied by this harness. The same workbench process must
// perform all three runs. Reopen only after the third result is sealed.
import {catalogAt,trustedDirectory} from '../apps/host/dist/joint/language/lab-files.js';
import {cp,readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {strict as assert} from 'node:assert';
import {setTimeout as wait} from 'node:timers/promises';
import {startWorkbench} from '../apps/host/dist/api.js';
import {jointRepair,repairMarkdown} from '@website-verification/contracts/repair';
import {retestDelta,jointReport} from '@website-verification/contracts/joint';

if(process.argv.length!==4)throw Error('Usage: node scripts/verify-linkding-versions.mjs LAB PYTHON_ENV');
const project=await trustedDirectory(resolve(process.argv[2]));
const environment=await trustedDirectory(resolve(process.argv[3]));
const inspected=await catalogAt(project);
assert.equal(inspected.catalogHash,'5a5c67b510eb792b76af9713c3cad7b98b7fe96c01d0ef6bbb7266864eee9f21','Wrong linkding fixture');
const out=resolve('output/ui-refresh');
await mkdir(out,{recursive:true});
const base=await mkdtemp(join(out,'linkding-versions-'));
const fix=join(base,'site-with-live-titles');
console.log('Archive',base);
await cp(join(project,'application'),fix,{recursive:true,errorOnExist:true,force:false});
const template=join(fix,'bookmarks/templates/bookmarks/bookmark_list.html');
// A product-side change only. Use authenticated same-origin reads and retain
// the original page, scroll position, selections and already loaded rows.
const change=[
'<script>',
'(() => {',
'  if (location.pathname !== "/bookmarks/shared" || window.sharedTitleSync) return;',
'  const refreshTitles = async () => {',
'    try {',
'      const reply = await fetch("/api/bookmarks/shared/", { cache: "no-store", headers: { Accept: "application/json" } });',
'      if (!reply.ok) return;',
'      const page = await reply.json();',
'      const rows = Array.isArray(page) ? page : page.results;',
'      if (!Array.isArray(rows)) return;',
'      const titles = new Map(rows.map(row => [String(row.id), row.title]));',
'      for (const item of document.querySelectorAll(".bookmark-list li[data-bookmark-id]")) {',
'        const title = titles.get(item.dataset.bookmarkId);',
'        const node = item.querySelector(".title a span");',
'        if (node && typeof title === "string" && node.textContent !== title) node.textContent = title;',
'      }',
'    } catch { /* Preserve the last server value when offline. */ }',
'    finally { window.sharedTitleSync = setTimeout(refreshTitles, 550); }',
'  };',
'  window.sharedTitleSync = setTimeout(refreshTitles, 550);',
'})();',
'</script>',''].join('\n');
await writeFile(template,(await readFile(template,'utf8'))+'\n'+change);
await writeFile(join(base,'fixture-change.txt'),change);
const expectation=[
  "收藏者、读者和同事各自登录。三人都在个人设置里开启共享功能。",
  "读者用接口新增一条对照书签，标题是“读者自用清单”，网址是“https://library.example.invalid/list”，描述是“个人资料”，不共享。",
  "收藏者在新增页面添加一条书签，标题是“值班手册初稿”，网址是“https://library.example.invalid/shift”，描述是“夜班交接”，标为未读，不共享。",
  "收藏者在个人页能找到这条书签，一共 1 条。读者在个人页能看到对照书签，共 1 条。",
  "读者在个人页和共享页都看不到这条书签。同事也看不到共享页上的这条书签。",
  "收藏者在编辑页面把标题改成“值班手册终稿”，并开启共享。",
  "读者和同事都能在共享页看到这条书签，总计 1 条。读者在个人页仍看不到这条书签。",
  "读者不能通过详情接口读取这条书签，应返回 404。",
  "收藏者通过接口将标题改为“值班手册修订版”。",
  "读者已经打开的共享页要在 3 秒内自动显示新标题。同事在共享页面应该能看到这条书签。",
  "收藏者通过接口归档这条书签。",
  "收藏者在个人页看不到这条书签，共有 0 条记录。收藏者在归档页可以找到这条书签，共有 1 条记录。",
  "收藏者通过接口取消归档这条书签。收藏者在编辑页关闭共享，并将未读改为否。",
  "读者和同事在共享页都不应看到这条书签，共 0 条。",
  "服务重启后，所有人重新登录。收藏者在个人页能看到这条书签，共 1 条。",
  "读者在个人页能看到对照书签，共 1 条。同事在个人页和共享页都看不到这条书签。",
  "数据库中一共应有 2 条记录，其中收藏者有 1 条，读者有 1 条，同事有 0 条。",
  "页面、接口和数据库中的编号、标题、网址和描述要保持一致。",
  ""
].join('\n');
const selection=[project,environment,fix];
delete process.env.JIANSHI_LAB_SHA256;delete process.env.JIANSHI_LAB_PYTHON;
const options={directory:join(base,'workbench'),registryDirectory:join(base,'registry'),port:0,pickDirectory:async()=>selection.shift()??null};
let h=await startWorkbench(options);
async function api(path,body){
 const r=await fetch(h.url+'/api'+path,{redirect:'error',headers:{authorization:'Bearer '+h.token,'content-type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 const result=await r.json();if(!r.ok)throw Error(path+' '+r.status+' '+result.error);return result;
}
const save=(name,value)=>writeFile(join(base,name+'.json'),JSON.stringify(value,null,2),{flag:'wx'});
try{
 const projectData=await api('/source-projects',{directory:project}),id=projectData.id;
 const scope={expectedRevision:projectData.revision,scopeHash:projectData.scope.scopeHash,snapshotId:projectData.snapshot.id};
 const path='/projects/'+id+'/joint-';
 const enroll=async(revision)=>{
   const s={...scope,revision};
   const inspect=await api(path+'labs/inspect',{...s,...(revision?{settings:'bookmarks.settings.prod'}:{})});
   const ready=await api(path+'labs/prepare',{...s,confirmed:true,token:inspect.token});
   const state=await api(path+'labs/activate',{...s,confirmed:true,token:ready.token});
   console.log('version',revision+1,inspect.kind,ready.version.fileCount,ready.version.catalogHash.slice(0,14));
   return state;
 };
 const run=async(name,parent)=>{
   const pre=await api(path+'preview',{...scope,...(parent?{parentRunId:parent.id}:{expectation})});
   const requestId=randomUUID();
   const {id:runId}=await api(path+'runs',{...scope,confirmed:true,approval:pre.approval,requestId});assert.equal(runId,requestId);
   const until=Date.now()+160000;
   let r;
   do{await wait(450);r=await api(path+'runs/'+requestId);if(Date.now()>until)throw Error('time');}while(r.running);
   await save(name,r);await writeFile(join(base,name+'.md'),jointReport(r));
   const bundle=jointRepair(r);
   await save(name+'-repair',bundle);
   await writeFile(join(base,name+'-repair.md'),repairMarkdown(bundle),{flag:'wx'});
   const change=r.receipts.find(a=>a.step==='change');
   console.log(name,r.status,r.reason,r.checks.filter(c=>c.status==='pass').length+'/'+r.checks.length,r.planHash.slice(0,12),r.sourceHash.slice(0,12),change?.samples?.at(-1)?.elapsedMs);
   if(parent){
     assert.equal(r.parentRunId,parent.id);assert.notEqual(r.instanceId,parent.instanceId);
     assert.deepEqual(r.plan,parent.plan);assert.equal(r.planHash,parent.planHash);
     assert.equal(r.planning.irHash,parent.planning.irHash);assert.equal(pre.sourceChanged,true);assert.notEqual(r.sourceHash,parent.sourceHash);
   }
   assert.equal(r.stopped,true);assert.equal(r.checks.length,58);assert.ok(change.samples.length);
   assert(!change.samples.some(s=>s.reloaded));assert.equal(r.plan.sync.ms,3000);
   return r;
 };
 const v1=await enroll(0);
 const original=await run('original');assert.equal(original.status,'fail');
 assert.deepEqual(original.checks.filter(c=>c.status==='fail').map(c=>c.id),['change_3']);
 const v2=await enroll(1);
 assert.equal(selection.length,0);
 assert.equal((await api(path+'labs')).active,v2.active);
 const fixed=await run('fixed',original);assert.equal(fixed.status,'pass');
 const v3=await api(path+'labs/activate',{...scope,confirmed:true,revision:2,versionId:v1.active});
 const previousAgain=await run('rollback',fixed);
 assert.equal(previousAgain.status,'fail');assert.equal(original.sourceHash,previousAgain.sourceHash);
 assert.deepEqual(previousAgain.checks.filter(c=>c.status==='fail').map(c=>c.id),['change_3']);
 const issue=jointRepair(original).issues[0];
 assert.equal(issue.differences.length,1);
 assert.equal(issue.differences[0].field,'change.web.title');
 assert.equal(issue.differences[0].expected,'值班手册修订版');
 assert.equal(issue.differences[0].observed,'值班手册终稿');
 assert.equal(new Set([original,fixed,previousAgain].map(r=>r.instanceId)).size,3);
 assert.equal(v1.active,v3.active);
 assert.notEqual(v1.active,v2.active);
 await h.close();h=await startWorkbench(options);
 assert.equal((await api(path+'labs')).active,v1.active);
 for(const a of [original,fixed,previousAgain])assert.deepEqual(await api(path+'runs/'+a.id),a);
 const history=await api(path+'runs');
 assert.equal(history.length,3);
 const summary={id,sameProcess:true,reopened:true,versions:v3.versions.map(v=>v.catalogHash),first:original.id,second:fixed.id,third:previousAgain.id,
  resolved:retestDelta(history.find(x=>x.id===original.id),fixed),reappeared:retestDelta(history.find(x=>x.id===fixed.id),previousAgain)};
 assert.equal(summary.resolved.resolved,1);
 assert.equal(summary.reappeared.regressed,1);
 await save('summary',summary);console.log(summary);
}finally{await h.close();}
