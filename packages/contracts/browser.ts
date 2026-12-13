/** A local page check never grants eligibility to a server-side test or a load run. */
export type LocatorKind='id'|'testId'|'class'|'button'|'label'|'text'|'tag';
export type BrowserTarget={by:LocatorKind;name:string;position?:number};
export type BrowserAction=BrowserTarget&({type:'click'|'enter'}|{type:'fill';value:string});
export type BrowserExpectation=BrowserTarget&{type:'text'|'includes'|'value'|'checked'|'count';expected:string};
export interface BrowserPlan {
  title:string;
  entry:string;
  assets:string[];
  actions:BrowserAction[];
  assertion:BrowserExpectation;
}
export type BrowserStatus='pass'|'fail'|'unknown';
export type BrowserAttempt={
  version:1; id:string; projectId:string; parentRunId?:string; startedAt:string;
  plan:BrowserPlan; planHash:string; snapshotId:string; sourceHash:string;
  manifest:{path:string;hash:string;bytes:number}[];
  status:BrowserStatus; reason:string; observed?:string; before?:string;
  evidence:{step:number;description:string;outcome:'completed'|'unavailable'}[];
  browserVersion?:string; screenshotHash?:string; blocked:number; elapsedMs:number;
};
export const browserLimits={files:32,bytes:4*1024*1024,actions:12,observation:2000} as const;
export const browserAssets=/\.(html|css|js|mjs)$/i;
export const browserLocate:Record<LocatorKind,string>={button:'按钮名称',label:'表单标签',text:'可见文字',id:'元素 ID',testId:'测试 ID',class:'类名',tag:'标签名'};
export const browserActions={click:'点击',fill:'填写',enter:'按回车'} as const;
export const browserExpectations={text:'文字等于',includes:'文字包含',value:'输入值等于',checked:'勾选状态',count:'可见数量'} as const;
export const browserVerdicts={pass:'通过',fail:'发现差异',unknown:'证据不足'} as const;
export const browserReasons:Record<string,string>={
  MATCH:'实际观察符合本轮页面预期。',MISMATCH:'页面观察与预期不一致。',
  TARGET_UNAVAILABLE:'没有找到唯一、可见的目标。请核对定位方式和序号。',
  INPUT_UNAVAILABLE:'目标无法进行这项操作，或不是允许的普通输入框。',
  INCOMPLETE_PAGE:'页面出现脚本错误，或依赖了未授权的脚本、文档和网络数据。',
  SCREENSHOT_MISSING:'未取得有效截图，无法完成本次判定。',
  SENSITIVE_OBSERVATION:'观察内容可能包含敏感数据，已中止并省略截图。',
  INVALID_OBSERVATION:'观察值为空、过长或不稳定。请缩小定位范围。',
  PAGE_UNAVAILABLE:'页面未能正常启动。请检查本机 Edge 和已授权的页面文件。',
  TIMEOUT:'本次页面检查超时，未取得完整证据。',
  SOURCE_CHANGED:'保存证据前文件已变化，请重新导入后复测。',
  CANCELLED:'本次操作已取消。'
};
export function describeTarget(target:BrowserTarget) {
  return browserLocate[target.by]+' “'+target.name+'”'+(target.position?' · 第 '+target.position+' 项':'');
}
export function browserReport(run:BrowserAttempt){
  return [
    '# '+run.plan.title,'','本地浏览器业务检查 · '+browserVerdicts[run.status],browserReasons[run.reason]??run.reason,
    '','仅验证勾选的本地静态页面与可见行为，未验证服务端、持久化或生产容量。',
    '','## 操作与观察','入口文件 '+run.plan.entry,
    ...run.plan.actions.map((a,i)=>(i+1)+'. '+browserActions[a.type]+' '+describeTarget(a)+(a.type==='fill'?' · '+JSON.stringify(a.value):'')),
    '检查对象 '+describeTarget(run.plan.assertion),
    '预期 '+browserExpectations[run.plan.assertion.type]+' '+JSON.stringify(run.plan.assertion.expected),
    '操作前 '+JSON.stringify(run.before??'未取得'),'实际 '+JSON.stringify(run.observed??'未取得'),
    '','## 证据与复测',...run.evidence.map(e=>'- '+e.description+' · '+(e.outcome==='completed'?'已执行':'未完成')),
    '本次运行 '+run.id,...(run.parentRunId?['原运行 '+run.parentRunId]:[]),
    '运行时间 '+run.startedAt,'检查方案 SHA-256 '+run.planHash,'页面文件 SHA-256 '+run.sourceHash,
    '浏览器 '+(run.browserVersion??'未启动')+' · 受限资源 '+run.blocked+' 项',
    ...(run.screenshotHash?['截图 SHA-256 '+run.screenshotHash]:[]),
    ...run.manifest.map(f=>'- '+f.path+' · '+f.hash),
    '','交给编程助手时，请先核对以上观察与预期，定位相关源码，保持原检查标准，修改后按原方案复测。'
  ].join('\n');
}
