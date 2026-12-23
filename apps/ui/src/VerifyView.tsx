import {DraftChecks} from './components/Workspace';
import PlanPreparation from './components/PlanPreparation';
import TestGoals from './components/TestGoals';
import {hasBusinessSelection} from './workflowJourney';
import {businessName} from './businessNames';
import TargetLoadCard from './components/TargetLoadCard';
import {useContext,useEffect,useMemo,useRef,useState} from 'react';
import {api,projectRulesApi,operationLabels,ruleNames,ruleDescriptions,statusNames,friendlyError,type CommonProps,type Data} from './api/client';
import {useWorkflow} from './useWorkflow';
import {NavigationContext} from './navigation';
import PreparationCard from './components/PreparationCard';
import ProjectRuleCard from './components/ProjectRuleCard';
import CandidateReviewCard from './components/CandidateReviewCard';

const ruleReference=(rule:Data)=>({projectId:rule.projectId,id:rule.id,version:rule.version,contentHash:rule.contentHash});
const sameReference=(a:Data|undefined,b:Data)=>!!a&&['projectId','id','version','contentHash'].every(key=>a[key]===b[key]);
/** Compilation exposes only the confirmed current version in this project. */
export function verificationRules(state:Data,project?:Data):Data[]{
  const versions:Data[]=state.projectRules?.[project?.id??'']?.versions??[];
  return [...(state.rules??[]),...(project?.executableRules??[]).filter((rule:Data)=>rule.ruleRef?.projectId===project?.id&&rule.id===rule.ruleRef.id&&versions.some(version=>version.sourceCurrent!==false&&version.confirmation.status==='confirmed'&&sameReference(rule.ruleRef,ruleReference(version))))];
}
export function verificationCatalog(state:Data,project?:Data):Data{
  if(project?.catalog)return project.catalog;
  // Older hosts expose a global legacy catalog. Dynamic rules require project-local matches.
  return {...state.catalog,matches:(state.catalog?.matches??[]).filter((match:Data)=>(state.rules??[]).some((rule:Data)=>!rule.ruleRef&&rule.hash===match.ruleHash))};
}
export function candidateRequest(rule:Data,resume:boolean,restartCandidateId?:string):Data{return {...(rule.ruleRef?{ruleRef:rule.ruleRef}:{ruleId:rule.id}),confirmRule:true,resume,...(restartCandidateId?{restartCandidateId}:{})};}
export function verificationCheck(rule:Data,confirmed:boolean,templateRef:Data):Data{return {...(rule.ruleRef?{ruleRef:rule.ruleRef}:{ruleId:rule.id}),confirmed,templateRef};}
export function candidateMatchesRule(candidate:Data|undefined,rule:Data):boolean{
  if(rule.ruleRef)return sameReference(candidate?.ruleRef,rule.ruleRef);
  return !!candidate&&(candidate.ruleId??candidate.spec?.ruleRef?.id)===rule.id;
}

export default function VerifyView({state,project,run,act,refresh,select,step}:CommonProps){
  const navigation=useContext(NavigationContext);
  const workflow=useWorkflow(project),{flow,selected,setFlow,setSelected}=workflow;
  const [runPrepOpened,setRunPrepOpened]=useState(false),[candidateOpened,setCandidateOpened]=useState<string>();
  const [showBase,setShowBase]=useState(false);
  const [candidateRestart,setCandidateRestart]=useState<string>();
  const [prepare,setPrepare]=useState(false),[candidatePrep,setCandidatePrep]=useState<string>(),[creating,setCreating]=useState(false),[candidateDirty,setCandidateDirty]=useState(false);
  const [compiling,setCompiling]=useState<string>(),[compileNotice,setCompileNotice]=useState(''),[compileGap,setCompileGap]=useState<Data>();
  const compilationBusy=useRef(false);
  const rules=useMemo(()=>verificationRules(state,project),[state.rules,state.projectRules,project?.id,project?.executableRules]);
  const catalog=useMemo(()=>verificationCatalog(state,project),[state.catalog,state.rules,project?.catalog]);
  const reviewAfterCreate=useRef<string|undefined>(undefined),launching=useRef(false);
  useEffect(()=>{
    if(step)return;
    if(!project?.candidate||reviewAfterCreate.current!==project.candidate.ruleId)return;
    const heading=document.getElementById('candidate-review-heading');
    if(heading&&!heading.closest('[hidden]')){if(project.candidate.status==='ready_for_review')reviewAfterCreate.current=undefined;heading.scrollIntoView({block:'start'});heading.focus({preventScroll:true});}
  },[project?.candidate?.status,project?.candidate?.id]);
  useEffect(()=>{if(candidatePrep){const step=document.getElementById('candidate-preparation');step?.scrollIntoView({block:'start'});step?.focus({preventScroll:true});}},[candidatePrep]);
  useEffect(()=>{if(prepare){const heading=document.querySelector('#run-preparation h2') as HTMLElement|null;heading?.setAttribute('tabindex','-1');heading?.focus();}},[prepare]);
  useEffect(()=>{
    setSelected(previous=>{let next=previous;for(const [id,choice]of Object.entries(previous)){if(choice.version)continue;const rule=rules.find((r:Data)=>r.id===id),match=catalog.matches.find((m:Data)=>m.ruleHash===rule?.hash);if(match){if(next===previous)next={...previous};const reviewed=!!rule&&candidateMatchesRule(project?.candidate,rule)&&project?.candidate?.draftHash===match.ref.hash&&choice.ruleHash===rule.hash&&choice.environmentHash===project?.environmentHash;next[id]={...choice,version:match.ref.hash,confirmed:reviewed&&choice.confirmed};}}return next;});
  },[catalog.matches,rules,project?.candidate,project?.environmentHash]);
  if(!project)return <><h1>业务验证</h1><section className="card empty"><h2>先接入一个项目</h2><p>项目条件就绪后，在这里确认一条流程和本轮规则。</p><button className="btn primary" onClick={()=>select('',undefined,'project')}>前往项目接入</button></section></>;
  const hasSuggestions=(project.discovery?.result?.suggestions?.length??0)>0;
  const businessSelected=hasBusinessSelection({...project,workflow:workflow.snapshot()},state);
  const labels=operationLabels(project);
  const versions:Data[]=state.projectRules?.[project.id]?.versions??[];
  const ruleLabel=(rule:Data)=>rule.ruleRef?businessName(versions.find(version=>sameReference(rule.ruleRef,ruleReference(version)))?.flow??rule.id,versions.findIndex(version=>sameReference(rule.ruleRef,ruleReference(version)))):ruleNames[rule.id]??rule.id;
  const proposal=project.analysis?.proposal,title=flow==='proposal'?proposal?.flow.title:flow==='submit'?labels.submit:labels.edit,available=rules.filter((r:Data)=>r.ruleRef||flow==='proposal'||(flow==='edit'?r.id==='title-update-rule':r.id!=='title-update-rule'));
  const chosenRules=available.filter((r:Data)=>selected[r.id]?.enabled);
  const hasTemplate=(r:Data)=>catalog.matches.some((m:Data)=>m.ruleHash===r.hash&&m.ref.hash===selected[r.id]?.version);
  const ready=chosenRules.length>0&&chosenRules.every(hasTemplate),missing=chosenRules.filter((r:Data)=>!hasTemplate(r));
  const currentRun=run?.projectId===project.id?run:undefined,candidate=project.candidate,candidateInFlow=available.some((r:Data)=>candidateMatchesRule(candidate,r));
  const missingOthers=missing.filter((r:Data)=>!candidateMatchesRule(candidate,r)),continueBlocked=missingOthers.length?`请先完成其它已选检查的方案：${missingOthers.map(ruleLabel).join('、')}`:undefined;
  const change=(id:string,patch:Data)=>{const rule=rules.find((r:Data)=>r.id===id);if(!rule)return;setSelected(previous=>({...previous,[id]:{...(previous[id]??{enabled:false,confirmed:false}),...patch,ruleHash:rule.hash,environmentHash:project.environmentHash}}));};
  const showReview=()=>{if(step){select(project.id,undefined,'step:9');return;}const heading=document.getElementById('candidate-review-heading');heading?.scrollIntoView({block:'start'});heading?.focus({preventScroll:true});};
  async function createCandidate(ruleId:string,prepared=false){
    if(creating)return;
    const rule=rules.find(r=>r.id===ruleId),previous=rule?project!.candidateFailures?.find((c:Data)=>candidateMatchesRule(c,rule))??project!.candidate:undefined,restart=rule&&candidateMatchesRule(previous,rule)&&previous.status==='rejected'?previous.id:undefined;
    if(!prepared&&(restart||!project!.consent||!project!.environmentConfirmed)){setCandidateRestart(restart);setCandidateOpened(ruleId);setCandidatePrep(ruleId);return;}
    if(!await navigation.beforeChange())return;
    setCreating(true);try{await workflow.flush();const rule=rules.find(r=>r.id===ruleId);if(!rule||!workflow.snapshot().flows[flow]?.[ruleId]?.confirmed)throw new Error('规则或条件已经变化，请重新确认预期行为。');reviewAfterCreate.current=ruleId;await api(`/projects/${project!.id}/candidate`,candidateRequest(rule,candidateMatchesRule(project!.candidate,rule),prepared?candidateRestart:undefined));setCandidatePrep(undefined);setCandidateRestart(undefined);await refresh();}finally{setCreating(false);}
  }
  async function prepareBusiness(version:Data,includeInRun=true){
    if(compilationBusy.current||version.sourceCurrent===false||version.confirmation.status!=='confirmed'||project!.environmentCurrent===false)return;
    if(!await navigation.beforeChange())return;
    compilationBusy.current=true;setCompiling(version.id);setCompileNotice('');setCompileGap(undefined);
    try{
      const ref=ruleReference(version);let executable=rules.find(rule=>sameReference(rule.ruleRef,ref)),matches=catalog.matches;
      if(!executable){const result=await projectRulesApi.compile(project!.id,version.id,{ruleRef:ref});if(result.status==='blocked'){setCompileGap(result);await refresh();return;}
        const latest=await api('/state'),current=latest.projects.find((p:Data)=>p.id===project!.id);executable=verificationRules(latest,current).find(rule=>sameReference(rule.ruleRef,ref));matches=verificationCatalog(latest,current).matches;
      }
      if(!executable)throw new Error('RULE_VERSION_MISMATCH');
      if(!includeInRun){setCompileNotice('检查能力已准备，尚未加入本轮检查。');await refresh();return;}
      // This explicit action carries the user's confirmed business version into this run.
      setSelected(previous=>{const qualified=matches.find((match:Data)=>match.ruleHash===executable!.hash&&match.ref.hash===previous[executable!.id]?.version)??matches.find((match:Data)=>match.ruleHash===executable!.hash);return {...previous,[executable!.id]:{enabled:true,confirmed:true,ruleHash:executable!.hash,environmentHash:project!.environmentHash,...(qualified?{version:qualified.ref.hash}:{})}};});
      await workflow.flush();setCompileNotice('已加入本轮检查，请在下方准备检查方案。');await refresh();
    }finally{compilationBusy.current=false;setCompiling(undefined);}
  }
  async function launch(){
    if(launching.current)return;launching.current=true;
    try{await workflow.flush();const checks=chosenRules.map((r:Data)=>{const choice=catalog.matches.find((m:Data)=>m.ruleHash===r.hash&&m.ref.hash===selected[r.id]?.version);if(!choice)throw new Error(`${ruleLabel(r)}：没有有效方案，请先创建并审核`);return verificationCheck(r,workflow.snapshot().flows[flow]?.[r.id]?.confirmed===true,choice.ref);});if(!checks.length)throw new Error('请选择本轮检查');const result=await api(`/projects/${project!.id}/run`,{flow:{id:flow==='proposal'?proposal.flow.id:flow,title},checks});setPrepare(false);await refresh();select(project!.id,result.runId,'verify');}finally{launching.current=false;}
  }
  const activeCandidate=['validating','running'].includes(candidate?.status);
  return <>{!step&&<div className="page-heading"><div><h1>业务验证</h1><p>{project.name} · 选择网站中的业务操作，再勾选需要检查的行为</p></div></div>}<div className="stack verify-layout">{step===3&&project.sourceOnly&&<DraftChecks key={project.id} project={project}/>}{step===5&&<><PlanPreparation selected={chosenRules.length} reusable={chosenRules.length-missing.length} candidate={activeCandidate||chosenRules.some(r=>candidateMatchesRule(candidate,r))?candidate:undefined} unselected={activeCandidate&&!chosenRules.some(r=>candidateMatchesRule(candidate,r))} published={!!candidate&&catalog.matches.some((m:Data)=>m.ref.hash===candidate.draftHash)} onReview={showReview}/></>}{!!step&&<div hidden={![3,5].includes(step)}><ProjectRuleCard key={project.id} projectId={project.id} collection={state.projectRules?.[project.id]} session={project.discovery} refresh={refresh} stage={step===3?"business":"plan"} onEditBusiness={()=>select(project.id,undefined,'step:3')} prepareAction={version=>{
 const ref=ruleReference(version),executable=rules.find(rule=>sameReference(rule.ruleRef,ref)),included=!!executable&&selected[executable.id]?.enabled&&selected[executable.id]?.confirmed&&selected[executable.id]?.ruleHash===executable.hash&&selected[executable.id]?.environmentHash===project.environmentHash;
 const gap=compileGap&&sameReference(compileGap.ruleRef,ref)?compileGap:(project.ruleCompilationGaps??[]).find((item:Data)=>sameReference(item.ruleRef,ref));
 return <>{included?<p className="success">已加入本轮检查</p>:<button className="btn" disabled={!project.supported||project.environmentCurrent===false||!!compiling||creating||activeCandidate||currentRun?.status==='running'||version.confirmation.status!=='confirmed'||version.sourceCurrent===false} onClick={()=>act(()=>prepareBusiness(version))}>{compiling===version.id?'正在准备…':executable?'使用已确认预期并加入本轮':'准备并加入本轮检查'}</button>}{gap?.missing?.length>0&&<div role="status"><p>暂不能准备：需要补齐以下条件。</p><ul>{gap.missing.map((item:Data,index:number)=><li key={index}>{friendlyError(item.detail)}</li>)}</ul></div>}</>;
 }}/></div>}{step===5&&<>{compileNotice&&<p role="status" className="info-strip">已加入本轮检查，请在下方准备或复用方案。</p>}</>}
    {step===9&&!candidate&&<section className="card"><h2>查看当前步骤的依据</h2><p>{ready?'已选方案存在目录记录，可在“检查方法”核对精确版本和适用条件；本次没有新候选验证记录。':'尚无候选方案或有效复用记录，请先准备检查方案。'}</p><button className="btn" onClick={()=>select(project.id,undefined,'step:5')}>补齐检查方案</button></section>}
    {project.sourceOnly&&step!==3&&<div className="notice">源码已导入。正式运行仍需核对运行条件及相应验证资格。</div>}

    {!step&&versions.length>0&&<section className="card stack" aria-label="项目规则显式编译"><h2>编译已确认的项目规则</h2><p>编译只绑定此精确版本的执行能力与独立验证资源。编译不会生成合格方案，也不代表业务已通过；仍需生成方案、自动验证、项目试运行和双重审核。</p>
      {versions.map(version=>{const ref=ruleReference(version),compiled=rules.some(rule=>sameReference(rule.ruleRef,ref)),gap=compileGap&&sameReference(compileGap.ruleRef,ref)?compileGap:(project.ruleCompilationGaps??[]).find((item:Data)=>sameReference(item.ruleRef,ref));return <article key={`${version.id}:${version.version}:${version.contentHash}`} className="rule-row"><h3>{version.flow} · v{version.version}</h3><p className="fine">{version.sourceCurrent===false?'来源已变化，请重新分析':compiled?'已编译，尚需生成与审核检查方案':version.confirmation.status==='confirmed'?'已确认，等待显式编译':'请先在项目规则库确认当前版本'}</p><button className="btn" disabled={(!!step&&!project.supported)||!!compiling||creating||activeCandidate||currentRun?.status==='running'||version.confirmation.status!=='confirmed'||version.sourceCurrent===false||compiled} onClick={()=>act(()=>prepareBusiness(version,false))}>{compiling===version.id?'正在编译…':'编译此精确规则版本'}</button>{gap?.missing?.length>0&&<div role="status"><h4>无法编译：缺少可信执行能力或验证资源</h4><ul>{gap.missing.map((item:Data,index:number)=><li key={index}>{friendlyError(item.detail)} <span className="fine">（{item.code}）</span></li>)}</ul></div>}</article>})}
      {compileNotice&&<p role="status" className="info-strip">{compileNotice}</p>}
    </section>}
    {currentRun&&(!step||step===10)?<section className="card run-progress" aria-live="polite"><div className="card-header"><h2>本轮进度</h2><span className="pill">{statusNames[currentRun.status]}</span></div><p>{currentRun.flow.title}</p><p>{currentRun.status==='completed'?'本轮执行已完成，请查看实际检查结果。':currentRun.status==='running'?'正在执行检查并收集证据，请勿重复启动。':friendlyError(currentRun.uncovered?.[0]??'本轮未完成，请核对条件后重新运行。')}</p><details><summary>运行详情</summary><p>运行 {currentRun.id}</p><p>{statusNames[currentRun.events.at(-1)?.phase]??currentRun.events.at(-1)?.detail??'等待实际执行'}</p></details><div className="actions">{currentRun.status==='running'&&<button className="btn danger" onClick={()=>act(async()=>{await api(`/runs/${currentRun.id}/stop`,{});await refresh();})}>停止本轮运行</button>}{currentRun.status!=='running'&&<button className="text-button" onClick={()=>select(project.id,undefined,step?'step:3':'verify')}>选择其他检查或重新运行</button>}<button className="btn primary" onClick={()=>select(project.id,currentRun.id,'report')}>{currentRun.status==='running'?'查看运行进度':'查看检查结果'}</button></div></section>:<>
    {step===3&&hasSuggestions&&!project.sourceOnly&&<button className="btn" aria-expanded={showBase} onClick={()=>setShowBase(!showBase)}>{showBase?"收起基础检查":"展开基础检查"}（已选{chosenRules.length}项）</button>}<section className="card" hidden={project.sourceOnly||!!step&&![3,5,10].includes(step)||step===3&&hasSuggestions&&!showBase}><div className="card-header"><h2>{step===5?'本轮检查方案':step===10?'业务正确性检查':'你想检查什么？'}</h2><span className="pill">已选择 {chosenRules.length} 条规则</span></div>{(!step||step===3)?<><label className="field">要检查网站的哪种操作？<select aria-describedby="operation-help" disabled={!!step&&step!==3} value={flow} onChange={e=>{const next=e.target.value;act(async()=>{if(!await navigation.beforeChange())return;await setFlow(next);setPrepare(false);setCandidatePrep(undefined);});}}><option value="submit">{labels.submit}</option><option value="edit">{labels.edit}（其他字段不变）</option>{proposal&&<option value="proposal">{labels.proposal}</option>}</select></label>{flow==='proposal'&&proposal&&<div className="notice"><p>AI 推荐的操作需要你核对业务含义；当前只可使用下方已具备验证能力的规则。</p><details><summary>查看 AI 原始建议与操作名称{project.analysis?.issues?.length>0&&<span> · {project.analysis.issues.length} 处需核对</span>}</summary><p>{proposal.flow.title}</p>{proposal.pendingRules.map((r:Data,index:number)=><article className="rule-row" key={index}>
        <h3>待确认建议 {index+1}</h3>
        {([['前提条件','preconditions'],['预期变化','expectedChanges'],['应保持不变','invariants']] as const).map(([label,field])=>
          r[field]?.length>0&&<div key={field}><strong>{label}</strong>
            <ul className="clause-list">{r[field].map((item:string,i:number)=><li key={i}>{item}
              {project.analysis?.issues?.filter((issue:Data)=>issue.ruleIndex===index&&issue.field===field&&issue.index===i)
                .map((issue:Data)=><p className="info-strip" key={issue.code}><strong>本机核对</strong>　{friendlyError(issue.code)}</p>)}
            </li>)}</ul>
          </div>)}
        <p className="fine">模型标注的来源　{r.source}</p>
        <p className="fine">建议时限 {r.completionDeadline} 毫秒，需核实依据</p>
      </article>)}
      {proposal.matchReasons?.length>0&&<><h3>模型的理由与假设</h3><ul>{proposal.matchReasons.map((reason:string,i:number)=><li key={i}>{reason}</li>)}</ul></>}</details><p>选择与实际业务语义一致的规则；不同语义需要补齐可信验证能力。</p></div>}<p id="operation-help">先选择操作，再在下方检查项中选择是否加入本轮。只切换操作或保存测试目标，不会选中检查项；未确认项仅观察。</p></>:<div className="selection-summary"><p>{flow==='proposal'?labels.proposal:flow==='edit'?labels.edit:labels.submit} · {chosenRules.length} 项检查</p><button className="text-button" onClick={()=>select(project.id,run?.id,'step:3')}>修改检查范围与目标</button></div>}
    <p className="fine" role="status">{workflow.status}</p>{workflow.error&&<div className="notice error" role="alert"><p>{workflow.error}</p><div className="actions" hidden={workflow.sessionExpired}><button className="btn" onClick={()=>void workflow.retry()}>保留本页并重新保存</button><button className="btn" onClick={()=>act(workflow.loadSaved)}>加载已保存的选择</button></div></div>}
    {(step&&step!==3?chosenRules:available).map((r:Data)=>{const candidate=project.candidateFailures?.find((c:Data)=>candidateMatchesRule(c,r))??project.candidate,matches=catalog.matches.filter((m:Data)=>m.ruleHash===r.hash),choice=selected[r.id],chosen=choice?.version?matches.find((m:Data)=>m.ref.hash===choice.version):matches[0];return <div className="rule-row" key={r.id}><h3 id={`rule-title-${r.id}`}>{ruleLabel(r)}</h3><p id={`rule-description-${r.id}`}>{ruleDescriptions[r.id]??[...r.expectedChanges,...r.invariants].join('；')}</p>{(!step||step===3)&&<label className="field"><span>这项检查是否加入本轮？</span><select aria-label={ruleLabel(r)} aria-describedby={`rule-description-${r.id}`} value={!choice?.enabled?'off':choice.confirmed?'confirm':'observe'} onChange={e=>change(r.id,{enabled:e.target.value!=='off',confirmed:e.target.value==='confirm',version:choice?.version??chosen?.ref.hash})}><option value="off">不加入本轮</option><option value="confirm">加入检查，并确认上述预期</option><option value="observe">仅观察，不判对错</option></select></label>}{choice?.enabled&&!choice.confirmed&&<p className="notice">规则尚未确认：本条仅观察，不判对错。条件或版本变化后需重新确认。</p>}<details><summary>查看完整规则定义</summary><p>{[...r.expectedChanges,...r.invariants].join('；')}</p></details>
      {step===3?<p className="fine">{matches.length?'已有方案，后续核对版本与适用条件。':'尚需准备方案；在“检查方法”核对支持能力。'}</p>:matches.length>0?<><p className="fine">{chosen?'已有可用方案；请核对适用条件。':'原版本已不可用，请重新选择版本并确认。'}</p><details><summary>检查方案与版本</summary><label className="field">检查方案版本<select disabled={!!step&&step!==5} value={choice?.version??chosen?.ref.hash??''} onChange={e=>change(r.id,{version:e.target.value,confirmed:false})}>{!chosen&&<option value={choice?.version}>原版本已不可用，请重新选择并确认</option>}{matches.map((m:Data)=><option key={m.ref.hash} value={m.ref.hash}>{m.ref.id} @ {m.ref.version}</option>)}</select></label>{(!step||step===5)&&<button className="text-button" disabled={(!!step&&step!==5)||!choice?.confirmed||!state.settings.model||!state.settings.hasKey||creating||activeCandidate} onClick={()=>act(()=>createCandidate(r.id))}>调用模型重新生成方案</button>}</details></>:!choice?.enabled&&!candidateMatchesRule(candidate,r)?<p className="fine">尚无可用方案，选中此项后可创建。</p>:<div className="notice"><p>{candidateMatchesRule(candidate,r)&&candidate?.status==='ready_for_review'?'方案已完成自动验证，请审核后使用。':'还没有可用检查方案；确认预期行为后创建，再完成审核。'}</p>{step&&step!==5?<button className="btn" onClick={()=>select(project.id,undefined,'step:5')}>补齐检查方案</button>:candidateMatchesRule(candidate,r)&&candidate?.status==='ready_for_review'?<button className="btn" onClick={showReview}>审核这条检查方案</button>:<button id={`candidate-create-${r.id}`} className="btn" disabled={(!!step&&step!==5)||!choice?.enabled||!choice.confirmed||!state.settings.model||!state.settings.hasKey||activeCandidate||creating} onClick={()=>act(()=>createCandidate(r.id))}>{creating?'正在创建方案…':candidateMatchesRule(candidate,r)&&candidate?.status==='rejected'?'重新准备方案（新任务）':candidate?.phase==='awaiting_trial'&&candidateMatchesRule(candidate,r)?'执行原方案的试运行':'调用模型创建检查方案'}</button>}{(!state.settings.model||!state.settings.hasKey)&&<button className="text-button" onClick={()=>select(project.id,undefined,'settings')}>先设置模型连接</button>}{!choice?.confirmed&&<p className="fine">创建方案前，需要确认本条规则的预期行为。</p>}</div>}
      {candidateOpened===r.id&&<div hidden={candidatePrep!==r.id} id="candidate-preparation" role="region" aria-label="创建方案前准备" tabIndex={-1}>{candidateRestart&&<p className="notice">将创建新候选任务并使用新的有限预算：最多{state.preset?.maxCalls??8}次模型调用、{state.preset?.maxAutoRevisions??2}次自动修订。旧任务的失败记录和调用预算保留；不会自动审核或执行正式检查。</p>}<PreparationCard key={`${project.environmentHash}:${candidateRestart??r.id}`} project={project} includeSending title={candidateRestart?"重新准备检查方案":"创建方案前准备"} actionLabel={candidateRestart?"确认新任务并调用模型":"确认范围并调用模型创建方案"} onCancel={()=>{setCandidatePrep(undefined);setCandidateRestart(undefined);requestAnimationFrame(()=>document.getElementById(`candidate-create-${r.id}`)?.focus());}} onReady={()=>createCandidate(r.id,true)}/></div>}
      {step!==3&&chosen&&<details><summary>检查方案的适用条件与匹配依据</summary><p>{chosen.applicable.join('；')}</p><p>不适用于：{chosen.excluded.join('；')}</p><p>{chosen.instructions}</p></details>}</div>;})}
      {chosenRules.length>0&&<div className="info-strip selection-summary"><strong>本轮：{chosenRules.filter((r:Data)=>selected[r.id].confirmed).length} 项判定，{chosenRules.filter((r:Data)=>!selected[r.id].confirmed).length} 项仅观察</strong>{missing.length>0&&<p>待准备方案：{missing.map(ruleLabel).join('、')}。所选检查会全部保留。</p>}</div>}
      <div className="actions task-actions" hidden={!!step&&step!==10}><button id="run-prepare-trigger" className="btn primary" disabled={(!!step&&!project.supported)||!ready||!!workflow.error||creating||activeCandidate} onClick={()=>{setRunPrepOpened(true);setPrepare(true);}}>准备本轮检查</button></div>{step!==3&&!ready&&<p className="fine">{chosenRules.length?'请先补齐所选检查的方案并完成审核。':'请选择要加入本轮的检查项。'}</p>}
    </section>
    {candidate&&<div hidden={(!!step&&![9].includes(step))||(!candidateInFlow&&!candidateDirty)}><CandidateReviewCard key={project.id} state={{...state,catalog}} {...{project,refresh,select,continueBlocked}} onDirtyChange={setCandidateDirty} stage={step} hideContinue/></div>}
    {runPrepOpened&&<div hidden={!prepare||(!!step&&step!==10)} id="run-preparation"><PreparationCard project={project} title="本轮运行准备" onCancel={()=>{setPrepare(false);requestAnimationFrame(()=>document.getElementById("run-prepare-trigger")?.focus());}} onReady={launch}/></div>}
    </>}

<div hidden={step!==3}><details open={!hasSuggestions||project.journey?.skipAnalysis||undefined}><summary>测试目标与补充说明</summary><TestGoals {...{project,state,act,refresh,select}}/></details></div>
    {step===10&&(project.journey&&project.journey.goal!=='correctness'&&currentRun
      ?<TargetLoadCard key={currentRun.id} {...{state,project,run:currentRun,act,refresh,select}}/>
      :<section className="card"><h2>目标负载（可选）</h2>
         <p>{project.journey?.goal==='correctness'||!project.journey?'本轮未选择目标负载，本次不执行。':'请先完成业务检查，或选择具有有效通过证据的历史运行。'}</p>
       </section>)}
    {step===3&&!businessSelected&&<p id="check-selection-help" className="notice" role="status">{hasSuggestions?'尚未确认要检查的业务。请勾选上方业务，核对预期后点击“确认并保存项目规则”。':project.sourceOnly?'当前没有可确认的业务建议。可先选好检查草稿，在运行准备中核对环境后再确认。':'还没有选择检查项。请在上方检查项中选择“加入检查，并确认上述预期”或“仅观察，不判对错”。'}</p>}
    {step&&[3,9].includes(step)&&<div className="actions"><button className="btn primary" disabled={step===3&&!businessSelected} aria-describedby={step===3&&!businessSelected?'check-selection-help':undefined} onClick={()=>select(project.id,run?.id,'step:'+(step+1))}>{step===3?'保存并继续：运行检查':'继续：执行检查'}</button></div>}
    {step===5&&ready&&!activeCandidate&&!creating&&<div className="actions"><button className="btn primary" onClick={()=>select(project.id,run?.id,'step:10')}>继续：执行检查</button></div>}
  </div></>;
}
