import {ArrowRight, Boxes, Copy, Check, FolderOpen, LockKeyhole, FolderClock, FileCheck2, RotateCcw} from 'lucide-react';
import {normalizeProjectDirectory} from '../projectDirectory';
import {useEffect,useRef,useState} from 'react';
import {useLeaveGuard} from '../navigation';
import {api,type CommonProps} from '../api/client';
import ProjectSupport from './ProjectSupport';
export default function ImportProject({state,project,act,refresh,select,step}:CommonProps){
 const [copied,setCopied]=useState('');
 const picker=useRef<AbortController|undefined>(undefined);
 const [picking,setPicking]=useState(false);
 const exampleRequest=useRef<AbortController|undefined>(undefined),previousProject=useRef(project?.id);
 const [example,setExample]=useState<{directory:string;kind:string}>(),[copying,setCopying]=useState(false),[importing,setImporting]=useState(false);
 useLeaveGuard('import-picker',async()=>{picker.current?.abort();exampleRequest.current?.abort();return true;});
 useEffect(()=>()=>{picker.current?.abort();exampleRequest.current?.abort();},[]);
 const [directory,setDirectory]=useState(()=>{try{return project?.directory??sessionStorage.getItem('cangjie-import-directory')??''}catch{return project?.directory??''}});
 useEffect(()=>{if(previousProject.current!==project?.id){previousProject.current=project?.id;picker.current?.abort();exampleRequest.current?.abort();setDirectory(project?.directory??'');setExample(undefined);}},[project?.id]);
 const output=normalizeProjectDirectory(directory).replace(/[\\/]+$/,'').match(/^(.+[\\/][^\\/]+)[\\/](dist|build|out)$/i);
 const current=project&&normalizeProjectDirectory(directory)===project.directory;
 async function prepareExample(kind:'ticket'|'cart'='ticket'){const controller=new AbortController();exampleRequest.current=controller;setCopying(true);try{const value=await api('/examples/'+kind,{confirmed:true},'POST',controller.signal);if(!controller.signal.aborted){setDirectory(value.directory);setExample({directory:value.directory,kind});}}catch(e){if(!controller.signal.aborted)throw e;}finally{if(exampleRequest.current===controller)exampleRequest.current=undefined;setCopying(false);}}
 const history=state.runs.filter((r:{projectId:string})=>r.projectId===project?.id);
 return <section className={current?'import-paper is-current':'import-paper'}>
  <div className="source-card">
   {!current&&<><div className="folder-symbol"><FolderOpen size={26}/></div><h2>选择项目源码</h2>
    <p>导入本机网站目录，整理业务预期，验证实际行为。修复后可以用原方案再次检查。</p></>}
   <div className="source-form">
   <label className="field">项目目录<input title={directory} value={directory} disabled={importing} onChange={e=>{picker.current?.abort();exampleRequest.current?.abort();setDirectory(e.target.value);try{sessionStorage.setItem('cangjie-import-directory',e.target.value)}catch{}}} placeholder="粘贴完整路径，也支持资源管理器的“复制为路径”"/></label>

  <div className="actions">{current&&<button type="button" className="text-button" aria-label={copied===directory?'已复制项目路径':'复制项目路径'} title={copied===directory?'已复制':'复制项目路径'} onClick={()=>act(async()=>{await navigator.clipboard.writeText(directory);setCopied(directory);})}>{copied===directory?<Check size={17}/>:<Copy size={17}/>}</button>}<button className="btn" onClick={()=>act(async()=>{const controller=new AbortController();picker.current=controller;setPicking(true);try{const result=await api('/projects/pick-directory',{},'POST',controller.signal);if(!controller.signal.aborted&&result.directory)setDirectory(result.directory);}catch(e){if(!controller.signal.aborted)throw e;}finally{setPicking(false);if(picker.current===controller)picker.current=undefined;}})} disabled={picking||copying||importing}><FolderOpen size={17}/>选择文件夹</button>{picking&&<button className="text-button" onClick={()=>picker.current?.abort()}>取消选择文件夹</button>}
  <button className={current?'btn':'btn primary'} disabled={!directory.trim()||importing||copying||picking} onClick={()=>act(async()=>{setImporting(true);try{const value=await api('/source-projects',{directory:normalizeProjectDirectory(directory),...(current?{id:project.id,expectedRevision:project.sourceRevision,allowedPaths:project.sourceScope?.allowedPaths,excludedPaths:project.sourceScope?.excludedPaths,includeProjectTests:project.sourceScope?.includeProjectTests}:{})});await refresh();select(value.id,undefined,'step:1');}finally{setImporting(false);}})}>{current?<RotateCcw size={16}/>:null}{importing?'正在导入源码…':'导入源码'}{!current&&<ArrowRight size={17}/>}</button></div>

   </div>
   {!current&&output&&<div className="notice">
     <p>这是构建目录。请先导入上级源码项目，再在“检查页面交互”中选择“静态构建产物”，填写 {output[2]}。</p>
     <button type="button" disabled={importing||picking||copying} className="btn" onClick={()=>setDirectory(output[1])}>改用上级目录</button>
   </div>}
   {!current&&<p className="fine privacy"><LockKeyhole size={15}/>导入只在本机核对源码，不发送给模型、不启动网站，无需测试账号。</p>}
   {!current&&project&&<p className="notice">目录已更换，请先导入这个目录，再继续确认检查。</p>}
  </div>
  {current&&<div className="imported-project">
    <ProjectSupport project={project} visible={step===1} onBusiness={()=>select(project.id,undefined,'step:2')} onChecks={()=>select(project.id,undefined,'step:3')} onBrowser={()=>select(project.id,undefined,'browser')} onJoint={()=>select(project.id,undefined,'joint')}/>
    {!!history.length&&<section className="recent"><h2>最近检查</h2>{history.slice(0,3).map((r:{id:string;flow:{title:string};startedAt:string})=><button key={r.id} onClick={()=>select(project.id,r.id,'step:11')}><FileCheck2 size={18}/>{r.flow.title}<small>{new Date(r.startedAt).toLocaleString('zh-CN')}</small><ArrowRight size={16}/></button>)}</section>}
  </div>}
  {!current&&<div className="new-extras">
   <section className="sample-entry"><span className="tile-icon"><Boxes size={21}/></span><h3>从一次检查开始</h3><p>用购物车练习发现数量错误。只在本机创建练习副本，需要 Edge，无需模型或后端服务。</p>
   <button className="btn" disabled={copying||picking||importing} onClick={()=>act(()=>prepareExample('cart'))}>创建购物车练习副本<ArrowRight size={16}/></button>
   {example?.directory===directory&&example?.kind==='cart'&&<p role="status">购物车副本已准备。点击上方“导入源码”，选择“检查页面交互”，再载入购物车练习。</p>}
   <details className="example-entry"><summary>没有合适的项目？用示例练习</summary><p>进阶练习可用工单示例核对保存结果。示例结论仅适用于练习副本。</p><p className="fine">只创建本机练习副本，不自动导入、发送或运行。</p><button className="btn" disabled={copying||picking||importing} onClick={()=>act(()=>prepareExample())}>{copying?'正在准备独立副本…':'用工单示例体验'}</button>
   {example?.directory===directory&&example?.kind==='ticket'&&<p role="status">独立工单示例已准备，路径已填入上方。请点击“导入源码”，再到“业务检查”整理预期。</p>}

   <p className="fine">检查方法仍须独立验证和实际审核，不提供预先通过的结果。练习修复只修改这份副本，保留原业务预期与历史证据。</p>
  </details></section>
   <section><span className="tile-icon"><FolderClock size={21}/></span><h3>{state.projects.length?'最近项目':'支持范围'}</h3>
    {state.projects.length?<div className="recent">{state.projects.slice(-3).reverse().map((p:{id:string;name:string;journey?:{lastStep:number}})=><button key={p.id} onClick={()=>select(p.id,undefined,'step:'+(p.journey?.lastStep??1))}>{p.name}<small>{p.id.slice(0,6)}</small><ArrowRight size={16}/></button>)}</div>:<>
     <p>可离线验证本地 HTML 页面，也能为有测试数据和接口映射的项目检查业务结果。</p>
     <div className="stack-tags">{['HTML / JS','Node.js 24','Express 5','HTTP / JSON','SQLite'].map(s=><span key={s}>{s}</span>)}</div></>}
   </section>
  </div>}
 </section>;
}
