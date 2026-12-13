import type {Data} from '../api/client';
import {SlidersHorizontal} from 'lucide-react';

export type ScopeDraft={allowed:string;excluded:string;tests:boolean;mode:'automatic'|'indexed'};
export function previousScope(scope?:Data):ScopeDraft{
  return {
    allowed:scope?.allowedPaths?.join('\n')??'.',
    excluded:scope?.excludedPaths?.join('\n')??'',
    tests:scope?.includeProjectTests===true,
    mode:'automatic'
  };
}
export function scopeRequest(scope:ScopeDraft){
  const paths=(value:string)=>[...new Set(value.split(/\r?\n/).map(p=>p.trim()).filter(Boolean))];
  const allowedPaths=paths(scope.allowed);
  if (!allowedPaths.length) throw new Error('INVALID_SCOPE');
  return {allowedPaths,excludedPaths:paths(scope.excluded),includeProjectTests:scope.tests};
}
export default function SourceScope({draft,disabled,files,onChange}:{draft:ScopeDraft;disabled:boolean;files:Data[];onChange:(value:ScopeDraft)=>void}){
 const total=files.reduce((sum,file)=>sum+file.bytes,0),partial=draft.allowed.trim()!=='.'||!!draft.excluded.trim();
 return <details className="scope-options">
  <summary><SlidersHorizontal size={15} aria-hidden/> 分析范围与方式 · {draft.mode==='indexed'?'按需分析':partial?'指定范围全文':'全文分析'}</summary>
  <fieldset disabled={disabled}>
    <legend>选择读取方式</legend>
    <label className="check"><input type="radio" name="read-mode" checked={draft.mode==='automatic'} onChange={()=>onChange({...draft,mode:'automatic'})}/>全文分析，先预览完整文件</label>
    <label className="check"><input type="radio" name="read-mode" checked={draft.mode==='indexed'} onChange={()=>onChange({...draft,mode:'indexed'})}/>按需分析，先发送索引，再按模型请求提供范围内的片段</label>
    <p className="fine">全文正文最多 80 KiB。按需模式每段最多 8 KiB，累计发送源码不超过 192 KiB。每次请求含索引和格式开销最多 96 KiB，任一预算耗尽时停止。</p>
    <label className="field">允许的目录或文件<textarea rows={2} value={draft.allowed} onChange={e=>onChange({...draft,allowed:e.target.value})}/></label>
    <label className="field">排除的目录或文件<textarea rows={2} placeholder="例如 src/generated" value={draft.excluded} onChange={e=>onChange({...draft,excluded:e.target.value})}/></label>
    <p className="fine">用项目相对路径，每行一项。一个英文句点表示根目录，排除项优先。点击“读取项目”后，先在本机更新索引和预览。</p>
    <label className="check"><input type="checkbox" checked={draft.tests} onChange={e=>onChange({...draft,tests:e.target.checked})}/>允许读取项目中的测试文件</label>
    <details><summary>上次索引 · {files.length} 个文件 · {(total/1024).toFixed(1)} KiB</summary>
     <ul>{files.slice(0,200).map(file=><li key={file.path}>{file.path} · {file.bytes} 字节</li>)}</ul>
     {files.length>200&&<p>仅列出前 200 个文件。发送前请查看本轮的完整授权范围。</p>}
    </details>
  </fieldset>
 </details>;
}
