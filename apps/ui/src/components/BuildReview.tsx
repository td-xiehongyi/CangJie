import {useEffect,useRef,useState} from 'react';
import {validBuildDirectory,type BrowserBuild} from '@website-verification/contracts/browser';
import {api,type Data} from '../api/client';
import {browserScope} from '../browserInputs';
import styles from './Browser.module.css';

const errors:Record<string,string>={
 INVALID_BUILD_DIRECTORY:'请填写项目内的相对目录，如 dist、build、out 或 frontend/dist。',
 BROWSER_BUILD_UNAVAILABLE:'构建目录不存在、不可读或包含链接。请在项目中完成构建并核对路径。',
 BROWSER_BUILD_LINK:'目录中包含链接。请使用独立的普通文件。',
 BROWSER_BUILD_NO_ENTRY:'没有可读取的 HTML 入口。请核对构建目录及项目读取范围。',
 BROWSER_INPUT_TOO_LARGE:'构建资源超过 32 个文件或 4 MiB。请只保留所需的测试构建资源。',
 SOURCE_FILE_TOO_LARGE:'构建目录包含超过 2 MiB 的单个文件。',
 BROWSER_FILE_NOT_ALLOWED:'目录不在本项目的允许范围内。',
 BROWSER_SCOPE_CHANGED:'项目范围已更新，请刷新后再读取。',
 SENSITIVE_FILE:'发现可能敏感的内容，未载入构建。请使用不含凭据的测试构建。'
};

export default function BuildReview({project,directory,build,onRead,busy}:{
 project:Data;directory:string;build?:BrowserBuild;onRead:(value?:BrowserBuild)=>void;busy:boolean;
}){
 const pending=useRef<AbortController|null>(null);
 const [error,setError]=useState(''),[loading,setLoading]=useState(false);
 useEffect(()=>()=>pending.current?.abort(),[directory,project.sourceRevision]);
 async function inspect(){
   if(pending.current)return;
   const c=new AbortController();pending.current=c;
   setLoading(true);setError('');onRead();
   try{
     const result:BrowserBuild=await api('/projects/'+project.id+'/browser-build',{
       ...browserScope(project),confirmed:true,buildDirectory:directory
     },'POST',c.signal);
     if(!c.signal.aborted&&result.directory===directory)onRead(result);
   }catch(e){
     if(!c.signal.aborted)setError(errors[(e as Error).message]??'未能读取构建资源。请检查目录、文件名和内容。');
   }finally{pending.current=null;setLoading(false);}
 }
 return <div>
   <p className="fine break">仅读取当前项目的 {directory||'指定构建目录'} 中受支持的页面、脚本、样式、图片和字体。不会启动服务、执行构建命令或发送给模型。</p>
   <button type="button" className="btn" disabled={busy||loading||!validBuildDirectory(directory)} onClick={inspect}>
     {loading?'正在读取构建文件…':'读取并核对构建文件'}
   </button>
   {error&&<p className="error" role="alert">{error}</p>}
   {build&&<details className={styles.files}>
     <summary>已读取 {build.manifest.length} 个构建文件 · 版本 {build.hash.slice(0,12)}</summary>
     <div>{build.manifest.map(f=><p className="fine break" key={f.path}>{f.path} · {(f.bytes/1024).toFixed(1)} KiB</p>)}</div>
   </details>}
 </div>;
}
