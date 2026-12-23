// Opt-in Windows delivery check. After npm run check, run from the source root.
// The runtime is fresh, receives only production dependencies and is left intact
// for inspection alongside the separate clean delivery and developer resources.
import {buildPackage,buildDeveloperResources,verifyPackage} from '../../scripts/package.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,cpSync,existsSync,writeFileSync} from 'node:fs';
import {join,dirname,resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {chromium} from '@playwright/test';

const root=resolve('output/ui-refresh');
mkdirSync(root,{recursive:true});
const stage=mkdtempSync(join(root,'delivery-smoke-'));
const runtime=await buildPackage(),developerResources=await buildDeveloperResources();
const manifest=await verifyPackage(runtime);
const references=await verifyPackage(developerResources);
assert.equal(manifest.coreBuilt,true);
assert.equal(manifest.dependencies.engine,'typescript');
assert.equal(references.version,'reference-v2');
const directory=join(stage,'空白副本 Windows');
assert.ok(!existsSync(directory));
cpSync(runtime,directory,{recursive:true,errorOnExist:true,force:false});
assert.deepEqual(await verifyPackage(directory),manifest);
const npm=join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
execFileSync(process.execPath,[npm,'ci','--omit=dev','--ignore-scripts','--prefer-offline',...(process.env.CANGJIE_PACKAGE_NPM_CACHE?['--cache',process.env.CANGJIE_PACKAGE_NPM_CACHE]:[]),'--no-audit','--no-fund'],{cwd:directory,windowsHide:true});
const fromHost=createRequire(join(directory,'apps/host/dist/api.js'));
const dependencies=['express','ajv/dist/2020.js','playwright-core','typescript','@website-verification/contracts/schema','@website-verification/contracts/browser'];
function inside(path){const rel=relative(directory,path);return !isAbsolute(rel)&&!rel.startsWith('..');}
for(const dep of dependencies)assert.ok(inside(fromHost.resolve(dep)),dep+' resolved outside delivery');
assert.equal(existsSync(join(directory,'.local-tools/cangjie')),false);
assert.equal(existsSync(join(directory,'node_modules/vite')),false);
assert.equal(existsSync(join(directory,'tests/reference/suite-manifest.json')),false);
const {CoreClient}=await import(pathToFileURL(join(directory,'apps/host/dist/core/client.js')));
const {coreCommand}=await import(pathToFileURL(join(directory,'scripts/toolchain.mjs')));
const options=coreCommand();
assert.equal(options.executable,process.execPath);
assert.equal(options.args[0],join(directory,'apps/core/dist/main.js'));
const engine=new CoreClient(options);
const decisions=[];
try {
 for(const [id,failed,unknown,expected] of [['good',0,0,'pass'],['broken',1,0,'fail'],['missing',0,1,'unknown']]){
   const payload={operation:'loadDecision',failed,unknown,completed:true,targetReached:true,
     thresholdsConfirmed:true,generatorLimited:false,withinThresholds:true};
   const [reply]=await engine.send({schemaVersion:1,messageId:id,runId:id,kind:'start',payload});
   assert.equal(reply.payload.status,'completed');
   assert.deepEqual(reply.payload.data,{status:expected,higherLoadTested:false});
   decisions.push(reply.payload.data.status);
 }
} finally {await engine.close();}
const {startWorkbench}=await import(pathToFileURL(join(directory,'apps/host/dist/api.js')));
const host=await startWorkbench({port:0});
let browser;
try{
 browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 const errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 const click=(name)=>page.getByRole('button',{name,exact:true}).click();
 await page.goto(host.url);
 await click('创建购物车练习副本');
 await page.getByText(/购物车副本已准备/).waitFor();
 const created=await page.getByRole('textbox',{name:'项目目录',exact:true}).inputValue();
 assert.ok(inside(created));
 await click('导入源码');
 await click('检查页面交互');
 await click('载入购物车练习');
 await click('从业务预期生成');
 const original='点击 #add 后，#cart-count 增加 1';
 await page.getByLabel('业务预期原文').fill(original);
 await click('生成页面草稿');
 await page.getByRole('checkbox',{name:/我已核对原文/}).check();
 await click('填入页面方案');
 await page.getByText(/已关联预期 · 手动输入/).waitFor();
 assert.equal(await page.getByRole('button',{name:'运行页面检查',exact:true}).isDisabled(),true);
 await page.getByRole('checkbox',{name:/我确认这些文件可信/}).check();
 await click('运行页面检查');
 await page.locator('article[data-outcome=fail]').waitFor({timeout:42000});
 assert.deepEqual(await page.locator('article[data-outcome=fail] .difference-values dd').allTextContents(),['0','1','2']);
 await page.getByText('查看原始业务预期').click();
 await page.getByText(original,{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 const hash=createHash('sha256').update(readFileSync(join(runtime,'delivery-manifest.json'))).digest('hex');
 const report={verifiedAt:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,files:manifest.files.length,manifestSha256:hash,contracts:manifest.formatVersions,engine:manifest.dependencies.engine,developerResources:references.files.length,productionOnly:true,decisions,dependencies,edge:browser.version(),cartObservation:['0','1','2'],intent:original,webErrors:errors.length};
 writeFileSync(join(stage,'smoke.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({runtime,developerResources,stage,report}));
} finally{try{await browser?.close();}finally{await host.close();}}
