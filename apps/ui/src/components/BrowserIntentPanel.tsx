import {useEffect,useRef,useState} from 'react';
import {
  browserActions,browserLocate,describeExpectation,describeIntent,describeTarget,intentLimit,planExpectations,
  type BrowserAction,type BrowserIntentInput,type BrowserPick,type BrowserPlan,type BrowserProposal
} from '@website-verification/contracts/browser';
import type {ProjectRuleVersion} from '@website-verification/contracts/discovery';
import {api,friendlyError,type Data} from '../api/client';
import {browserScope} from '../browserInputs';
import {assembleIntent,mapProposal,validRecordedAction,type Binding,type IntentItem} from '../browserIntent';
import styles from './Browser.module.css';

export type IntentRule=ProjectRuleVersion&{sourceCurrent?:boolean};
type Props={
  project:Data;plan:BrowserPlan;versions:IntentRule[];picks:BrowserPick[];
  open:boolean;onOpen:(open:boolean)=>void;apply:(plan:BrowserPlan)=>void;
};
const ref=({projectId,id,version,contentHash}:IntentRule)=>({projectId,id,version,contentHash});
function actionText(a:BrowserAction){
  return browserActions[a.type]+' '+describeTarget(a)+(a.type==='fill'?' · '+JSON.stringify(a.value):'');
}
function instruction(item:IntentItem){
  if(item.type==='click'||item.type==='enter'||item.type==='fill')
    return browserActions[item.type]+' “'+item.subject+'”'+(item.type==='fill'?' · '+JSON.stringify(item.value):'');
  return '“'+item.subject+'” · '+describeExpectation({...item,by:'id',name:item.subject});
}

function Review({plan,q,picks,apply}:Pick<Props,'plan'|'picks'|'apply'>&{q:BrowserProposal}){
  const [bindings,setBindings]=useState<Record<number,Binding>>({});
  const [reviewed,setReviewed]=useState(false);
  function change(i:number,next:Binding){
    setBindings({...bindings,[i]:next});
    setReviewed(false);
  }
  const items=[...q.actions,...q.checks];
  const mappings=mapProposal(q,picks,bindings);
  const result=assembleIntent(plan,q,mappings.map(m=>m.target),reviewed);
  const incomplete=!q.actions.length&&plan.actions.some(a=>!validRecordedAction(a));
  const missingAction=!q.actions.length&&!plan.actions.length&&q.checks.some(c=>c.relation);
  const missing=mappings.filter(m=>!m.target).length;
  const previous=planExpectations(plan);
  return <div>
    <h3>核对转换结果</h3>
    <p className="fine">{q.actions.length?'将用原文中的 '+q.actions.length+' 步操作替换当前 '+plan.actions.length+' 步。':
      '原文只描述结果，保留当前 '+plan.actions.length+' 步操作。'}将用以下 {q.checks.length} 项条件替换当前条件。{plan.title.trim()?'保留当前检查名称。':''}</p>
    {(!q.actions.length||previous[0].name||plan.actions.length>0)&&<details open={!q.actions.length}>
      <summary>查看当前操作与条件</summary>
      <ol>{plan.actions.map((a,i)=><li className="break" key={i}>{actionText(a)}</li>)}</ol>
      {previous.filter(c=>c.name).map((c,i)=><p key={i} className="break">{describeTarget(c)} · {describeExpectation(c)}</p>)}
    </details>}
    {items.map((item,i)=>{
      const m=mappings[i],binding=bindings[i],isAction=i<q.actions.length;
      const label=isAction?'操作 '+(i+1):'条件 '+(i+1-q.actions.length);
      const typed=['id','testId','class'].includes(m.selection);
      return <fieldset className={styles.action} key={i}>
        <legend>{label}</legend>
        <strong className="break">{instruction(item)}</strong>
        {!item.fixed&&m.selection!=='previous'&&<label className="field">对应元素
          <select aria-label={label+'对应元素'} value={m.selection} onChange={e=>change(i,{selection:e.target.value})}>
            <option value="">选择目标或填写定位</option>
            {m.selection==='named'&&<option value="named">按原文名称定位</option>}
            {m.choices.map(j=><option key={j} value={j}>
              {describeTarget(picks[j].target)}{picks[j].hints?.length?' · '+picks[j].hints![0]:''}
            </option>)}
            {item.type!=='count'&&<><option value="id">手动指定元素 ID</option><option value="testId">手动指定测试 ID</option></>}
            <option value="class">手动指定类名</option>
          </select>
        </label>}
        {typed&&<label className="field">{browserLocate[m.selection as 'id'|'testId'|'class']}
          <input maxLength={160} value={binding?.name??''} aria-label={label+'手动定位'} autoComplete="off"
            onChange={e=>change(i,{selection:m.selection,name:e.target.value})}/>
        </label>}
        <p className="break">{m.target?describeTarget(m.target)+' · ':''}{m.note}</p>
      </fieldset>;
    })}
    {incomplete&&<p role="alert" className="notice">保留的操作中有未填完的步骤。请检查下方的目标名称、序号和测试值。</p>}
    {missingAction&&<p role="alert" className="notice">比较变化需要操作。请先录制或添加操作，也可将操作写在预期前面。</p>}
    {!!missing&&<p role="status">还有 {missing} 个目标待指定。</p>}
    <label className="check"><input type="checkbox" disabled={incomplete||missingAction||!!missing} checked={reviewed}
      onChange={e=>setReviewed(e.target.checked)}/>
      <span>我已核对原文、操作、对应元素与检查条件，确认上述替换范围</span></label>
    <button type="button" className="btn primary" disabled={!reviewed||!result}
      onClick={()=>{if(reviewed&&result)apply(result)}}>填入页面方案</button>
  </div>;
}

function Generator({project,plan,versions,picks,apply}:Props){
  const notes:string=project.journey?.businessNotes??'';
  const [source,setSource]=useState(notes.trim()?'notes':'manual');
  const [text,setText]=useState('');
  const [q,setProposal]=useState<BrowserProposal>();
  const [error,setError]=useState(''),[working,setWorking]=useState(false);
  const pending=useRef<AbortController|null>(null);
  const current=versions.filter(v=>v.projectId===project.id&&v.sourceCurrent===true&&v.confirmation.status==='confirmed');
  const selected=current.find(v=>v.contentHash===source);
  const original=source==='manual'?text:source==='notes'?notes:selected?.expectedBehavior.join('\n')??'';
  const clear=()=>{
    pending.current?.abort();pending.current=null;
    setWorking(false);setProposal(undefined);setError('');
  };
  useEffect(()=>()=>pending.current?.abort(),[]);
  const manual=()=>{clear();setText(original);setSource('manual')};
  async function generate(){
    if(!original.trim()||pending.current)return;
    const input:BrowserIntentInput=selected?{kind:'rule',ruleRef:ref(selected)}:
      source==='notes'?{kind:'notes'}:{kind:'manual',text};
    const c=new AbortController();pending.current=c;
    setError('');setProposal(undefined);setWorking(true);
    try{
      const next:BrowserProposal=await api('/projects/'+project.id+'/browser-intent',{...browserScope(project),input},'POST',c.signal);
      if(c.signal.aborted)return;
      if(next.intent.text!==original)throw new Error('BROWSER_INTENT_CHANGED');
      setProposal(next);
    }catch(e){
      if(c.signal.aborted)return;
      const code=(e as Error).message;
      setError(code==='SENSITIVE_FILE'?'内容可能敏感。请移除凭据，只使用合成数据。':
        code==='INVALID_BROWSER_INTENT'?'请核对预期内容、长度及特殊字符。':
        /^(RULE_|STALE_SOURCE|BROWSER_)/.test(code)?'来源或范围已变化，或当前无法核验。请刷新项目，重新确认业务预期。':friendlyError(code));
    }finally{if(!c.signal.aborted){pending.current=null;setWorking(false);}}
  }
  return <>
    <p>用逗号、句号或换行分隔步骤和条件。请先写操作，再写要核对的页面结果。</p>
    <p className="fine">示例一　点击“加入购物车”后，购物车数量应增加 1 件。</p>
    <p className="fine">示例二　在“姓名”填写“小林”，点击“保存”，#result 应显示“已保存”。</p>
    <details>
      <summary>可转换的写法与范围</summary>
      <p>支持点击、填写、按回车。可核对文字、输入值、勾选状态、可见数量、增减、状态转换或保持不变。文字和测试值请加引号。</p>
      <p>例如，状态从“待处理”变为“已完成”，提示包含“成功”，类名“row”可见数量为 3。可用 #result、测试ID“quantity”、标签名“span”或第 1 个类名“row”明确定位。使用序号时请核对页面顺序。</p>
      <p>页面检查核对操作前后的稳定值。时限、重复次数、条件分支和否定要求需单独验证。若这些词是页面名称或文案，请用成对引号括起来。</p>
      <p>最多 12 步和 8 项条件。先在上方授权并加载操作预览，可以匹配元素名称。生成不会访问目标网站、调用模型或自动保存。只用合成数据，勿输入密码或密钥。</p>
    </details>
    <label className="field">预期来源
      <select value={source} onChange={e=>{clear();setSource(e.target.value)}}>
        <option value="manual">手动输入</option>
        <option value="notes" disabled={!notes.trim()}>已保存的业务说明{!notes.trim()?'（暂无）':''}</option>
        {current.map(v=><option key={v.id} value={v.contentHash}>已确认规则 · {v.flow} · v{v.version}</option>)}
      </select>
    </label>
    {versions.length>current.length&&<p className="fine">未确认或来源失效的规则不可用，请先到业务规则中核对。</p>}
    {source==='manual'?<label className="field">业务预期原文
      <textarea rows={4} maxLength={intentLimit} value={text} placeholder="点击“加入购物车”后，购物车数量应增加 1 件"
        onChange={e=>{clear();setText(e.target.value)}}/>
    </label>:<>
      <p className={'break '+styles.original}>{original}</p>
      <p className="fine">只转换上方原文。另行改写后，方案将标记为手动输入。</p>
      <button type="button" className="text-button" onClick={manual}>复制到手动输入并改写</button>
    </>}
    <div className="actions">
      <button type="button" className="btn" disabled={working||!original.trim()||original.length>intentLimit}
        onClick={()=>void generate()}>{working?'正在转换…':'生成页面草稿'}</button>
      <span className="fine">仅本机转换 · 不运行网站</span>
    </div>
    {original.length>intentLimit&&<p role="alert">原文过长，请改写为 {intentLimit} 字以内的独立检查。</p>}
    {error&&<p role="alert" className="error">{error}</p>}
    {q&&(q.issues.length?<div role="alert" className="notice">
      <strong>有内容未能转换，尚未更改方案</strong>
      {q.issues.map(({part,reason},i)=><p key={i} className="break">“{part}” · {reason}</p>)}
    </div>:<Review key={JSON.stringify([plan,picks])} {...{plan,picks,q,apply}}/>)}
  </>;
}

export default function BrowserIntentPanel(props:Props){
  const {open,onOpen,project,plan,versions}=props;
  const context=[project.id,project.sourceRevision,project.sourceSnapshot?.id,project.sourceScope?.scopeHash,project.journey?.businessNotes,
    versions.map(v=>[v.id,v.version,v.contentHash,v.sourceCurrent,v.confirmation.status])];
  return <section className={styles.section} aria-label="业务预期转换">
    <div className="card-header"><h3>业务预期</h3>
      <button type="button" className="btn" aria-expanded={open} onClick={()=>onOpen(!open)}>
        {open?'关闭预期转换':'从业务预期生成'}
      </button>
    </div>
    {open?<Generator {...props} key={JSON.stringify(context)}/>:plan.intent?<div className="info-strip">
      <strong className="break">已关联预期 · {describeIntent(plan.intent)}</strong>
      <p className={'break '+styles.original}>{plan.intent.text}</p>
      <p>修改页面来源、操作或条件将自动解除关联。保存和运行需要分别确认。</p>
      <button type="button" className="text-button" onClick={()=>props.apply({...plan,intent:undefined})}>解除预期关联</button>
    </div>:<p className="fine">可从一句话、已保存的业务说明或已确认规则生成步骤和条件。先核对，再填入方案。</p>}
  </section>;
}
