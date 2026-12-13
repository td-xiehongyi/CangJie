import {ArrowRight, CheckCircle2, CircleHelp, Database, FileCode2, Monitor, RefreshCw, Download} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api,download,type Data} from '../api/client';

export default function ProjectSupport({project,visible,onBusiness,onChecks,onBrowser}:{project:Data;visible:boolean;onBusiness:()=>void;onChecks:()=>void;onBrowser:()=>void}){
 const html=project.sourceSnapshot?.files?.filter((f:Data)=>/\.html$/i.test(f.path)).length??0;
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
    <h2>{stale?'源码已变化，请重新导入':ready?'环境已核对，可以选择检查':ok?'可以整理业务并准备检查':html?'可检查页面交互，接口验证还需配置':unsupported?'可先整理业务，暂不支持自动运行':'可以整理业务，运行前还需补充配置'}</h2>
    <p>{stale?'源码与上次接入记录不同，请重新导入并核对运行条件；历史证据保留。':'当前项目已导入。静态核对仅在本机进行，不会启动网站或向模型发送文件。'}</p>
   </>}
   <div className="actions">
     {html>0&&<button className={!ok?'btn primary':'btn'} onClick={onBrowser}><Monitor size={16}/>检查页面交互</button>}
     <button className={html&&!ok?'btn':'btn primary'} onClick={onBusiness}>继续：确认检查<ArrowRight size={16}/></button>
     <button className="btn" onClick={onChecks}>手动选择检查</button>
     {support?.gapMarkdown&&<button className="btn" onClick={()=>download('project-support-gap.md',support.gapMarkdown,'text/markdown')}><Download size={16}/>下载接入补充说明</button>}
   </div>
  </div>
  <div className="card-header"><h2>接入情况</h2><button className="text-button" disabled={loading&&!error} onClick={()=>setAttempt(n=>n+1)}><RefreshCw size={15}/>重新检查支持范围</button></div>
  {support&&!loading&&!error&&<>
    <div className="support-row"><strong><FileCode2 size={19}/>项目源码</strong><span>{project.sourceSnapshot?.files?.length!=null?'已索引 '+project.sourceSnapshot.files.length+' 个允许文件':'可手动整理业务预期'}</span><span className={stale?'warning':'success'}>{stale?<CircleHelp/>:<CheckCircle2/>}{stale?'待更新':'已导入'}</span></div>
    {html>0&&<div className="support-row"><strong><Monitor size={19}/>页面交互</strong><span>{html} 个 HTML 入口 · 可选择可信的本地页面和脚本</span><span className="success">可编排</span></div>}
    <div className="support-row"><strong><Database size={19}/>运行配置</strong><div>{label}{!!support.gaps.length&&<ul>{support.gaps.map((gap:Data,i:number)=><li key={i}>{gap.detail}</li>)}</ul>}</div><span className={ok?'success':'warning'}>{ok?<CheckCircle2/>:<CircleHelp/>}{ok?'已匹配':unsupported?'待适配':'待补充'}</span></div>
    <div className="support-row"><strong><Monitor size={19}/>测试环境</strong><span>{ready?'执行前会复核当前条件':'确认后再准备独立测试副本'}</span><span className={ready?'success':'muted'}>{ready?'本次会话已核对':'尚未核对'}</span></div>
    <details><summary>查看静态核对依据</summary><p>核对时间：{new Date(support.checkedAt).toLocaleString('zh-CN',{hour12:false})}</p><p className="break">源码指纹：{support.sourceHash}</p>{support.gapMarkdown&&<pre>{support.gapMarkdown}</pre>}</details>
  </>}
  <p className="fine">静态核对不代表网站已可运行或业务通过。接口自动运行限已核对的 Node 24／Express 5／Token／HTTP JSON／SQLite 路径。测试副本不提供操作系统级隔离，限可信项目。</p>
 </section>;
}
