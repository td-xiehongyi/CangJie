import {useEffect,useRef,useState} from 'react';
import {download} from '../api/client';
import {ArrowRight,Database,FileText,Users,Route} from 'lucide-react';
import type {LanguagePlan,JointRun,JointPlanning,JointDisclosure} from '@website-verification/contracts/joint';
import {inventoryExample,roleLabel,languageSources,planningLabel} from '@website-verification/contracts/joint';
import styles from './Joint.module.css';
import JointClarify from './JointClarify';
import type {ProjectRuleRef,ProjectRuleVersion} from '@website-verification/contracts/discovery';

type Rule=ProjectRuleVersion&{sourceCurrent?:boolean};
type EditorProps={
  text:string;busy:boolean;edit:(s:string,ref?:ProjectRuleRef)=>void;
  preview:()=>void;configured:boolean;model:()=>void;line:number;inventory:boolean;
  versions:Rule[];ruleRef?:ProjectRuleRef;projectId:string;
};
export function IntentEditor({text,busy,edit,preview,configured,model,line,inventory,versions,ruleRef,projectId}:EditorProps){
  const choices=versions.filter(r=>r.projectId===projectId&&r.sourceCurrent===true&&r.confirmation?.status==='confirmed');
  const selected=choices.find(r=>ruleRef?.id===r.id&&r.contentHash===ruleRef.contentHash&&r.version===ruleRef.version);
  const [manual,setManual]=useState(''),[undo,saveUndo]=useState<{before:string;after:string}>();
  function choose(key:string){
    const rule=choices.find(r=>r.id===key);
    if(!key){edit(manual);return;}
    if(!rule)return;
    if(!ruleRef)setManual(text);
    const {id,version,contentHash}=rule;
    edit(rule.expectedBehavior.join('\n'),{projectId,id,version,contentHash});
  }
  return <div className={styles.editor}>
    <section className={'card '+styles.intent}>
      <h2>写下业务预期</h2>
      {inventory?<><p>领料审批有 7 句。请核对人员顺序、申请数量、审批结果和期初库存。可在示例基础上修改。</p>
        {!ruleRef&&<div className="actions">{[false,true].map(reject=><button key={String(reject)} className="btn" disabled={busy} onClick={()=>{
          const next=inventoryExample(reject);saveUndo({before:text,after:next});edit(next);
        }}>填入{reject?'驳回':'批准'}示例</button>)}</div>}</>:
        <p>按发生顺序写出谁做了什么、其他账号应看到什么。例如“所有人都在个人设置里开启共享功能”。测试内容用引号括起来。</p>}
      {(choices.length>0||ruleRef)&&<label className="field">预期来源
        <select disabled={busy} value={ruleRef?.id??''} onChange={e=>choose(e.target.value)}>
          <option value="">手动填写</option>
          {ruleRef&&!selected&&<option value={ruleRef.id} disabled>先前选择的规则已失效</option>}
          {choices.map(r=><option key={r.id} value={r.id}>已确认 · {r.flow} · v{r.version}</option>)}
        </select>
      </label>}
      {ruleRef&&<div className={styles.highlight}>
        {selected?<p>只读核对本项目已确认的预期行为。运行和复测前会重查该版本。请核对所选测试版本是否适用。</p>:
          <p role="alert">规则或来源已有变化，请重新确认业务预期。</p>}
        <button className="text-button" disabled={busy} onClick={()=>edit(text)}>复制为手动草稿并解除规则关联</button>
      </div>}
      <label htmlFor="joint-language">中文业务预期</label>
      <textarea id="joint-language" disabled={busy} readOnly={!!ruleRef} rows={12} maxLength={4000}
        placeholder={inventory?inventoryExample():'提交人和审核员分别登录。\n提交人在新增页创建一条记录，标题为“六月清单”。\n提交人在个人页能看到这条记录。\n审核员在个人页不应看到这条记录。\n页面、接口和数据库的编号和标题应一致。'}
        autoComplete="off" spellCheck={false} value={text} onChange={e=>edit(e.target.value)}/>
      {line>0&&!ruleRef&&!inventory&&<JointClarify key={line} text={text} line={line} busy={busy}
        apply={next=>{saveUndo({before:text,after:next});edit(next);}}/>}
      {!ruleRef&&undo&&undo.after===text&&<button disabled={busy} className="text-button" onClick={()=>{edit(undo.before);saveUndo(undefined);}}>撤销上次改写</button>}
      <div className={styles.toolbar}>
        <small>本机解析 · {text.length} / 4000 字符</small>
        <button className="btn primary" disabled={busy||!text.trim()||!!ruleRef&&!selected} onClick={preview}>从原文生成联合方案<ArrowRight size={16}/></button>
      </div>
      <p className="fine">默认在本机解析。请用合成内容，原文随运行记录保存在本机。无需填写密码、选择器、SQL 或接口路径。</p>
      {!ruleRef&&!inventory&&<div className={styles.assist}>
        <div><strong>用模型理解其他说法</strong>
          <p>先核对逐句预期与本地解析结果。确认后才会发送，项目文件留在本机。</p>
        </div>
        <button className="btn" disabled={busy||configured&&!text.trim()} onClick={model}>
          {configured?'核对模型发送内容':'配置分析模型'}</button>
      </div>}
    </section>
    <aside className={styles.guide} aria-label="中文联验说明">
      {inventory?<><h3>领料审批与库存</h3>
        <div><Users/><p><strong>三个独立账号</strong>按第一句的顺序分配申请人、审核员和只读角色。</p></div>
        <div><Route/><p><strong>同一笔申请</strong>页面提交后，重发相同请求。先尝试无权审批，再由审核员决定是否批准。</p></div>
        <div><Database/><p><strong>核对每次变化</strong>库存和记录分别从页面、接口和测试数据库读取。批准扣减，驳回保持不变。</p></div>
        <p>仅用于带 jianshi-node.json 接入清单的可信 Express / SQLite 项目。此流程在本机解析，预览不会启动项目。</p>
      </>:<><h3>让每句都有检查依据</h3>
      <div><Users/><p><strong>分开登录</strong>第一句注明 2 至 4 个角色。用“提交人和审核员分别登录”开始，后续沿用原角色名。</p></div>
      <div><Route/><p><strong>注明操作和可见范围</strong>可写新增、编辑、接口更新、不同页面的可见与不可见、确切总数、详情拒绝和服务重启。</p></div>
      <div><Database/><p><strong>列出要对照的字段</strong>以“页面、接口和数据库中的编号和标题应一致”收尾。网页要有可核对的记录编号。</p></div>
      <details><summary><FileText size={15}/> 可用句式及接入条件</summary>
        <p>操作前请先准备可信的 Django REST 和 SQLite 测试副本。可直接写“提交人把申请的标题改为「六月终稿」”。未指定通道时，请在预览里核对实际表单或接口。</p>
        <p>两人创建同名数据时，请分别取别名，如“申请”和“复核单”。写“每个人的个人列表应有且仅有自己创建的全部记录”，即可逐人检查可见范围和总数。只要求隔离时写“每个人在个人列表里都不应看到其他人创建的记录”。</p>
        <p>保留页须先有可见记录。例如先写「提交人通过接口把标题改为“复核清单”」，再写「审核员已打开的共享页应在3秒内自动显示新标题」。时限可换成“立即”或“刷新后”。</p>
        <p>可写“数据库中应有 1 条记录，提交人有 1 条，审核员有 0 条”。详情接口拒绝也可以明确写出应返回 403 或 404。</p>
        <p>文本请用双引号。网址仅限 https 和 .invalid 测试域名。操作只涉及本轮创建的记录和独立账号。</p>
      </details></>}
    </aside>
  </div>;
}

export function ModelDisclosure({data,busy,cancel,send}:{data:JointDisclosure;busy:boolean;cancel:()=>void;send:()=>void}){
  const [confirmed,setConfirmed]=useState(false);
  const ref=useRef<HTMLElement>(null);
  useEffect(()=>{ref.current?.focus();},[]);
  const body=JSON.parse(data.body);
  const clauses:{line:number;text:string;locked?:unknown}[]=JSON.parse(body.messages[1].content).input.clauses;
  return <section ref={ref} tabIndex={-1} className={'card '+styles.review} aria-label="核对模型发送内容">
    <h2>核对模型发送内容</h2>
    <p><strong>{data.model}</strong>　{data.serviceUrl}/chat/completions</p>
    <p>本次最多调用 1 次，可能产生费用。请求体 {data.bytes} 字节，最多输出 {data.maxOutputTokens} tokens。确认有效至 {new Date(data.expiresAt).toLocaleTimeString('zh-CN')}。</p>
    <p>{data.assistedLines.length?'第 '+data.assistedLines.join('、')+' 句需要模型理解。其余步骤将按本地解析逐项核对。':'全部步骤已有本地解析结果，可直接用本机生成方案。'}</p>
    <p>以下内容和固定解析指令会发送给模型。不会附加项目文件、元数据清单或历史运行结果。请勿包含凭据或真实业务数据。</p>
    <ol className={styles.clauses}>{clauses.map(s=><li key={s.line}>
      <span>{s.text}</span><small>{s.locked?'本地已识别':'需要模型理解'}</small>
    </li>)}</ol>
    <details><summary>完整请求体与指纹</summary>
      <pre className={styles.json}>{data.body}</pre><p>请求 SHA-256　{data.requestHash}</p>
    </details>
    <label className={styles.consent}><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>
      我同意将以上内容发送给所示模型，仅生成待核对的方案。</label>
    <div className="actions">
      <button className="btn primary" disabled={busy||!confirmed} onClick={send}>确认发送并生成方案</button>
      <button className="btn" disabled={busy} onClick={cancel}>取消发送</button>
    </div>
  </section>;
}

export function IntentMapping({plan,run,planning=run?.planning}:{plan:LanguagePlan;run?:JointRun;planning?:JointPlanning}){
  const assisted=planning?.origin==='model'?planning.assistedLines:[];
  return <section className={styles.mapping} aria-label="原文与执行依据">
    {planning&&<>
      <div className={styles.toolbar}><strong>业务检验 IR v{planning.ir.version}</strong>
        <button className="text-button" onClick={()=>download('业务检验IR-'+planning.irHash.slice(0,12)+'.json',planning.ir)}>保存 IR 文件</button></div>
      <p>{planningLabel(planning)}</p>
      {assisted.length>0&&<div className={styles.highlight}>
        <strong>请逐句核对模型补全的要求</strong>
        {assisted.map(line=><div key={line}>
          <p>第 {line} 句　{plan.lines[line-1]}</p>
          {plan.actions.filter(a=>a.line===line).map(a=><p key={a.id}>→ {a.label}
            {a.data&&'　'+JSON.stringify(a.data)}{a.expectCount!==undefined&&'　共 '+a.expectCount+' 条'}</p>)}
          {!plan.actions.some(a=>a.line===line)&&<p>→ 每次可见时对照编号及 {plan.display.join('、')}</p>}
          <details><summary>第 {line} 句的 IR</summary><code>{JSON.stringify(planning.ir.steps[line-1])}</code></details>
        </div>)}
      </div>}
      <details><summary>查看业务检验 IR 与指纹</summary>
        <p>IR SHA-256　{planning.irHash}</p>
        {planning.origin==='model'&&<p>请求 SHA-256　{planning.requestHash}</p>}
        <pre className={styles.json}>{JSON.stringify(planning.ir,null,2)}</pre>
      </details>
    </>}
    <p><strong>{plan.lines.length} 句已映射</strong>　{plan.resource.name} · {plan.people.map(p=>p.name+' / '+p.username).join('　')}</p>
    <p>依据业务字段匹配到 {plan.resource.name}。请核对它是否对应原文所指的对象。</p>
    <p>接口 <code>{plan.resource.collection}</code>　原表 <code>{plan.resource.table}</code>　归属列 <code>{plan.resource.owner}</code></p>
    {planning?.ir.steps.map(step=>step.kind==='isolation'&&
      <div className={styles.highlight} key={step.line}>
        <strong>第 {step.line} 句 · 个人列表隔离</strong>
        <p>{step.mode==='exact'?'核对本轮截至此句的每条记录及列表总数。':'只检查其他人创建的记录不可见，不限定本人记录数。'}</p>
        {plan.people.map(p=>{
          const checks=plan.actions.filter(a=>a.line===step.line&&a.role===p.role);
          if(!checks.length)return null;
          const labels=(visible:boolean)=>checks.filter(a=>a.visible===visible).map(a=>a.target!.label).join('、');
          const shown=labels(true),hidden=labels(false),count=checks[0]!.expectCount;
          return <div key={p.role} className={styles.visibility}>
            <strong>{p.name}{count!==undefined?' · 共 '+count+' 条':''}</strong>
            {shown&&<span>应看到　{shown}</span>}
            {hidden&&<span>看不到　{hidden}</span>}
          </div>;
        })}
      </div>)}
    <details><summary>原文逐句对照</summary>
      <ol>{plan.lines.map((s,i)=>{
        const entries=plan.actions.filter(a=>a.line===i+1||a.watch?.line===i+1);
        return <li key={i}><strong>{s}</strong>
          {planning&&<p><small>{assisted.includes(i+1)?'模型补全':'本地已识别'} · {planning.ir.steps[i]?.kind}</small></p>}
          {entries.length?entries.map(a=>{
            const receipt=run?.receipts.find(r=>r.step===a.id);
            const monitor=a.watch?.line===i+1;
            const who=monitor?a.watch!.role:a.role;
            const paths=monitor?[a.watch!.view.page,'GET '+a.watch!.view.api,plan.resource.table]:languageSources(plan,a);
            return <div key={a.id}>
              {!monitor&&<span>{a.label}{a.expectCount!==undefined&&a.kind==='observe'?' · 共 '+a.expectCount+' 条':''}</span>}
              {!monitor&&a.data&&<code>写入 {JSON.stringify(a.data)}</code>}
              <small>{a.id} · {roleLabel(plan,who)} {a.target&&a.target.from!==a.id?' · 沿用 '+a.target.from+' 的编号':''}
              {receipt?.link?' #'+receipt.link.id:''}</small>
              {monitor&&<small>保留 {a.watch!.from} 的原标签页，观察 {a.watch!.field}</small>}
              {a.preference==='sharing'&&<small>只勾选唯一匹配的个人共享选项，不开启公开访问</small>}
              <code>{paths.join(' → ')}</code>
            </div>;
          }):<p>适用于每次列表核对 · id、{plan.display.join('、')}</p>}
        </li>;
      })}</ol>
    </details>
    <details><summary>核对中文字段与实际列名</summary>
      {plan.bindings.map(x=><p key={x.term}>{x.term} → <code>{x.field}</code> → <code>{plan.resource.fields[x.field]?.column??plan.resource.pk}</code></p>)}
      <p>页面只对照指定可见字段，接口与数据库还核对输入的开关和未变更内容。账号身份来自本地 Django 请求观察和用户表。</p>
    </details>
  </section>;
}
