import {useEffect,useState} from 'react';
import {ArrowDown, ArrowUp, CheckCheck, FileCode2, MonitorPlay, Plus, X} from 'lucide-react';
import {
  browserActions,browserAssets,browserExpectations,browserLimits,browserLocate,browserRelations,
  allowedRelation,describeExpectation,planExpectations,positiveAmount,localEntry,browserMode,
  type BrowserAuthorization,type BrowserBuild,type BrowserPick,
  type BrowserAction,type BrowserAttempt,type BrowserExpectation,type BrowserPlan,type BrowserTarget
} from '@website-verification/contracts/browser';
import type {Data} from '../api/client';
import styles from './Browser.module.css';
import {usePageEntry,pageIssue,browserAuthorization} from '../browserInputs';
import BuildReview from './BuildReview';
import BrowserRecorder,{type PreviewPage} from './BrowserRecorder';
import BrowserPlans from './BrowserPlans';
import BrowserIntentPanel,{type IntentRule} from './BrowserIntentPanel';

const cartPractice:BrowserPlan={
 title:'加入购物车后数量增加一件',entry:'jianshi-cart.html',assets:[],
 actions:[{type:'click',by:'button',name:'加入购物车'}],
 assertion:{type:'text',by:'id',name:'cart-count',relation:'increase',expected:'1'}
};

type FileInfo={path:string;bytes:number};
type Props={
  initial?:BrowserPlan; onEdit:(plan:BrowserPlan)=>void;preview:PreviewPage;
  project:Data; versions:IntentRule[]; history:BrowserAttempt[]; busy:boolean; execute:(plan:BrowserPlan,authorization:BrowserAuthorization)=>void;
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

function ExpectedValue({check,field,label,change}:{
  check:BrowserExpectation;field:'from'|'expected';label:string;change:(value:string)=>void;
}){
 const value=check[field]??'';
 return <label className="field">{label}
   {check.type==='checked'?<select value={value} onChange={e=>change(e.target.value)}>
     <option value="true">已勾选</option><option value="false">未勾选</option>
   </select>:<input required maxLength={500} value={value} autoComplete="off"
     type={check.type==='count'?'number':'text'} min={1} max={9999} onChange={e=>change(e.target.value)}/>}
 </label>;
}

function Condition({check,index,change,remove}:{
  check:BrowserExpectation;index:number;change:(check:BrowserExpectation)=>void;remove?:()=>void;
}){
 const {type,relation}=check;
 const amounts=relation==='increase'||relation==='decrease';
 function reset(nextType:BrowserExpectation['type'],nextRelation?:BrowserExpectation['relation']){
   const {by,name,position}=check;
   change({by,name,position:nextType==='count'?undefined:position,type:nextType,relation:nextRelation,
     from:nextRelation==='transition'?(nextType==='checked'?'false':''):undefined,
     expected:nextRelation==='unchanged'?undefined:nextType==='checked'?'true':''});
 }
 return <fieldset className={styles.action}>
   <legend>条件 {index+1}</legend>
   <div className={styles.controls}>
     <label className="field">核对方式<select value={type} onChange={e=>reset(e.target.value as BrowserExpectation['type'])}>
       {Object.entries(browserExpectations).map(([v,t])=><option key={v} value={v}>{t}</option>)}
     </select></label>
     <Target target={check} count={type==='count'} change={target=>change({...check,...target})}/>
   </div>
   <div className="form-grid">
     <label className="field">比较方式
       <select value={relation??''} onChange={e=>reset(type,(e.target.value||undefined) as BrowserExpectation['relation'])}>
         <option value="">仅核对最终值</option>
         {Object.entries(browserRelations).filter(([key])=>allowedRelation(type,key as keyof typeof browserRelations))
           .map(([key,label])=><option key={key} value={key}>{label}</option>)}
       </select>
     </label>
     {relation==='transition'&&<ExpectedValue check={check} field="from" label="要求的操作前状态"
       change={from=>change({...check,from,...(type==='checked'?{expected:String(from!=='true')}:{})})}/>}
     {relation!=='unchanged'&&<ExpectedValue check={check} field="expected" label={amounts?'变化量':relation==='transition'?'操作后状态':'预期结果'}
       change={expected=>change({...check,expected,...(type==='checked'&&relation==='transition'?{from:String(expected!=='true')}:{})})}/>}
   </div>
   <p className="fine">{amounts?'输入正数，不带单位。将操作前的数字按指定变化量计算后与操作结果比较。':
     relation==='transition'?'操作前必须与起始状态一致，否则不会执行操作。':relation==='unchanged'?'比较全部操作前后的值是否相同。':
     '仅检查最终显示的结果。要证明发生了变化，请选择其他比较方式。'}</p>
   {remove&&<div className={styles.tools}><button type="button" className="text-button" onClick={remove}><X size={15}/>移除条件 {index+1}</button></div>}
 </fieldset>;
}

export function Consent({checked,onChange,disabled=false,plan}:{checked:boolean;onChange:(value:boolean)=>void;disabled?:boolean;plan:BrowserPlan}){
  return <label className="check"><input type="checkbox" disabled={disabled} checked={checked} onChange={e=>onChange(e.target.checked)}/>
    <span className="break">{plan.mode==='local'?'我确认这是可信的测试网站，允许本轮访问 '+plan.entry+' 和同源 GET 资源，在 Edge 中运行并保存截图。':
      '我确认这些文件可信，允许用合成数据在本机 Edge 中运行本轮步骤并保存页面截图'}</span>
  </label>;
}

export default function BrowserEditor({project,versions,history,busy,execute,initial,onEdit,preview}:Props){
 const files:FileInfo[]=(project.sourceSnapshot?.files??[]).filter((f:FileInfo)=>browserAssets.test(f.path));
 const entries=files.filter(f=>/\.html$/i.test(f.path));
 const first=entries.find(f=>f.path==='index.html')?.path??entries[0]?.path??'';
 const [plan,setPlan]=useState<BrowserPlan>(()=>initial??({
   title:'',entry:first,assets:[],actions:[],
   assertion:{by:'id',name:'',type:'text',expected:''}
 }));
 const [consent,setConsent]=useState(false);
 const [planning,setPlanning]=useState(false);
 const [picks,setPicks]=useState<BrowserPick[]>([]);
 function togglePlanning(open:boolean){setConsent(false);setPlanning(open)}
 const [reuse,setReuse]=useState('');
 const [generation,setGeneration]=useState(0);
 const [build,setBuild]=useState<BrowserBuild>();
 const local=plan.mode==='local';
 const preflight=usePageEntry(project,!plan.mode?plan.entry:undefined);
 const needed=preflight.data?.dependencies.filter(f=>!plan.assets.includes(f))??[];
 const entryPaths=plan.mode==='build'?build?.entries??[]:entries.map(e=>e.path);
 useEffect(()=>{setConsent(false);setBuild(undefined)},[project.sourceRevision]);
 const replacePlan=(edited:BrowserPlan)=>{
   setConsent(false);setPlan(edited);onEdit(edited);
 };
 function loadPlan(value:BrowserPlan,reference=''){
   setPlanning(false);setReuse(reference);setBuild(undefined);setGeneration(n=>n+1);replacePlan(structuredClone(value));
 }
 const update=(next:Partial<BrowserPlan>)=>{
   // A manual change to the recorded actions starts a new, unapproved recording.
   if(next.actions)setGeneration(n=>n+1);
   const intent=Object.keys(next).every(k=>k==='title')?plan.intent:undefined;
   replacePlan({...plan,...next,intent});
 };
 const changeAction=(index:number,action:BrowserAction)=>update({actions:plan.actions.map((a,i)=>i===index?action:a)});
 const move=(i:number,delta:number)=>{
   const actions=plan.actions.slice();const [item]=actions.splice(i,1);actions.splice(i+delta,0,item);update({actions});
 };
 const selected=plan.mode==='build'?build?.manifest.map(f=>f.path)??[]:local?[]:[plan.entry,...plan.assets];
 const selectedBytes=(build?.manifest??files.filter(f=>selected.includes(f.path))).reduce((n,f)=>n+f.bytes,0);
 const missing=plan.mode?[]:selected.filter(path=>path&&!files.some(f=>f.path===path));
 const checks=planExpectations(plan);
 function setChecks(list:BrowserExpectation[]){
   update({assertion:list[0],additionalAssertions:list.length>1?list.slice(1):undefined});
 }
 const problem=!plan.actions.length&&checks.some(check=>check.relation)?'比较变化时请至少添加一步操作。':
   checks.some(c=>c.relation==='transition'&&c.from&&c.from===c.expected)?'转换前后的状态必须不同。':
   checks.some(c=>(c.relation==='increase'||c.relation==='decrease')&&c.expected&&!positiveAmount(c.expected))?
     '变化量必须为正数，最多 30 位整数和 12 位小数。':'';
 const ready=local?!!localEntry(plan.entry):plan.mode==='build'?!!build&&build.directory===plan.buildDirectory&&entryPaths.includes(plan.entry):
   !!preflight.data&&!preflight.isError&&!preflight.data.issues.length&&!needed.length&&entryPaths.includes(plan.entry);
 const inputReady=ready&&!missing.length&&selectedBytes<=browserLimits.bytes&&selected.length<=browserLimits.files;
 const disabled=busy||planning||!consent||!inputReady||!!problem;
 const recorderKey=JSON.stringify([generation,project.sourceRevision,plan.mode,plan.entry,plan.assets,plan.buildDirectory,build?.hash]);
 useEffect(()=>{setPicks([])},[recorderKey]);
 const firstEmpty=checks.length===1&&!checks[0].name&&!checks[0].expected&&!checks[0].relation;
 function addCheck(check:BrowserExpectation){
   setChecks(firstEmpty?[check]:[...checks,check]);
 }
 const entrySelect=(
   <label className="field">页面入口<select value={plan.entry} onChange={e=>update({entry:e.target.value,assets:plan.assets.filter(a=>a!==e.target.value)})}>
     {!entryPaths.includes(plan.entry)&&<option value={plan.entry}>未找到 · {plan.entry}</option>}
     {entryPaths.map(f=><option key={f}>{f}</option>)}
   </select></label>
 );
 const templates=history.filter((r,i)=>history.findIndex(other=>other.planHash===r.planHash)===i);
 return <form className={styles.layout} onSubmit={e=>{e.preventDefault();if(!disabled){setConsent(false);execute(plan,browserAuthorization(plan,build));}}}>
  <fieldset className={'card '+styles.editor} disabled={busy}>
    <div className="card-header"><h2>编排页面操作</h2><span>本地页面 · 不调用模型</span></div>
    <p>选择页面来源。用点击、填写或回车重现业务，再核对页面实际显示的结果。</p>
    {!plan.mode&&entries.some(e=>e.path===cartPractice.entry)&&<div className="info-strip">
      <strong>购物车练习</strong>
      <p>点一次“加入购物车”，预期数量比操作前增加 1。载入后请核对步骤并自行确认运行。</p>
      <button className="btn" type="button" onClick={()=>loadPlan(cartPractice)}>载入购物车练习</button>
    </div>}
    {!!templates.length&&<label className="field">复用历史检查方案
      <select value={reuse} onChange={e=>{
        const id=e.target.value,next=templates.find(r=>r.id===id);
        if(next)loadPlan(next.plan,id);else setReuse('');
      }}><option value="">选择已有方案</option>{templates.map(r=><option key={r.id} value={r.id}>{r.plan.title} · {r.planHash.slice(0,8)}</option>)}</select>
    </label>}
    {reuse&&<p className="fine">已载入历史定义，可在此编辑后另建检查。要保持原方案并关联复测，请从结果页开始。</p>}
    <BrowserPlans project={project} plan={plan} busy={busy||planning} load={loadPlan}/>
    <div className="form-grid">
      <label className="field">检查名称<input required value={plan.title} maxLength={80} placeholder="例如 新增清单项" onChange={e=>update({title:e.target.value})}/></label>
      <label className="field">页面来源<select value={plan.mode??'source'} onChange={e=>{
        const mode=e.target.value;
        setBuild(undefined);setReuse('');
        update({mode:mode==='source'?undefined:mode as BrowserPlan['mode'],buildDirectory:mode==='build'?'dist':undefined,
          entry:mode==='local'?'':mode==='build'?'index.html':first,assets:[]});
      }}>
        <option value="source">离线源码</option>
        <option value="build">静态构建产物</option>
        <option value="local">已启动的本机网站</option>
      </select></label>
    </div>
    {local?<div>
      <label className="field">本机网址<input type="url" value={plan.entry} autoComplete="off" maxLength={400} required
        placeholder="http://127.0.0.1:4173/" onChange={e=>update({entry:e.target.value})}/></label>
      <p className="fine">请先自行启动可信的测试预览。只访问 127.0.0.1 或 localhost 的 HTTP 端口 1024–65535。入口可带路径，不能带参数、锚点、账号或密码。</p>
      <p className="notice">授权后只读取同源页面、静态资源和 GET 返回的 JSON。不会跟随重定向、携带登录凭据或发送写入请求。请使用无需登录、未启用热更新的测试预览，并确认反复读取不会改变业务数据。</p>
    </div>:plan.mode==='build'?<div>
      <label className="field">构建目录<input value={plan.buildDirectory??''} required maxLength={240} autoComplete="off"
        onChange={e=>{setBuild(undefined);update({buildDirectory:e.target.value,entry:'index.html'})}}/></label>
      <p className="fine">相对于当前项目填写，例如 dist、build、out 或 frontend/dist。请仅使用可信的测试产物。</p>
      <BuildReview key={plan.buildDirectory+':'+project.sourceRevision} project={project} directory={plan.buildDirectory??''}
        busy={busy} build={build} onRead={value=>{setConsent(false);setBuild(value)}}/>
      {build&&entrySelect}
    </div>:<>
    {!entryPaths.length?<p className="notice">当前范围没有 HTML 文件。可在“页面来源”选择静态构建产物或本机网站。</p>:<>
      {entrySelect}
      {preflight.isError?<p className="error" role="alert">入口预检失败，请重新读取最新文件并核对范围。</p>:
        preflight.data?<div>
          {preflight.data.issues.length>0?<div className="notice">{preflight.data.issues.map((issue,i)=>
            <p className="break" key={i}>{pageIssue(issue)}</p>)}请补齐依赖后重新读取，或改用构建产物或本机网站。</div>:
            <p className="fine">已检查静态引用。运行时加载的资源仍需手动选择。</p>}
          {!!needed.length&&<div className="notice">
            <p className="break">尚未选择依赖 · {needed.join('、')}</p>
            <button className="btn" type="button" onClick={()=>update({assets:[...plan.assets,...needed]})}>选中识别到的依赖</button>
          </div>}
        </div>:<p role="status">正在预检页面入口…</p>}
    <details className={styles.files}>
      <summary><FileCode2 size={16}/> 同时允许读取的页面资源 · 已选 {plan.assets.length} 项</summary>
      <p>勾选本页依赖的 HTML、CSS 和 JavaScript 文件。未勾选的文件和外部地址无法载入。</p>
      <div>{files.filter(f=>f.path!==plan.entry).map(f=><label key={f.path} className="check">
        <input type="checkbox" checked={plan.assets.includes(f.path)} onChange={e=>update({assets:e.target.checked?[...plan.assets,f.path]:plan.assets.filter(v=>v!==f.path)})}/>
        {f.path} · {(f.bytes/1024).toFixed(1)} KiB
      </label>)}</div>
      {!!missing.length&&<button type="button" className="btn" onClick={()=>update({assets:plan.assets.filter(v=>!missing.includes(v))})}>移除已缺失的资源</button>}
    </details>
    </>}
    </>}
    <BrowserRecorder key={recorderKey} busy={busy} ready={inputReady} plan={plan}
      auth={browserAuthorization(plan,build)} allowAdd={checks.length<browserLimits.assertions}
      onPicks={setPicks} apply={actions=>{if(actions!==plan.actions)replacePlan({...plan,actions,intent:undefined})}} add={addCheck}
      preview={(steps,auth,receive)=>{setConsent(false);preview(steps,auth,receive)}}/>
    <BrowserIntentPanel {...{project,versions,plan,picks}} open={planning} onOpen={togglePlanning}
      apply={next=>{setGeneration(n=>n+1);setPlanning(false);setReuse('');replacePlan(next)}}/>
    <div className={styles.section}>
      <h3>操作步骤</h3>
      <p className="fine">默认要求唯一目标。有重名元素时填序号，从 1 开始。使用序号后，页面顺序变化时请重新核对目标。只查看页面时可以不添加操作。</p>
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
      <p className="fine">所有条件都要满足。目标缺失、定位不唯一或观察不稳定时会标记证据不足。可见数量要求至少 1 个。</p>
      {checks.map((check,i)=><Condition key={i} check={check} index={i}
        change={next=>setChecks(checks.map((c,j)=>i===j?next:c))}
        remove={checks.length>1?()=>setChecks(checks.filter((_,j)=>i!==j)):undefined}/>)}
      <button type="button" className="btn" disabled={checks.length>=browserLimits.assertions}
        onClick={()=>setChecks([...checks,{type:'text',by:'id',name:'',expected:''}])}><Plus size={16}/>添加条件</button>
    </fieldset>
  </fieldset>
  <aside className={'card '+styles.side}>
    <h2>运行准备</h2>
    <p><MonitorPlay size={18}/> Edge · 独立临时会话</p>
    <p className="break">{browserMode(plan)} · {local?plan.entry||'等待填写网址':selected.length+' 个文件 · '+(selectedBytes/1024).toFixed(1)+' KiB'}</p>
    {local&&!!plan.entry&&!ready&&<p className="error" role="alert">请填写合法的本机 HTTP 网址与端口。</p>}
    <p>共 {plan.actions.length} 步 · {checks.length} 项条件</p>
    <ol>{checks.map((c,i)=><li className="break" key={i}>{c.name||'待选目标'} · {describeExpectation(c)}</li>)}</ol>
    {problem&&<p role="alert" className="error">{problem}</p>}
    <p className="fine">未保存的输入只在本标签页暂存，刷新后清空。</p>
    <p className="fine">仅检查页面行为。不会启动后端或核对数据库。页面脚本会运行，请只填合成数据，勿输入账号密码或密钥。</p>
    {!!missing.length&&<p role="alert" className="error">缺少 {missing.join('、')}</p>}
    {(selected.length>browserLimits.files||selectedBytes>browserLimits.bytes)&&<p className="notice">文件上限为 32 个，共 4 MiB。</p>}
    {planning&&<p className="notice">转换草稿尚未填入。请核对并填入，或关闭预期转换后再保存或运行。</p>}
    <Consent plan={plan} disabled={busy||planning||!inputReady} checked={consent} onChange={setConsent}/>
    <button type="submit" className="btn primary" disabled={disabled}><MonitorPlay size={17}/>{busy?'正在检查…':'运行页面检查'}</button>
  </aside>
 </form>;
}
