import DetailPanel from './DetailPanel';
import {friendlyError,ruleDescriptions,ruleNames,statusNames,type Data} from '../api/client';
const operations:Record<string,string>={create:'提交合成记录',query:'查询实际保存结果',update:'修改记录',edit:'编辑记录'};
const reasons:Record<string,string>={UNEXPECTED_ACCEPTANCE:'接口的接受或拒绝结果与步骤预期不符，请核对请求参数、权限和接口限制。'};
// Render the executable steps independently of the model's editable prose.
export function CandidateSteps({candidate,review=false}:{candidate:Data;review?:boolean}){
  const steps=Array.isArray(candidate.spec?.steps)?candidate.spec.steps.filter((s:Data)=>s&&typeof s.operationId==='string'&&typeof s.actorRef==='string'):[];
  if(!steps.length)return null;
  const titleRule=(candidate.ruleId??candidate.spec?.ruleRef?.id)==='title-update-rule';
  const label=(id:string)=>titleRule&&id==='create'?'创建合成记录':titleRule&&id==='update'?'修改标题':
    Object.hasOwn(operations,id)?operations[id]:id;
  return <ol className={review?'plan-progress':undefined} aria-label={review?'本版执行步骤':'候选操作顺序'}>
    {steps.map((s:Data,i:number)=>{
      const actor=s.actorRef==='owner'?'用户甲':s.actorRef==='other'?'用户乙':s.actorRef;
      return <li key={i}>{review?<><strong>{i+1} · {label(s.operationId)}</strong><span>{actor}</span></>:<>{label(s.operationId)} · {actor}</>}</li>;
    })}
  </ol>;
}
export default function CandidateEvidence({candidate,stage,inPanel=false}:{candidate:Data;stage?:number;inPanel?:boolean}){
  const cases=candidate.validation?.cases??[],gates=candidate.validation?.gateResults,trial=candidate.trial;
  const summary=(c:Data)=>!c.completed?'尚未完成':!c.matched?'与对照预期不符':c.verdicts.some((v:Data)=>v.status==='fail')?'成功检出预置问题':c.verdicts.some((v:Data)=>v.status==='inconclusive')?'正确识别证据不足':'正常样例判定符合预期';
  const matched=cases.filter((c:Data)=>c.completed&&c.matched),normal=matched.filter((c:Data)=>c.verdicts.length&&c.verdicts.every((v:Data)=>v.status==='pass')).length,negative=matched.filter((c:Data)=>c.verdicts.some((v:Data)=>v.status==='fail')).length,unknown=matched.filter((c:Data)=>!c.verdicts.some((v:Data)=>v.status==='fail')&&c.verdicts.some((v:Data)=>v.status==='inconclusive')).length;
  const ruleId=candidate.ruleId??candidate.spec?.ruleRef?.id;
  const issues=candidate.revisionIssues??[];
  const technical=<><dl><dt>候选任务</dt><dd>{candidate.id}</dd><dt>验证记录</dt><dd>{candidate.validation?.recordRef??'尚未取得'}</dd><dt>修订次数</dt><dd>{candidate.revisionIndex}/2</dd></dl><pre>{JSON.stringify({spec:candidate.spec,validation:candidate.validation,trial,budget:candidate.budget},null,2)}</pre></>;
  return <div className="evidence-summary" aria-label="审核前验证摘要"><h3>方案检查什么？</h3><p>{ruleDescriptions[ruleId]??ruleNames[ruleId]??ruleId}</p><CandidateSteps candidate={candidate}/>
  {issues.length>0&&<div aria-label="各版未通过的原因"><h3>各版未通过的原因</h3>
    {issues.map((issue:Data)=><p className="fine" key={issue.revisionIndex}>
      <strong>第 {issue.revisionIndex+1} 版</strong>　{issue.codes.map((code:string)=>friendlyError(code)).join(' ')}
    </p>)}
  </div>}
  <div hidden={stage===8}><h3>独立验证结果</h3><p className="muted">先核对以下证据，再确认本版方案。方案可靠与网站业务通过是两项不同结论。</p><p>{gates?.admitted?'方案准入检查已通过。':'方案准入检查尚未通过。'}</p>{cases.length>0?<><div className="evidence-outcomes"><p>正常行为<strong className={normal?'success':'muted'}>{normal} 次核对符合预期</strong></p><p>预置业务问题<strong className={negative?'success':'muted'}>{negative} 次成功检出</strong></p><p>证据不足<strong className={unknown?'success':'muted'}>{unknown} 次正确识别</strong></p></div>{matched.length!==cases.length&&<p className="notice">另有 {cases.length-matched.length} 次对照未完成或不符，不能忽略。</p>}<details><summary>查看逐个样例与端到端核对结果</summary><div className="table-scroll" tabIndex={0} aria-label="方案对照验证结果"><table><caption>正常、预置缺陷和证据不足的对照验证</caption><thead><tr><th scope="col">样例</th><th scope="col">验证方式</th><th scope="col">实际核对结果</th></tr></thead><tbody>{cases.map((c:Data,i:number)=><tr key={`${c.caseId}:${c.phase}:${i}`}><th scope="row">{c.caseId}</th><td>{c.phase==='http'?'端到端执行':'观察对照'}</td><td>{summary(c)}</td></tr>)}</tbody></table></div></details></>:<p>尚未取得对照样例结果。</p>}</div><div hidden={stage===7}><h3>当前项目试运行</h3><p>{!trial?.completed?'尚未完成，不可据此认为项目通过。':trial.verdicts.some((v:Data)=>v.status==='fail')?'检出了当前项目的业务问题，请在报告中查看并修复。':(!trial.verdicts.length||trial.verdicts.some((v:Data)=>v.status==='inconclusive'))?'项目试运行有证据缺口，请核对限制。':'当前试运行所覆盖的行为符合规则。'}</p>{trial?.verdicts.map((v:Data,i:number)=><p className="fine" key={i}>{v.assertionRef} · {statusNames[v.status]} · {v.evidenceRefs.length} 份证据{reasons[v.reasonCode]&&<> · {reasons[v.reasonCode]}</>}</p>)}</div>{inPanel?<details><summary>技术证据与候选定义</summary>{technical}</details>:<DetailPanel label="查看技术证据与候选定义">{technical}</DetailPanel>}</div>;
}
