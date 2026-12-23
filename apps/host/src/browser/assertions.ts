import {decimalPattern,type BrowserCheck,type BrowserExpectation} from '@website-verification/contracts/browser';

// Convert only bounded, plain decimal strings. Units, exponents and float rounding
// cannot silently change a business comparison.
const scale=10n**12n;
function decimal(value:string):bigint|undefined{
  if(!decimalPattern.test(value))return;
  const [whole,fraction='']=value.split('.');
  return BigInt(whole!+fraction.padEnd(12,'0'));
}
function display(amount:bigint){
  const abs=amount<0n?-amount:amount;
  const fraction=String(abs%scale).padStart(12,'0').replace(/0+$/,'');
  return (amount<0n?'-':'')+String(abs/scale)+(fraction?'.'+fraction:'');
}

export function resolveExpected(check:BrowserExpectation,before?:string):{expected?:string;issue?:string}{
  const {expected,relation}=check;
  if(!relation)return {expected};
  if(!before?.trim())return {issue:'BASELINE_UNAVAILABLE',expected:relation==='transition'?expected:undefined};
  if(relation==='transition')return before===check.from?{expected}:{expected,issue:'PRECONDITION_MISMATCH'};
  if(relation==='unchanged')return {expected:before};
  const initial=decimal(before),change=decimal(expected!);
  if(initial===undefined||change===undefined)return {issue:'INVALID_NUMBER'};
  const target=relation==='increase'?initial+change:initial-change;
  if(check.type==='count'&&target<scale)return {issue:'UNOBSERVABLE_COUNT'};
  return {expected:display(target)};
}

export function evaluateCheck(check:BrowserExpectation,before?:string,observed?:string):BrowserCheck{
  const {expected,issue}=resolveExpected(check,before);
  const observation={before,expected,observed};
  const unknown=(reason:string):BrowserCheck=>({...observation,status:'unknown',reason});
  if(issue)return unknown(issue);
  if(observed===undefined)return unknown('TARGET_UNAVAILABLE');
  if(!observed||expected===undefined)return unknown('INVALID_OBSERVATION');
  const numeric=check.relation==='increase'||check.relation==='decrease';
  const actual=numeric?decimal(observed):observed;
  if(actual===undefined)return unknown('INVALID_NUMBER');
  const matches=typeof actual==='bigint'?display(actual)===expected:
    check.type==='includes'?actual.includes(expected):actual===expected;
  return {...observation,status:matches?'pass':'fail',reason:matches?'MATCH':'MISMATCH'};
}
