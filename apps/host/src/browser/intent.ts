import {
  browserLimits,intentLimit,planExpectations,positiveAmount,validBrowserTarget,
  type BrowserIntent,type BrowserPlan,type BrowserProposal,type BrowserTarget,type IntentAction,type IntentCheck,type IntentSubject
} from '@website-verification/contracts/browser';
import {containsSecret} from '../discovery/index.js';

// v1 is a closed grammar. Reparse it when loading a linked plan for execution.
// Never infer the expected value from a page, or ignore an unsupported clause.
const word=/^[\p{L}\p{N}_ -]{1,80}$/u;
// Only classify grammar outside quoted names and values. A bare target must
// not absorb a constraint just because the following operator is supported.
const duration=/(?:[0-9零〇一二两三四五六七八九十百千万半几多数]|每)个?(?:毫秒|秒钟?|分钟?|小时|天|工作日|自然日|日|周|月|ms|secs?|s|min|h)(?![a-z])/i;
const timing=/时限|限时|超时|立刻|立即|马上|瞬间|即时|尽快|持续|延迟|全程|始终|一直|永远|总是|每隔|最迟|立马|之内|以内|(?:工作日|自然日|本周|本月|当天|当日|本日|期限)内|在.{1,20}内$/;
const quantity=/至少|至多|最多|最少|大于|小于|高于|低于|超过|多于|少于|上限|下限|限量|仅限|^\d+个|[0-9零一二两三四五六七八九十百千万多几半数](?:次|遍|下|回)|重复|连续|双击|恰好|恰为|刚好|正好|各自|分别|一共|总共|大约|大致|大概|近似|将近|(?:数|量|额|存|价|费|值|计|积分)约/;
const negative=/不|没|禁止|无须|无需|勿|严禁|避免|拒绝|未曾|未能|未允许|无权|别再|并非|未(?:显示|包含|增加|减少)/;
const conditional=/如果|若|假如|^如(?!何)|^当(?!前)|(?:已|未)登录(?:的)?(?:用户|账号|账户|会员)|除非|否则|(?:情况|情形|前提|条件)下|(?<!计|临)时(?!间|区|段|钟|长)|才能|方可|方能|一旦|只要|一律|直到|无论/;
function constraintIssue(raw:string){
  // Normalize only for detection. Names and values retain their original text.
  const s=raw.normalize('NFKC').replace(/\s+/gu,'');
  if(duration.test(s)||timing.test(s))return '当前无法验证时限或持续时间。操作后的稳定观察不能证明按时完成，请单独核对时间要求。';
  if(quantity.test(s))return '暂不支持数量范围、约数、重复次数或分配要求。请逐步描述操作，并明确要核对的数量。';
  if(conditional.test(s))return '暂不支持条件分支。请先确认起始条件，再分别描述各分支的操作和预期。';
  if(negative.test(s))return '暂不支持这项否定要求。请单独核对，避免把否定转换为肯定。';
  if(/.(?:和|与|及|同时)./.test(s))return '多个目标请分别写出各自的条件。';
  if(/否|仅|只|可能|可以|最好|建议|或|并|且|每|自动|同时|任意|全部|所有|[应需须](?!用|求|答|付|收)/.test(s))
    return '请分开描述各项条件。若限定词属于页面名称，请用成对引号标明名称。';
}
const nonPage=/数据库|后台|后端|接口|权限|持久化|服务器|刷新|重新加载|重新登录/;
const sequence=/点击|输入|填写|回车|[后才则都]|(?:操作|点击|选择|提交|付款|执行|登录|成功|失败|完成|保存)[前时]|[从为比将未无可]$/;
const qualified=(s:string)=>nonPage.test(s)||sequence.test(s)||!!constraintIssue(s);
const simpleState=/^(?:[已待未][\p{Script=Han}]{1,5}|成功|失败|完成|正常|异常|处理中|草稿)$/u;
const checkCount=/^[1-9]\d{0,3}$/;
const checkbox:Record<string,string>={'勾选':'true','已勾选':'true','未勾选':'false','不勾选':'false','取消勾选':'false'};
const token=/^\uE000(\d+)\uE001$/;
const tokens=/\uE000(\d+)\uE001/g;

export function validateIntentText(value:unknown):asserts value is string{
  if(typeof value!=='string'||!value.trim()||value.length>intentLimit||
    /[\x00-\x09\x0B\x0C\x0E-\x1F\x7F-\x9F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uE000\uE001]|\r(?!\n)/.test(value))
    throw new Error('INVALID_BROWSER_INTENT');
  if(containsSecret(value))throw new Error('SENSITIVE_FILE');
}

function amount(value:string){
  const m=/^(\d+(?:\.\d+)?|[一二两三四五六七八九十])\s*(?:件商品|件|个|条|次|元)?$/.exec(value);
  if(!m)return;
  const n=m[1]!,digit='零一二三四五六七八九十'.indexOf(n);
  return n==='两'?'2':digit>0?String(digit):n;
}

export function proposeIntent(intent:BrowserIntent):BrowserProposal{
  validateIntentText(intent.text);
  const output:BrowserProposal={intent,actions:[],checks:[],issues:[]};
  const {actions,checks,issues}=output;
  const literals:string[]=[];
  // Protect punctuation inside paired quotes before splitting clauses.
  const masked=intent.text.replace(/“([^“”\r\n]*)”|"([^"\r\n]*)"|‘([^‘’\r\n]*)’|「([^「」\r\n]*)」/g,(_,a,b,c,d)=>
    '\uE000'+(literals.push(a??b??c??d)-1)+'\uE001');
  const original=(s:string)=>s.replace(tokens,(_,i)=>'“'+literals[Number(i)]+'”');
  const quoted=(s:string)=>{
    const m=token.exec(s),v=m&&literals[Number(m[1])];
    return v&&v.trim()&&v.length<=500?v:undefined;
  };
  const literal=(s:string)=>quoted(s)??(/^-?\d{1,30}(?:\.\d{1,12})?$/.test(s)||
    simpleState.test(s)&&!qualified(s)?s:undefined);
  function subject(raw:string):IntentSubject|undefined{
    const s=raw.trim();
    const direct=/^(?:第 ?([1-9]\d{0,2}) ?[个项] ?)?(#|测试 ?ID|元素 ?ID|类名|标签名) ?(.+)$/i.exec(s);
    if(direct){
      const prefix=direct[2]!,name=quoted(direct[3]!)??direct[3]!;
      const by=prefix.startsWith('测试')?'testId':prefix==='类名'?'class':prefix==='标签名'?'tag':'id';
      const position=Number(direct[1]??0);
      if(position&&(position>100||by!=='class'&&by!=='tag'))return;
      const fixed:BrowserTarget={by,name,...(position?{position}:{})};
      if(validBrowserTarget(fixed))return {subject:name,fixed};
      return;
    }
    const name=quoted(s);
    if(name)return name.length<=160&&name===name.trim()?{subject:name}:undefined;
    // A complex phrase is not a target. Quotes disambiguate literal UI names.
    if(!word.test(s)||qualified(s)||/^第 ?[0-9一二两三四五六七八九十]/.test(s))return;
    return {subject:s};
  }
  function action(part:string):IntentAction|undefined{
    const click=/^(?:用户|我)?(?:点击|单击|点按|点一次) ?(.+)$/.exec(part);
    if(click){
      const label=click[1]!.replace(/^一次 ?/,'').replace(/(\uE001) ?一次$/,'$1')
        .replace(/^按钮 ?(?=\uE000)/,'').replace(/(\uE001) ?按钮$/,'$1');
      const item=subject(label);
      if(item)return {...item,type:'click'};
      return;
    }
    const enter=/^(?:在\s*)?(.*?)\s*按(?:下)?回车(?:键)?$/.exec(part);
    if(enter){
      const last=actions.at(-1);
      const item=enter[1]?subject(enter[1]):last?.type==='fill'?{subject:last.subject,...(last.fixed?{fixed:last.fixed}:{})}:undefined;
      if(item)return {...item,type:'enter',...(!enter[1]?{afterFill:true}:{})};
      return;
    }
    const fill=/^(?:在|向|将)? ?(.+?)(?:中|内)? ?(?:填写|输入|填入)(?:为)? ?(.+)$/.exec(part)??
      /^(?:填写|输入|填入) ?(.+?) ?(?:为|等于) ?(.+)$/.exec(part);
    if(fill){
      const [target,data]=[fill[1]!,fill[2]!];
      const item=subject(target),value=quoted(data)??(/^-?\d{1,30}(?:\.\d{1,12})?$/.test(data)?data:undefined);
      if(item&&value)return {...item,type:'fill',value};
    }
  }
  function check(part:string):IntentCheck|undefined{
    const m=/^(.+?)(?: ?的? ?(可见数量|输入值|勾选状态|文字|文本))? ?(?:应该|应当|应|须|必须|需要|需)? ?(保持不变|不变|(?:[比较](?:操作前|之前|原来|原先) ?)?(?:增加|减少)|从|由|包含|显示为|显示|等于|为|未勾选|已勾选|取消勾选|勾选)(.*)$/.exec(part);
    if(!m)return;
    const [,target,field,op,tail]=m;
    const item=subject(target!);
    if(!item)return;
    const type=field==='输入值'?'value':field==='可见数量'?'count':field==='勾选状态'?'checked':'text';
    if(type==='count'&&item.fixed?.position)return;
    const value=tail!.trim();
    if(op!.endsWith('增加')||op!.endsWith('减少')){
      if(type==='checked')return;
      const n=amount(value);
      if(n&&positiveAmount(n)&&(type!=='count'||checkCount.test(n)))
        return {...item,type,relation:op!.endsWith('增加')?'increase':'decrease',expected:n};
    }else if(op==='不变'||op==='保持不变'){
      if(!value)return {...item,type,relation:'unchanged'};
    }else if(op==='从'||op==='由'){
      const change=/^(.+?)(?:变为|变成|变更为|切换为|变到)(.+)$/.exec(value);
      if(!change)return;
      const a=change[1]!.trim(),b=change[2]!.trim();
      if((!field||type==='checked')&&Object.hasOwn(checkbox,a)&&Object.hasOwn(checkbox,b)){
        if(checkbox[a]!==checkbox[b])return {...item,type:'checked',relation:'transition',from:checkbox[a],expected:checkbox[b]};
        return;
      }
      if(type==='checked')return;
      const from=literal(a),expected=literal(b);
      if(from&&expected&&from!==expected&&(type!=='count'||checkCount.test(from)&&checkCount.test(expected)))
        return {...item,type,relation:'transition',from,expected};
    }else if(op==='包含'){
      const expected=quoted(value);
      if(type==='text'&&expected)return {...item,type:'includes',expected};
    }else if(Object.hasOwn(checkbox,op!)){
      if((!field||type==='checked')&&!value)return {...item,type:'checked',expected:checkbox[op!]};
    }else{
      if(type==='checked'||!field&&op==='为'&&Object.hasOwn(checkbox,value)){
        if(Object.hasOwn(checkbox,value))return {...item,type:'checked',expected:checkbox[value]};
        return;
      }
      const expected=literal(value);
      if(expected&&(type!=='count'||checkCount.test(expected)))return {...item,type,expected};
    }
  }
  if(/[“”"‘’「」]/.test(masked)||literals.some(s=>!s.trim()||s.length>500)){
    issues.push({part:intent.text,reason:'请使用成对引号，名称和数据不能为空，单个值不超过 500 字。'});
    return output;
  }
  const parts=masked.split(/[,，；;。\n]+|并且(?= ?[^,，；;。\s])|[并后](?= ?按(?:下)?回车)/).map(p=>p.trim().replace(/\s+/g,' ')).filter(Boolean);
  if(parts.length>browserLimits.actions+browserLimits.assertions){
    issues.push({part:'整段预期',reason:'一轮最多 12 步操作和 8 项条件，请拆分业务流程。'});
    return output;
  }
  for(const raw of parts){
    const part=raw.replace(/^(?:然后|接着|且|再(?=点击|按|填写|在)) ?/,'');
    const after=/^(.+?)(?:之后|以后|后)(.*)$/.exec(part);
    const step=action(after?after[1]!.trim():part);
    if(step){
      if(checks.length)issues.push({part:original(raw),reason:'页面条件统一在全部操作后核对。请将分阶段的要求拆为不同方案。'});
      actions.push(step);
      if(!after?.[2])continue;
    }
    const clause=step?after![2]!.trim():part;
    const condition=check(clause);
    if(condition)checks.push(condition);
    else {
      const reason=nonPage.test(clause)?'页面检查不能验证服务端或跨会话效果，请单独核对。':
        constraintIssue(clause)??(clause.includes('可见数量')?'请指定整组目标，不带序号，可见数量或变化量应为 1 到 9999 的整数。':
        /增加|减少/.test(clause)?'请明确一个页面目标和正数变化量，例如“库存”增加 1。':
        '无法完整转换。请用引号标明页面名称和文字，将每个动作或条件分句。');
      issues.push({part:original(clause),reason});
    }
  }
  if(!checks.length&&!issues.length)issues.push({part:'整段预期',reason:'请至少写一项可观察的页面结果。'});
  if(actions.length>browserLimits.actions||checks.length>browserLimits.assertions)
    issues.push({part:'整段预期',reason:'一轮最多 12 步操作和 8 项条件，请拆分业务流程。'});
  return output;
}

export function assertIntentPlan(plan:BrowserPlan){
  if(!plan.intent)return;
  const {actions,checks,issues}=proposeIntent(plan.intent);
  const actual=planExpectations(plan);
  const matches=(item:IntentSubject,t:BrowserPlan['assertion']|BrowserPlan['actions'][number])=>
    !item.fixed||item.fixed.by===t.by&&item.fixed.name===t.name&&t.position===item.fixed.position;
  // If the user specified outcomes only, existing recorded actions are retained.
  if(issues.length||actions.length&&actions.length!==plan.actions.length||checks.length!==actual.length||
    actions.some((a,i)=>{
      const b=plan.actions[i]!;
      if(a.type==='enter'&&a.afterFill){
        const last=plan.actions[i-1];
        if(!last||b.by!==last.by||b.name!==last.name||b.position!==last.position)return true;
      }
      return a.type!==b.type||!matches(a,b)||a.type==='fill'&&(b.type!=='fill'||a.value!==b.value);
    })||checks.some((a,i)=>{
      const b=actual[i]!;
      return !matches(a,b)||a.type!==b.type||a.from!==b.from||a.relation!==b.relation||a.expected!==b.expected;
    }))throw new Error('INVALID_BROWSER_INTENT');
}
