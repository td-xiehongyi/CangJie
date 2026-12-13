import {useEffect,useState} from 'react';
import {ArrowDown, ArrowUp, CheckCheck, FileCode2, MonitorPlay, Plus, X} from 'lucide-react';
import {
  browserActions,browserAssets,browserExpectations,browserLimits,browserLocate,
  type BrowserAction,type BrowserAttempt,type BrowserExpectation,type BrowserPlan,type BrowserTarget
} from '@website-verification/contracts/browser';
import type {Data} from '../api/client';
import styles from './Browser.module.css';

const cartPractice:BrowserPlan={
 title:'加入购物车后数量增加一件',entry:'jianshi-cart.html',assets:[],
 actions:[{type:'click',by:'button',name:'加入购物车'}],
 assertion:{type:'text',by:'id',name:'cart-count',expected:'1'}
};

type FileInfo={path:string;bytes:number};
type Props={
  initial?:BrowserPlan; onEdit:(plan:BrowserPlan)=>void;
  project:Data; history:BrowserAttempt[]; busy:boolean; execute:(plan:BrowserPlan)=>void;
};
function Target({target,change,count=false}:{target:BrowserTarget;change:(value:Partial<BrowserTarget>)=>void;count?:boolean}){
 return <>
   <label className="field">定位方式
     <select value={target.by} onChange={e=>change({by:e.target.value as BrowserTarget['by']})}>
       {Object.entries(browserLocate).map(([value,label])=><option key={value} value={value}>{label}</option>)}
     </select>
   </label>
   <label className="field">目标名称
     <input required value={target.name} maxLength={160} autoComplete="off" placeholder={target.by==='id'?'例如 result，不含 #':target.by==='button'?'例如 加入清单':browserLocate[target.by]} onChange={e=>change({name:e.target.value})}/>
   </label>
   {!count&&<label className="field">序号
     <input value={target.position??''} type="number" min={1} max={100} placeholder="唯一" onChange={e=>change({position:e.target.value?Number(e.target.value):undefined})}/>
   </label>}
 </>;
}

export function Consent({checked,onChange,disabled=false}:{checked:boolean;onChange:(value:boolean)=>void;disabled?:boolean}){
  return <label className="check"><input type="checkbox" disabled={disabled} checked={checked} onChange={e=>onChange(e.target.checked)}/>
    我确认这些文件可信，允许用合成数据在本机 Edge 中运行本轮步骤并保存页面截图
  </label>;
}

export default function BrowserEditor({project,history,busy,execute,initial,onEdit}:Props){
 const files:FileInfo[]=(project.sourceSnapshot?.files??[]).filter((f:FileInfo)=>browserAssets.test(f.path));
 const entries=files.filter(f=>/\.html$/i.test(f.path));
 const [plan,setPlan]=useState<BrowserPlan>(()=>initial??({
   title:'',entry:entries.find(f=>f.path==='index.html')?.path??entries[0]?.path??'',assets:[],actions:[],
   assertion:{by:'id',name:'',type:'text',expected:''}
 }));
 const [consent,setConsent]=useState(false);
 const [reuse,setReuse]=useState('');
 useEffect(()=>setConsent(false),[project.sourceRevision]);
 const update=(next:Partial<BrowserPlan>)=>{
   const edited={...plan,...next};
   setConsent(false);setPlan(edited);onEdit(edited);
 };
 const changeAction=(index:number,action:BrowserAction)=>update({actions:plan.actions.map((a,i)=>i===index?action:a)});
 const move=(i:number,delta:number)=>{
   const actions=plan.actions.slice();const [item]=actions.splice(i,1);actions.splice(i+delta,0,item);update({actions});
 };
 const selected=[plan.entry,...plan.assets];
 const selectedBytes=files.filter(f=>selected.includes(f.path)).reduce((n,f)=>n+f.bytes,0);
 const missing=selected.filter(path=>!files.some(f=>f.path===path));
 const disabled=busy||!consent||!!missing.length||selectedBytes>browserLimits.bytes||selected.length>browserLimits.files;
 const check=plan.assertion;
 const templates=history.filter((r,i)=>history.findIndex(other=>other.planHash===r.planHash)===i);
 if(!entries.length)return <div className="notice">当前范围中没有 HTML 入口。请重新导入含有可直接打开页面的项目。</div>;
 return <form className={styles.layout} onSubmit={e=>{e.preventDefault();if(!disabled){setConsent(false);execute(plan);}}}>
  <fieldset className={'card '+styles.editor} disabled={busy}>
    <div className="card-header"><h2>编排页面操作</h2><span>本地页面 · 不调用模型</span></div>
    <p>选择可直接打开的 HTML 页面。用点击、填写或回车重现业务，再核对页面实际显示的结果。</p>
    {entries.some(e=>e.path===cartPractice.entry)&&<div className="info-strip">
      <strong>购物车练习</strong>
      <p>点一次“加入购物车”，预期总数为 1。载入后请核对步骤并自行确认运行。</p>
      <button className="btn" type="button" onClick={()=>{setReuse('');update(structuredClone(cartPractice));}}>载入购物车练习</button>
    </div>}
    {!!templates.length&&<label className="field">复用历史检查方案
      <select value={reuse} onChange={e=>{
        const id=e.target.value,next=templates.find(r=>r.id===id);
        setReuse(id);if(next)update(structuredClone(next.plan));
      }}><option value="">选择已有方案</option>{templates.map(r=><option key={r.id} value={r.id}>{r.plan.title} · {r.planHash.slice(0,8)}</option>)}</select>
    </label>}
    {reuse&&<p className="fine">已载入历史定义，可在此编辑后另建检查。要保持原方案并关联复测，请从结果页开始。</p>}
    <div className="form-grid">
      <label className="field">检查名称<input required value={plan.title} maxLength={80} placeholder="例如 新增清单项" onChange={e=>update({title:e.target.value})}/></label>
      <label className="field">页面入口<select value={plan.entry} onChange={e=>update({entry:e.target.value,assets:plan.assets.filter(a=>a!==e.target.value)})}>
        {!entries.some(e=>e.path===plan.entry)&&<option value={plan.entry}>已缺失 · {plan.entry}</option>}
        {entries.map(f=><option key={f.path}>{f.path}</option>)}
      </select></label>
    </div>
    <details className={styles.files}>
      <summary><FileCode2 size={16}/> 同时允许读取的页面资源 · 已选 {plan.assets.length} 项</summary>
      <p>勾选本页依赖的 HTML、CSS 和 JavaScript 文件。未勾选的文件和外部地址无法载入。</p>
      <div>{files.filter(f=>f.path!==plan.entry).map(f=><label key={f.path} className="check">
        <input type="checkbox" checked={plan.assets.includes(f.path)} onChange={e=>update({assets:e.target.checked?[...plan.assets,f.path]:plan.assets.filter(v=>v!==f.path)})}/>
        {f.path} · {(f.bytes/1024).toFixed(1)} KiB
      </label>)}</div>
      {!!missing.length&&<button type="button" className="btn" onClick={()=>update({assets:plan.assets.filter(v=>!missing.includes(v))})}>移除已缺失的资源</button>}
    </details>
    <div className={styles.section}>
      <h3>操作步骤</h3>
      <p className="fine">默认要求唯一目标。有重名元素时填序号，从 1 开始。只查看页面时可以不添加操作。</p>
      {plan.actions.map((action,i)=><fieldset key={i} className={styles.action}>
        <legend>第 {i+1} 步</legend>
        <div className={styles.controls}>
          <label className="field">操作<select value={action.type} onChange={e=>{
            const type=e.target.value as BrowserAction['type'];
            const {by,name,position}=action;
            changeAction(i,type==='fill'?{by,name,position,type,value:''}:{by,name,position,type});
          }}>{Object.entries(browserActions).map(([v,t])=><option value={v} key={v}>{t}</option>)}</select></label>
          <Target target={action} change={target=>changeAction(i,{...action,...target})}/>
        </div>
        {action.type==='fill'&&<label className="field">填写的测试值<input required type="text" autoComplete="off" value={action.value} maxLength={500} onChange={e=>changeAction(i,{...action,value:e.target.value})}/></label>}
        <div className={styles.tools}>
          <button className="text-button" type="button" disabled={!i} onClick={()=>move(i,-1)}><ArrowUp size={15}/>上移</button>
          <button className="text-button" type="button" disabled={i===plan.actions.length-1} onClick={()=>move(i,1)}><ArrowDown size={15}/>下移</button>
          <button className="text-button" type="button" onClick={()=>update({actions:plan.actions.filter((_,j)=>j!==i)})}><X size={15}/>移除步骤</button>
        </div>
      </fieldset>)}
      <button type="button" className="btn" disabled={plan.actions.length>=browserLimits.actions} onClick={()=>update({actions:[...plan.actions,{by:'button',type:'click',name:''}]})}><Plus size={16}/>添加操作</button>
    </div>
    <fieldset className={styles.section}>
      <legend><CheckCheck size={17}/> 核对业务预期</legend>
      <div className={styles.controls}>
        <label className="field">核对方式<select value={check.type} onChange={e=>{
          const type=e.target.value as BrowserExpectation['type'];
          update({assertion:{...check,type,expected:type==='checked'?'true':'',position:type==='count'?undefined:check.position}});
        }}>{Object.entries(browserExpectations).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
        <Target target={check} count={check.type==='count'} change={target=>update({assertion:{...check,...target}})}/>
      </div>
      <label className="field">预期结果
        {check.type==='checked'?<select value={check.expected} onChange={e=>update({assertion:{...check,expected:e.target.value}})}><option value="true">已勾选</option><option value="false">未勾选</option></select>:
          <input required maxLength={500} value={check.expected} autoComplete="off" type={check.type==='count'?'number':'text'} min={1} max={9999} onChange={e=>update({assertion:{...check,expected:e.target.value}})}/>}
      </label>
      <p className="fine">找不到目标、定位不唯一或结果不稳定时会标记证据不足。可见数量要求至少 1 个。</p>
    </fieldset>
  </fieldset>
  <aside className={'card '+styles.side}>
    <h2>运行准备</h2>
    <p><MonitorPlay size={18}/> Edge · 独立临时会话</p>
    <p>已选 {selected.length} 个文件 · {(selectedBytes/1024).toFixed(1)} KiB</p>
    <p>共 {plan.actions.length} 步 · {browserExpectations[check.type]} {check.expected||'待填写'}</p>
    <p className="fine">未运行的输入只在本标签页暂存，刷新后清空。</p>
    <p className="fine">仅检查页面行为。不会启动后端或核对数据库。页面脚本会运行，请只填合成数据，勿输入账号密码或密钥。</p>
    {!!missing.length&&<p role="alert" className="error">缺少 {missing.join('、')}</p>}
    {(selected.length>browserLimits.files||selectedBytes>browserLimits.bytes)&&<p className="notice">文件上限为 32 个，共 4 MiB。</p>}
    <Consent disabled={busy} checked={consent} onChange={setConsent}/>
    <button type="submit" className="btn primary" disabled={disabled}><MonitorPlay size={17}/>{busy?'正在检查…':'运行页面检查'}</button>
  </aside>
 </form>;
}
