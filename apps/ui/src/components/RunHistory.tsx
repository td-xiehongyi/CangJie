import {useDeferredValue,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {History, Search} from 'lucide-react';
import {api,statusNames,type CommonProps,type Data} from '../api/client';
import {resultSummary} from '../reportEvidence';
import styles from './Results.module.css';

type Row={id:string;parent:string|null;flow:string;status:string;issues:number;started:string};

export default function RunHistory({project,run,select,history,visible}:Pick<CommonProps,'project'|'run'|'select'>&{history:Data[];visible:boolean}){
 const [search,setSearch]=useState('');
 const term=useDeferredValue(search.trim()),id=project?.id;
 const index=useQuery<Row[]>({
   queryKey:['history',id,history.map(item=>[item.id,item.status]),term],
   enabled:visible&&!!id&&!!term,
   queryFn:({signal})=>api('/projects/'+id+'/history?q='+encodeURIComponent(term),undefined,'GET',signal)
 });
 const matches=new Set(index.data?.map(row=>row.id));
 const filtered=history.filter(r=>!term||matches.has(r.id)||[r.id,r.parentRunId,r.flow.title].some(k=>k?.toLowerCase().includes(term.toLowerCase())));
 return <aside className={styles.history} aria-label="运行记录">
   <h2><History size={20} aria-hidden/>运行记录</h2>
   {!!history.length&&<label><Search size={16} aria-hidden/><input type="search" aria-label="搜索运行记录" placeholder="按业务名称、运行编号或原运行搜索" value={search} maxLength={100} onChange={e=>setSearch(e.target.value)}/></label>}
   {index.isError&&<p role="status" className="fine">暂时无法读取索引，已使用当前记录检索。</p>}
   {filtered.map(r=><button className={'history-item '+(run?.id===r.id?'selected':'')} key={r.id} aria-current={run?.id===r.id?'true':undefined} onClick={()=>select(r.projectId,r.id,'report')}>
     <strong>{r.flow.title}</strong><span>{r.status==='completed'&&r.checks?resultSummary(r).title:statusNames[r.status]??r.status}</span>
     <small>{new Date(r.startedAt).toLocaleString('zh-CN',{hour12:false})} · {r.id.slice(0,8)}{r.parentRunId?' · 复测自 '+r.parentRunId.slice(0,8):''}</small>
   </button>)}
   {!history.length?<p className="muted">还没有运行记录。</p>:!filtered.length&&<p role="status">没有匹配的记录。</p>}
 </aside>;
}
