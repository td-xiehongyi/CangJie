import {useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {CheckCircle2,FolderOpen,Layers3,RefreshCw} from 'lucide-react';
import {jointReasons,type LabInspection,type LabLibrary,type LabVersionInfo} from '@website-verification/contracts/joint';
import {api,friendlyError,type Data} from '../api/client';
import {browserScope} from '../browserInputs';
import {useLeaveGuard} from '../navigation';
import styles from './Joint.module.css';

type Ready={token:string;expiresAt:string;version:LabVersionInfo};
interface Props {
  project:Data;busy:boolean;needed:boolean;
  onVersion:(active:boolean)=>void;lock:(running:boolean)=>void;
}
const stamp=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false});
export default function JointVersions({project,busy,needed,onVersion,lock}:Props){
  const id:string=project.id,base='/projects/'+id+'/joint-labs',key=['joint-labs',id];
  const cache=useQueryClient();
  const library=useQuery<LabLibrary>({queryKey:key,queryFn:({signal})=>api(base,undefined,'GET',signal),staleTime:0,retry:false});
  const [inspection,setInspection]=useState<LabInspection>();
  const [ready,setReady]=useState<Ready>();
  const [opened,open]=useState(needed),[settings,setSettings]=useState(''),[newEnv,setNewEnv]=useState(false);
  const [status,setStatus]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState('');
  const [checked,confirm]=useState(false);
  const operation=useRef<AbortController|undefined>(undefined);
  const last=useRef<number|undefined>(undefined);
  const state=library.data,current=state?.versions.find(v=>v.id===state.active);
  const disabled=busy||!!pending;
  useLeaveGuard('lab-operation',async()=>!operation.current);
  useEffect(()=>()=>{operation.current?.abort();},[]);
  function reset(){setInspection(undefined);setReady(undefined);confirm(false);}
  useEffect(()=>{
    if(state&&state.revision!==last.current){
      if(last.current!==undefined||state.active)onVersion(!!state.active);
      last.current=state.revision;
      reset();
      if(state.active)open(false);
    }
  },[id,state?.revision]);
  async function action(stage:'inspect'|'prepare'|'activate',extra:Data){
    if(!state||disabled||operation.current)return;
    const controller=new AbortController();
    operation.current=controller;setPending(stage);lock(true);setError('');setStatus('');confirm(false);
    try{
      const result=await api(base+'/'+stage,{...browserScope(project),revision:state.revision,...extra},'POST',controller.signal);
      if(stage==='inspect')setInspection(result);
      if(stage==='prepare'){setInspection(undefined);setReady(result);}
      if(stage==='activate'){
        reset();setNewEnv(false);setSettings('');open(false);
        cache.setQueryData(key,result);
        setStatus('版本已启用。可以新建检查，或在原记录中核对原方案并复测。');
      }
    }catch(e){
      reset();
      const code=(e as Error).message;
      setError(jointReasons[code]??friendlyError(code));
      if(code==='JOINT_REGISTRATION')void library.refetch();
    }finally{
      operation.current=undefined;setPending('');lock(false);
    }
  }
  const inspect=(reuse:boolean)=>void action('inspect',{reuse,newEnvironment:newEnv,
    settings:settings.trim()||(reuse&&current?.kind==='source'?current.settings:'')});
  const details=ready?.version;
  return <section className={styles.versions} aria-label="测试版本">
    <div className={styles.toolbar}>
      <span><Layers3 size={17}/> <strong>{current?'当前测试版本 · '+current.catalogHash.slice(0,10):'测试副本与版本'}</strong>
        {current&&<small>　{current.fileCount} 个文件 · {current.resources.join('、')}</small>}</span>
      <button className="text-button" disabled={disabled} aria-expanded={opened} onClick={()=>open(!opened)}>{opened?'收起版本管理':current?'管理测试版本':'登记测试版本'}</button>
    </div>
    {library.isError&&<p role="alert" className="error">无法核对本机版本记录。<button className="text-button" onClick={()=>void library.refetch()}>重试</button></p>}
    {status&&<p role="status" className="success">{status}</p>}
    {error&&<p role="alert" className="error">{error}</p>}
    {opened&&state&&<>
      <p>项目 <strong>{project.name}</strong> 的历史会保留。每次运行只使用已启用的独立副本。修改原始代码后，请重新准备版本。</p>
      {!inspection&&!ready&&!pending&&<>
        {state.versions.length>0&&<div className={styles.versionList}>{[...state.versions].reverse().map((v,index)=><div key={v.id}>
          <div><strong>版本 {state.versions.length-index} · {stamp(v.createdAt)}</strong>　<code>{v.catalogHash.slice(0,12)}</code>
            {v.id!==state.active&&v.catalogHash===current?.catalogHash&&<small>与当前版本的清单指纹相同</small>}
            <small>{v.directory}</small><small>{v.settings} · {v.fileCount} 个文件 · {v.resources.join('、')}</small>
            <details><summary>环境与完整指纹</summary><p>版本 ID　{v.id}</p><p>{v.python}</p><p>SHA-256　{v.catalogHash}</p></details></div>
          {v.id===state.active?<span className="success"><CheckCircle2 size={15}/> 已启用</span>:
            <button disabled={disabled} className="btn" onClick={()=>void action('activate',{versionId:v.id,confirmed:true})}>切换到此版本</button>}
        </div>)}</div>}
        <p className="fine">选择可信的 Django 项目根目录，或含 jianshi-lab.json 的已准备目录。首次使用且未指定解释器时，第二个窗口选择已安装项目依赖的 Python 虚拟环境目录。</p>
        <details><summary>指定设置模块或更换环境</summary>
          <label className="field">Django 设置模块（可选）<input disabled={disabled} value={settings} placeholder={current?.settings||'留空则读取 manage.py'} onChange={e=>setSettings(e.target.value)}/></label>
          <label><input type="checkbox" disabled={disabled} checked={newEnv} onChange={e=>setNewEnv(e.target.checked)}/> 重新选择 Python 环境</label>
        </details>
        <div className="actions">{current&&<button className="btn" disabled={disabled} onClick={()=>inspect(true)}><RefreshCw size={16}/>重新准备当前来源</button>}
          <button className="btn" disabled={disabled} onClick={()=>inspect(false)}><FolderOpen size={16}/>选择测试来源</button></div>
      </>}
      {pending&&<p role="status">{pending==='inspect'?'请在系统窗口选择目录，正在核对文件…':pending==='prepare'?'正在生成独立测试副本…':'正在核对并启用版本…'}</p>}
      {(details||inspection)&&!pending&&<div className={styles.highlight}>
        <strong>{details?'核对副本并启用':'核对来源与准备范围'}</strong>
        <p>来源　{(details??inspection)!.directory}</p><p>解释器　{(details??inspection)!.python}</p>
        <p>{(details??inspection)!.fileCount} 个文件 · {(details??inspection)!.settings||'自动读取设置模块'}</p>
        {details&&<p>可用业务对象　{details.resources.join('、')}</p>}
        <p>{details?'清单':'源码'} SHA-256　{details?.catalogHash??inspection?.payloadHash}</p>
        <label className={styles.consent}><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked)}/>
          {details?'确认此版本属于当前项目并启用。运行仍需另行授权。':inspection?.kind==='source'?'我信任此源码与解释器，允许在新副本导入项目生成清单。此操作会执行项目初始化代码，没有操作系统级沙箱。':'我信任该目录与解释器，允许复制并核对清单中的文件。'}</label>
        <div className="actions"><button className="btn primary" disabled={!checked||disabled} onClick={()=>void action(details?'activate':'prepare',{confirmed:true,token:(ready??inspection)!.token})}>
          {details?'启用测试版本':'准备独立副本'}</button><button className="btn" onClick={reset}>取消</button></div>
      </div>}
    </>}
  </section>;
}
