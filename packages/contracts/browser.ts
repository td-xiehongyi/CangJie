import type {ProjectRuleRef} from './discovery.js';

/** A local page check never grants eligibility to a server-side test or a load run. */
export type LocatorKind='id'|'testId'|'class'|'button'|'label'|'text'|'tag';
export type BrowserTarget={by:LocatorKind;name:string;position?:number};
export type BrowserAction=BrowserTarget&({type:'click'|'enter'}|{type:'fill';value:string});
// No relation means a final-value assertion, including all previously saved v1 plans.
export type BrowserExpectation=BrowserTarget&{
  type:keyof typeof browserExpectations;
  relation?:keyof typeof browserRelations;
  from?:string;
  expected?:string;
};
export type BrowserIntentInput={kind:'manual';text:string}|{kind:'notes'}|{kind:'rule';ruleRef:ProjectRuleRef};
export type BrowserIntent=BrowserIntentInput&{version:1;text:string};
export type IntentSubject={subject:string;fixed?:BrowserTarget};
export type IntentAction=IntentSubject&({type:'click'}|{type:'enter';afterFill?:true}|{type:'fill';value:string});
export type IntentCheck=IntentSubject&Omit<BrowserExpectation,keyof BrowserTarget>;
export type BrowserProposal={
  intent:BrowserIntent;actions:IntentAction[];checks:IntentCheck[];issues:{part:string;reason:string}[];
};
export const intentLimit=8000;
export function describeIntent(intent:BrowserIntent){
  if(intent.kind==='rule')return '已确认项目规则 · v'+intent.ruleRef.version+' · '+intent.ruleRef.id+' · SHA-256 '+intent.ruleRef.contentHash;
  return intent.kind==='notes'?'已保存的业务说明':'手动输入';
}
export interface BrowserPlan {
  intent?:BrowserIntent&{reviewed:true};
  title:string;
  // Omitted for v1 source plans. Local entries are an explicitly authorized URL.
  mode?:'build'|'local';
  buildDirectory?:string;
  entry:string;
  assets:string[];
  actions:BrowserAction[];
  assertion:BrowserExpectation;
  additionalAssertions?:BrowserExpectation[];
}
export type BrowserSteps=Pick<BrowserPlan,'entry'|'assets'|'mode'|'buildDirectory'|'actions'>;
export type BrowserPick={
  hints?:string[];role?:'button'|'field'|'output'|'toggle'|'text';
  target:BrowserTarget;type:'text'|'value'|'checked';x:number;y:number;width:number;height:number;
};
export type BrowserPreview={image:string;width:number;height:number;targets:BrowserPick[];applied:number};
export type SavedBrowserPlan={version:1;projectId:string;plan:BrowserPlan;planHash:string;savedAt:string};
export type BrowserStatus='pass'|'fail'|'unknown';
export type BrowserCheck={
  before?:string; expected?:string; observed?:string;
  status:BrowserStatus; reason:string;
};
export type BrowserAttempt={
  version:1; id:string; projectId:string; parentRunId?:string; startedAt:string;
  plan:BrowserPlan; planHash:string; snapshotId:string; sourceHash:string;
  manifest:{path:string;hash:string;bytes:number}[];
  status:BrowserStatus; reason:string; observed?:string; before?:string;
  checks?:BrowserCheck[];
  evidence:{step:number;description:string;outcome:'completed'|'unavailable'}[];
  browserVersion?:string; screenshotHash?:string; blocked:number; elapsedMs:number;
};
export type PageIssue={kind:'compile'|'missing'|'external'|'limit'|'base';path?:string};
export type PageEntryInfo={entry:string;dependencies:string[];issues:PageIssue[]};
export type BrowserBuild={directory:string;hash:string;entries:string[];manifest:BrowserAttempt['manifest']};
export type BrowserAuthorization={buildHash?:string;localConsent?:string};
export function browserMode(plan:BrowserPlan){
  return plan.mode==='local'?'本机网站':plan.mode==='build'?'静态构建产物':'离线源码';
}

// No credentials, implicit ports, query parameters or URL parser aliases.
export function localEntry(value:string){
  const match=/^http:\/\/(127\.0\.0\.1|localhost):([1-9]\d{3,4})(\/[a-zA-Z0-9_.~/-]*)?$/.exec(value);
  if(!match||Number(match[2])<1024||Number(match[2])>65535||value.trim()!==value)return;
  const path=match[3]??'/';
  if(path.includes('//')||path.split('/').some(p=>p==='.'||p==='..'))return;
  return new URL(value);
}
export function validBuildDirectory(value:string){
  return value.length<=240&&/^(?:[\p{L}\p{N}_-][\p{L}\p{N}_. -]*\/)*(dist|build|out)$/iu.test(value);
}
export const browserLimits={files:32,bytes:4*1024*1024,actions:12,assertions:8,observation:2000} as const;
export const browserAssets=/\.(html|css|js|mjs)$/i;
export const browserLocate:Record<LocatorKind,string>={button:'按钮名称',label:'表单标签',text:'可见文字',id:'元素 ID',testId:'测试 ID',class:'类名',tag:'标签名'};
export function validBrowserTarget(t:BrowserTarget) {
  if(!Object.hasOwn(browserLocate,t.by)||typeof t.name!=='string'||t.name.length>160||/[\x00-\x1F\x7F]/.test(t.name))return false;
  if (t.name!==t.name.trim()) return false;
  if (['id','testId','class'].includes(t.by))return /^[a-zA-Z_][\w-]*$/.test(t.name);
  if (t.by==='tag')return /^(?:h[1-6]|span|div|p|ul|ol|li|label|option|button|input|output|strong|small|mark|td|tr|a)$/.test(t.name);
  return !!t.name;
}

export const browserActions={click:'点击',fill:'填写',enter:'按回车'} as const;
export const browserExpectations={text:'文字等于',includes:'文字包含',value:'输入值等于',checked:'勾选状态',count:'可见数量'} as const;
export const browserRelations={increase:'增加',decrease:'减少',transition:'从指定状态变为',unchanged:'保持不变'} as const;
export const browserFields={text:'文字',includes:'文字包含',value:'输入值',checked:'勾选状态',count:'可见数量'} as const;
export const browserVerdicts={pass:'通过',fail:'发现差异',unknown:'证据不足'} as const;
export const browserReasons:Record<string,string>={
  MATCH:'实际观察符合本轮页面预期。',MISMATCH:'页面观察与预期不一致。',
  BASELINE_UNAVAILABLE:'未取得稳定且唯一的操作前值，已停止执行。请核对初始页面和定位方式。',
  PRECONDITION_MISMATCH:'操作前状态与指定起点不符，未执行操作。请先恢复初始状态。',
  INVALID_NUMBER:'增减核对需要纯数字，最多 30 位整数和 12 位小数。请排除单位和其他文字。',
  UNOBSERVABLE_COUNT:'预期数量小于 1，无法区分目标消失和定位失效。请改用页面显示的数字。',
  PREVIEW_UNAVAILABLE:'无法取得稳定的页面预览，请检查所选资源或手动填写目标。',
  NOT_EVALUATED:'本轮未完成此项核对。',
  TARGET_UNAVAILABLE:'没有找到唯一、可见的目标。请核对定位方式和序号。',
  INPUT_UNAVAILABLE:'目标无法进行这项操作，或不是允许的普通输入框。',
  INCOMPLETE_PAGE:'页面脚本异常，或缺少脚本、本地样式、文档或网络数据。请检查所选文件。',
  SCREENSHOT_MISSING:'未取得有效截图，无法完成本次判定。',
  SENSITIVE_OBSERVATION:'观察内容可能包含敏感数据，已中止并省略截图。',
  INVALID_OBSERVATION:'观察值为空、过长或不稳定。请缩小定位范围。',
  LOCAL_SITE_UNAVAILABLE:'无法完整读取本机网站。请核对地址、服务是否已启动及返回资源类型。',
  LOCAL_RESOURCE_BLOCKED:'本机网站请求超出允许范围。只支持同源 HTTP GET，不跟随跳转，不使用账号或写入接口。',
  PAGE_UNAVAILABLE:'页面未能正常启动。请检查本机 Edge 和已授权的页面文件。',
  TIMEOUT:'本次页面检查超时，未取得完整证据。',
  BROWSER_INTENT_CHANGED:'关联的业务说明或规则已变化，或当前无法核验。请刷新后重新生成并核对。',
  SOURCE_CHANGED:'保存证据前文件已变化，请重新导入后复测。',
  CANCELLED:'本次操作已取消。'
};
export function describeTarget(target:BrowserTarget) {
  return browserLocate[target.by]+' “'+target.name+'”'+(target.position?' · 第 '+target.position+' 项':'');
}
export function planExpectations(plan:BrowserPlan):BrowserExpectation[] {
  return [plan.assertion,...(plan.additionalAssertions??[])];
}
export function allowedRelation(type:BrowserExpectation['type'],relation:NonNullable<BrowserExpectation['relation']>){
  if(type==='includes')return false;
  return type!=='checked'||relation==='transition'||relation==='unchanged';
}
export const decimalPattern=/^-?\d{1,30}(?:\.\d{1,12})?$/;
export function positiveAmount(value:string){
  return decimalPattern.test(value)&&!value.startsWith('-')&&/[1-9]/.test(value);
}
export function describeExpectation(check:BrowserExpectation){
  const {type,relation,from,expected}=check;
  const value=(s?:string)=>s===undefined?'待填写':type==='checked'?(s==='true'?'已勾选':'未勾选'):JSON.stringify(s);
  if(!relation)return browserExpectations[type]+' '+value(expected)+'（仅核对最终值）';
  const field=browserFields[type];
  if(relation==='transition')return field+'从 '+value(from)+' 变为 '+value(expected);
  if(relation==='unchanged')return field+'保持不变';
  return field+browserRelations[relation]+' '+value(expected);
}
// Old records stored just one observation. Interpret it with the original final-value rule.
export function browserResults(run:BrowserAttempt){
  return planExpectations(run.plan).map((check,i)=>{
    const result:BrowserCheck=run.checks?.[i]??{
      before:i===0?run.before:undefined,observed:i===0?run.observed:undefined,
      expected:check.relation?undefined:check.expected,status:run.status,reason:run.reason
    };
    return {check,result};
  });
}
export function browserReport(run:BrowserAttempt){
  return [
    '# '+run.plan.title,'','本地浏览器业务检查 · '+browserVerdicts[run.status],browserReasons[run.reason]??run.reason,
    '','接入方式 · '+browserMode(run.plan),
    ...(run.plan.mode==='build'?['项目内构建目录 '+run.plan.buildDirectory]:[]),
    run.plan.mode==='local'?'仅核对本次授权地址的页面行为。资源摘要来自实际读取的响应，未核对服务器源码、持久化或生产容量。':
      '仅验证选定的本地静态页面与可见行为，未验证服务端、持久化或生产容量。',
    ...(run.plan.intent?['','## 原始业务预期',describeIntent(run.plan.intent),'',
      ...run.plan.intent.text.split(/\r?\n/).map(line=>'    '+line),
      '','仅核对人工确认映射的页面条件，不代表整条业务规则或接口已经验证。']:[]),
    '','## 操作与观察',(run.plan.mode==='local'?'本机地址 ':'入口文件 ')+run.plan.entry,
    ...run.plan.actions.map((a,i)=>(i+1)+'. '+browserActions[a.type]+' '+describeTarget(a)+(a.type==='fill'?' · '+JSON.stringify(a.value):'')),
    ...browserResults(run).flatMap(({check,result},i)=>[
      '', '检查对象 '+(i+1)+' · '+describeTarget(check),
      '预期 '+describeExpectation(check),
      '操作前 '+JSON.stringify(result.before??'未取得'),
      ...(check.relation?['预期结果 '+JSON.stringify(result.expected??'无法确定')]:[]),
      '实际 '+JSON.stringify(result.observed??'未取得'),
      '判定 '+browserVerdicts[result.status]+' · '+(browserReasons[result.reason]??result.reason)
    ]),
    '','## 证据与复测',...run.evidence.map(e=>'- '+e.description+' · '+(e.outcome==='completed'?'已执行':'未完成')),
    '本次运行 '+run.id,...(run.parentRunId?['原运行 '+run.parentRunId]:[]),
    '运行时间 '+run.startedAt,'检查方案 SHA-256 '+run.planHash,(run.plan.mode==='local'?'响应清单 SHA-256 ':'页面文件 SHA-256 ')+run.sourceHash,
    '浏览器 '+(run.browserVersion??'未启动')+' · 受限资源 '+run.blocked+' 项',
    ...(run.screenshotHash?['截图 SHA-256 '+run.screenshotHash]:[]),
    ...run.manifest.map(f=>'- '+f.path+' · '+f.hash),
    '','交给编程助手时，请先核对以上观察与预期，定位相关源码，保持原检查标准，修改后按原方案复测。'
  ].join('\n');
}
