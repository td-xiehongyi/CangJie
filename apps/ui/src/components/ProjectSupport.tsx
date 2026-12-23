import {ArrowRight, CheckCircle2, CircleHelp, Database, FileCode2, Monitor, RefreshCw, Download} from 'lucide-react';
import {useEffect,useState} from 'react';
import {usePageEntry,pageIssue} from '../browserInputs';
import {api,download,type Data} from '../api/client';

export default function ProjectSupport({project,visible,onBusiness,onChecks,onBrowser,onJoint}:{project:Data;visible:boolean;onBusiness:()=>void;onChecks:()=>void;onBrowser:()=>void;onJoint?:()=>void}){
 const entries:Data[]=project.sourceSnapshot?.files?.filter((f:Data)=>/\.html$/i.test(f.path))??[];
 const entry=entries.find(f=>f.path==='index.html')?.path??entries[0]?.path;
 const check=usePageEntry(project,entry,visible);
 const issue=check.data?.issues[0];
 const browser=!!project.sourceScope;
 const django=project.sourceSnapshot?.files?.some((file:Data)=>file.path==='manage.py');
 const inventory=project.sourceSnapshot?.files?.some((file:Data)=>file.path==='jianshi-node.json');
 const joint=browser&&onJoint&&(inventory||django||/gitea/i.test(project.name??'')||project.sourceSnapshot?.files?.some((file:Data)=>file.path==='verification.json'||file.path==='jianshi-lab.json'));
 const catalog=joint&&project.sourceSnapshot?.files?.some((file:Data)=>file.path==='jianshi-lab.json');
 const canTry=!!check.data&&!check.isError&&!issue;
 const [result,setResult]=useState<Data>(),[error,setError]=useState(false),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0);
 const key=`${project.id}:${project.sourceRevision}:${project.sourceHash}:${project.directory}`;
 useEffect(()=>{
  setResult(undefined);setError(false);if(!visible)return;
  const controller=new AbortController();setLoading(true);
  void api(`/projects/${encodeURIComponent(project.id)}/support`,undefined,'GET',controller.signal).then(value=>{
   if(value.projectId!==project.id||!['compatible','needs_configuration','unsupported'].includes(value.status)||!Array.isArray(value.gaps))throw new Error('INVALID_SUPPORT_RESULT');
   if(!controller.signal.aborted)setResult({...value,key});
  }).catch(()=>{if(!controller.signal.aborted)setError(true);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return()=>controller.abort();
 },[key,visible,attempt]);
 const support=result?.key===key?result:undefined;
 const ok=support?.status==='compatible',unsupported=support?.status==='unsupported';
 const stale=!!support&&!!project.sourceHash&&project.sourceHash!==support.sourceHash;
 const ready=project.preparation?.sessionCurrent===true&&project.environmentCurrent!==false&&!stale;
 const label=ok?'符合当前静态支持条件':unsupported?'超出当前自动准备范围':'还需补充运行配置';
 return <section className="project-support" aria-label="当前项目的静态支持情况">
  <div className="support-lead">
   {error?<p role="alert">暂时无法核对支持范围；这不代表网站有问题。可重新读取，或先整理业务。</p>:loading||!support?<p role="status">正在本机只读核对支持范围…</p>:<>
    <h2>{stale?'源码已变化，请重新导入':inventory?'可以核对三人领料审批与库存':django?'可以准备 Django 测试副本':catalog?'已发现联验目录，可从中文预期生成方案':ready?'环境已核对，可以选择检查':ok?'可以整理业务并准备检查':canTry?'可尝试离线页面检查，接口验证还需配置':issue?.kind==='compile'?'页面需要构建或连接本机网站':browser&&unsupported?'页面可从构建产物或本机网站接入，接口需另行适配':unsupported?'可先整理业务，暂不支持自动运行':'可以整理业务，运行前还需补充配置'}</h2>
    <p>{stale?'源码与上次接入记录不同，请重新导入并核对运行条件；历史证据保留。':inventory?'已发现 Express 测试入口。进入多角色联合验收，可从批准或驳回示例开始。':django?'进入多角色联验，选择可信源码与 Python 环境，准备独立版本。':catalog?'进入多角色联合验收，按原文核对角色、页面、接口和原表。预览时会检查程序指纹和本机配置。':'当前项目已导入。静态核对仅在本机进行，不会启动网站或向模型发送文件。'}</p>
   </>}
   <div className="actions">
     {joint&&<button className={catalog||django||inventory?'btn primary':'btn'} onClick={onJoint}><Database size={16}/>多角色联合验收</button>}
     {browser&&<button className={!ok&&!catalog&&!django?'btn primary':'btn'} onClick={onBrowser}><Monitor size={16}/>检查页面交互</button>}
     <button className={catalog||django||browser&&!ok?'btn':'btn primary'} onClick={onBusiness}>继续：确认检查<ArrowRight size={16}/></button>
     <button className="btn" onClick={onChecks}>手动选择检查</button>
     {support?.gapMarkdown&&<button className="btn" onClick={()=>download('project-support-gap.md',support.gapMarkdown,'text/markdown')}><Download size={16}/>下载接入补充说明</button>}
   </div>
  </div>
  <div className="card-header"><h2>接入情况</h2><button className="text-button" disabled={loading&&!error} onClick={()=>{setAttempt(n=>n+1);if(entry)void check.refetch()}}><RefreshCw size={15}/>重新检查支持范围</button></div>
  {support&&!loading&&!error&&<>
    <div className="support-row"><strong><FileCode2 size={19}/>项目源码</strong><span>{project.sourceSnapshot?.files?.length!=null?'已索引 '+project.sourceSnapshot.files.length+' 个允许文件':'可手动整理业务预期'}</span><span className={stale?'warning':'success'}>{stale?<CircleHelp/>:<CheckCircle2/>}{stale?'待更新':'已导入'}</span></div>
    {browser&&<div className="support-row"><strong><Monitor size={19}/>页面交互</strong>
      <span className="break">{!entry?'未找到 HTML 入口，可选择构建产物或本机网站。':check.isError?'无法预检入口，请重新导入后核对。':
        issue?entry+' · '+pageIssue(issue)+'。可选择其他入口、构建产物或本机网站。':
        canTry?entry+' · 识别到 '+check.data!.dependencies.length+' 个本地依赖，仍需在浏览器中验证。':'正在预检 '+entry+'…'}</span>
      <span className={canTry?'success':'muted'}>{canTry?'可尝试离线':'需核对入口'}</span></div>}
    {joint&&<div className="support-row"><strong><Database size={19}/>多角色联验</strong><span>核对独立会话、页面与接口、测试库及同步时限。按所选流程单独核对支持条件。</span><span className="muted">待核对</span></div>}
    <div className="support-row"><strong><Database size={19}/>运行配置</strong><div>{label}{!!support.gaps.length&&<ul>{support.gaps.map((gap:Data,i:number)=><li key={i}>{gap.detail}</li>)}</ul>}</div><span className={ok?'success':'warning'}>{ok?<CheckCircle2/>:<CircleHelp/>}{ok?'已匹配':unsupported?'待适配':'待补充'}</span></div>
    <div className="support-row"><strong><Monitor size={19}/>测试环境</strong><span>{ready?'执行前会复核当前条件':'确认后再准备独立测试副本'}</span><span className={ready?'success':'muted'}>{ready?'本次会话已核对':'尚未核对'}</span></div>
    <details><summary>查看静态核对依据</summary><p>核对时间：{new Date(support.checkedAt).toLocaleString('zh-CN',{hour12:false})}</p><p className="break">源码指纹：{support.sourceHash}</p>{support.gapMarkdown&&<pre>{support.gapMarkdown}</pre>}</details>
  </>}
  <p className="fine">静态核对不代表网站已可运行或业务通过。接口自动运行限已核对的 Node 24／Express 5／Token／HTTP JSON／SQLite 路径。测试副本不提供操作系统级隔离，限可信项目。</p>
 </section>;
}
