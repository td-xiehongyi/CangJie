import {useState} from 'react';
import {browserLimits,describeTarget,type BrowserAction,type BrowserAuthorization,type BrowserExpectation,
  type BrowserPick,type BrowserPlan,type BrowserPreview,type BrowserSteps} from '@website-verification/contracts/browser';
import styles from './Browser.module.css';

export type PreviewPage=(steps:BrowserSteps,auth:BrowserAuthorization,receive:(value:BrowserPreview)=>void)=>void;
type Props={
 plan:BrowserPlan;auth:BrowserAuthorization;preview:PreviewPage;busy:boolean;ready:boolean;
 onPicks:(picks:BrowserPick[])=>void;apply:(actions:BrowserAction[])=>void;add:(check:BrowserExpectation)=>void;allowAdd:boolean;
};

// Each command uses a new isolated page. A draft is advanced only when all steps really replay.
export default function BrowserRecorder({plan,auth,preview,busy,ready,apply,add,allowAdd,onPicks}:Props){
 const [open,setOpen]=useState(false),[allowed,setAllowed]=useState(false);
 const [pick,setPick]=useState(-1),[value,setValue]=useState('');
 const [frame,setFrame]=useState<BrowserPreview>();
 const [notice,setNotice]=useState('');
 const {entry,mode,buildDirectory,assets,actions}=plan;
 const canUse=ready&&allowed&&!busy;
 const selected=frame?.targets[pick];
 const atLimit=actions.length>=browserLimits.actions;
 const choose=(i:number)=>{setPick(i);setValue('');setNotice('')};
 const clearFrame=()=>{setFrame(undefined);onPicks([]);choose(-1)};
 const reset=()=>{clearFrame();setAllowed(false)};
 function play(next:BrowserAction[]){
   if(!canUse)return;
   // A failed request must not leave a previous frame available for picking.
   clearFrame();
   preview({entry,assets,actions:next,mode,buildDirectory},auth,result=>{
     apply(next);
     setFrame(result);onPicks(result.targets);
     setNotice('已在临时会话执行 '+result.applied+' 步。未生成验收结果。');
   });
 }
 function append(type:BrowserAction['type']){
   if(!selected||atLimit)return;
   const target=selected.target;
   const step:BrowserAction=type==='fill'?{...target,type,value}:{...target,type};
   play([...actions,step]);
 }
 return <section className={styles.section} aria-label="页面录制">
   <div className="card-header"><h3>从页面选择元素</h3>
    <button type="button" className="btn" disabled={busy} aria-expanded={open}
      onClick={()=>{if(open)reset();setOpen(!open)}}>{open?'结束录制':'打开页面录制'}</button>
   </div>
   {open&&<>
    <p className="fine">每次更新都在新 Edge 会话中从入口重放已有步骤。选择高亮区域后可执行并记录操作，也可添加待核对的目标。预览不会保存截图或产生验收结论。</p>
    {!ready&&<p className="notice">请先核对页面来源和依赖。</p>}
    <label className="check"><input type="checkbox" checked={allowed} disabled={busy||!ready}
      onChange={e=>e.target.checked?setAllowed(true):reset()}/>
      <span className="break">我授权本次录制预览{mode==='local'?'访问 '+entry+' 的同源 GET 资源':'使用当前选择的可信页面文件'}，仅用合成数据，并在每次操作时重新执行已记录步骤。</span>
    </label>
    <div className="actions">
      <button className="btn" type="button" disabled={!canUse} onClick={()=>play(actions)}>加载操作预览</button>
      {actions.length>0&&<button type="button" className="text-button" disabled={!canUse}
       onClick={()=>play(actions.slice(0,-1))}>撤销末步并重新预览</button>}
    </div>
    {frame&&<>
      <p className="fine">显示 1100 × 760 视口。可选 {frame.targets.length} 个目标。未标记的目标可手动填写。</p>
      <div className={styles.picker}>
        <img src={frame.image} width={frame.width} height={frame.height} alt="临时会话中的页面"/>
        {frame.targets.map(({target,x,y,width,height},i)=>
          <button key={i} type="button" title={describeTarget(target)} aria-label={'选取 '+describeTarget(target)}
            aria-pressed={pick===i} onClick={()=>choose(i)}
            style={{left:x*100/frame.width+'%',top:y*100/frame.height+'%',width:width*100/frame.width+'%',height:height*100/frame.height+'%'}}/>)}
      </div>
      <label className="field">预览中的目标<select value={pick} onChange={e=>choose(Number(e.target.value))}>
       <option value={-1}>选择标记的元素</option>
       {frame.targets.map(({target},i)=><option key={i} value={i}>{describeTarget(target)}</option>)}
      </select></label>
      {selected&&<>
        {selected.type==='value'&&<label className="field">要填写的合成数据<input maxLength={500} value={value}
          autoComplete="off" onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}} onChange={e=>setValue(e.target.value)}/></label>}
        <div className="actions">
          <button className="btn" type="button" disabled={!canUse||atLimit} onClick={()=>append('click')}>执行并记录点击</button>
          {selected.type==='value'&&<>
            <button className="btn" type="button" disabled={!canUse||atLimit||!value} onClick={()=>append('fill')}>执行并记录填写</button>
            <button className="btn" type="button" disabled={!canUse||atLimit} onClick={()=>append('enter')}>执行并记录回车</button>
          </>}
          <button className="btn" type="button" disabled={busy||!allowAdd} onClick={()=>{
            add({...selected.target,type:selected.type,expected:selected.type==='checked'?'true':''});
            setNotice('目标已加入下方的业务预期。请自行确认比较方式与预期值。');
          }}>设为核对目标</button>
        </div>
        {atLimit&&<p className="fine">已达到 12 步上限。</p>}
      </>}
    </>}
    {notice&&frame&&<p role="status" className="fine">{notice}</p>}
   </>}
 </section>;
}
