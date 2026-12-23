import {useQuery} from '@tanstack/react-query';
import type {BrowserPlan,BrowserAuthorization,PageEntryInfo,PageIssue,BrowserBuild} from '@website-verification/contracts/browser';
import {api,type Data} from './api/client';

export function browserScope(project:Data){
 return {expectedRevision:project.sourceRevision,scopeHash:project.sourceScope.scopeHash,snapshotId:project.sourceSnapshot.id};
}
export function browserAuthorization(plan:BrowserPlan,build?:BrowserBuild):BrowserAuthorization{
 return plan.mode==='local'?{localConsent:plan.entry}:plan.mode==='build'?{buildHash:build?.hash}:{};
}
export function usePageEntry(project:Data,entry?:string,enabled=true){
 return useQuery<PageEntryInfo>({
   queryKey:['browser-entry',project.id,project.sourceRevision,project.sourceSnapshot?.id,entry],
   enabled:!!entry&&enabled&&!!project.sourceScope,staleTime:15_000,retry:false,
   queryFn:async({signal})=>{
     const info=await api('/projects/'+project.id+'/browser-entry?entry='+encodeURIComponent(entry!),undefined,'GET',signal);
     if(info.revision!==project.sourceRevision||info.snapshotId!==project.sourceSnapshot?.id||info.entry!==entry)
       throw new Error('BROWSER_SCOPE_CHANGED');
     return info;
   }
 });
}
export function pageIssue(issue:PageIssue){
 const labels={
   compile:'含需构建的入口或模块',missing:'缺少可读取的依赖',external:'依赖外部脚本',
   limit:'所需资源超出离线检查上限',base:'入口重写了资源根路径'
 };
 return labels[issue.kind]+(issue.path?' · '+issue.path:'');
}
