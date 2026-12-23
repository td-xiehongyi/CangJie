import {useRef,useState} from 'react';
import {jointReasons,type JointPreview} from '@website-verification/contracts/joint';
import {api,download,friendlyError,type Data} from '../api/client';
import {browserScope} from '../browserInputs';
import {useLeaveGuard} from '../navigation';
import styles from './Joint.module.css';

type Props={projectId:string;disabled:boolean}&(
  {runId:string;review?:never}|
  {project:Data;review:JointPreview;onIssue:()=>void;lock:(value:boolean)=>void}
);
export default function JointGrant(props:Props){
  const {projectId,review,disabled}=props;
  const [issued,setIssued]=useState<{id:string;expiresAt:string}>();
  const [busy,setBusy]=useState(false),[consent,check]=useState(false),[notice,setNotice]=useState('');
  const operation=useRef(false);
  useLeaveGuard('joint-grant-'+(review?'write':'read'),async()=>!operation.current);
  const path='/projects/'+projectId+'/joint-grants';
  async function act(){
    if(operation.current||!issued&&(disabled||!consent))return;
    operation.current=true;setBusy(true);if(review)props.lock(true);
    setNotice('');
    try{
      if(issued){
        await api(path+'/'+issued.id+'/revoke',{});
        setIssueDone();
      }else{
        const payload=review?{...browserScope(props.project),permission:'retest',approval:review.approval,
          ...(review.planning?.origin==='model'?{reviewedIrHash:review.planning.irHash}:{})}:{permission:'read',runId:props.runId};
        const g=await api(path,{...payload,confirmed:true});
        setIssued({id:g.id,expiresAt:g.expiresAt});
        if(review)props.onIssue();
        download('jianshi-'+g.permission+'-'+g.id.slice(0,8)+'.grant.json',g);
      }
    }catch(e){const code=(e as Error).message;setNotice(jointReasons[code]??friendlyError(code));}
    finally{operation.current=false;setBusy(false);if(review)props.lock(false);}
  }
  function setIssueDone(){
    setIssued(undefined);check(false);
    setNotice('已撤销后续访问。已启动的运行仍会保留，可在联验历史中查看。');
  }
  return <details className={styles.grant}>
    <summary>{review?'授权本机工具按此方案复测一次':'授权本机工具只读本次结果'}</summary>
    <p>适用于命令行和 MCP。持有文件者可{review?'触发一次复测并读取该次修复材料':'读取此记录的修复材料'}。仅限本机当前会话，最多 10 分钟。请勿上传、提交或粘贴文件内容。</p>
    {issued?<p role="status">已签发至 {new Date(issued.expiresAt).toLocaleTimeString('zh-CN')}。{review?'本页直接运行已失效。启动后可从联验历史查看。':''}</p>:
      <label className={styles.consent}><input type="checkbox" disabled={disabled||busy} checked={consent} onChange={e=>check(e.target.checked)}/>
        {review?'我授权持有此文件的工具运行本次已核对的复测。':'我同意用本地文件授权读取本次修复材料。'}</label>}
    <button className="btn" disabled={busy||!issued&&(disabled||!consent)} onClick={()=>void act()}>
      {issued?'撤销工具授权':review?'下载一次性复测授权':'下载只读授权'}</button>
    <p className="fine">在鉴实目录运行</p>
    <pre className={styles.json}>node scripts/jianshi.mjs {review?'retest':'report'} --grant "授权文件路径"</pre>
    {notice&&<p role="status">{notice}</p>}
  </details>;
}
