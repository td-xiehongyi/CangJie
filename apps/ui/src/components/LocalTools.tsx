import {useLayoutEffect,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Database,Monitor,SlidersHorizontal} from 'lucide-react';
import {api} from '../api/client';

type Runtime={
  engine:'typescript'|'cangjie'|'unknown'; engineBuilt:boolean; node:string;
  directory:string; edge:boolean; k6:boolean;
};
const preference='jianshi.display.density';
function preferred(){
  try{return localStorage.getItem(preference)==='compact'?'compact':'normal';}
  catch{return 'normal';}
}

export default function LocalTools({active}:{active:boolean}){
  const [density,setDensity]=useState(preferred);
  const [notice,setNotice]=useState('');
  const tools=useQuery<Runtime>({queryKey:['local-tools'],enabled:active,staleTime:0,
    queryFn:({signal})=>api('/tools',undefined,'GET',signal)});
  useLayoutEffect(()=>{document.documentElement.dataset.density=density;},[density]);
  function change(value:string){
    setDensity(value);
    try{localStorage.setItem(preference,value);setNotice('间距已保存至此浏览器。');}
    catch{setNotice('无法保存浏览器偏好，本次打开期间仍生效。');}
  }
  const runtime=tools.data;
  return <aside className="stack" aria-label="本机工具与偏好">
    <section className="card">
      <h2><Monitor size={19} aria-hidden/> 本机工具</h2>
      {tools.isError?<p role="alert">暂时无法读取本机环境。</p>:runtime?<dl>
        <div><dt>验证核心</dt><dd>{{typescript:'TypeScript',cangjie:'仓颉对照模式',unknown:'配置无效'}[runtime.engine]} · {runtime.engineBuilt?'已构建':'未找到构建文件'}</dd></div>
        <div><dt>Node.js</dt><dd>{runtime.node}</dd></div>
        <div><dt>页面检查</dt><dd>Edge · {runtime.edge?'已发现':'未在常见位置发现'}</dd></div>
        <div><dt>目标负载</dt><dd>k6 · {runtime.k6?'已发现':'尚未准备'}</dd></div>
      </dl>:<p role="status">正在读取工具状态…</p>}
      <p className="fine">只核对本机文件，不会启动工具或访问模型服务。</p>
      <button className="text-button" disabled={tools.isFetching} onClick={()=>void tools.refetch()}>重新核对</button>
    </section>
    <section className="card">
      <h2><Database size={19} aria-hidden/> 本机存储</h2>
      <p>业务草稿和搜索索引保存在 SQLite。运行证据、报告和截图单独保留在本机。</p>
      {runtime&&<details><summary>查看数据目录</summary><code>{runtime.directory}</code>
        <p className="fine">备份前请停止宿主。目录可能含测试数据，请勿直接分享。</p>
      </details>}
    </section>
    <section className="card">
      <h2><SlidersHorizontal size={19} aria-hidden/> 显示偏好</h2>
      <label className="field">页面间距
        <select value={density} onChange={e=>change(e.target.value)}>
          <option value="normal">标准</option><option value="compact">紧凑</option>
        </select>
      </label>
      <p className="fine" role="status">{notice||'仅影响此浏览器中的工作台。'}</p>
    </section>
  </aside>;
}
