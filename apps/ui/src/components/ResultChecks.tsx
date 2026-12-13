import {useState,type ReactNode} from 'react';
import {CircleCheck, CircleHelp, CircleX, Eye} from 'lucide-react';
import {ruleNames,ruleDescriptions,statusNames,friendlyError,type Data} from '../api/client';
import {ruleExpectedText} from '../businessNames';
import {differenceFor,groupedChecks,resultFieldLabel,type CheckOutcome} from '../reportEvidence';
import styles from './Results.module.css';

const outcomes = {
 fail:{Icon:CircleX,title:'失败',note:'实际行为与预期不一致'},
 unknown:{Icon:CircleHelp,title:'证据不足',note:'尚不能判断，请核对缺少的证据'},
 pass:{Icon:CircleCheck,title:'通过',note:'已验证符合本条规则的预期。'},
 observe:{Icon:Eye,title:'仅观察',note:'保留观察，尚未判断对错'}
};

export function Outcome({kind,count}:{kind:CheckOutcome;count?:number}){
 const {Icon,title}=outcomes[kind];
 return <span className={styles.outcome} data-outcome={kind}><Icon size={17} aria-hidden/>{count!=null?count+' 项':''}{title}</span>;
}

function Differences({check,verdicts,mapping}:{check:Data;verdicts:Data[];mapping?:Data}){
 return <div className="result-differences">{verdicts.map(v=>{
  const d=differenceFor(check,v,mapping);
  return <section className="finding" key={v.assertionRef} data-verdict={v.status} aria-label={d.field+'的结果差异'}>
   <h5>{d.field} · {statusNames[v.status]??v.status}</h5>
   <dl className={styles.values}>
    <div><dt>预期</dt><dd>{d.expected}</dd></div>
    <div><dt>操作后／实际观察</dt><dd>{d.actual}</dd></div>
   </dl>
   {d.before!=='不适用（按指定值检查）'&&<p className="fine">操作前 · {d.before}</p>}
   {v.status==='inconclusive'&&<p className="warning">证据不足，局部值无法证明通过或失败。</p>}
   <details>
    <summary>查看差异来源</summary>
    <p>检查依据：{v.assertionRef}</p><p>字段来源：{d.source}</p>
    <p>证据引用：{v.evidenceRefs?.join('、')||'未取得'}</p>
    <p>判定原因：{friendlyError(v.reasonCode)}</p>
    <pre>{JSON.stringify(check.observations.filter((o:Data)=>o.evidenceRefs.some((ref:string)=>v.evidenceRefs?.includes(ref))),null,2)}</pre>
   </details>
  </section>;
 })}</div>;
}

function EvidenceTrail({check,run}:{check:Data;run:Data}){
 if (!check.actions?.length) return null;
 return <section className={styles.trail} aria-label="执行证据">
   <h4>证据链</h4>
   <ol>{check.actions.map((a:Data)=>{
     const operation=run.plan?.mapping?.operations?.find((m:Data)=>m.operationId===a.operationId);
     const observations=check.observations.filter((o:Data)=>o.actionId===a.actionId);
     return <li key={a.actionId}>
       <span>{a.stepId}</span>
       <code>{operation?operation.method+' '+operation.path:a.operationId}</code>
       <span>{!observations.length?'未取得观察':observations.map((o:Data)=>o.transportStatus==='ok'?
         o.acceptance==='accepted'?'已受理':o.acceptance==='rejected'?'已拒绝':'受理状态未知':
         o.transportStatus==='timeout'?'请求超时':'请求出错').join('、')}</span>
     </li>;
   })}</ol>
 </section>;
}

export default function ResultChecks({run,children}:{run:Data;children?:ReactNode}){
 const groups=groupedChecks(run).filter(g=>g.checks.length);
 const [active,setActive]=useState<string>();
 const rows=groups.flatMap(group=>group.checks.map((check:Data)=>({check,kind:group.kind})));
 const selected=rows.find(row=>row.check.rule.id===active)??rows[0];
 if(!selected)return <>{children}</>;
 const {check:c,kind}=selected;
 const {Icon,note}=outcomes[kind];
 const differences=c.verdicts.filter((v:Data)=>v.status!=='pass');
 const passed=c.verdicts.filter((v:Data)=>v.status==='pass');
 const mapping=run.plan?.mapping;
 const describe=(value:string)=>{
   if(value==='submitted title persists')return '提交的'+resultFieldLabel('title',mapping)+'应正确保存';
   if(value==='only title changes to requested value')return '仅将'+resultFieldLabel('title',mapping)+'改为本次请求的内容';
   if(value==='priority unchanged')return resultFieldLabel('priority',mapping)+'不变';
   return ruleExpectedText(value);
 };
 const expectation=[...(c.rule.expectedChanges??[]),...(c.rule.invariants??[])].map(describe).join('；')||ruleDescriptions[c.rule.id]||'未记录，请核对原始规则';
 const field=kind==='fail'&&differences.find((v:Data)=>v.status==='fail');
 const difference=field&&differenceFor(c,field,mapping);
 const heading=difference&&difference.source!=='未取得对应断言值'?difference.field+'与预期不一致':note;
 return <div className={styles.layout}>
  <aside className={styles.checks} aria-label="本轮检查">
   <h3>本轮检查</h3>
   {groups.map(group=><section key={group.kind} aria-label={group.title+'的检查'}>
    {group.checks.map((check:Data)=><button key={check.rule.id} aria-pressed={check.rule.id===c.rule.id}
      aria-controls="check-detail" onClick={()=>setActive(check.rule.id)}>
      <strong>{ruleNames[check.rule.id]??check.rule.id}</strong><Outcome kind={group.kind}/>
    </button>)}
   </section>)}
  </aside>
  <article key={c.rule.id} id="check-detail" className={styles.detail} data-outcome={kind} aria-labelledby="check-title">
    <h2 id="check-title" aria-live="polite"><Icon size={24} aria-hidden/>{heading}</h2>
    <p>{expectation}</p>
    {c.notExecuted?<p className="notice">本轮计划包含这项检查，但尚未执行，不能记为通过。</p>:c.mode==='observe'?
      <p className="notice">规则待确认，只保留观察，不作通过或失败判定。</p>:<>
      {kind==='unknown'&&<p className="notice">请核对查询完整性、身份和接口映射。</p>}
      <Differences check={c} mapping={mapping} verdicts={differences}/>
      {passed.length>0&&<details><summary>查看通过项的结果对照</summary><Differences check={c} mapping={mapping} verdicts={passed}/></details>}
    </>}
    <EvidenceTrail check={c} run={run}/>
    <details>
      <summary>查看原始证据与规则版本</summary>
      {!!c.verdicts.length&&<details><summary>查看逐项判定</summary>{c.verdicts.map((v:Data)=><p key={v.assertionRef} className={v.status==='fail'?'error':v.status==='pass'?'success':'muted'}>{statusNames[v.status]} · {v.assertionRef} · {friendlyError(v.reasonCode)}</p>)}</details>}
      {!c.notExecuted&&<details><summary>本轮请求与实际观察（{c.observations.length}）</summary><pre>{JSON.stringify({actions:c.actions,observations:c.observations},null,2)}</pre></details>}
      <details><summary>查看检查方案版本与来源</summary><p>{c.templateRef?.id??'未记录'} @ {c.templateRef?.version??'未记录'}</p>
        <p>方案摘要：{c.templateRef?.hash??'未记录'}</p><p>原始预期：{[...(c.rule.expectedChanges??[]),...(c.rule.invariants??[])].join('；')}</p>
        <p>规则来源：{c.rule.ruleRef?[c.rule.ruleRef.projectId,c.rule.ruleRef.id,'v'+c.rule.ruleRef.version].join(' / '):'本次运行中保存的规则定义'}</p>
      </details>
    </details>
    {children}
  </article>
 </div>;
}
