import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import * as Popover from '@radix-ui/react-popover';
import {ArrowRight, Boxes, CheckCircle2, Circle, Clock3, Database, Info, Users, FileCheck2} from 'lucide-react';
import {api,ruleDescriptions,ruleNames,operationLabels,type CommonProps,type Data} from '../api/client';
import {hasBusinessSelection} from '../workflowJourney';
import styles from './Workspace.module.css';

type Intent = {revision:number;flow:'submit'|'edit';checks:string[]};
const choices = {submit:['save-rule','permission-rule','duplicate-rule'],edit:['title-update-rule']};
const key = (project:string)=>['intent',project];
function useIntent(project:string) {
  return useQuery<Intent>({queryKey:key(project),queryFn:({signal})=>api('/projects/'+project+'/intent',undefined,'GET',signal)});
}

export function DraftChecks({project}:{project:Data}) {
  const id=project.id, query=useIntent(id), client=useQueryClient();
  const [pending,setPending]=useState<Intent>();
  const save=useMutation<Intent,Error,Intent>({
    mutationKey:key(id),
    mutationFn:(value)=>api('/projects/'+id+'/intent',value),
    onMutate:()=>client.cancelQueries({queryKey:key(id)}),
    onSuccess:value=>{client.setQueryData(key(id),value);},
    onSettled:()=>setPending(undefined)
  });
  if (!query.data) return <section className="card">{query.isError?<button className="btn" onClick={()=>void query.refetch()}>重新读取本地草稿</button>:'正在读取本地草稿…'}</section>;
  const commit=(value:Intent)=>{if(pending||save.isError)return;setPending(value);save.mutate(value);};
  const draft=pending??query.data, selected=draft.checks, labels=operationLabels(project);
  return <section className={'card '+styles.draft} aria-label="检查意图草稿">
    <div className="card-header"><h2>本轮检查</h2><span>已选 {selected.length} 项</span></div>
    <label className="field">选择业务操作
      <select disabled={!!pending||save.isError} value={draft.flow} onChange={e=>commit({...draft,flow:e.target.value as Intent['flow'],checks:[]})}>
        <option value="submit">{labels.submit}</option><option value="edit">{labels.edit}</option>
      </select>
    </label>
    <p className="fine">先选择想验证的行为。切换操作会清空本轮草稿，准备好环境后再核对预期。</p>
    {choices[draft.flow].map(check=><label className={styles.item} key={check}>
      <input type="checkbox" aria-label={ruleNames[check]+'（草稿）'} checked={selected.includes(check)}
        disabled={!!pending||save.isError} onChange={e=>commit({...draft,checks:e.target.checked?[...selected,check]:selected.filter(v=>v!==check)})}/>
      <span><strong>{ruleNames[check]}</strong><small>{ruleDescriptions[check]}</small></span>
    </label>)}
    <div className={styles.foot}>
      <span role="status" className="fine">{pending?'正在保存…':save.isError?'草稿未保存':draft.revision?'已存为本地草稿':'尚未选择检查'}</span>
      <Popover.Root><Popover.Trigger className="text-button"><Info size={15} aria-hidden/>检查依据</Popover.Trigger>
        <Popover.Portal><Popover.Content sideOffset={5} collisionPadding={16} className={styles.help}>
          这些是内置检查预期。是否能执行取决于项目接口、测试副本及合格的检查方案。选中草稿不会运行项目或向模型发送数据。
        </Popover.Content></Popover.Portal>
      </Popover.Root>
    </div>
    {save.isError&&<div className="notice" role="alert">{save.error.message==='INTENT_CONFLICT'?'其他页面已更新草稿。':'无法保存草稿。'}
      <button className="text-button" onClick={async()=>{if((await query.refetch()).isSuccess)save.reset()}}>重新加载草稿</button></div>}
  </section>;
}

function ReviewIntent({intent,project,state,act,refresh,select}:CommonProps&{intent:Intent;project:Data}) {
  const [confirmed,setConfirmed]=useState(false);
  async function bind() {
    const latest:Intent=await api('/projects/'+project.id+'/intent');
    if (latest.revision!==intent.revision) throw new Error('检查草稿已变更，请刷新后重新核对。');
    const rules = state.rules as Data[];
    const entries = intent.checks.map(id=>{
      const rule=rules.find(rule=>rule.id===id);
      if (!rule) throw new Error('检查规则已变化，请重新选择。');
      return [id,{enabled:true,confirmed:true,environmentHash:project.environmentHash,ruleHash:rule.hash}];
    });
    const workflow=await api('/projects/'+project.id+'/workflow',{flow:intent.flow,revision:project.workflow.revision,choices:Object.fromEntries(entries)});
    await refresh();
    if(!intent.checks.every(id=>workflow.flows?.[intent.flow]?.[id]?.confirmed))throw new Error('环境或预期发生变化，请重新确认。');
    select(project.id,undefined,'step:5');
  }
  return <div className={styles.review}>
    <h3>核对草稿预期</h3>
    <ul>{intent.checks.map(id=><li key={id}>{ruleDescriptions[id]}</li>)}</ul>
    <label className="check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>我已核对本轮预期与测试环境</label>
    <button disabled={!confirmed} className="btn primary" onClick={()=>act(bind)}>确认预期并准备方案<ArrowRight size={17} aria-hidden/></button>
  </div>;
}
export function WorkspaceSide(props: CommonProps) {
  const {project:p,state,step,select}=props;
  const draft=useIntent(p!.id).data;
  const prepared=p!.preparation?.status==='ready'&&p!.preparation.sessionCurrent===true&&p!.environmentCurrent!==false;
  const chosen=hasBusinessSelection(p,state);
  const recent=state.runs.find((r:Data)=>r.projectId===p!.id);
  const scope=p!.workflow?.flows?.[draft?.flow??'submit'];
  const empty=!chosen&&!Object.values(scope??{}).some((c:any)=>c.enabled);
  const showReview=step===4&&prepared&&!!draft?.checks.length&&empty&&!p!.sourceOnly;
  return <aside className={styles.prep} aria-label="本轮运行准备">
    <h2>运行准备</h2>
    <div className={styles.status}><strong>测试环境</strong>
      {prepared?<span className="success"><CheckCircle2 size={16}/> 已核对</span>:<span><Clock3 size={16}/> {p!.preparation?.status==='preparing'?'准备中':'待准备'}</span>}
    </div>
    {showReview?<ReviewIntent key={p!.id+p!.environmentHash+draft.revision} {...props} project={p!} intent={draft}/>:<>
      {!prepared&&<ul className={styles.steps}>
        <li><Boxes size={18}/>创建独立测试副本</li><li><Database size={18}/>初始化测试数据</li><li><Users size={18}/>核对两个测试账号</li>
      </ul>}
      {step===3&&<><button className="btn primary" onClick={()=>select(p!.id,undefined,'step:4')}>{prepared?'查看运行条件':'核对并准备环境'}<ArrowRight size={17}/></button>
        <p className="fine">下一步会请你确认，暂不执行检查。</p></>}
      {step===4&&!!draft?.checks.length&&!chosen&&<p className="fine">本地草稿已选 {draft.checks.length} 项，准备好环境后在此确认。</p>}
      {step===4&&prepared&&!chosen&&!draft?.checks.length&&<button className="btn" onClick={()=>select(p!.id,undefined,'step:3')}>选择检查项</button>}
    </>}
    <div className={styles.status}><strong>检查方案</strong><span><FileCheck2 size={16}/> {p!.candidate?.status==='ready_for_review'?'待审核':'待核对'}</span></div>
    <div className={styles.status}><strong>正式检查</strong><span><Circle size={15}/> {recent?.status==='running'?'运行中':recent?'已有历史记录':'尚未启动'}</span></div>
  </aside>;
}
