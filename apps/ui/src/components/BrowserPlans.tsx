import {useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {browserMode,type BrowserPlan,type SavedBrowserPlan} from '@website-verification/contracts/browser';
import {api,type Data} from '../api/client';
import {browserScope} from '../browserInputs';

type Props={project:Data;plan:BrowserPlan;busy:boolean;load:(value:BrowserPlan)=>void};
export default function BrowserPlans({project,plan,busy,load}:Props){
 const client=useQueryClient();
 const key=['browser-plans',project.id],path='/projects/'+project.id+'/browser-plans';
 const library=useQuery<SavedBrowserPlan[]>({queryKey:key,queryFn:({signal})=>api(path,undefined,'GET',signal),retry:false});
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 const [saved,setSaved]=useState<SavedBrowserPlan>();
 const current=JSON.stringify(saved?.plan)===JSON.stringify(plan);
 async function save(){
   if(saving||busy)return;
   setError('');setSaving(true);
   try{
     const version:SavedBrowserPlan=await api(path,{...browserScope(project),plan});
     await client.cancelQueries({queryKey:key});
     client.setQueryData<SavedBrowserPlan[]>(key,old=>[version,...(old??[]).filter(r=>r.planHash!==version.planHash)]);
     setSaved(version);
   }catch(e){
     const code=(e as Error).message;
     setError(code==='SENSITIVE_FILE'?'内容可能敏感，请只使用合成测试数据。':
       code==='BROWSER_INTENT_CHANGED'?'关联来源已变化或无法核验。请刷新后重新生成方案。':
       code==='INVALID_BROWSER_INTENT'?'当前方案与预期不一致，请重新核对。':
       code==='BROWSER_SCOPE_CHANGED'?'项目范围已变化，请重新读取后再保存。':'未保存。请核对来源、操作、定位和预期条件。');
   }finally{setSaving(false);}
 }
 return <div>
   {!!library.data?.length&&<label className="field">载入本地方案
     <select disabled={busy||saving} value="" onChange={e=>{
       const v=library.data?.find(row=>row.planHash===e.target.value);
       if(v){setError('');setSaved(v);load(structuredClone(v.plan))}
     }}>
       <option value="">选择已保存版本</option>
       {library.data.map(v=><option value={v.planHash} key={v.planHash}>
         {v.plan.title} · {browserMode(v.plan)} · {v.planHash.slice(0,8)}
       </option>)}
     </select>
   </label>}
   <p className="fine">保存到本机的当前项目，含目标、测试输入、预期及关联原文。不会执行步骤、保存授权或覆盖旧版本。</p>
   <button className="btn" type="button" disabled={busy||saving} onClick={event=>{
     if(event.currentTarget.form?.reportValidity())void save();
   }}>{saving?'正在保存…':'保存为本地方案'}</button>
   {current&&saved&&!error&&<p role="status">本地已保存 · {saved.planHash.slice(0,8)}</p>}
   {(error||library.isError)&&<p role="alert" className="error">{error||'未能读取本地方案，请检查保存记录。'}</p>}
 </div>;
}
