// Optional product trial. Supply only the seven public source files listed in
// docs/PRODUCTIZATION.md. No external requests, installations or upstream edits.
import {createServer} from 'node:http';
import {listenLoopback} from '../apps/host/dist/execution/ports.js';
import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {startWorkbench} from '../apps/host/dist/api.js';
// Optional final argument "intent" exercises the actual draft API and UI mapper.
// The reference plan is an independent oracle, not an input to the conversion.
const fromText=process.argv[4]==='intent';
assert(process.argv[4]===undefined||fromText,'choose intent or omit the final argument');
const requirements={
  shopping:'在 #item 填写“青柠”，点击“Add item”后，标签名“span”应显示“青柠”',
  water:'点击第 1 个类名“cup-small”后，#liters 应显示“1.75L”',
  quiz:'点击 #a_text，点击 #submit 后，#question 应显示“Who is the President of US?”'
};
const blobs={
  "shopping/shopping-list-finished.html": "da1f376fea2eb53b76603b46c907f60b20571bf0",
  "water/index.html": "ca934e1c5a0366c1ad9889080901d46ccbd7a205",
  "water/style.css": "f4580ab5e4ac94b52976cd3fbfda67fca2eebef2",
  "water/script.js": "12143ae189afa199c1401a110157c4dbc6c38bbe",
  "quiz/index.html": "5abb1c6947f4c742a8d0b30e98ab7e26bf71fb8a",
  "quiz/style.css": "ea10cde8733bd0f4a2e44ae93a339c241d06c675",
  "quiz/script.js": "c74625b3cd44ae37f8c6d94dadc7ad52c3ab707b"
};
const html='shopping-list-finished.html';
const shared={entry:'index.html',assets:['style.css','script.js']};
const trials=[
  {site:'shopping',plan:{entry:html,assets:[],title:'新增购物清单项',
    actions:[{type:'fill',by:'id',name:'item',value:'青柠'},{type:'click',by:'button',name:'Add item'}],
    assertion:{type:'text',by:'tag',name:'span',expected:'青柠'}},
    change:[html,'listText.textContent = myItem;', "listText.textContent = '错误条目';"]},
  {site:'water',plan:{...shared,title:'记录一杯饮水后的剩余量',
    actions:[{type:'click',by:'class',name:'cup-small',position:1}],
    assertion:{type:'text',by:'id',name:'liters',expected:'1.75L'}},
    change:['script.js','250 * fullCups','500 * fullCups']},
  {site:'quiz',plan:{...shared,title:'提交选择后切换下一题',
    actions:[{type:'click',by:'id',name:'a_text'},{type:'click',by:'id',name:'submit'}],
    assertion:{type:'text',by:'id',name:'question',expected:'Who is the President of US?'}},
    change:['script.js','currentQuiz++;','currentQuiz += 0;']}
];
const source=resolve(process.argv[2]??'output/ui-refresh/public-sites/original');
const dst=resolve('output/ui-refresh/public-sites',randomUUID());
const mode=process.argv[3]??'source';
assert(['source','build','local'].includes(mode),'choose source, build or local');
const results=[];
// Only serve the seven validated test copies, never a caller-supplied HTTP directory.
const preview=createServer(async(req,res)=>{
  const path=req.url?.slice(1)??'';
  if(req.method!=='GET'||!Object.hasOwn(blobs,path))return res.writeHead(404).end();
  try {
    const body=await readFile(join(dst,path));
    const type=path.endsWith('.html')?'text/html':path.endsWith('.css')?'text/css':'text/javascript';
    res.writeHead(200,{'Content-Type':type+'; charset=utf-8'}).end(body);
  } catch {res.writeHead(500).end();}
});
for(const [path,hash] of Object.entries(blobs)){
  const data=await readFile(join(source,path));
  assert.equal(createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex'),hash,'unexpected file: '+path);
}
await mkdir(dst,{recursive:true});
const host=await startWorkbench({directory:join(dst,'session'),registryDirectory:join(dst,'registry'),port:0});
const request=async(path,body)=>{
  const response=await fetch(host.url+'/api'+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+host.token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;
};
console.log('Evidence directory',dst);
try {
  if(mode==='local')await listenLoopback(preview);
  for (const {site,plan,change:[file,old,replacement]} of trials) {
    const root=join(dst,site),directory=mode==='build'?join(root,'dist'):root;
    await mkdir(directory,{recursive:true});
    for (const filename of [plan.entry,...plan.assets])await writeFile(join(directory,filename),await readFile(join(source,site,filename)),{flag:'wx'});
    if(mode==='build')await writeFile(join(root,'source.txt'),'Isolated test build for '+site,{flag:'wx'});
    let target=mode==='local'?{...plan,mode,entry:'http://127.0.0.1:'+preview.address().port+'/'+site+'/'+plan.entry,assets:[]}:
      mode==='build'?{...plan,mode,buildDirectory:'dist',assets:[]}:plan;
    const baseline=await readFile(join(directory,file),'utf8');
    assert.ok(baseline.includes(old));
    let project;
    const run=async(parent)=>{
      const start=Date.now();
      if(!project||mode==='source')project=await request('/source-projects',{directory:root,...(project?{id:project.id,expectedRevision:project.revision}:{})});
      const auth={expectedRevision:project.revision,scopeHash:project.scope.scopeHash,snapshotId:project.snapshot.id,confirmed:true};
      if(mode==='build')auth.buildHash=(await request('/projects/'+project.id+'/browser-build',{...auth,buildDirectory:'dist'})).hash;
      if(mode==='local')auth.localConsent=target.entry;
      if(fromText&&!parent){
        const {mapProposal,assembleIntent}=await import('../apps/ui/src/browserIntent.ts');
        const q=await request('/projects/'+project.id+'/browser-intent',{
          expectedRevision:auth.expectedRevision,scopeHash:auth.scopeHash,snapshotId:auth.snapshotId,
          input:{kind:'manual',text:requirements[site]}
        });
        assert.deepEqual(q.issues,[]);
        const {actions,assertion,...entry}=target;
        const generated=assembleIntent({...entry,actions:[]},q,mapProposal(q,[],{}).map(m=>m.target),true);
        assert.ok(generated);
        assert.deepEqual(generated.actions,actions);
        assert.deepEqual(generated.assertion,assertion);
        assert.equal(generated.additionalAssertions,undefined);
        target=generated;
      }
      const imported=Date.now()-start;
      const record=await request('/projects/'+project.id+'/browser-runs',{
        ...auth,requestId:randomUUID(),...(parent?{parentRunId:parent.id}:{plan:target})});
      const {status,reason,observed,sourceHash,planHash,screenshotHash,id,parentRunId,browserVersion,elapsedMs,blocked}=record;
      if(fromText)assert.equal(record.plan.intent.text,requirements[site]);
      results.push({site,mode,...(fromText?{input:requirements[site],matchesReference:true}:{}),status,reason,observed,sourceHash,planHash,screenshotHash,id,parentRunId,browserVersion,elapsedMs,blocked,importMs:imported});
      console.log(site,status,reason,observed,elapsedMs+'ms');
      await writeFile(join(dst,'results.json'),JSON.stringify(results,null,2)+'\n');
      return record;
    };
    const good=await run();
    await writeFile(join(directory,file),baseline.replace(old,replacement));
    const broken=await run(good);
    await writeFile(join(directory,file),baseline);
    const fixed=await run(broken);
    const previous=await request('/projects/'+project.id+'/browser-runs');
    assert.deepEqual(previous,[fixed,broken,good]);
    assert.equal(good.planHash,broken.planHash);
    assert.equal(broken.planHash,fixed.planHash);
    assert.equal(fixed.parentRunId,broken.id);
    assert.notEqual(good.sourceHash,broken.sourceHash);
    assert.equal(good.sourceHash,fixed.sourceHash);
  }
  for (const site of trials.map(t=>t.site)){
    const rows=results.filter(row=>row.site===site);
    assert.deepEqual(rows.map(row=>row.status),['pass','fail','pass']);
    assert.ok(rows.every(row=>row.screenshotHash));
  }
} finally {
  if(preview.listening)await new Promise(resolve=>preview.close(resolve));
  await host.close();
}
