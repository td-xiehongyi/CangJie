import {useQueries} from '@tanstack/react-query';
import {api,type Data} from './api/client';

const isLoadActive=(v:Data)=>['preflight','running','settling'].includes(v.status);
export function useTaskProgress(snapshot:Data|undefined,projectId:string,enabled:boolean){
  const pending=(snapshot?.runs??[]).filter((r:Data)=>r.projectId===projectId&&r.status==='running');
  const loading=(snapshot?.loads??[]).filter((l:Data)=>l.projectId===projectId&&isLoadActive(l));
  const jobs:{type:'runs'|'loads';id:string}[]=[
    ...pending.map((r:Data)=>({type:'runs',id:r.id})),
    ...loading.map((l:Data)=>({type:'loads',id:l.id}))
  ];
  const progress=useQueries({queries:jobs.map(job=>({
    queryKey:['activity',projectId,job.type,job.id],
    enabled,refetchInterval:1200,staleTime:0,gcTime:20000,
    queryFn:async({signal}:{signal:AbortSignal})=>{
      const result:Data=await api('/'+job.type+'/'+job.id+(job.type==='loads'?'/summary':''),undefined,'GET',signal);
      if(result.id!==job.id||result.projectId!==projectId)throw new Error('TASK_MISMATCH');
      return result;
    }
  }))});
  if(!snapshot||!jobs.length)return snapshot;
  const runs=[...snapshot.runs],loads=[...(snapshot.loads??[])];
  // Never replace a committed terminal record with an older polling result.
  for(const [i,job] of jobs.entries()){
    const item=progress[i]?.data as Data|undefined;
    if(!item||item.status==='interrupted')continue;
    const list=job.type==='runs'?runs:loads;
    const position=list.findIndex(row=>row.id===job.id&&row.projectId===projectId);
    if(position<0)continue;
    const current=list[position];
    if(job.type==='loads'&&item.metrics.completed<current.metrics.completed)continue;
    if(job.type==='runs'&&item.status==='running'&&item.checks.length<current.checks.length)continue;
    list[position]=item;
  }
  return {...snapshot,runs,loads};
}

// Discovery, preparation and candidate creation also affect other project
// records. Refresh the overview more frequently while these are in flight.
export function overviewInterval(snapshot?:Data){
  if (!snapshot)return 1500;
  return snapshot.projects.some((p:Data)=>
    ['running','draft'].includes(p.discovery?.status)||p.analysis?.status==='running'||
    p.preparation?.status==='preparing'||['running','validating'].includes(p.candidate?.status)||p.candidate?.running||
    p.candidateJob||p.candidateRunning
  )?1500:6000;
}
