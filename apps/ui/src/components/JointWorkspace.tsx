import {useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {ArrowRight,Clock3,Database,Download,FileClock,Layers3,Play,RefreshCw,Users} from 'lucide-react';
import {
  jointDefaults,jointReasons,languageOutline,roleLabel,jointSites,runSites,jointStates,syncLabel,syncModes,policyLabel,type JointDraft,
  type JointPlan,type JointDisclosure,type JointPreview,type JointRow,type JointRun,type JointSite,type SyncPolicy
} from '@website-verification/contracts/joint';
import {api,download,friendlyError,type CommonProps,type Data} from '../api/client';
import {browserScope} from '../browserInputs';
import {useLeaveGuard} from '../navigation';
import JointVersions from './JointVersions';
import JointGrant from './JointGrant';
import InventoryTrace from './InventoryTrace';
import JointResults from './JointResults';
import {IntentEditor,IntentMapping,ModelDisclosure} from './JointIntent';
import styles from './Joint.module.css';

type Props=CommonProps&{project:Data;runId:string;drafts:Map<string,JointDraft>};
function message(e:unknown){
  const code=(e as Error).message;
  const error=/^JOINT_LANGUAGE\|(\d+)\|([^|]+)$/.exec(code);
  return error?(error[1]==='0'?'预期未完整转换':'第 '+error[1]+' 句未转换')+'。'+error[2]+'。未启动验收。':jointReasons[code]??friendlyError(code);
}
const policies:Record<SyncPolicy['mode'],string>={
  immediate:'收到写入回执后，立即读取原页面一次。',
  within:'从写入回执开始计时，只读轮询原页面。',
  refresh:'先保留原页读数，主动刷新一次后判定。'
};
function suggestedSite(project:Data):JointSite{
  const name=(project.name??'').toLowerCase();
  if(/status-ticket|状态转换/.test(name))return 'status-ticket';
  if(/registration|报名/.test(name))return 'registration';
  if(/ticket|工单/.test(name)||project.sourceSnapshot?.files?.some((x:Data)=>x.path==='verification.json'))return 'ticket';
  return 'gitea';
}
function Editor({plan,busy,edit,preview}:{plan:JointPlan;busy:boolean;edit:(p:JointPlan)=>void;preview:()=>void}){
  const {site,sync}=plan;
  const gitea=site==='gitea',reg=site==='registration',status=site==='status-ticket';
  const change=(newValues:Partial<JointPlan>)=>edit({...plan,...newValues});
  return <div className={styles.editor}>
    <section className="card">
      <h2>选择业务流程</h2>
      <fieldset className={styles.fields} disabled={busy}>
        <label className="field">验收对象
          <select value={site} onChange={e=>edit(jointDefaults(e.target.value as JointSite))}>
            {Object.entries(jointSites).map(([value,label])=><option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <label className="field">{gitea?'处理人':'提交并修改的账号'}
          <select value={plan.actor} onChange={e=>change({actor:e.target.value as JointPlan['actor']})}>
            <option value="owner">{gitea?'仓库所有者':'账号一'} · jsowner</option>
            {gitea?<option value="writer">可写协作者 · jswriter</option>:<option value="other">账号二 · jsother</option>}
          </select>
        </label>
        <label className="field">{reg?'原报名姓名':'原工单标题'}
          <input value={plan.before} autoComplete="off" maxLength={60} onChange={e=>change({before:e.target.value})}/>
        </label>
        {status?<label className="field">预期状态<input readOnly value="处理中 → 已关闭"/></label>:
          <label className="field">{reg?'新报名姓名':'新工单标题'}
            <input value={plan.after} autoComplete="off" maxLength={60} onChange={e=>change({after:e.target.value})}/>
          </label>}
      </fieldset>
      <p className="fine">仅填合成测试内容。原值、预期值和观察结果将保存在本机历史中。</p>
      <fieldset className={styles.policy} disabled={busy}>
        <legend>其他页面什么时候应显示新值？</legend>
        {(Object.keys(policies) as SyncPolicy['mode'][]).map(mode=>
          <label key={mode} data-selected={sync.mode===mode}>
            <input type="radio" name="sync" value={mode} checked={sync.mode===mode}
              onChange={()=>change({sync:mode==='within'?{mode,ms:3000}:{mode}})}/>
            <span><strong>{syncModes[mode]}</strong><small>{policies[mode]}</small></span>
          </label>)}
        {sync.mode==='within'&&<label className={styles.seconds}>自动同步时限（毫秒）
          <input type="number" min={500} max={15000} step={1} value={sync.ms||''}
            onChange={e=>change({sync:{mode:'within',ms:Number(e.target.value)}})}/>
          <small>500 至 15000 毫秒</small>
        </label>}
      </fieldset>
      <p className="fine">{gitea?'预览会读取所选目录中 gitea.exe 的版本指纹。':'预览会核对当前目录的完整项目范围、测试入口和页面资源。'}预览不会启动服务。</p>
      <div className="actions">
        <button className="btn primary" disabled={busy||!plan.before.trim()||!plan.after.trim()||plan.before===plan.after||
          sync.mode==='within'&&(!Number.isInteger(sync.ms)||sync.ms<500||sync.ms>15000)}
          onClick={preview}>预览联合方案<ArrowRight size={16}/></button>
      </div>
    </section>
    <aside className={styles.guide} aria-label="联验范围">
      <h3>本轮会核对什么</h3>
      <div><Users/><p><strong>{gitea?'四个账号，独立登录':'两个账号，独立登录'}</strong>
        {gitea?'所有者、处理人、只读协作者和非成员。核对授权前后同一账号可见的内容。':'在同一测试批次中用另一个账号查询并尝试修改记录。'}</p></div>
      <div><Layers3/><p><strong>用真实编号关联步骤</strong>
        {gitea?'先建对照工单，再从页面提单。沿用提交编号认领、评论、关闭、重开和回读。':status?'页面提单后核对关闭、拒绝重开与新会话回读。':'页面提交后再次提交同一请求，核对唯一编号、归属及后续修改。'}</p></div>
      <div><Database/><p><strong>页面、接口、SQLite</strong>
        {gitea?'跨详情页与两张列表核对状态、计数，再重启服务核对记录。':'核对列表、接口回执、原表字段及新会话回读。'}</p></div>
      <div><Clock3/><p><strong>{syncLabel(sync)}</strong>限时读取不会刷新页面或重复写入。单独回读成功会保留此前的差异。</p></div>
      <details><summary>如何从中文业务预期生成方案</summary>
        <p>对于可信的 Django REST 和 SQLite 项目，点击上方“登记测试版本”，选择项目和 Python 环境，核对副本后即可输入中文原文。</p>
      </details>
      <details><summary>本机接入要求</summary>
        <p>{gitea?'选择放有官方 Windows x64 版 Gitea 1.26.4 的独立目录，程序名为 gitea.exe。需要本机 Git 和 Edge。程序通过散列校验后在独立数据目录启动。':
          '支持符合内置工单、报名或工单状态样例协议的可信源码。需要 verification.json、测试初始化、对应页面、接口和 SQLite 表结构。'}</p>
        <p>这里执行预设业务流程，使用独立测试数据。不会复用日常登录、连接生产库、调用模型或发布模板。</p>
      </details>
    </aside>
  </div>;
}

function Review({data,busy,start,project,lock}:{data:JointPreview;busy:boolean;start:()=>void;project:Data;lock:(value:boolean)=>void}){
  const [checked,setChecked]=useState(false),[reviewed,setReviewed]=useState(false);
  const [delegated,setDelegated]=useState(false);
  const fromModel=data.planning?.origin==='model';
  const ref=useRef<HTMLElement>(null);
  useEffect(()=>{ref.current?.focus();},[]);
  const checks=data.stages.flatMap(v=>v.conditions).length,steps=data.stages.flatMap(v=>v.steps).length;
  return <section ref={ref} tabIndex={-1} className={'card '+styles.review} aria-label="核对联合方案">
    <div className={styles.toolbar}>
      <h2>{data.parentRunId?'核对原方案':'核对联合方案'} · {checks} 条条件</h2>
      {data.plan.site==='language'&&<button className="btn" disabled={busy}
        onClick={()=>download('验收方案-'+data.planHash.slice(0,12)+'.md',languageOutline(data),'text/markdown')}>
        <Download size={16}/>保存验收方案</button>}
    </div>
    <p>{runSites[data.plan.site]} · {policyLabel(data.plan)} · {steps} 个动作</p>
    {data.labVersion&&<p>已登记版本　{data.labVersion.catalogHash.slice(0,12)} · {new Date(data.labVersion.createdAt).toLocaleString('zh-CN')}</p>}
    {data.ruleRef&&<p>本次核对已确认规则的预期行为 · v{data.ruleRef.version} · {data.ruleRef.contentHash.slice(0,12)}</p>}
    {data.plan.site==='inventory'?<InventoryTrace plan={data.plan} planning={data.planning}/>:
      data.plan.site==='language'?<IntentMapping plan={data.plan} planning={data.planning}/>:<>
    <p>{data.plan.site==='status-ticket'?data.plan.before+' · 处理中 → 已关闭':data.plan.before+' → '+data.plan.after}</p>
    <p>{data.plan.site==='gitea'?'处理人':'提交并修改的账号'} {data.actors[data.plan.actor]}　·　全部账号 {Object.values(data.actors).join(' / ')}</p></>}
    {data.sourceChanged&&<p className="notice warning">项目文件已变化。复测会沿用旧标准，使用下方新版本的测试副本。</p>}
    <details><summary>核对文件范围和方案指纹</summary>
      <p>来源 SHA-256　{data.sourceHash}</p><p>方案 SHA-256　{data.planHash}</p>
      <ul>{data.files.map(s=><li key={s}>{s}</li>)}</ul>
    </details>
    <div className={styles.groupList}>
      {data.stages.map((group,i)=><details key={group.id}>
        <summary><span>{String(i+1).padStart(2,'0')}</span> {group.label} <small>{group.conditions.length} 项</small></summary>
        {group.steps.map(s=><p key={s.id}>{roleLabel(data.plan,s.role)} · {s.label}{s.from&&<small>　取自{data.plan.site==='language'?s.from:s.from==='submit'?'页面提交':'对照工单'}编号</small>}</p>)}
        <ul>{group.conditions.map(v=><li key={v.id}>{v.title}</li>)}</ul>
      </details>)}
    </div>
    <p className="fine">{data.plan.site==='gitea'?'将启动核验过的程序，创建空仓库和合成账号，操作工单与协作权限，重启并关闭本轮服务。':'将运行可信项目副本的初始化脚本及测试服务，创建合成账号，写入测试记录并关闭服务。副本不提供操作系统级隔离。'}数据库核对使用只读连接。</p>
    {fromModel&&<label className={styles.consent}><input type="checkbox" checked={reviewed} disabled={busy} onChange={e=>setReviewed(e.target.checked)}/>
      我已逐句核对模型生成的业务步骤，确认角色、写入值、可见性和判定条件符合原文。</label>}
    <label className={styles.consent}><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/>
      我已核对流程、账号、同步要求和文件范围，授权本次在新测试副本中执行上述读写操作。</label>
    <button className="btn primary" disabled={delegated||!checked||fromModel&&!reviewed||busy} onClick={()=>{setChecked(false);start();}}>
      <Play size={16}/>{data.parentRunId?'按原方案运行联验复测':'运行联合验收'}
    </button>
    {data.parentRunId&&<JointGrant projectId={project.id} project={project} review={data} lock={lock}
      disabled={delegated||!checked||fromModel&&!reviewed||busy} onIssue={()=>setDelegated(true)}/>}
  </section>;
}

export default function JointWorkspace({project,state,select,runId,step,drafts,refresh}:Props){
  const id=project.id,base='/projects/'+id+'/joint-',entry=step===3;
  const prepared=!!project.sourceSnapshot?.files?.some((file:Data)=>file.path==='jianshi-lab.json');
  const django=!!project.sourceSnapshot?.files?.some((file:Data)=>file.path==='manage.py');
  const inventory=!!project.sourceSnapshot?.files?.some((file:Data)=>file.path==='jianshi-node.json');
  const [changing,setChanging]=useState(false);
  const [plan,setPlan]=useState<JointDraft>(()=>drafts.get(id)??(prepared||django||inventory?{site:'language',text:''}:jointDefaults(suggestedSite(project))));
  const [review,setReview]=useState<JointPreview>();
  const [disclosure,setDisclosure]=useState<JointDisclosure>();
  const [sending,setSending]=useState(false);
  const configured=!!state.settings?.model&&!!state.settings.hasKey;
  const [error,setError]=useState(''),[working,setBusy]=useState(false);
  const [line,setLine]=useState(0);
  const busy=working||changing;
  const active=useRef(false);
  const cache=useQueryClient();
  const rows=useQuery<JointRow[]>({queryKey:['joint-history',id],queryFn:({signal})=>api(base+'runs',undefined,'GET',signal),
    staleTime:0,refetchInterval:q=>{
      const pending=q.state.data?.find(r=>r.running);
      if(!pending)return false;
      // The selected run already polls its own checkpoint and invalidates
      // history on completion. Avoid rereading every archived run in parallel.
      const selected=runId||q.state.data?.[0]?.id;
      const detail=cache.getQueryState<JointRun>(['joint-run',id,selected]);
      return !entry&&pending.id===selected&&detail?.status==='success'&&detail.data?.running?false:1300;
    }});
  const selected=runId||rows.data?.[0]?.id;
  const run=useQuery<JointRun>({queryKey:['joint-run',id,selected],enabled:!entry&&!!selected,
    queryFn:({signal})=>api(base+'runs/'+selected,undefined,'GET',signal),
    refetchInterval:q=>q.state.data?.running?700:false,staleTime:0});
  const current=run.data;
  useLeaveGuard('joint-start',async()=>!active.current);
  useEffect(()=>{setReview(undefined);setDisclosure(undefined);setLine(0);setError('');},[id,step,runId,project.sourceRevision]);
  useEffect(()=>{setDisclosure(undefined);},[state.settings?.serviceUrl,state.settings?.model,configured]);
  useEffect(()=>{
    if(current&&!current.running)void cache.invalidateQueries({queryKey:['joint-history',id]});
  },[current?.id,current?.running]);
  async function work(fn:()=>Promise<void>){
    if(active.current)return;
    active.current=true;setError('');setLine(0);setBusy(true);
    try{await fn();}catch(e){
      setReview(undefined);setDisclosure(undefined);setError(message(e));
      setLine(Number(/^JOINT_LANGUAGE\|(\d+)\|/.exec((e as Error).message)?.[1]??0));
    }
    finally{active.current=false;setBusy(false);}
  }
  function preview(parentRunId?:string){
    void work(async()=>{
      setReview(undefined);setDisclosure(undefined);
      const result:JointPreview=await api(base+'preview',{...browserScope(project),...(parentRunId?{parentRunId}:plan.site==='language'?plan.ruleRef?{ruleRef:plan.ruleRef}:{expectation:plan.text}:{plan})});
      if(result.snapshotId!==project.sourceSnapshot.id||result.parentRunId!==parentRunId)throw new Error('JOINT_SCOPE');
      setReview(result);
    });
  }
  function disclose(){
    if(!configured)return select(id,undefined,'settings');
    if(plan.site!=='language')return;
    void work(async()=>{
      setReview(undefined);setDisclosure(undefined);
      setDisclosure(await api(base+'model/disclosure',{...browserScope(project),expectation:plan.text}));
    });
  }
  function send(){
    if(plan.site!=='language'||!disclosure)return;
    void work(async()=>{
      setSending(true);setDisclosure(undefined);
      try{
        const result:JointPreview=await api(base+'model/preview',{...browserScope(project),expectation:plan.text,
          confirmed:true,disclosureId:disclosure.disclosureId,requestHash:disclosure.requestHash});
        if(result.snapshotId!==project.sourceSnapshot.id||result.planning?.origin!=='model'||
          result.planning.requestHash!==disclosure.requestHash)throw new Error('JOINT_DISCLOSURE');
        setReview(result);
      }finally{setSending(false);}
    });
  }
  async function launch(){
    if(!review||active.current)return;
    const approval=review.approval,requestId=crypto.randomUUID();
    setReview(undefined);
    let started=false;
    await work(async()=>{
      const result=await api(base+'runs',{...browserScope(project),confirmed:true,approval,requestId,
        ...(review.planning?.origin==='model'?{reviewedIrHash:review.planning.irHash}:{})});
      if(result.id!==requestId)throw new Error('JOINT_CONFLICT');
      started=true;
    });
    void cache.invalidateQueries({queryKey:['joint-history',id]});
    if(started)select(id,requestId,'joint-results');
  }
  function reindex(){
    void work(async()=>{
      setReview(undefined);setDisclosure(undefined);
      const {allowedPaths,excludedPaths,includeProjectTests}=project.sourceScope;
      await api('/source-projects',{id,directory:project.directory,expectedRevision:project.sourceRevision,allowedPaths,excludedPaths,includeProjectTests});
      await refresh();
    });
  }
  if(!project.sourceScope||!project.sourceSnapshot)return <p className="notice">请先导入项目并确认本地文件范围。</p>;
  const pending=rows.data?.find(r=>r.running);
  return <section className={styles.workspace} aria-label="多角色联合验收">
    <div className={styles.toolbar}>
      <button className="text-button" disabled={busy||!!pending} onClick={reindex}><RefreshCw size={15}/>重新读取最新文件</button>
      {entry?<button className="btn" onClick={()=>select(id,undefined,'joint-results')}><FileClock size={16}/>联验历史</button>:
        <button className="btn" onClick={()=>select(id,undefined,'joint')}><ArrowRight size={16}/>新建联合验收</button>}
    </div>
    {!inventory&&(prepared||django)&&<JointVersions project={project} busy={working||!!pending} lock={setChanging} needed={django&&!prepared} onVersion={enabled=>{
      setReview(undefined);setDisclosure(undefined);setLine(0);setError('');
      if(enabled&&plan.site!=='language'){
        const next:JointDraft={site:'language',text:''};drafts.set(id,next);setPlan(next);
      }
    }}/>}
    {error&&<p className="notice error" role="alert">{error}</p>}
    {working&&<p role="status">{sending?'正在等待模型生成业务步骤，尚未启动验收…':'正在核对方案与当前项目…'}</p>}
    {pending&&(entry||pending.id!==selected)&&<p className="notice">项目有一轮验收正在运行。
      <button className="text-button" onClick={()=>select(id,pending.id,'joint-results')}>查看进度</button></p>}
    {rows.isError&&<p role="alert" className="notice error">{message(rows.error)}</p>}
    {entry&&plan.site==='language'?<IntentEditor key={id} text={plan.text} configured={configured} model={disclose} busy={busy||!!pending}
      line={line} inventory={inventory} ruleRef={plan.ruleRef} projectId={id} versions={state.projectRules?.[id]?.versions??[]} edit={(text,ruleRef)=>{
      const next:JointDraft={site:'language',text,...(ruleRef?{ruleRef}:{})};drafts.set(id,next);setPlan(next);setReview(undefined);setDisclosure(undefined);setLine(0);setError('');
    }} preview={()=>preview()}/>:entry&&plan.site!=='language'?<Editor plan={plan} busy={busy||!!pending} edit={v=>{drafts.set(id,v);setPlan(v);setReview(undefined);setError('');}} preview={()=>preview()}/>:
      <>
        {rows.data?.length?<label className={'field '+styles.history}>联验记录
          <select value={selected} disabled={busy} onChange={e=>select(id,e.target.value,'joint-results')}>
            {rows.data.map(r=><option key={r.id} value={r.id}>
              {r.parentRunId?'复测':'首验'} · {policyLabel(r.plan)} · {r.running?'进行中':jointStates[r.status]} · {new Date(r.startedAt).toLocaleString('zh-CN',{hour12:false})} · {r.id.slice(0,8)}
            </option>)}
          </select>
        </label>:!rows.isFetching&&<p>尚无联验结果，请先新建方案。</p>}
        {run.isError?<p role="alert" className="notice error">{message(run.error)}</p>:current?
          <JointResults key={current.id} run={current} rows={rows.data??[]} select={select}
            stop={()=>void work(async()=>{await api(base+'runs/'+current.id+'/stop',{});await run.refetch();})}
            retest={()=>preview(current.id)} busy={busy||!!pending}/>:
          selected&&<p role="status">正在核对本机记录…</p>}
      </>}
    {entry&&disclosure&&<ModelDisclosure key={disclosure.disclosureId} data={disclosure} busy={busy||!!pending}
      cancel={()=>setDisclosure(undefined)} send={send}/>}
    {review&&(entry?!review.parentRunId:review.parentRunId===selected)&&
      <Review key={review.approval} data={review} project={project} lock={setChanging} busy={busy||!!pending} start={()=>void launch()}/>}
  </section>;
}
