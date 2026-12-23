import {Download} from 'lucide-react';
import type {InventoryPlan,JointPlanning,JointRun} from '@website-verification/contracts/joint';
import {download} from '../api/client';
import styles from './Joint.module.css';

export default function InventoryTrace({plan,planning,run}:{plan:InventoryPlan;planning?:JointPlanning;run?:JointRun}){
  const [,start,submit,,forbid,decision]=plan.ir.steps;
  const stages=['initial','submit','repeat','forbid','decide','confirm'];
  const sourceLabels=['页面','接口','原表'];
  // Render the recorded verdicts. A missing comparison is not a new failure.
  const diffs=new Map<string,unknown>();
  for(const check of run?.checks??[]){
    if(check.status!=='fail')continue;
    for(const c of check.comparisons)if(c.observed!==c.expected)diffs.set(c.field,c.expected);
  }
  const columns={stock:'库存',count:'笔数',state:'状态',quantity:'数量',owner:'申请人',id:'编号'};
  const labels=['期初','提交','重发','无权操作','审批','申请人回读'];
  const value=(v:unknown)=>typeof v==='string'||typeof v==='number'?String(v):'—';
  return <section className={styles.mapping} aria-label="领料审批与库存">
    <div className={styles.toolbar}>
      <strong>业务检验 IR v2 · {submit.record}</strong>
      <button className="text-button" onClick={()=>download('领料审批-'+(planning?.irHash.slice(0,12)??'v2')+'.json',plan.ir)}>
        <Download size={15}/>保存 IR 文件</button>
    </div>
    <p>使用同一请求编号重发一次，仍只有 1 笔。{forbid.actor}尝试{forbid.decision}应返回 403，状态和库存都不变。</p>
    <div className={styles.stockFlow}>
      <div><small>预期流转</small><strong>待审核 → {decision.state}</strong></div>
      <div><small>预期库存</small><strong>{start.before}{decision.decision==='批准'?' − '+submit.quantity+' = '+decision.after:' 保持不变'}</strong></div>
    </div>
    <p className={'fine '+styles.stockPeople}>{plan.people.map(p=><span key={p.role}>{p.name} · {p.username}</span>)}</p>
    {run&&<div className={styles.stockTable}><table aria-label="各步骤的回执与三端读数">
      <thead><tr><th>动作</th><th>回执</th><th>页面</th><th>接口</th><th>原表</th></tr></thead>
      <tbody>{stages.map((step,i)=>{
        const r=run.receipts.find(v=>v.step===step);
        const wrongCode=diffs.has(step+'.code');
        return <tr key={step}><th scope="row">{labels[i]}</th><td data-label="回执" className={wrongCode?styles.different:undefined}>{value(r?.result.code)}
          {wrongCode&&<small>应为 {value(diffs.get(step+'.code'))}</small>}</td>
          {['web','api','db'].map((k,index)=>{
            const src=r?.result[k] as Record<string,unknown>|undefined;
            const expected=Object.entries(columns).flatMap(([field,label])=>{
              const path=step+'.'+k+'.'+field;
              return diffs.has(path)?[label+'应为 '+value(diffs.get(path))]:[];
            });
            const bad=expected.length>0;
            return <td key={k} data-label={sourceLabels[index]} className={bad?styles.different:undefined}>
              {!src?r?'未取到':'未执行':<>{bad&&<strong>{expected.join('，')}</strong>}{i>0&&<span>#{value(src.id)} · {value(src.state)}</span>}
                <span>库存 {value(src.stock)} · {value(src.count)} 笔</span>
                {i>0&&<small>{value(src.owner)} · 数量 {value(src.quantity)}</small>}</>}
            </td>;
          })}</tr>;
      })}</tbody>
    </table></div>}
    <details><summary>原文、接入清单与 IR 指纹</summary>
      <ol>{plan.lines.map((line,i)=><li key={i}>{line}</li>)}</ol>
      <p>IR SHA-256　{planning?.irHash}</p><pre className={styles.json}>{JSON.stringify(plan.adapter,null,2)}</pre>
    </details>
  </section>;
}
