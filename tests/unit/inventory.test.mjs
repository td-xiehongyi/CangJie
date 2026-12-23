import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inventoryExample} from '@website-verification/contracts/joint';
import {inventoryIntent,inventoryPlan} from '../../apps/host/dist/joint/inventory/intent.js';
import {inventoryId,inventoryProgram} from '../../apps/host/dist/joint/inventory/program.js';
import {readAdapter} from '../../apps/host/dist/joint/inventory/target.js';
import {languageSource} from '../../apps/host/dist/joint/language/chinese.js';
import {bindId} from '../../apps/host/dist/joint/engine.js';
const manifest=()=>JSON.parse(readFileSync('samples/materials/jianshi-node.json','utf8'));
const source=inventoryExample();
test('IR v2 retains ownership, replay count, denial, arithmetic and direct comparison as separate obligations',()=>{
  const a=inventoryIntent(source);
  assert.equal(a.ir.version,2);
  assert.deepEqual(inventoryIntent(source.replace('数量为3','数量为 3 ').replace('库存从10减少到7','库存从 10 减少到 7')).ir,a.ir);
  assert.throws(()=>inventoryIntent(source.replace('为10','为1 0')),/JOINT_LANGUAGE/);
  assert.throws(()=>inventoryIntent(source.replaceAll('领料单','领料 1 单')),/JOINT_LANGUAGE/);
  assert.deepEqual(a.ir.steps.map(s=>s.kind),['login','balance','submit','repeat','forbid','decide','compare']);
  assert.throws(()=>languageSource(source),/JOINT_LANGUAGE/);
  const b=inventoryIntent(source.replaceAll('申请人','领用人').replace('3，状态','10，状态').replace('减少到7','减少到0'));
  assert.equal(b.ir.steps[5].after,0);
  const plan=inventoryPlan(a,readAdapter(manifest())),program=inventoryProgram(plan);
  assert.equal(program.spec.assertions.length,40);
  assert.equal(program.spec.steps.length,9);
  assert.equal(new Set(program.spec.assertions.map(a=>a.id)).size,40);
  assert.notEqual(program.planHash,inventoryProgram(inventoryPlan(b,plan.adapter)).planHash);
  for(const [from,to] of [['审核员和旁观者','审核员和审核员'],['库存为10','库存为9'],['数量为3','数量为-1'],['数量为3','数量为11'],
    ['重复提交领料单','重复提交入库单'],['一次，仍','两次，仍'],['返回403','返回404'],['返回403','不返回403'],
    ['批准领料单，状态变为','驳回领料单，状态变为'],['库存从10减少到7','库存从10减少到8'],['库存从10减少到7','库存保持10'],
    ['状态和库存应一致','状态应一致'],['确认期初库存','仅当确认期初库存'],['旁观者尝试','审核员尝试']]){
    assert.throws(()=>inventoryIntent(source.replace(from,to)),/JOINT_LANGUAGE/,to);
  }
  assert.throws(()=>inventoryIntent(source+'执行任意内容。'),/JOINT_LANGUAGE/);
  assert.throws(()=>inventoryIntent(source.replace('申请人','访问令牌')),/JOINT_SENSITIVE/);
  assert.throws(()=>inventoryIntent(inventoryExample(true).replace('保持10','保持7')),/JOINT_LANGUAGE/);
});
test('the Express manifest only describes files, routes and identifiers, never executable commands, SQL or an oracle',()=>{
  assert.deepEqual(readAdapter(manifest()),manifest());
  for(const mutation of [
    a=>a.files.push('../private.ts'),a=>a.files.push('src/../serve.js'),a=>a.files.push('src/package.json'),
    a=>a.files.push('test/expected.ts'),a=>a.files.push('node_modules/pkg/index.js'),a=>a.files.push(a.entry.toUpperCase()),
    a=>a.entry='public/app.css',a=>a.start='shell',a=>a.expected=7,a=>a.routes.page='https://remote.invalid/',
    a=>a.routes.login='//remote.invalid',a=>a.routes.viewer='/outside?x=1',a=>a.routes.submit=a.routes.login,
    a=>a.routes.reject='/api/requests/{id}/{id}',a=>a.routes.approve='/api/review',a=>a.users.role='role /*',
    a=>a.requests.owner='id; DROP TABLE users',a=>a.stock.available=a.stock.table='sqlite_master',
    a=>a.requests.state=a.requests.owner,a=>a.stock.table=a.users.table,a=>a.stock.initial=8
  ]){
    const value=manifest();mutation(value);
    assert.throws(()=>readAdapter(value),/JOINT_NODE/);
  }
});
test('the approval target is bound to the unique, fully observed submission by this applicant',()=>{
  const identity={web:'jsflow1',api:'jsflow1',database:'jsflow1',userId:'jsflow1'};
  const login={role:'user1',step:'login_user1',complete:true,acceptance:'accepted',identity};
  const row={id:9,owner:'jsflow1',count:1};
  const submit={...login,step:'submit',result:{code:201,id:9,keyMatches:true,web:row,api:row,db:row}};
  const run={plan:{site:'inventory'},actors:{user1:'jsflow1'},receipts:[login,submit]};
  const action={stepId:'repeat',bindings:{origin:'submit'}};
  assert.deepEqual(bindId(action,run),{from:'submit',id:9});
  for(const change of [r=>r.receipts.push(submit),r=>r.receipts.shift(),r=>r.receipts[1].identity.api='other',
    r=>r.receipts[1].result.db.owner='other',r=>r.receipts[1].result.id=10,
    r=>r.receipts[1].result.keyMatches=false,r=>r.receipts[1].result.db.count=2,r=>r.receipts[1].error='STOP']){
    const altered=structuredClone(run);change(altered);
    assert.throws(()=>inventoryId(action,altered),/JOINT_BINDING/);
  }
  assert.throws(()=>inventoryId({...action,bindings:{origin:'other'}},run),/JOINT_BINDING/);
});
