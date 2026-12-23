import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Camera,CheckCircle2,Clock3,Download,FileText,HelpCircle,RotateCcw,XCircle} from 'lucide-react';
import type {Json} from '@website-verification/contracts';
import {
  jointReport,roleLabel,runSites,jointStates,jointReasons,syncLabel,retestDelta,policyLabel,
  type JointRun,type JointRow,type JointReceipt,type JointSample,type JointCheck
} from '@website-verification/contracts/joint';
import {api,download,type CommonProps} from '../api/client';
import {jointRepair,repairMarkdown} from '@website-verification/contracts/repair';
import JointGrant from './JointGrant';
import InventoryTrace from './InventoryTrace';
import styles from './Joint.module.css';

function Handoff({run}:{run:JointRun}){
  const [open,show]=useState(false);
  const data=open?jointRepair(run):undefined;
  const report=data?repairMarkdown(data):'';
  return <details onToggle={e=>show(e.currentTarget.open)}>
    <summary>查看修复交接与复现步骤</summary>
    {data&&<>
      <p>包含测试输入、请求路径和观察值。请先核对内容，原图与运行授权留在本机。</p>
      <div className="actions">
        <button className="btn" onClick={()=>download(run.id+'-repair.md',report,'text/markdown')}>下载修复说明</button>
        <button className="btn" onClick={()=>download(run.id+'-repair.json',data)}>下载结构化交接 JSON</button>
      </div>
      <pre className={styles.json}>{report}</pre>
    </>}
  </details>;
}
import {IntentMapping} from './JointIntent';

const value=(v:Json|undefined)=>v===undefined?'未取得':typeof v==='string'?v||'空字符串':JSON.stringify(v);
const record=(v:Json|undefined):Record<string,Json>=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
const state=(v:Json|undefined)=>v==='closed'?'已关闭':v==='open'?'打开':value(v);
const classes={pass:'success',fail:'error',inconclusive:'warning',interrupted:'warning'} as const;

function Image({run,name}:{run:JointRun;name:string}){
  const result=useQuery<{image:string}>({queryKey:['joint-image',run.projectId,run.id,name],retry:false,
    queryFn:({signal})=>api('/projects/'+run.projectId+'/joint-runs/'+run.id+'/images/'+name,undefined,'GET',signal)});
  if(result.isError)return <p role="alert" className="error">截图缺失或未通过散列校验。</p>;
  return result.data?<a download={name+'.png'} href={result.data.image}>
    <img className={styles.image} src={result.data.image} alt={'本机截图 · '+name}/>保存此图</a>:<p>正在核对截图…</p>;
}
function Pictures({run,receipt}:{run:JointRun;receipt:JointReceipt}){
  const [choice,setChoice]=useState('');
  if(!receipt.images?.length)return null;
  return <div className={styles.pictures}>
    {receipt.images.map(m=>{
      const [when,tab]=m.name.split('-');
      const label=({hold:'变更前',original:'原页面',measured:run.plan.sync.mode==='refresh'?'刷新后':'采样后'} as Record<string,string>)[when];
      const section=({detail:'详情',open:'打开列表',closed:'关闭列表',page:'保留页',saved:'提交后',form:'填入后',view:'列表页'} as Record<string,string>)[tab];
      return <button key={m.name} className="btn" aria-pressed={choice===m.name} onClick={()=>setChoice(choice===m.name?'':m.name)}>
        <Camera size={15}/>{label&&section?label+' · '+section:m.name==='blocked'?'非成员页面':run.plan.site==='language'&&section?section+'截图':'查看截图'}
      </button>;
    })}
    {choice&&<Image name={choice} run={run}/>}
  </div>;
}

function Samples({run,receipt,samples}:{run:JointRun;receipt:JointReceipt;samples:JointSample[]}){
  const [choice,setChoice]=useState<number>();
  const sync=run.plan.sync;
  const end=sync.mode==='within'?samples.findLastIndex(s=>s.elapsedMs<=sync.ms):samples.length-1;
  const index=choice??Math.max(0,end),selected=samples[index]??samples[0];
  const values=record(selected.values),gitea=run.plan.site==='gitea';
  const fields=[['web','页面'],['api','接口'],['db','数据库']];
  const lists=values.apiLists;
  const plan=run.plan;
  const label=(k:string)=>plan.site==='language'?plan.bindings.find(b=>b.field===k)?.term??k:k;
  const baseline=record(values.retained);
  const actor=(name?:string)=>plan.site==='language'?plan.people.find(p=>p.username===name)?.name+' ('+name+')':name;
  function apiIds(i:number){
    return Array.isArray(lists)&&Array.isArray(lists[i])?value(lists[i].map(item=>record(item).id)):value(undefined);
  }
  const results=run.checks.filter(c=>c.stage==='synchronize');
  const diff=results.filter(c=>c.status==='fail').length;
  return <section className={'card '+styles.sampling} aria-label="同步采样">
    <div className={styles.toolbar}>
      <h3>同一记录的三处读数</h3>
      <span className={diff?'error':'muted'}>{receipt.error?'采样未能完成':diff?diff+' 项同步差异':syncLabel(sync)}</span>
    </div>
    {receipt.observer&&<p>写入账号 {actor(receipt.identity?.api)}　页面观察账号 {actor(receipt.observer.web)}</p>}
    {plan.site==='language'&&typeof baseline.field==='string'&&<p>从 {value(baseline.from)} 保留同一标签页，变更前的{label(baseline.field)}为“{value(record(baseline.web)[baseline.field])}”。</p>}
    <p>从写入回执起计，保留 {samples.length} 组观察。{sync.mode==='refresh'?'原页读数仅供对照，按主动刷新后的读数判定。':
      sync.mode==='within'?'同一组读数须在时限内全部符合。超时后的采样仅供对照。':'只用写入后的首次原页读数判定。'}</p>
    <label className={styles.history}>显示采样
      <select aria-label="显示采样" value={index} onChange={e=>setChoice(Number(e.target.value))}>
        {samples.map((s,i)=><option key={i} value={i}>
          {s.elapsedMs} ms · {s.reloaded?'刷新后':'原页面'}{sync.mode==='within'&&s.elapsedMs>sync.ms?' · 时限外':i===end&&!receipt.error?' · 判定取样':''}
        </option>)}
      </select>
    </label>
    <div className={styles.sources}>
      {fields.map(([source,title])=>{
        const row=record(values[source]);
        return <div key={source}>
          <small>{title}</small>{run.plan.site==='language'?<>
            <strong>#{value(row.id)}</strong>{run.plan.display.map(k=><span key={k} className={row[k]!==record(values.db)[k]?styles.different:undefined}>
              {label(k)}　{value(row[k])}</span>)}
          </>:<><strong>{value(row.title)}</strong>
          <span>{state(row.state??row.attribute)} · {value(row.id)}</span>
          {row.owner!==undefined&&<span>归属　{value(row.owner)}</span>}</>}
        </div>;
      })}
    </div>
    {gitea&&<div className={styles.lists}>
      <p>打开列表　页面 {value(values.open)}　接口 {apiIds(0)}　数据库 {value(values.dbOpen)}</p>
      <p>关闭列表　页面 {value(values.closed)}　接口 {apiIds(1)}　数据库 {value(values.dbClosed)}</p>
      <p>打开与关闭计数　两页分别为 {value(values.tabs)}　接口 {value(values.apiCounts)}　数据库 {value(values.counts)}</p>
    </div>}
    <Pictures run={run} receipt={receipt}/>
    <details><summary>逐次采样与时间</summary><pre>{JSON.stringify(samples,null,2)}</pre></details>
  </section>;
}
function Condition({title,item}:{title:string;item?:JointCheck}){
  if(!item)return <p className="muted">{title} · 未判定</p>;
  return <details className={styles.condition}>
    <summary><span className={classes[item.status]}>{jointStates[item.status]}</span>　{title}</summary>
    {item.status==='inconclusive'&&<p>本项未取得完整证据。{item.reason}</p>}
    {item.comparisons.map((pair,i)=><div className={styles.pair} key={i}>
      <code>{pair.field}</code>
      <span><small>预期{pair.reference?' · '+pair.reference:''}</small>{value(pair.expected)}</span>
      <span><small>实际</small>{value(pair.observed)}</span>
    </div>)}
    <p className="fine">证据指纹　{item.evidence.join('　')}</p>
  </details>;
}
function Stages({run}:{run:JointRun}){
  const [only,setOnly]=useState(false);
  return <section className={'card '+styles.groupList}>
    <div className={styles.toolbar}>
      <h3>流程与判定依据</h3>
      <label className="check"><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/>只看未通过项</label>
    </div>
    {only&&run.status==='pass'&&!run.running&&<p>本轮所有条件都已通过。</p>}
    {run.stages.map((stage,i)=>{
      const actual=run.checks.filter(c=>c.stage===stage.id);
      const count=actual.filter(c=>c.status==='pass').length;
      if(only&&count===stage.conditions.length)return null;
      const fail=actual.some(c=>c.status==='fail');
      return <details key={stage.id}>
        <summary><span>{String(i+1).padStart(2,'0')}</span> {stage.label}
          <small className={fail?'error':count===stage.conditions.length?'success':''}>{count} / {stage.conditions.length} 通过</small>
        </summary>
        {stage.conditions.map(c=>{
          const v=actual.find(entry=>entry.id===c.id);
          return only&&v?.status==='pass'?null:<Condition key={c.id} title={c.title} item={v}/>;
        })}
        {stage.steps.map(s=>{
          const r=run.receipts.find(x=>x.step===s.id);
          return <details key={s.id}><summary>{roleLabel(run.plan,s.role)} · {s.label} {r?.link?' · #'+r.link.id:''}</summary>
            {r?<>{r.error&&<p role="alert" className="error">{jointReasons[r.error]??r.error}</p>}
              <p>页面账号 {r.identity?.web??'未核实'}　接口账号 {r.identity?.api??'未核实'}　数据库账号 {r.identity?.database??'未核实'}</p>
              {r.result.matchedTitle===true&&r.result.sharedMessage===true&&r.result.exposed===false&&
                <p>标题与仓库的通用错误提示重名。已核对两处拒绝信息相同，未发现工单字段或正文。</p>}
              {r.link&&<p>取值来自 {r.link.from}　编号 {r.link.id}</p>}
              <Pictures run={run} receipt={r}/><pre>{JSON.stringify(r,null,2)}</pre></>:<p>未执行</p>}
          </details>;
        })}
      </details>;
    })}
  </section>;
}
type Props={run:JointRun;rows:JointRow[];busy:boolean;select:CommonProps['select'];stop:()=>void;retest:()=>void};
export default function JointResults({run,rows,busy,select,stop,retest}:Props){
  const parent=rows.find(r=>r.id===run.parentRunId);
  const count=run.stages.flatMap(s=>s.conditions).length,total=run.stages.flatMap(s=>s.steps).length;
  const done=run.receipts.length,passed=run.checks.filter(c=>c.status==='pass').length;
  const delta=retestDelta(parent,run);
  const failed=new Set(run.checks.filter(c=>c.status==='fail').map(c=>c.id));
  const failure=failed.size;
  const current=run.stages.flatMap(s=>s.steps)[done];
  const measure=run.receipts.find(r=>r.step==='change');
  const Icon=run.running?Clock3:run.status==='pass'?CheckCircle2:run.status==='fail'?XCircle:HelpCircle;
  return <>
    <article className={'card '+styles.summary} aria-label="本轮联合结果">
      <div className={styles.toolbar}>
        <h2 className={run.running?'':classes[run.status]}><Icon size={23}/> {run.running?'验收进行中':jointStates[run.status]}</h2>
        <strong>{passed} / {count} 通过</strong>
      </div>
      <p>{runSites[run.plan.site]}　·　{policyLabel(run.plan)}</p>
      {run.labVersion&&<p>运行使用的测试版本　{run.labVersion.catalogHash.slice(0,12)} · 第 {run.labVersion.revision} 次启用</p>}
      {run.ruleRef&&<p>运行依据　已确认项目规则 v{run.ruleRef.version} · {run.ruleRef.contentHash.slice(0,12)}</p>}
      {run.running?<div role="status">
        <progress max={total} value={done}/>
        <p>{done} / {total} 个动作　{!run.instanceId?'准备独立测试服务…':current?roleLabel(run.plan,current.role)+' · '+current.label:'正在关闭服务并核对证据…'}</p>
        <button className="btn" onClick={stop}>取消本次联验</button>
      </div>:<>
        <p>{failure} 条差异　{count-passed-failure} 条证据不足或未完成　{run.stopped?'本轮服务已关闭':'未取得服务关闭回执'}</p>
        {!!failure&&<details className={styles.failures}><summary>查看 {failure} 条差异</summary>
          <ul>{run.stages.flatMap(stage=>stage.conditions.filter(c=>failed.has(c.id)).map(c=>
            <li key={c.id}>{stage.label} · {c.title}</li>))}</ul>
        </details>}
        {run.reason&&<p className="notice warning">{jointReasons[run.reason]??run.reason}</p>}
        {run.parentRunId&&<div className="info-strip">
          {parent?.planHash===run.planHash?<p>同一方案 · {jointStates[parent.status]} → {jointStates[run.status]} · {parent.sourceHash===run.sourceHash?'来源版本相同':'项目文件已更新'}</p>:<p>原方案缺失或版本不同，不能直接比较。</p>}
          {delta&&<p>已消除 {delta.resolved}　仍有差异 {delta.persistent}　新增回归 {delta.regressed}　原差异未能复核 {delta.unconfirmed}
            {delta.nowVerified>0&&'　本次补证通过 '+delta.nowVerified}</p>}
          {parent&&<button className="text-button" onClick={()=>select(run.projectId,parent.id,'joint-results')}>查看原联验记录</button>}
        </div>}
        <div className="actions">
          <button className="btn primary" disabled={busy} onClick={retest}><RotateCcw size={16}/>核对原方案并复测</button>
          <button className="btn" onClick={()=>download(run.id+'.md',jointReport(run),'text/markdown')}><FileText size={16}/>下载联验报告</button>
          <button className="btn" onClick={()=>download(run.id+'.json',run)}><Download size={16}/>保存证据记录</button>
        </div>
        <Handoff run={run}/>
        <JointGrant projectId={run.projectId} runId={run.id} disabled={busy}/>
      </>}
      {run.plan.site==='language'&&<IntentMapping plan={run.plan} run={run}/>}
      {run.plan.site==='inventory'&&<InventoryTrace plan={run.plan} planning={run.planning} run={run}/>}
      <details><summary>环境与版本</summary><p>运行 {run.id}</p><p>独立实例 {run.instanceId??'未启动'} · Edge {run.browser??'未启动'}</p>
        <p>方案 SHA-256　{run.planHash}</p><p>来源 SHA-256　{run.sourceHash}</p>
        {run.labVersion&&<p>版本 {run.labVersion.id}　清单 SHA-256　{run.labVersion.catalogHash}</p>}
        {run.ruleRef&&<p>规则 {run.ruleRef.id}　内容 SHA-256　{run.ruleRef.contentHash}</p>}
        <p>仅验证所选流程和合成数据。未作正式审核，不代表生产环境或容量结论。</p></details>
    </article>
    {measure?.samples?.length?<Samples run={run} samples={measure.samples} receipt={measure}/>:null}
    <Stages run={run}/>
  </>;
}
