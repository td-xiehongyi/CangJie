import {useState} from 'react';
import {clarification,emptyChoice,labels,pageOptions,proposal,type Choice} from '../jointClarification';
import styles from './Joint.module.css';

export default function JointClarify({text,line,busy,apply}:{text:string;line:number;busy:boolean;apply:(s:string)=>void}){
  const context=clarification(text,line);
  const [choice,set]=useState<Choice>(emptyChoice);
  const [agreed,agree]=useState(false);
  if(!context)return null;
  const {kinds,people,records}=context;
  const kind=choice.kind||kinds.length===1&&kinds[0]||'';
  const suggested=proposal(context,{...choice,kind});
  const next=context.replace(suggested);
  function change(values:Partial<Choice>){agree(false);set({...choice,...values});}
  function select(key:'view'|'record'|'status'|'visible'|'timing',title:string,options:string[]){
    return <label className="field">{title}<select value={choice[key]} onChange={e=>change({[key]:e.target.value})}>
      <option value="">请选择</option>{options.map(v=><option key={v} value={v}>{v}</option>)}</select></label>;
  }
  return <section className={styles.clarify} aria-label="逐句澄清">
    <h3>核对第 {line} 句</h3>
    <blockquote>{context.raw}</blockquote>
    {!kinds.length?<p>请在原文中保留全部条件和数值并手动修改。本句没有可安全套用的句式。当前不支持的要求仍需单独检查。</p>:<>
      <p className="fine">请按实际要求选择。应用后只改这一句，还需重新预览。</p>
      <fieldset className={styles.fields} disabled={busy}>
        {kinds.length>1&&<label className="field">要核对什么<select value={kind} onChange={e=>{agree(false);set({...emptyChoice,kind:e.target.value as Choice['kind']});}}>
          <option value="">请选择</option>{kinds.map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>}
        {kind==='login'||kind==='compare'||kind==='watch'?<label className="field">
          {kind==='login'?'2 至 4 个角色，用顿号分隔':kind==='compare'?'逐个写明对照字段，用顿号分隔':'更新的字段'}
          <input value={choice.fields} placeholder={kind==='login'?'投稿人、读者、同事':kind==='compare'?'编号、标题、地址、描述':'标题'} onChange={e=>change({fields:e.target.value})}/></label>:null}
        {kind&&kind!=='login'&&kind!=='compare'&&<div>核对哪些角色
          <div className={styles.people}>{people.map(who=><label key={who}><input type={kind==='watch'?'radio':'checkbox'}
            checked={choice.who.includes(who)} onChange={e=>change({who:kind==='watch'?[who]:e.target.checked?[...choice.who,who]:choice.who.filter(v=>v!==who)})}/> {who}</label>)}</div>
          {!people.length&&<small>请先核对第一句中登录的角色。</small>}</div>}
        {(kind==='observe'||kind==='denied')&&select('record','先前创建的记录',records)}
        {(kind==='observe'||kind==='watch'||kind==='list')&&select('view','检查哪个页面',pageOptions(kind))}
        {kind==='observe'&&select('visible','是否应看到这条记录',['应','不应'])}
        {(kind==='observe'||kind==='list')&&<label className="field">页面总条数{kind==='observe'&&!context.count?'（可选）':'（必填）'}
          <input inputMode="numeric" value={choice.count} onChange={e=>change({count:e.target.value})}/></label>}
        {kind==='denied'&&select('status','详情接口应返回的状态码',['403','404'])}
        {kind==='watch'&&select('timing','什么时候显示新值',['立即','刷新后','限时自动'])}
        {kind==='watch'&&choice.timing==='限时自动'&&<label className="field">时限（500 至 15000 毫秒）
          <input inputMode="numeric" value={choice.ms} onChange={e=>change({ms:e.target.value})}/></label>}
      </fieldset>
      {context.limit!==undefined&&<p>原句时限为 {context.limit} 毫秒，请选择限时自动并保留时限。</p>}
      {context.total!==undefined&&<p>原句总数为 {context.total} 条，请保留这个数值。</p>}
      {kind==='denied'&&<p>只验证详情接口的拒绝状态。页面点击和页面错误提示需单独检查。原句有状态码时请选相同的值。</p>}
      {kind==='observe'&&<p>只覆盖所选角色和页面。选择两个页面时填写的总数会分别应用于每个页面。涉及其他页面或详情接口时，请逐项补充。</p>}
      {kind==='list'&&<p>仅核对总数。若还要核对具体记录，请选择“检查记录是否可见”。</p>}
      {kind==='watch'&&<p>须先有保留页和修改动作。请核对时限和能否手动刷新。</p>}
      {suggested&&<><strong>拟改为</strong><blockquote>{suggested}</blockquote>
        {next.length>4000?<p className="error">修改后超出 4000 字符。</p>:<>
        <label className={styles.consent}><input type="checkbox" disabled={busy} checked={agreed} onChange={e=>agree(e.target.checked)}/>
          我已核对原句和适用范围，确认保留了所需的条件。</label>
        <button className="btn" disabled={busy||!agreed||text===next} onClick={()=>apply(next)}>只替换第 {line} 句</button></>}
      </>}
    </>}
  </section>;
}
