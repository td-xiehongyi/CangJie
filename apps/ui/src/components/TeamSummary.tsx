import {Download} from 'lucide-react';
import {download} from '../api/client';

export default function TeamSummary({text}:{text:string}){
 return <details>
   <summary>团队验收摘要</summary>
   <p className="fine">只导出检查结论和汇总数据，省略业务原文、文件路径、账号和截图。下载前请核对预览。</p>
   <pre className="repair-preview" tabIndex={0} aria-label="团队验收摘要预览">{text}</pre>
   <button className="btn" onClick={()=>download('鉴实-验收摘要.md',text,'text/markdown;charset=utf-8')}><Download size={15}/>下载团队摘要</button>
 </details>;
}
