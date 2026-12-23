import type {JointDraft} from '@website-verification/contracts/joint';
import type {BrowserPlan} from '@website-verification/contracts/browser';
import {useTaskProgress,overviewInterval} from './useTaskProgress';
import {resultSummary} from './reportEvidence';
import JourneyDetails from './components/JourneyDetails';
import {lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {api,connect,isSessionExpired,subscribeSession,friendlyError,type Data} from './api/client';
import {NavigationContext,type LeaveGuard} from './navigation';
import WorkflowJourney from './components/WorkflowJourney';
import Brand from './components/Brand';
import {Folder, FolderPlus, LogOut, Settings, HelpCircle, ChevronRight, ChevronDown, History} from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import {WorkspaceSide} from './components/Workspace';
import WorkflowTasks from './components/WorkflowTasks';
import ProjectView from './ProjectView';
import VerifyView from './VerifyView';
import ReportView from './ReportView';
import LocalTools from './components/LocalTools';
import SettingsView from './SettingsView';
import {journeySteps,stageForStep,parseStep,stepPage,createViewPositionWriter,hasBusinessSelection} from './workflowJourney';
const JointWorkspace=lazy(()=>import('./components/JointWorkspace'));
const BrowserWorkspace=lazy(()=>import('./components/BrowserWorkspace'));
const missingSelection='请先确认至少一项检查，再准备检查方法。';
const clearSelectionNotice=(current:string)=>current===missingSelection?'':current;
const params=()=>new URLSearchParams(location.search);
const initialStep=()=>params().has('step')?parseStep(params().get('step')):params().get('page')==='report'?11:params().get('page')==='verify'?3:params().get('page')==='repair'?12:1;
type LeavePrompt={save:()=>Promise<void>;resolve:(leave:boolean)=>void};
export default function App(){
  const [step,setStep]=useState(initialStep),[detailsOpen,setDetailsOpen]=useState(false);
  const [mode,setMode]=useState(()=>params().get('mode'));
  const separate=mode==='browser'||mode==='joint';
  const detailsButton=useRef<HTMLButtonElement>(null);
  const [snapshot,setState]=useState<Data>(),[page,setPage]=useState(params().get('page')==='settings'?'settings':stepPage(initialStep())),[projectId,setProjectId]=useState(params().get('project')??''),[runId,setRunId]=useState(params().get('run')??''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[closed,setClosed]=useState(false),[leavePrompt,setLeavePrompt]=useState<LeavePrompt>(),[leaving,setLeaving]=useState(false);
  const viewWriter=useRef<ReturnType<typeof createViewPositionWriter>|undefined>(undefined);
  if(!viewWriter.current)viewWriter.current=createViewPositionWriter(async(pid,next)=>{const preferences=await api('/projects/'+pid+'/journey');await api('/projects/'+pid+'/journey',{...preferences,lastStep:next,viewOnly:true});},()=>setError('浏览位置尚未保存，但仍可继续查看。'));
  const [sessionLost,setSessionLost]=useState(isSessionExpired),[reconnecting,setReconnecting]=useState(false);
  const state=useTaskProgress(snapshot,projectId,!sessionLost&&!closed);
  const pollDelay=useRef(1500);
  pollDelay.current=overviewInterval(snapshot);
  const reconnectingRef=useRef(false),sessionNotice=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(sessionLost){sessionNotice.current?.scrollIntoView({block:'start'});sessionNotice.current?.focus({preventScroll:true});}},[sessionLost]);
  useEffect(()=>subscribeSession(setSessionLost),[]);
  async function reconnect(){if(reconnectingRef.current)return;reconnectingRef.current=true;setReconnecting(true);try{await connect();await refresh();setError('');}catch{setError('CONNECTION_FAILED');setSessionLost(true);}finally{reconnectingRef.current=false;setReconnecting(false);}}
  // In-memory per project only. A draft never contains the consent checkbox.
  const jointDrafts=useRef(new Map<string,JointDraft>());
  const pageDrafts=useRef(new Map<string,BrowserPlan>());
  const guards=useRef(new Map<string,LeaveGuard>()),navigationBusy=useRef(false),lastUrl=useRef(location.href),positions=useRef(new Map<string,number>()),restorePosition=useRef<number|undefined>(undefined),initial=useRef(true);
  const stateReads=useRef({requested:0,applied:0});
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const revision=++stateReads.current.requested,next=await api('/state',undefined,'GET',signal);
    // An older poll must not overwrite the state read after a completed user action.
    if(!signal?.aborted&&revision>stateReads.current.applied){stateReads.current.applied=revision;setState(next);}
  },[]);
  const navigation=useMemo(()=>({beforeChange:()=>canLeave(),register:(id:string,guard:LeaveGuard)=>{guards.current.set(id,guard);return()=>{if(guards.current.get(id)===guard)guards.current.delete(id);};},confirmLeave:(save:()=>Promise<void>)=>new Promise<boolean>(resolve=>setLeavePrompt({save,resolve}))}),[]);
  async function canLeave(){for(const guard of guards.current.values())if(!await guard())return false;return true;}
  function applyLocation(){const next=initialStep();setMode(params().get('mode'));setStep(next);setPage(params().get('page')==='settings'?'settings':stepPage(next));setProjectId(params().get('project')??'');setRunId(params().get('run')??'');lastUrl.current=location.href;}
  useEffect(()=>{
    if(closed)return;
    let alive=true,polling=false;
    const controller=new AbortController();
    const poll=async()=>{
      if(!alive||polling||isSessionExpired()||reconnectingRef.current)return;
      polling=true;
      try{await refresh(AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]));}
      catch(error){if(alive)setError((error as Error).name==='TimeoutError'?'STATE_REFRESH_TIMEOUT':(error as Error).message);}
      finally{polling=false;}
    };
    void connect().then(poll).catch(e=>{if(alive)setError(e.message);});
    let elapsed=0;
    const timer=setInterval(()=>{
      elapsed+=1500;
      if(elapsed>=pollDelay.current&&document.visibilityState!=='hidden'){elapsed=0;void poll();}
    },1500);
    const onVisible=()=>{if(document.visibilityState==='visible'){elapsed=0;void poll();}};
    document.addEventListener('visibilitychange',onVisible);
    const back=()=>{void canLeave().then(ok=>{if(ok){setError(clearSelectionNotice);applyLocation();}else history.pushState({},'',lastUrl.current);}).catch(e=>setError(e.message));};
    window.addEventListener('popstate',back);
    return()=>{alive=false;controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',onVisible);window.removeEventListener('popstate',back);};
  },[closed,refresh]);
  useEffect(()=>{if(!state)return;if(initial.current){initial.current=false;return;}const visible=document.querySelector(page==='settings'?'div[data-page=settings] h1':'.step-heading h1') as HTMLElement|null;visible?.setAttribute('tabindex','-1');visible?.focus({preventScroll:true});window.scrollTo({top:restorePosition.current??0});restorePosition.current=undefined;},[page,step,projectId,runId,mode,!!state]);

  function select(pid:string,rid?:string,target=page){
    if(!separate&&page!=='settings'&&params().get('step')===String(step)&&target==='step:'+step&&pid===projectId&&(rid??'')===runId)return;
    if(navigationBusy.current)return;navigationBusy.current=true;
    void (async()=>{if(!await canLeave())return;setError(clearSelectionNotice);if(page!=='settings')positions.current.set(projectId+':step:'+step,window.scrollY);const from=page==='settings'?params().get('from'):undefined;if(page==='settings'&&target===from)restorePosition.current=positions.current.get(pid+':'+target);const explicit=target.startsWith('step:')?parseStep(target.slice(5)):undefined;
      const nextMode=target==='browser'||target==='browser-results'?'browser':target==='joint'||target==='joint-results'?'joint':
        separate&&(target==='settings'||page==='settings'&&target===from)?mode:null;
      let next=explicit??(target==='browser'||target==='joint'?3:target==='browser-results'||target==='joint-results'||target==='report'?11:target==='repair'?12:target==='settings'?step:pid!==projectId?1:target===page?step:target==='verify'?(rid?10:3):4);
      if(pid&&next===5&&target!=='settings'){
        const latest=await api('/state');setState(latest);
        if(!hasBusinessSelection(latest.projects.find((p:Data)=>p.id===pid),latest)){next=3;setError(missingSelection);}
      }
      const destination=target==='settings'?'settings':stepPage(next);
      if(pid&&target!=='settings')viewWriter.current!.save(pid,next);

      const q=new URLSearchParams({page:destination,step:String(next)});if(nextMode)q.set('mode',nextMode);if(pid)q.set('project',pid);if(rid)q.set('run',rid);if(target==='settings'&&page!=='settings')q.set('from','step:'+step);history.pushState({},'',`?${q}`);applyLocation();})().catch(e=>setError(e.message)).finally(()=>{navigationBusy.current=false;});
  }
  function act(work:()=>Promise<void>){if(busy)return;setError('');setBusy(true);void work().catch(e=>setError(e.message)).finally(()=>setBusy(false));}
  const project=state?.projects.find((p:Data)=>p.id===projectId),run=state?.runs.find((r:Data)=>r.id===runId&&r.projectId===projectId);
  // Guard entry links once; revisions inside05 must retain the user's local inputs.
  useEffect(()=>{
    if(!state||page==='settings'||step!==5||!project||hasBusinessSelection(project,state))return;
    setError(missingSelection);
    const q=params();q.set('page','verify');q.set('step','3');history.replaceState({},'',`?${q}`);applyLocation();
  },[page,step,projectId,!!state]);
  if(closed)return <main className="closed"><h1>本次会话已退出</h1><p>测试密码、Token 和未记住的模型密钥已清除。</p></main>;
  const hasPages=!!project?.sourceScope;
  const showTool=!!project&&separate&&[3,11].includes(step)&&page!=='settings';
  const showBrowser=showTool&&mode==='browser',showJoint=showTool&&mode==='joint';
  const withSide=!!project&&!showTool&&[3,4].includes(step)&&page!=='settings';
  const props={state:state!,project,run,refresh,act,select,step,busy,settingsReturn:params().get('from')??undefined};
  function finishLeave(leave:boolean){leavePrompt?.resolve(leave);setLeavePrompt(undefined);setLeaving(false);}
  return <NavigationContext.Provider value={navigation}><div className={detailsOpen?'app details-open':'app'}><a className="skip" href="#main">跳转到主要内容</a><aside className="sidebar">
      <Brand/>
      <div className="project-switch"><Folder size={18} aria-hidden/>
        <label className="sr-only" htmlFor="project-switch">切换项目</label><select id="project-switch" value={projectId} onChange={e=>{select(e.target.value,undefined,'step:'+(state?.projects.find((p:Data)=>p.id===e.target.value)?.journey?.lastStep??1));}}><option value="">导入新项目</option>{state?.projects.map((p:Data)=><option key={p.id} value={p.id}>{p.name} · {p.id.slice(0,6)}</option>)}</select>
        <ChevronDown size={16} aria-hidden/>
      </div>
      {state&&<WorkflowJourney step={step} settings={page==='settings'} onStep={next=>select(projectId,showTool&&next!==step?undefined:runId,showTool&&next!==1?(next===11?mode+'-results':mode):'step:'+next)}/>}
      <div className="side-footer">
        <div className="connection" data-connected={!!state&&!sessionLost}>{sessionLost?'连接已失效':state?'本机已连接':'正在连接'}</div>
        <button className="nav-settings" aria-current={page==='settings'?'page':undefined} onClick={()=>select(projectId,runId,'settings')}><Settings size={18} aria-hidden/>设置</button>
      </div>
    </aside>
    <div className="main">
      <header className="topbar">
        <div className="breadcrumb"><strong>{project?.name??'本地工作台'}</strong><ChevronRight size={15} aria-hidden/>
          <span>{page==='settings'?'设置':step===1?'项目概览':step<11?'业务检查':'结果与复测'}</span>
          {run&&step>=11&&<code>{run.id.slice(0,8)}</code>}
        </div>
        <div className="top-actions">
          {project&&step===1&&<button className="btn" onClick={()=>select('',undefined,'step:1')}><FolderPlus size={16} aria-hidden/>导入项目</button>}
          {page!=='settings'&&step>1&&step<11&&project&&<button className="text-button" onClick={()=>select(project.id,undefined,showTool?mode+'-results':'step:11')}><History size={17} aria-hidden/>查看历史</button>}
          <button className="text-button" title="退出会话" aria-label="退出会话" onClick={()=>act(async()=>{if(!await canLeave())return;await api('/session/close',{});pageDrafts.current.clear();jointDrafts.current.clear();setClosed(true);})}><LogOut size={17} aria-hidden/></button>
        </div>
      </header><main id="main" className="page" data-task={page==='settings'?'settings':step} tabIndex={-1}><div aria-live="polite" className="status-line">{busy?'正在处理请求…':''}</div>{sessionLost&&<div ref={sessionNotice} tabIndex={-1} className="notice error" role="alert"><strong>工作台连接已失效</strong><p>当前页面和输入已保留。重新连接只读取最新状态，不会自动创建方案、提交审核或开始检查。</p>{error==='CONNECTION_FAILED'&&<p>{friendlyError(error)}</p>}<button className="btn primary" disabled={reconnecting} onClick={()=>void reconnect()}>{reconnecting?'正在重新连接…':'重新连接工作台'}</button></div>}{error&&!sessionLost&&error!=='SESSION_REQUIRED'&&<div className="notice error" role="alert">{friendlyError(error)}<button className="text-button" onClick={()=>setError('')}>关闭提示</button></div>}{!state?<p role="status">正在连接本机服务…</p>:<>{page!=='settings'&&<section className="step-heading" data-step={String(stageForStep(step).id).padStart(2,'0')} aria-label="当前流程位置"><div className="title-block">
        <div><p className="eyebrow">{step===1?(project?'本机目录':'本地业务验收'):step<11?stageForStep(step).title:run?.flow?.title??'业务验收'}</p>
        <h1>{showJoint?(step===3?'多角色联合验收':'联合结果与复测'):showBrowser?(step===3?'页面交互检查':'页面结果与复测'):step===1?project?.name??'选择项目':step===2?'整理业务':step===3?'确认范围与预期':step===4?'准备运行环境':step===5?'检查方案':step===9?'审核方案':step===10?'执行检查':step===11?(run?resultSummary(run).title:'结果与复测'):'修复与复测'}</h1></div>
        {showJoint?<span className="fine joint-env">本机测试副本 · Edge / REST / SQLite</span>:showBrowser?<span className="fine">本机 Edge · 离线会话</span>:<button ref={detailsButton} className="text-button help-entry" aria-label="查看说明与验证依据" onClick={()=>setDetailsOpen(true)}><HelpCircle size={16} aria-hidden/>操作说明</button>}
      </div>
        {project&&[3,11].includes(step)&&(hasPages||showTool)&&<nav aria-label="检查方式" className="mode-tabs">
          <button aria-pressed={!showTool} onClick={()=>select(projectId,undefined,'step:'+step)}>接口与数据</button>
          <button aria-pressed={showBrowser} onClick={()=>select(projectId,undefined,step===3?'browser':'browser-results')}>页面交互</button>
          <button aria-pressed={showJoint} onClick={()=>select(projectId,undefined,step===3?'joint':'joint-results')}>多角色联验</button>
        </nav>}
        {!showTool&&<WorkflowTasks {...{step,project,run,state}} onStep={next=>select(projectId,runId,'step:'+next)}/>}
        {!showTool&&step!==1&&step!==11&&<div className="current-task">
          <h2>{journeySteps[step-1].title}</h2>
          {step===12&&<p>关联原运行核对变化，重新准备并明确开始复测。</p>}
          {step>1&&step!==12&&<button className="text-button" onClick={()=>select(projectId,runId,'step:'+(step===9?5:step-1))}>返回：{journeySteps[(step===9?5:step-1)-1].title}</button>}
        </div>}
      </section>}
      <div className={withSide?'work-grid':'work-region'}>
        <div className="work-body">
          {project&&showJoint&&<Suspense fallback={<p role="status">正在读取联合验收方案…</p>}>
            <JointWorkspace key={projectId+':'+project.sourceRevision} {...props} project={project} runId={runId} drafts={jointDrafts.current}/>
          </Suspense>}
          {project&&showBrowser&&<Suspense fallback={<p role="status">正在读取页面方案…</p>}>
            <BrowserWorkspace key={projectId} {...props} project={project} runId={runId} drafts={pageDrafts.current}/>
          </Suspense>}
          <div data-page="project" hidden={page!=='project'}><ProjectView key={projectId||'new'} {...props}/></div>
          <div data-page="verify" hidden={showTool||page!=='verify'}><VerifyView key={projectId||'new'} {...props}/></div>
          <div data-page="report" hidden={showTool||page!=='report'&&page!=='repair'}><ReportView key={projectId||'new'} {...props}/></div>
          <div data-page="settings" hidden={page!=='settings'}><SettingsView {...props} settingsRunId={runId} localPanel={<LocalTools active={page==='settings'}/>}/></div>
        </div>
        {withSide&&<WorkspaceSide {...props}/>}
      </div>
    </>}</main></div>{detailsOpen&&state&&<JourneyDetails {...props} onClose={()=>{setDetailsOpen(false);detailsButton.current?.focus();}}/>}</div>{leavePrompt&&<Dialog.Root open onOpenChange={open=>{if(!open&&!leaving)finishLeave(false)}}><Dialog.Portal><Dialog.Overlay className="modal-dim"/><Dialog.Content className="leave-dialog" onPointerDownOutside={e=>e.preventDefault()}><Dialog.Title>审核说明尚未保存</Dialog.Title><Dialog.Description>保存后再离开，或放弃本次修改。已保存的材料和验证证据会保留。</Dialog.Description><div className="actions"><button className="btn" disabled={leaving} onClick={()=>finishLeave(false)}>留在本页</button><button className="btn" disabled={leaving} onClick={()=>finishLeave(true)}>放弃修改并离开</button><button className="btn primary" disabled={leaving} onClick={()=>{setLeaving(true);void leavePrompt.save().then(()=>finishLeave(true)).catch(e=>{setLeaving(false);setError(friendlyError(e.message));});}}>保存并离开</button></div></Dialog.Content></Dialog.Portal></Dialog.Root>}</NavigationContext.Provider>;
}
