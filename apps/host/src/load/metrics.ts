import type {LedgerEntry} from './ledger.js';

const durations=(items:LedgerEntry[])=>items.flatMap(e=>typeof e.durationMs==='number'&&Number.isFinite(e.durationMs)&&e.durationMs>=0?[e.durationMs]:[]).sort((a,b)=>a-b);
const percentile=(ordered:number[],p:number)=>ordered[Math.max(0,Math.ceil(ordered.length*p)-1)];
function summarize(entries:LedgerEntry[]){
  const times=durations(entries);
  return {
    completed:entries.length,
    passed:entries.filter(e=>e.status==='pass').length,
    failed:entries.filter(e=>e.status==='fail').length,
    unknown:entries.filter(e=>e.status==='unknown').length,
    p95Ms:percentile(times,.95)??null
  };
}
export function metrics(entries:LedgerEntry[],breakdown=true){
  const target=entries.filter(e=>e.phase==='target'),done=target.filter(e=>e.status!=='running'),times=durations(done);
  const actions=target.flatMap(e=>e.actions),observations=target.flatMap(e=>e.observations);
  const groups=new Map<string,LedgerEntry[]>();
  if(breakdown)for(const e of done){
    const items=groups.get(e.ruleId)??[];
    items.push(e);groups.set(e.ruleId,items);
  }
  return {started:target.length,completed:done.length,p95Ms:percentile(times,.95)??0,
    ...(breakdown&&times.length?{distribution:{samples:times.length,p50Ms:percentile(times,.5)!,p99Ms:percentile(times,.99)!}}:{}),
    ...(breakdown?{byRule:Array.from(groups,([ruleId,items])=>({ruleId,...summarize(items)}))}:{}),
    // Includes uncertainty and execution errors; expected permission rejection is not an error.
    errorRate:done.length?done.filter(e=>e.status!=='pass').length/done.length:0,
    businessRequests:actions.filter(a=>a.operationId!=='query').length,verificationRequests:actions.filter(a=>a.operationId==='query').length,
    businessExecutionMs:target.flatMap(e=>e.actionTimings??[]).filter(a=>a.operationId!=='query').reduce((sum,a)=>sum+a.elapsedMs,0),
    verificationMs:target.flatMap(e=>e.actionTimings??[]).filter(a=>a.operationId==='query').reduce((sum,a)=>sum+a.elapsedMs,0),
    unknownResponses:observations.filter(o=>o.acceptance==='unknown'||o.transportStatus!=='ok').length};
}
