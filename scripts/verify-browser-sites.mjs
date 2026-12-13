// Optional product trial. Supply only the seven public source files listed in
// docs/PRODUCTIZATION.md. No network fetches, installations or upstream edits.
import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {startWorkbench} from '../apps/host/dist/api.js';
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
const results=[];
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
  for (const {site,plan,change:[file,old,replacement]} of trials) {
    const directory=join(dst,site);
    await mkdir(directory,{recursive:true});
    for (const filename of [plan.entry,...plan.assets])await writeFile(join(directory,filename),await readFile(join(source,site,filename)),{flag:'wx'});
    const baseline=await readFile(join(directory,file),'utf8');
    assert.ok(baseline.includes(old));
    let project;
    const run=async(parent)=>{
      const start=Date.now();
      project=await request('/source-projects',{directory,...(project?{id:project.id,expectedRevision:project.revision}:{})});
      const imported=Date.now()-start;
      const record=await request('/projects/'+project.id+'/browser-runs',{
        expectedRevision:project.revision,scopeHash:project.scope.scopeHash,snapshotId:project.snapshot.id,
        confirmed:true,requestId:randomUUID(),...(parent?{parentRunId:parent.id}:{plan})});
      const {status,reason,observed,sourceHash,planHash,screenshotHash,id,parentRunId,browserVersion,elapsedMs,blocked}=record;
      results.push({site,status,reason,observed,sourceHash,planHash,screenshotHash,id,parentRunId,browserVersion,elapsedMs,blocked,importMs:imported});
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
} finally {await host.close();}
