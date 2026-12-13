import {useState} from 'react';
import {ruleNames,type Data} from '../api/client';
import {comparableLoads} from '../reportEvidence';
import styles from './LoadInsights.module.css';

const pct=(n:number)=>Number((n*100).toFixed(2))+'%';
const ms=(n:number)=>Math.round(n)+' ms';
const stable=(record:Data)=>['completed','blocked','interrupted'].includes(record.status);


function Measure({title,value,limit,format}:{title:string;value:number;limit?:number;format:(v:number)=>string}){
 const over=limit!=null&&value>limit;
 const max=Math.max(value,limit??0,0.0001);
 return <div className={styles.measure}>
   <div><strong>{title}</strong><span className={over?'error':''}>{format(value)}{limit!=null?' / '+format(limit):''}</span></div>
   {limit!=null&&<progress max={max} value={value} data-over={over} aria-label={title} aria-valuetext={format(value)}/>}
   <small>{limit==null?'未设阈值':over?'本次汇总值高于阈值':'本次汇总值未超阈值'}</small>
 </div>;
}

export default function LoadInsights({load:l,history}:{load:Data;history:Data[]}){
 const [selected,select]=useState('');
 const previous=history.filter(other=>other.projectId===l.projectId&&other.id!==l.id&&other.startedAt<l.startedAt&&stable(other));
 const other=previous.find(row=>row.id===selected);
 const m=l.metrics,t=l.target;
 if(!m||!t)return null;
 const expected=t.rate*t.durationSeconds;
 // Settlement counts both phases. Never infer preflight from the requested
 // target size, since a stopped generator may have dispatched fewer checks.
 const s=l.settlement;
 const total=s?s.passed+s.failed+s.unknown:undefined;
 const preflight=l.status==='completed'&&Number.isSafeInteger(total)&&Number.isSafeInteger(m.started)&&total>=m.started
   ?total-m.started:undefined;
 const comparable=comparableLoads(other,l);
 return <section className={styles.insights} aria-label="目标负载指标">
   <div className={styles.header}>
     <strong>{t.rate} 次/秒 × {t.durationSeconds} 秒</strong>
     <span>目标阶段完成 {m.completed} / {expected} 次</span>
   </div>
   <progress max={expected||1} value={m.completed} aria-label="已完成的目标检查"/>
   {m.completed>0?<>
     <div className={styles.pair}>
       {m.distribution?.samples||(!m.byRule&&m.p95Ms>0)?
        <Measure title="P95 完成等待" value={m.p95Ms} limit={t.latencyMs} format={ms}/>:
        <p className="fine">尚无完整计时，无法判断延迟。</p>}
       <Measure title="未通过比例" value={m.errorRate} limit={t.errorRate} format={pct}/>
     </div>
     {m.distribution&&<p>耗时样本 {m.distribution.samples} 个 · P50 {ms(m.distribution.p50Ms)} · P99 {ms(m.distribution.p99Ms)}</p>}
     <p className="fine">统计目标阶段已结束的检查，包含执行错误和未知结果。阈值对照只说明汇总值，最终结论以执行和结算记录为准。</p>
     {!!m.byRule?.length&&<details>
       <summary>按检查项查看负载表现</summary>
       <div className="table-scroll" tabIndex={0}><table>
         <thead><tr><th>检查项</th><th>已完成</th><th>通过</th><th>失败</th><th>未知</th><th>P95</th></tr></thead>
         <tbody>{m.byRule.map((row:Data)=><tr key={row.ruleId}>
           <td>{ruleNames[row.ruleId]??row.ruleId}</td>
           <td>{row.completed}</td><td>{row.passed}</td><td>{row.failed}</td><td>{row.unknown}</td>
           <td>{row.p95Ms!=null?ms(row.p95Ms):'—'}</td>
         </tr>)}</tbody>
       </table></div>
     </details>}
   </>:<p className="fine">尚无完成样本，不能判断延迟和错误比例。</p>}
   <p className="fine">目标阶段已派发 {m.started??'—'} 次，业务动作 {m.businessRequests??'—'} 次，核对动作 {m.verificationRequests??'—'} 次。压测端丢弃 {l.generator?.dropped??'—'} 次。</p>
   {stable(l)&&s&&<p className="fine">
     <strong>{preflight!=null?`全部结算 ${total} 次（含 ${preflight} 次预检）`:'全部结算（含预检）'}</strong>
     {' · '}通过 {s.passed??'—'}，失败 {s.failed??'—'}，未知 {s.unknown??'—'}。
   </p>}
   {stable(l)&&previous.length>0&&<details>
     <summary>对照之前的负载记录</summary>
     <label className="field">选择同项目的历史记录
       <select value={selected} onChange={e=>select(e.target.value)}>
         <option value="">选择基线</option>
         {previous.map(row=><option key={row.id} value={row.id}>{new Date(row.startedAt).toLocaleString('zh-CN')} · {row.id.slice(0,8)}</option>)}
       </select>
     </label>
     {other&&(comparable?<p>同一源码、身份、数据基线、方案和目标下，P95 从 {ms(other.metrics.p95Ms)} 变为 {ms(m.p95Ms)}，未通过比例从 {pct(other.metrics.errorRate)} 变为 {pct(m.errorRate)}。环境波动仍会影响结果。</p>:
       <p className="notice">两次条件不同、基线信息不全或负载样本不完整，不能直接比较。</p>)}
   </details>}
 </section>;
}
