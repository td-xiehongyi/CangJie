// Opt-in offline Windows check. From the source root after npm run check.
// Keep the verified delivery pristine. Rebuild a different copy and import
// its server, use its packaged example, then run its own CLI against it.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {cp,mkdir,mkdtemp,readFile,realpath,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {promisify} from 'node:util';
import {buildPackage,verifyPackage} from '../../scripts/package.mjs';
import {approvalArgs,openJointTest,route} from '../helpers/joint.mjs';

const root=resolve('output/ui-refresh');
await mkdir(root,{recursive:true});
const stage=await mkdtemp(join(root,'delivery-inventory-'));
const packaged=await buildPackage(),manifest=await verifyPackage(packaged);
const runtime=join(stage,'领料验收 Windows');
console.log({stage,packaged});
await cp(packaged,runtime,{recursive:true,errorOnExist:true,force:false});
await verifyPackage(runtime);
const cache=process.env.CANGJIE_PACKAGE_NPM_CACHE??resolve('.local-tools/npm-cache');
const npm=process.env.npm_execpath??join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
async function invoke(args){
  const {stdout}=await promisify(execFile)(process.execPath,args,{cwd:runtime,windowsHide:true,timeout:190000,
    env:{...process.env,npm_config_offline:'true',npm_config_cache:cache},maxBuffer:2*1024*1024});
  return stdout;
}
await invoke([npm,'ci','--offline','--ignore-scripts','--no-audit','--no-fund','--cache',cache]);
await invoke([npm,'run','check']);
const load=path=>import(pathToFileURL(join(runtime,path)).href);
const {startWorkbench}=await load('apps/host/dist/api.js');
const {inventoryExample}=await load('packages/contracts/dist/joint.js');
const {jointRepair,repairMarkdown}=await load('packages/contracts/dist/repair.js');
const require=createRequire(join(runtime,'apps/host/package.json'));
for(const dep of ['express','playwright-core','@website-verification/contracts/repair']){
  const file=await realpath(require.resolve(dep));
  assert.ok(file.startsWith(runtime+join('/')),dep+' resolved outside delivery');
}
const s=await openJointTest(stage,undefined,startWorkbench);
const save=(name,data)=>writeFile(join(stage,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
try{
  const p=await s.index(join(runtime,'samples/materials'));
  const first=await s.run(p,await s.preview(p,{expectation:inventoryExample()}));
  await save('first.json',first);
  assert.equal(first.status,'pass',first.reason);
  assert.equal(first.checks.length,40);
  assert.equal(first.receipts.at(-1).result.db.stock,7);
  const pre=await s.preview(p,{parentRunId:first.id});
  const grant=await s.api(route(p)+'grants',{...approvalArgs(p),approval:pre.approval,permission:'retest',confirmed:true});
  try{
    const path=join(stage,randomUUID()+'.grant.json');
    await writeFile(path,JSON.stringify(grant),{flag:'wx',mode:0o600});
    const result=JSON.parse(await invoke(['scripts/jianshi.mjs','verify','--ci','--grant',path]));
    assert.equal(result.state,'completed');
    assert.equal(result.result.parentRunId,first.id);
    assert.equal(result.result.planHash,first.planHash);
    const again=await s.poll(p,result.result.runId);
    assert.notEqual(again.instanceId,first.instanceId);
    assert.equal(again.status,'pass');
    assert.deepEqual(result.result,jointRepair(again));
    assert.equal((await s.api(route(p)+'runs')).length,2);
    await save('again.json',again);
    await save('ci.json',result);
    await writeFile(join(stage,'repair.md'),repairMarkdown(result.result),{flag:'wx'});
    await verifyPackage(packaged);
    const report={verifiedAt:new Date().toISOString(),node:process.version,files:manifest.files.length,
      manifestSha256:createHash('sha256').update(await readFile(join(packaged,'delivery-manifest.json'))).digest('hex'),
      build:'npm ci --offline + npm run check',first:first.id,again:again.id,planHash:first.planHash,
      passed:result.result.passed,total:result.result.total,cliExit:0};
    await save('smoke.json',report);
    console.log(report);
  }finally{await s.api(route(p)+'grants/'+grant.id+'/revoke',{});}
}finally{await s.host.close();}
