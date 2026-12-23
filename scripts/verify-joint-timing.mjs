// Controlled UI versions, prepared only under a new local output folder.
import {openJointTest,route} from '../tests/helpers/joint.mjs';
import {materializeCase} from './sample-cases.mjs';
import {jointDefaults,jointReport} from '@website-verification/contracts/joint';
import {join,resolve} from 'node:path';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const root=resolve('output/ui-refresh/joint-timing');
mkdirSync(root,{recursive:true});
const dir=mkdtempSync(join(root,'experiment-')),out=join(dir,'evidence');
mkdirSync(out);
console.log('Timing study',dir);
const {project}=await materializeCase('ticket-normal',join(dir,'sample'));
const ui=join(project,'src/ui.ts'),server=join(project,'src/server.ts');
const original=readFileSync(server,'utf8'),page=readFileSync(ui,'utf8');
// The application polls its own authenticated endpoint. Its scheduled read
// is independent of the workbench, uses no expected value and never writes.
function version(ms){
 const script=`(function(){
   async function readCurrent(){
    try {
     const h=document.querySelector('#records article.record h3');
     if(h&&!busy){
       const list=await api('/tickets?attemptId='+encodeURIComponent(attempt));
       if(list.complete&&!list.hasMore&&list.items.length===1&&h.innerText!==list.items[0].title){
          await new Promise(ok=>setTimeout(ok,${ms}));
          if(!busy&&h.isConnected)await refresh();
       }
     }
    } finally {setTimeout(readCurrent,170);}
   }
   readCurrent();
 })();`;
 assert(original.includes("app.get('/ui/style.css'")&&page.includes('</head>'));
 writeFileSync(server,original.replace("app.get('/ui/style.css'", "app.get('/ui/auto.js',(_req,res)=>res.type('application/javascript').send("+JSON.stringify(script)+"));\napp.get('/ui/style.css'"));
 writeFileSync(ui,page.replace('</head>','<script src="/ui/auto.js" defer></script>\n</head>'));
}
const {host,api,index,preview,run}=await openJointTest(dir);
let current=await index(project);
const plan={...jointDefaults('ticket'),sync:{mode:'within',ms:3000}};
const results=[];
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const save=(name,x)=>writeFileSync(join(out,name),typeof x==='string'?x:JSON.stringify(x,null,2)+'\n',{flag:'wx'});
async function check(tag,parent,delay,mode,expected,ms=3000){
 const proposed={...plan,sync:mode==='within'?{mode,ms}:{mode}};
 const a=await preview(current,parent?{parentRunId:parent.id}:{plan:proposed});
 assert.deepEqual(a.plan,proposed);
 if(parent){assert.equal(a.planHash,parent.planHash);assert.equal(a.sourceChanged,delay!==results.at(-1).delay);}
 const r=await run(current,a);
 save(tag+'.json',r);save(tag+'.md',jointReport(r));
 const step=r.receipts.find(r=>r.step==='change'),samples=step?.samples??[];
 const row={tag,delay,mode,ms:r.plan.sync.ms,status:r.status,expected,reason:r.reason,failed:r.checks.filter(x=>x.status!=='pass').map(c=>c.id),id:r.id,parent:r.parentRunId,source:r.sourceHash,plan:r.planHash,proof:hash(r),timings:samples.map(s=>s.elapsedMs),reads:samples.map(s=>[s.values.web.title===r.plan.after,s.reloaded])};
 results.push(row);
 console.log(tag,r.status,r.reason??'',row.failed,row.timings,row.reads.at(-1));
 assert.equal(r.status,expected);
 assert.equal(r.parentRunId,parent?.id);assert(r.stopped&&r.checks.length===21);
 assert.equal(step.network.filter(n=>n.method==='PATCH').length,1);
 for(const s of samples){
   assert.equal(s.values.api.title,r.plan.after);assert.deepEqual(s.values.api,s.values.db);
 }
 assert.equal(samples[0].values.web.title,r.plan.before);
 assert.deepEqual(row.failed,expected==='pass'?[]:['changeView']);
 if(mode==='within'){
   assert(samples.length>1&&samples.every(s=>!s.reloaded));
   if(expected==='pass')assert(samples.at(-1).elapsedMs<=ms&&samples.at(-1).values.web.title===r.plan.after);
   else assert(samples.at(-1).elapsedMs>=ms&&samples.every(s=>s.values.web.title===r.plan.before));
 }
 if(mode==='immediate')assert.equal(samples.length,1);
 if(mode==='refresh')assert.deepEqual(samples.map(s=>s.reloaded),[false,true]);
 if(parent){assert.notEqual(parent.instanceId,r.instanceId);assert.deepEqual(await api(route(current)+'runs/'+parent.id),parent);}
 return r;
}
try{
 const a=await check('original',undefined,null,'within','fail');
 version(4500);current=await index(project,current);
 const b=await check('slow',a,4500,'within','fail');
 const long=await check('slow-long',undefined,4500,'within','pass',6000);
 assert.equal(long.sourceHash,b.sourceHash);assert.notEqual(long.planHash,b.planHash);
 const longAgain=await check('slow-long-retest',long,4500,'within','pass',6000);
 for(const r of [long,longAgain]){
   const final=r.receipts.find(s=>s.step==='change').samples.at(-1);
   assert(final.elapsedMs>3000&&final.elapsedMs<=6000);
 }
 version(650);current=await index(project,current);
 const c=await check('fast',b,650,'within','pass');
 await check('fast-retest',c,650,'within','pass');
 await check('fast-immediate',undefined,650,'immediate','fail');
 await check('fast-refresh',undefined,650,'refresh','pass');
 const limited=results.filter(r=>r.ms===3000);
 assert.equal(limited.length,4);
 assert.equal(new Set(limited.map(r=>r.plan)).size,1);
 assert.equal(new Set(limited.map(r=>r.source)).size,3);
 assert.equal(new Set(results.filter(r=>r.delay===650).map(r=>r.source)).size,1);
 assert.equal(new Set(results.map(r=>r.id)).size,8);
 save('summary.json',results);
 console.log('Verified both deadlines, isolated same-plan retests and independent controls.');
}finally{await host.close();}
