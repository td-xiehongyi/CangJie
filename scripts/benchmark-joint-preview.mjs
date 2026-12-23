// Developer benchmark. Only index and preview an enrolled test copy. Never
// start the target, request a model or reuse a personal workbench.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {openJointTest,approvalArgs,route} from '../tests/helpers/joint.mjs';

const [lab,input,rounds='11']=process.argv.slice(2);
const count=Number(rounds);
assert(lab&&input&&Number.isInteger(count)&&count>=3&&count<=100,
  'Usage: node scripts/benchmark-joint-preview.mjs LAB VALID.txt [rounds]');
const valid=(await readFile(input,'utf8')).replace(/\r\n?/g,'\n');
const invalid='如果'+valid;
const out=resolve('output/ui-refresh');
await mkdir(out,{recursive:true});
const workbench=await openJointTest(await mkdtemp(join(out,'preview-bench-')));
try{
  const start=performance.now();
  const p=await workbench.index(resolve(lab));
  const indexMs=performance.now()-start;
  const url=route(p)+'preview',scope=approvalArgs(p);
  const samples={valid:[],invalid:[]};
  let planHash,irHash,sourceHash,files;
  for(let i=0;i<=count;i++){
    for(const kind of i%2?['invalid','valid']:['valid','invalid']){
      const begin=performance.now();
      const {status,data}=await workbench.request(url,{...scope,expectation:kind==='valid'?valid:invalid});
      const elapsed=performance.now()-begin;
      if(kind==='valid'){
        assert.equal(status,200,data.error);
        assert.equal(data.planning.origin,'local');
        assert.equal(data.planHash,planHash??=data.planHash);
        assert.equal(data.planning.irHash,irHash??=data.planning.irHash);
        assert.equal(data.sourceHash,sourceHash??=data.sourceHash);
        files=data.files;
      }else{
        assert.equal(status,400);
        assert.match(data.error,/^JOINT_LANGUAGE\|1\|/);
        assert(!data.approval);
      }
      if(i)samples[kind].push(+elapsed.toFixed(2));
    }
  }
  assert.deepEqual(await workbench.api(route(p)+'runs'),[]);
  const stats=values=>{
    const sorted=values.toSorted((a,b)=>a-b);
    return {medianMs:(sorted[Math.floor((count-1)/2)]+sorted[Math.floor(count/2)])/2,
      p95Ms:sorted[Math.ceil(count*.95)-1],samplesMs:values};
  };
  console.log(JSON.stringify({node:process.version,count,indexMs,files,planHash,irHash,sourceHash,
    valid:stats(samples.valid),invalid:stats(samples.invalid)},null,2));
}finally{await workbench.host.close();}
