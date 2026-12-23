import {useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Camera, CheckCircle2, Copy, Download, FileClock, HelpCircle, Plus, RefreshCw, RotateCcw, XCircle} from 'lucide-react';
import {
  browserResults,browserReasons,browserReport,browserVerdicts,describeTarget,describeExpectation,describeIntent,
  browserMode,type BrowserAttempt,type BrowserPlan,type BrowserBuild,type BrowserAuthorization
} from '@website-verification/contracts/browser';
import {browserRepair} from '@website-verification/contracts/repair';
import {api,download,friendlyError,type CommonProps,type Data} from '../api/client';
import {useLeaveGuard} from '../navigation';
import BrowserEditor,{Consent} from './BrowserEditor';
import {browserScope,browserAuthorization} from '../browserInputs';
import BuildReview from './BuildReview';
import type {PreviewPage} from './BrowserRecorder';
import TeamSummary from './TeamSummary';
import {pageTeamSummary} from '../reportEvidence';
import styles from './Browser.module.css';

type Props=CommonProps&{project:Data;runId:string;drafts:Map<string,BrowserPlan>};
function Screenshot({run}:{run:BrowserAttempt}){
 const [open,setOpen]=useState(false);
 const result=useQuery<{image:string}>({
   queryKey:['page-image',run.projectId,run.id,run.screenshotHash],enabled:open,staleTime:Infinity,
   queryFn:({signal})=>api('/projects/'+run.projectId+'/browser-runs/'+run.id+'/screenshot',undefined,'GET',signal)
 });
 return <details onToggle={e=>setOpen(e.currentTarget.open)}>
   <summary><Camera size={16}/> 查看页面截图</summary>
   {result.isError?<p role="alert">无法核验截图，请核对本机证据文件。</p>:result.data?
    <><img src={result.data.image} alt={'本轮执行后的页面 · '+run.plan.title} width="1100" height="760"/>
     <a className="btn" download={run.id+'.png'} href={result.data.image}>保存截图</a></>:open&&<p>正在核对截图…</p>}
 </details>;
}
const errors:Record<string,string>={
  BROWSER_SCOPE_CHANGED:'文件范围已更新，请刷新后重新确认。',
  STALE_SOURCE:'文件已变化。请重新读取最新文件，核对后再执行。',
  BROWSER_FILE_NOT_ALLOWED:'当前索引中没有部分依赖，请核对允许的文件范围。',
  BROWSER_BUSY:'另一项页面检查正在运行，完成后可再试。',
  INVALID_BROWSER_INTENT:'原始预期和方案内容不一致。请重新生成并核对，或解除关联后再编辑。',
  INVALID_BROWSER_PLAN:'请核对有无空白名称、非法定位或多余步骤。ID 和类名只填名称，不加 # 或句点。',
  INVALID_BROWSER_FILES:'只能使用索引中的 HTML、CSS 与 JavaScript 文件。',
  INVALID_BROWSER_RELATION:'请添加操作步骤，核对比较方式是否适用于当前观察值。',
  INVALID_BROWSER_TRANSITION:'请填写不同的起始和结束状态。',
  INVALID_BROWSER_AMOUNT:'请填写不带单位的正数作为变化量。',
  INVALID_BROWSER_CHECKED:'请选择勾选状态。',
  INVALID_BROWSER_COUNT:'可见数量必须是 1 到 9999 的整数。',
  INVALID_LOCAL_ENTRY:'仅支持本机 HTTP 测试地址和明确的端口，不能使用鉴实工作台自身地址。',
  BROWSER_LOCAL_CONSENT_REQUIRED:'请核对本机测试地址并重新授权。',
  BROWSER_BUILD_CHANGED:'构建文件已变化，请重新读取并核对构建文件后再授权。',
  BROWSER_BUILD_UNAVAILABLE:'构建目录不可用，请检查路径并重新读取。',
  BROWSER_BUILD_LINK:'构建目录含不支持的链接，请使用普通文件。',
  BROWSER_BUILD_NO_ENTRY:'当前构建缺少 HTML 入口，请核对目录。',
  CORRUPT_RUN_RECORD:'本机记录无法通过完整性核验。'
};
const message=(error:unknown)=>errors[(error as Error).message]??browserReasons[(error as Error).message]??friendlyError((error as Error).message);
function RunDetail({run,project,history,busy,execute,select}:{run:BrowserAttempt;project:Data;history:BrowserAttempt[];busy:boolean;execute:(auth:BrowserAuthorization)=>void;select:CommonProps['select']}){
 const [build,setBuild]=useState<BrowserBuild>();
 const ready=run.plan.mode!=='build'||!!build?.entries.includes(run.plan.entry);
 const local=run.plan.mode==='local';
 const [consent,setConsent]=useState(false);
 const [copied,setCopied]=useState('');
 const Icon={pass:CheckCircle2,fail:XCircle,unknown:HelpCircle}[run.status];
 const parent=history.find(v=>v.id===run.parentRunId);
 const checks=browserResults(run);
 return <article className={'card '+styles.result} data-outcome={run.status}>
   <h2><Icon size={23}/><span>{run.plan.title} · <span className={styles.verdict}>{browserVerdicts[run.status]}</span></span></h2>
   <p>{browserReasons[run.reason]??run.reason}</p>
   {run.plan.intent&&<details>
     <summary>查看原始业务预期</summary>
     <p className="break">{describeIntent(run.plan.intent)}</p>
     <p className={'break '+styles.original}>{run.plan.intent.text}</p>
     <p>本次只核对人工确认的页面条件，其他业务要求仍需单独验证。</p>
   </details>}
   {run.parentRunId&&<div className="info-strip">
     {parent?.planHash!==run.planHash?'原方案缺失或标准不同，无法直接比较。':<>
       <p>同一检查方案 · {browserVerdicts[parent.status]} → {browserVerdicts[run.status]} · {local?(run.sourceHash===parent.sourceHash?'读取的响应相同':'读取的响应已变化'):(run.sourceHash===parent.sourceHash?'所选文件相同':'所选文件已变化')}</p>
       <p>{parent.status==='fail'&&run.status==='pass'?'原差异在本次条件下未复现。':run.status==='unknown'?'证据不足，暂不能判断问题是否解决。':''}</p>
       <button className="text-button" onClick={()=>select(run.projectId,parent.id,'browser-results')}>查看原页面检查</button>
     </>}
   </div>}
   {checks.map(({check,result},i)=><section key={i} aria-label={'条件 '+(i+1)+' 的核对结果'}>
     {checks.length>1&&<h3>条件 {i+1} · {browserVerdicts[result.status]}</h3>}
     <p className="fine break">{describeTarget(check)} · {describeExpectation(check)}</p>
     {checks.length>1&&result.status==='unknown'&&<p className="fine">{browserReasons[result.reason]??result.reason}</p>}
     <dl className="difference-values">{[['操作前',result.before],['预期',result.expected],['实际',result.observed]].map(([label,value])=>
       <div key={label}><dt>{label}</dt><dd>{value??'未取得'}</dd></div>)}
     </dl>
     {run.plan.actions.length>0&&!check.relation&&result.status==='pass'&&result.before===result.observed&&
       <p className="fine">操作前后观察值相同。此条件只验证最终值，无法证明操作引起了变化。</p>}
   </section>)}
   <h3>操作与证据</h3>
   <p className="break">{browserMode(run.plan)} · {run.plan.buildDirectory?run.plan.buildDirectory+'/':''}{run.plan.entry} · Edge {run.browserVersion??'未启动'} · {(run.elapsedMs/1000).toFixed(1)} 秒</p>
   {run.evidence.length>0&&<ol>{run.evidence.map(e=><li key={e.step}>{e.description} · {e.outcome==='completed'?'已执行':'未完成'}</li>)}</ol>}
   <p className="fine">仅验证本次页面行为。{local?'仅允许从本次地址读取同源资源。':'外部地址和未授权文件受限。'}记录到 {run.blocked} 次资源限制。未核对服务端、持久化或生产容量。</p>
   {run.screenshotHash&&<Screenshot run={run}/>}
   <details><summary>核对本轮操作、文件与方案版本</summary><pre>{JSON.stringify(run,null,2)}</pre></details>
   <TeamSummary text={pageTeamSummary(run,parent)}/>
   <details><summary>预览页面修复材料</summary>
     <p>含测试数据、文件名及已关联的业务预期原文，请核对后再决定是否分享。不会自动发送。</p>
     <pre>{browserReport(run)}</pre>
     <div className="actions">
       <button className="btn" onClick={()=>void navigator.clipboard.writeText(browserReport(run)).then(()=>setCopied('已复制页面修复材料。')).catch(()=>setCopied('复制失败，请使用下载。'))}><Copy size={15}/>复制材料</button>
       <button className="btn" onClick={()=>download(run.id+'-browser.md',browserReport(run),'text/markdown')}><Download size={15}/>下载页面报告</button>
       <button className="btn" onClick={()=>download(run.id+'-repair.json',browserRepair(run))}>下载结构化交接 JSON</button>
     </div>
     {!!copied&&<p role="status">{copied}</p>}
   </details>
   <section className={styles.section}>
     <h3>按原方案复测</h3>
     <p>沿用上述步骤与判定标准，旧证据会保留。{local?'请确认测试服务仍在同一地址，授权后重新访问。仅限同源 GET，不传递登录凭据。':
       run.plan.mode==='build'?'先读取最新构建，再确认复测。':'修改了代码时请先重新读取文件。'}</p>
     {run.plan.mode==='build'?<>
       <BuildReview project={project} busy={busy} build={build} directory={run.plan.buildDirectory!} onRead={value=>{setConsent(false);setBuild(value)}}/>
       {build&&<p role="status">{!ready?'构建中缺少原入口，不能按此方案复测。':build.hash===run.sourceHash?'构建文件未变化。':'构建文件已更新，复测仍使用原条件。'}</p>}
     </>:!local&&<p className="fine break">本次需授权 {run.manifest.map(f=>f.path).join('、')}</p>}
     <Consent plan={run.plan} disabled={busy||!ready} checked={consent} onChange={setConsent}/>
     <button className="btn primary" disabled={!consent||busy||!ready} onClick={()=>{setConsent(false);execute(browserAuthorization(run.plan,build));}}><RotateCcw size={16}/>按原方案运行页面复测</button>
   </section>
 </article>;
}

export default function BrowserWorkspace({project,state,runId,step,select,refresh,drafts}:Props){
 const id=project.id,base='/projects/'+id+'/browser-runs';
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const controller=useRef<AbortController|null>(null);
 const queryClient=useQueryClient();
 const history=useQuery<BrowserAttempt[]>({queryKey:['browser-runs',id],queryFn:({signal})=>api(base,undefined,'GET',signal),staleTime:0});
 const rows=history.data??[];
 const run=runId?rows.find(r=>r.id===runId):rows[0];
 useLeaveGuard('browser-run',async()=>{
   if(!controller.current)return true;
   setError('本轮尚在处理。请等待完成或先取消。');return false;
 });
 async function work(task:(signal:AbortSignal)=>Promise<BrowserAttempt|undefined>){
   if(controller.current)return;
   const c=new AbortController();controller.current=c;setBusy(true);setError('');
   let result:BrowserAttempt|undefined;
   try {result=await task(c.signal);}
   catch(e){setError(c.signal.aborted?'已取消等待，请稍后在页面记录中核对本次状态。':message(e));}
   finally {controller.current=null;setBusy(false);}
   if(result){
     const current=result;
     if(!current.parentRunId)drafts.delete(id);
     queryClient.setQueryData<BrowserAttempt[]>(['browser-runs',id],old=>[current,...(old??[]).filter(r=>r.id!==current.id)]);
     select(id,current.id,'browser-results');
   }
 }
 function execute(plan:BrowserPlan|undefined,authorization:BrowserAuthorization) {
   void work(signal=>api(base,{
     requestId:crypto.randomUUID(),confirmed:true,...browserScope(project),...authorization,
     ...(plan?{plan}:{parentRunId:run!.id})
   },'POST',signal));
 }
 const preview:PreviewPage=(steps,authorization,receive)=>{
   void work(async signal=>{
     const frame=await api('/projects/'+id+'/browser-preview',{
       requestId:crypto.randomUUID(),confirmed:true,...browserScope(project),...authorization,plan:steps
     },'POST',signal);
     if(!signal.aborted)receive(frame);
     return undefined;
   });
 };
 function reindex(){
   void work(async signal=>{
     const {allowedPaths,excludedPaths,includeProjectTests}=project.sourceScope;
     await api('/source-projects',{id,directory:project.directory,expectedRevision:project.sourceRevision,
       allowedPaths,excludedPaths,includeProjectTests},'POST',signal);
     await refresh(signal);return undefined;
   });
 }
 if(!project.sourceScope||!project.sourceSnapshot)return <div className="notice">
   <p>请先在项目概览导入源码并核对文件范围，再开始页面检查。</p>
   <button type="button" className="btn" onClick={()=>select(id,undefined,'step:1')}>返回项目概览</button>
 </div>;
 return <section className={styles.workspace} aria-label="浏览器业务验收">
  <div className="card-header">
    <button disabled={busy} className="text-button" onClick={reindex}><RefreshCw size={15}/>重新读取最新文件</button>
    {step===3?<button className="btn" disabled={busy} onClick={()=>select(id,undefined,'browser-results')}><FileClock size={16}/>页面检查历史</button>:
      <button className="btn" disabled={busy} onClick={()=>select(id,undefined,'browser')}><Plus size={16}/>新建页面检查</button>}
  </div>
  {busy&&<div role="status" className="info-strip">正在处理本轮文件和证据… <button className="text-button" onClick={()=>controller.current?.abort()}>取消等待</button></div>}
  {error&&<div role="alert" className="notice error">{error}</div>}
  {history.isError&&<div role="alert" className="notice error">{message(history.error)} <button className="btn" onClick={()=>void history.refetch()}>重新读取历史</button></div>}
  {step===3?<BrowserEditor key={id} versions={state.projectRules?.[id]?.versions??[]} {...{project,busy,execute,preview}} history={rows} initial={drafts.get(id)} onEdit={value=>drafts.set(id,value)}/>:
   <div className={styles.history}>
    <aside aria-label="页面检查记录">
     <h2>页面检查记录</h2>
     {rows.map(row=><button key={row.id} disabled={busy} className={'history-item '+(row.id===run?.id?'selected':'')} aria-current={row.id===run?.id?'true':undefined} onClick={()=>select(id,row.id,'browser-results')}>
       <strong>{row.plan.title}</strong><span>{browserVerdicts[row.status]}</span>
       <small>{new Date(row.startedAt).toLocaleString('zh-CN',{hour12:false})} · {row.id.slice(0,8)} {row.parentRunId?'复测':''}</small>
     </button>)}
    </aside>
    {run?<RunDetail key={run.id+':'+project.sourceRevision} {...{run,busy,select,project}} history={rows} execute={auth=>execute(undefined,auth)}/>:<p className="muted">{history.isFetching?'正在读取历史…':runId?'未找到对应的页面记录。':'尚无页面检查结果。'}</p>}
   </div>}
 </section>;
}
