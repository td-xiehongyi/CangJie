import {readdirSync} from 'node:fs';
import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
// Exercise the real verification script's dispatch without launching builds.
// This checks runner configuration, not whether any suite passes.
test('full verification includes state regressions and retains individual deadlines inside the complete suite budget',async()=>{
  const calls=[];
  mock.module('node:child_process',{namedExports:{spawnSync(executable,args,options){calls.push({executable,args,options});return {status:0}}}});
  const argv=process.argv;process.argv=[process.execPath,'scripts/verify.mjs','all'];
  try{await import('../../scripts/verify.mjs?runner-regression')}finally{process.argv=argv}
  const tests=calls.find(c=>c.args.includes('--test'));assert.ok(tests);
  assert.ok(tests.args.includes('tests/unit/discovery-state-race.test.mjs'));
  assert.ok(tests.args.includes('tests/integration/novice-entry.test.mjs'));
  assert.ok(tests.args.includes('--experimental-test-module-mocks'));
  assert.ok(tests.args.includes('tests/integration/browser-engine.test.mjs'));
  assert.ok(tests.args.includes('--test-timeout=180000'));
  assert.equal(tests.options.timeout,1800000);
  const inventory=['browser','contracts','integration','unit'].flatMap(group=>
    readdirSync('tests/'+group).filter(file=>file.endsWith('.test.mjs')).map(file=>'tests/'+group+'/'+file));
  assert.deepEqual(tests.args.filter(arg=>arg.endsWith('.test.mjs')).sort(),inventory.sort(),
    'all must include every Node test file exactly once');
});
