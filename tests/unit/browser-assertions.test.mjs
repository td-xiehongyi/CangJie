import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBrowserPlan} from '../../apps/host/dist/browser/plan.js';
import {browserReport} from '../../packages/contracts/dist/browser.js';

const final={by:'id',name:'amount',type:'text',expected:'1'};
const plus={...final,relation:'increase'};
const plan={title:'检查数量',entry:'index.html',assets:[],actions:[{type:'click',by:'button',name:'添加'}],assertion:plus};

test('legacy plans keep their exact JSON and final-only meaning',()=>{
 const legacy={...plan,assertion:final};
 assert.equal(JSON.stringify(validateBrowserPlan(legacy)),JSON.stringify(legacy));
 const report=browserReport({plan:legacy,evidence:[],manifest:[],before:'1',observed:'1',status:'pass',reason:'MATCH'});
 assert.match(report,/实际 "1"/);
 assert.match(report,/仅核对最终值/);
});

test('strict relation definitions require valid parameters, actions and bounded conditions',()=>{
 const ok={...plan,additionalAssertions:[{by:'id',name:'who',type:'value',relation:'unchanged'},
  {...final,type:'checked',from:'false',expected:'true',relation:'transition'}]};
 assert.deepEqual(validateBrowserPlan(ok),ok);
 for(const invalid of [
   {...plan,actions:[]},{...plan,additionalAssertions:[]},{...plan,additionalAssertions:Array(8).fill(final)},
   {...plan,additionalAssertions:[{...final,by:'id',name:'bad id'}]},
   {...plan,additionalAssertions:[{...plus,expected:'0'}]},
   {...plan,additionalAssertions:[{...plus,expected:'1',script:'code'}]}
 ])assert.throws(()=>validateBrowserPlan(invalid));
 for(const assertion of [
  {...final,from:'0'},{...final,relation:'bogus'},{...final,relation:'transition'},
  {...final,relation:'transition',from:'1'},{...plus,type:'includes'},{...plus,type:'checked'},
  {...plus,type:'count',expected:'1.5'},{...plus,relation:'unchanged'},{...plus,from:'1'},
  {...plus,expected:'-1'},{...plus,expected:'0.0'},{...plus,expected:'1e3'},{...plus,expected:'12 件'},
  {...plus,expected:undefined},{...plus,relation:'transition',from:' '},
  {...final,type:'checked',relation:'transition',from:'checked',expected:'true'}
 ])assert.throws(()=>validateBrowserPlan({...plan,assertion}));
});

test('change checks use exact decimal arithmetic, reject malformed input and never invent a baseline',async()=>{
 const {evaluateCheck}=await import('../../apps/host/dist/browser/assertions.js');
 for(const [assertion,before,after,status,expected] of [
  [{...final,type:'checked',from:'false',expected:'true',relation:'transition'},'false','true','pass','true'],
  [{...plus,type:'count',relation:'decrease'},'1',undefined,'unknown',undefined],
  [{...plus,type:'count'},'2','3','pass','3'],
  [{...final,type:'includes',expected:'成功'},undefined,'提交成功','pass','成功'],
  [{type:'value',relation:'unchanged'},' ',' ','unknown',undefined],
  [plus,'0','1','pass','1'],[plus,'1','1','fail','2'],[plus,'2','3','pass','3'],
  [plus,'0','2','fail','1'],[plus,'0','1.00','pass','1'],
  [{...plus,expected:'0.2'},'0.1','0.3','pass','0.3'],
  [{...plus,relation:'decrease',expected:'0.25'},'0.1','-0.15','pass','-0.15'],
  [plus,'9007199254740993','9007199254740994','pass','9007199254740994'],
  [plus,undefined,'1','unknown',undefined],[plus,'2 件','3 件','unknown',undefined],
  [plus,'1','2 元','unknown','2'],[plus,'1',undefined,'unknown','2'],
  [final,'1','1','pass','1'],[final,undefined,'1','pass','1'],
  [{...final,relation:'transition',from:'0'},'1','1','unknown','1'],
  [{...final,relation:'transition',from:'0'},'0','0','fail','1'],
  [{...final,relation:'transition',from:'0'},'0','1','pass','1'],
  [{type:'value',relation:'unchanged'},'X','X','pass','X'],
  [{type:'value',relation:'unchanged'},'X','Y','fail','X']
 ]){
   const c=evaluateCheck(assertion,before,after);
   assert.deepEqual([c.status,c.expected],[status,expected],JSON.stringify({assertion,before,after}));
 }
});
