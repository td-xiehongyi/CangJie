import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {listenLoopback} from '../../apps/host/dist/execution/ports.js';
import {localReader} from '../../apps/host/dist/browser/local.js';
import {validateBrowserPlan} from '../../apps/host/dist/browser/plan.js';
import {inspectPageEntry} from '../../apps/host/dist/browser/entries.js';
import {pageTeamSummary} from '../../apps/ui/src/reportEvidence.ts';

const base={title:'查看清单',actions:[],assets:[],entry:'index.html',assertion:{type:'text',by:'id',name:'total',expected:'5'}};
const build={...base,mode:'build',buildDirectory:'frontend/dist'};
const local={...base,mode:'local',entry:'http://127.0.0.1:4173/cart'};

test('only named build directories and explicit HTTP loopback entries are valid',()=>{
 for(const plan of [base,build,local,{...local,entry:'http://localhost:3000/'}])assert.deepEqual(validateBrowserPlan(plan),plan);
 for(const entry of ['https://127.0.0.1:4173/','http://127.1:5173/','http://[::1]:5173/','http://localhost:80/',
  'http://127.0.0.1:12345/../a','http://127.0.0.1:12345/%2e%2e/a','http://localhost:3000/abc?query=value',
  'http://127.0.0.1:11111/#frag','http://localhost:5173@127.0.0.1:9999','http://example.invalid:9000/',
  'file:///example','http://localhost:65536/','http://localhost:3000//other','http://localhost:3000/\\other'])
    assert.throws(()=>validateBrowserPlan({...local,entry}),entry);
 for(const plan of [{...build,buildDirectory:undefined},{...base,buildDirectory:'dist'},{...local,buildDirectory:'out'},
  {...build,assets:['app.js']},{...local,assets:['index.html']},{...base,mode:'remote'}, {...build,buildDirectory:'../dist'}])
   assert.throws(()=>validateBrowserPlan(plan));
 const summary=pageTeamSummary({plan:local,status:'pass',evidence:[],elapsedMs:55});
 assert.match(summary,/本机网站/);assert.doesNotMatch(summary,/127\.0|4173|\/cart|离线页面/);
});

test('entry inspection follows only statically resolvable in-scope dependencies and terminates on cycles',async()=>{
 const files=new Map([
  ['web/index.html','<!-- <script src="ignored.ts"></script> --><script type=module src="./js/start.js?v=4"></script><link href="/base.css" rel="stylesheet"><script type=module>import "./js/other.mjs"</script>'],
  ['web/js/start.js','import "./other.mjs";export {f} from "./deep.js"'],
  ['web/js/deep.js','export const f=()=>1;import "./start.js"'],
  ['web/js/other.mjs','export default 2'],['base.css','@import "./other.css";'],['other.css','body{color:#123}']
 ]);
 const inspect=()=>inspectPageEntry('web/index.html',async path=>files.get(path));
 const r=await inspect();
 assert.deepEqual(r.issues,[]);assert.deepEqual(r.dependencies.sort(),[...files.keys()].slice(1).sort());
 files.set('web/js/start.js','import "vue";import "./main.vue"');
 const kinds=(await inspect()).issues.map(x=>x.kind);
 assert(kinds.includes('compile'));
 files.set('web/index.html','<script src="https://example.invalid/x.js?key=testdata"></script><link rel=stylesheet href="missing.css">');
 const invalid=await inspect();
 assert.deepEqual(invalid.issues.map(x=>x.kind).sort(),['external','missing']);
 assert.doesNotMatch(JSON.stringify(invalid),/testdata/);
});

test('compiled JS distinguishes runtime header interpolation from embedded credentials',async()=>{
 const {sensitiveScript}=await import('../../apps/host/dist/browser/script-content.js');
 const dynamic='fetch("/check",{headers:{authorization:`Bearer ${requestToken}`}})';
 assert.equal(sensitiveScript(dynamic),false);
 assert.equal(sensitiveScript('const a={"Authorization":`Bearer ${x}`}'),false);
 for(const bad of [
   'const a={authorization:"Bearer syntheticValue"}',
   'const a={authorization:`Bearer ${"fixed"}`}',
   'const a={authorization:`Bearer prefix-${x}`}',
   dynamic+'; const secret="sensitiveMock"',
   dynamic+'; let x="sk-syntheticFixtureOnly"',
   'const a={authorization:`Bearer ${name+suffix}`}'
 ])assert.equal(sensitiveScript(bad),true);
});

test('local reader enforces response type, per-file, aggregate and request budgets without recording rejected data',async t=>{
 const controller=new AbortController();
 let requests=0;
 const service=createServer((req,res)=>{
   requests++;
   const path=req.url.split('?')[0];
   if(path==='/icon')return res.writeHead(200,{'Content-Type':'image/svg+xml'}).end('<svg/>');
   if(path==='/value')return res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}).end('{"quantity":3}');
   if(path==='/private')return res.writeHead(200,{'Content-Type':'application/json'}).end('{"data":"mock-hidden-value"}');
   if(path==='/download')return res.writeHead(200,{'Content-Type':'application/json','Content-Disposition':'attachment'}).end('{}');
   const size=path==='/too-big'?2097153:2097152;
   res.writeHead(200,{'Content-Type':'image/png'}).end(Buffer.alloc(size,1));
 });
 await listenLoopback(service);
 t.after(()=>new Promise(resolve=>{service.close(resolve);service.closeAllConnections()}));
 const entry='http://127.0.0.1:'+service.address().port+'/';
 function session(){
   const run={manifest:[],plan:{entry}};
   const reader=localReader(run,controller.signal,text=>text.includes('mock-hidden-value'));
   return {read:(path,kind='fetch')=>reader(new URL(path,entry),kind,'GET'),manifest:run.manifest};
 }
 const {read,manifest}=session();
 assert.equal((await read('value?preview=synthetic')).body.toString(),'{"quantity":3}');
 assert.equal((await read('icon','image')).mime,'image/svg+xml');
 await assert.rejects(read('private'),/SENSITIVE_OBSERVATION/);
 await assert.rejects(read('download'),/LOCAL_SITE_UNAVAILABLE/);
 await assert.rejects(read('icon','script'),/LOCAL_SITE_UNAVAILABLE/);
 await assert.rejects(read('too-big','image'),/LOCAL_RESOURCE_BLOCKED/);
 assert.equal(manifest.length,2);
 assert.doesNotMatch(JSON.stringify(manifest),/value|icon|preview|synthetic|quantity|mock-hidden/);
 const bytes=session();
 await bytes.read('large','image');await bytes.read('large','image');
 await assert.rejects(bytes.read('value'),/LOCAL_RESOURCE_BLOCKED/);
 assert.equal(bytes.manifest.length,2);
 const count=session();
 for(let i=0;i<32;i++)await count.read('value');
 const before=requests;
 await assert.rejects(count.read('value'),/LOCAL_RESOURCE_BLOCKED/);
 assert.equal(requests,before);assert.equal(count.manifest.length,32);
});
