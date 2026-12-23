import {isDeepStrictEqual} from 'node:util';
import {setTimeout as sleep} from 'node:timers/promises';
import type {Expr, Json, TemplateSpec} from '@website-verification/contracts';
import type {JointCheck,JointSample,SyncPolicy} from '@website-verification/contracts/joint';

export type Values=Record<string,Json>;
type Rows=Map<string,Values>;
type Comparison=JointCheck['comparisons'][number];
function read(expr:Expr,rows:Rows):Json|undefined{
  if(expr.op==='const')return expr.value;
  if(expr.op!=='field')throw new Error('JOINT_CORE');
  let x:Json|undefined=rows.get(expr.var);
  for(const k of expr.path){
    if(!x||typeof x!=='object'||Array.isArray(x)||!Object.hasOwn(x,k))return;
    x=x[k];
  }
  return x;
}
function label(expr:Expr){
  if(expr.op!=='field')throw new Error('JOINT_CORE');
  return [expr.var,...expr.path].join('.');
}
// For display and polling only. The core issues every final verdict.
export function comparisons(expr:Expr,rows:Rows):Comparison[]{
  if(expr.op==='all')return expr.args.flatMap(v=>comparisons(v,rows));
  if(expr.op!=='eq')throw new Error('JOINT_CORE');
  const [a,b]=expr.args as [Expr,Expr];
  return [{field:label(a),observed:read(a,rows),expected:read(b,rows),...(b.op==='field'?{reference:label(b)}:{})}];
}
export function syncReached(spec:TemplateSpec,values:Values){
  const items=spec.assertions.filter(a=>a.checkId==='synchronize');
  const fields=items.flatMap(a=>comparisons(a.expr,new Map([['change',values]])));
  return fields.length>0&&fields.every(f=>f.expected!==undefined&&f.observed!==undefined&&isDeepStrictEqual(f.observed,f.expected));
}
const monotonic={
  now:()=>performance.now(),
  wait:(ms:number,signal:AbortSignal)=>sleep(ms,undefined,{signal})
};
/** Time starts at receipt of the write response. Poll reads only, never repeat a write
 * or merge fields across samples. A late first success cannot establish timely success. */
export async function measure(
  policy:SyncPolicy,start:number,signal:AbortSignal,samples:JointSample[],
  observe:(reload:boolean)=>Promise<Values>,matches:(v:Values)=>boolean,clock=monotonic
):Promise<Values>{
  const take=async(reloaded:boolean)=>{
    signal.throwIfAborted();
    const values=await observe(reloaded);
    signal.throwIfAborted();
    const elapsedMs=Math.ceil(clock.now()-start);
    if(!Number.isSafeInteger(elapsedMs)||elapsedMs<0||elapsedMs<(samples.at(-1)?.elapsedMs??0))throw new Error('JOINT_CLOCK');
    samples.push({elapsedMs,reloaded,values});
    return {elapsedMs,values};
  };
  let current=await take(false);
  if(policy.mode==='immediate')return current.values;
  if(policy.mode==='refresh')return (await take(true)).values;
  // A non-matching sample just after the boundary corroborates the last
  // in-window observation. A hole near the deadline is inconclusive.
  let last:typeof current|undefined;
  for(;;){
    if(current.elapsedMs>policy.ms){
      if(!last||matches(current.values)||current.elapsedMs-policy.ms>500||
         policy.ms-last.elapsedMs>500)throw new Error('JOINT_CLOCK');
      return last.values;
    }
    if(matches(current.values)||current.elapsedMs===policy.ms)return current.values;
    last=current;
    await clock.wait(Math.min(150,Math.max(1,policy.ms-current.elapsedMs)),signal);
    current=await take(false);
  }
}
