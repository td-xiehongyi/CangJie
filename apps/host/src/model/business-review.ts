import type {TemplateSpec} from '@website-verification/contracts';
import type {CandidateReference,Proposal} from './proposal.js';

// These are reading aids, not evidence of a business fact. Keep the original
// model response intact. No finding is a substitute for an execution gate.
type RuleField='preconditions'|'expectedChanges'|'invariants';
type RuleIssue={ruleIndex:number;field:RuleField;index:number;code:'PAGE_COMPLETENESS_UNPROVEN'|'ACCOUNT_VIEW_CONFLATED'|'STRING_BOUNDARY_UNCLEAR'};
type ReferenceIssue={field:'applicable'|'excluded'|'instructions';index:number;code:'RECORD_CREATED_BY_PLAN'|'REQUIRED_WRITE_EXCLUDED'};

function normalized(value:string){
  return value.normalize('NFKC').toLowerCase().replace(/[\s“”‘’\u0060]/gu,'');
}

// Flag affirmative claims, not a question, an identified uncertainty, or
// a warning *against* drawing that inference. Keep sentence boundaries.
function isAssertion(text:string){
  const uncertain=/(?:吗|么|\?)$|待(?:确认|核实)|仍需核对|是否(?:说明|代表|意味着)|没有证据|未必/;
  const denied=/不(?:代表|表示|说明|等于|一定|保证|要求)|并非|不足以|不可假定|doesnot|insufficient/;
  // Qualifiers can intervene between a negation and its conclusion, e.g.
  // “不能单独证明” and “不能只看这个标记就认为”. Limit scope to one clause.
  const invalidInference=/(?:不能|不可|无法)[^,。;!?]{0,12}(?:说明|认为|证明|保证|据此|假定|推断|推出|确认|断定|认定|判定|得出)/;
  return !uncertain.test(text)&&!denied.test(text)&&!invalidInference.test(text);
}

function flagOnly(text:string){
  const trueFlag=/(?<![a-z0-9_])complete(?:字段|标记)?(?:的?值)?(?:置为|为|是|:|={1,3}|is)?(?:true|真)/;
  if(!trueFlag.test(text))return false;
  if(/(?:本页|当前页|单页)(?:数据|内容|结果)?完整|maybetruncated/.test(text))return false;
  if(!/读全|完整(?:的)?(?:列表|数据|结果|集合)|(?:列表|数据|结果|集合)完整|全量|(?:全部|所有).{0,10}(?:记录|数据|返回)|(?:没有|无)下一页|(?:没有|未有|无)(?:任何)?遗漏|(?:一条|一个)(?:也|都)没漏|(?:数据|工单|记录)(?:也|都|已经|已)*全部(?:拿到|取到|读到|返回)|fulllist|allresults/.test(text))return false;

  // A list of field names alone establishes neither of these conditions.
  const exhausted=/hasmore(?:为|是|:|={1,3}|is)?(?:false|假)|没有下一页|无下一页/.test(text);
  const count=/(?:items\.length|(?:返回|实际|列表|结果|记录|items)(?:条数|数量|长度))/.test(text)&&
    /total|总数|总条数/.test(text)&&/(?:等于|一致|相符|相等|匹配|={1,3}total|total={1,3}items\.length)/.test(text);
  return !exhausted||!count;
}

const view='(?:可见(?:记录|工单)?(?:列表|集合|范围|结果)|(?:归属|所有者|ownerid|查询结果|工单|记录)(?:集合|列表)|查询结果|结果集|返回列表|(?:看到|查到|获得)的(?:工单|记录|数据))';
const equalViews=new RegExp(view+'(?:应当|必须|始终|保持|应|仍然|仍|完全|应该|都|前后|需){0,3}(?:一致|相同|一样|不变|不应变化|不发生变化|不会改变)|(?:相同|一致)的?'+view);
function frozenView(text:string){
  if(!/(?:切换到?|更换|换用|不同)(?:登录)?(?:账号|帐号|账户|用户|身份)|(?:账号|帐号|用户|账户)切换|跨账号/.test(text))return false;
  // A shared/public view or two empty results can legitimately be equal.
  if(/公开|公共|共享|均为空|都为空|都没有数据|可能(?:相同|不同)|可以不同|无需|不(?:能|应|可)(?:看到|返回|出现)|不应相同/.test(text))return false;
  return equalViews.test(text);
}

function unclearString(text:string){
  if(!/title|标题|字符串/.test(text))return false;
  if(/非空字符串(?:以外|之外)的?(?:任意|所有|其他)?字符串/.test(text))return true;
  if(/trim|minlength|长度|业务(?:要求|期望|不允许)|规则要求|测试参数|测试数据|会漏检|应当核实/.test(text))return false;
  const typeOnly=/typeof\w+(?:\.\w+)*[!=]{2,3}["']?string|只(?:校验|检查|判断|验证|做).{0,12}(?:字符串|类型检查)|title(?:的?类型)?(?:为|是)string/.test(text);
  const rejectsEmpty=/不允许空(?:字符)?串|(?:一定|肯定|必然|保证)有内容|(?:必须|保证标题)非空|不能为空|拒绝空串|必须是非空字符串|空(?:字符串|串|标题)(?:会)?(?:被拒绝|不接受)/.test(text);
  return typeOnly&&rejectsEmpty;
}

export function reviewProposal(value:unknown):RuleIssue[]{
  const rules=(value as Partial<Proposal>|undefined)?.pendingRules;
  if(!Array.isArray(rules))return [];
  const issues:RuleIssue[]=[];
  rules.forEach((rule,ruleIndex)=>{
    for(const field of ['preconditions','expectedChanges','invariants'] as const){
      const lines=rule?.[field];
      if(!Array.isArray(lines))continue;
      lines.forEach((line,index)=>{
        if(typeof line!=='string')return;
        const claims=normalized(line).split(/(?:[。;]|(?<=\?))/u).filter(isAssertion);
        if(claims.some(flagOnly))issues.push({ruleIndex,field,index,code:'PAGE_COMPLETENESS_UNPROVEN'});
        if(claims.some(frozenView))issues.push({ruleIndex,field,index,code:'ACCOUNT_VIEW_CONFLATED'});
        if(claims.some(unclearString))issues.push({ruleIndex,field,index,code:'STRING_BOUNDARY_UNCLEAR'});
      });
    }
  });
  return issues;
}

function assumesExistingRecord(text:string){
  if(/无需|无须|不要求|不需要|不必|本次创建|刚创建|创建后|步骤中创建|(?:可以|能够|允许)查询/.test(text))return false;
  return /(?:预先|事先|提前)(?:已|必须|需要)?(?:有|存在|创建|建好).{0,8}(?:记录|工单)/.test(text)||
    /(?:账号|用户|账户|owner|必须|需要|须)已创建(?:并持有)?(?:目标|一条|一个|一张)?(?:工单|记录)/.test(text)||
    /(?:记录|工单)(?:必须|需要|应)?(?:已存在|预先存在|事先存在|提前创建)/.test(text)||
    /(?:系统中|要求|先有|需要|必须)(?:一条|一个|一张)?已(?:经)?存在.{0,10}(?:记录|工单)/.test(text);
}

function conflictsWithWrites(text:string,field:ReferenceIssue['field']){
  // Excluding a system *that forbids updates* is a legitimate restriction.
  if(field==='excluded'&&/(?:不能|无法|不允许|不支持|禁止).{0,22}的(?:项目|场景|系统|环境|接口|业务|服务)/.test(text))return false;
  if(/(?:创建|新增|新建)(?:记录|工单)?(?:以外|之外|外)的?(?:任何|全部|所有|一切|其他|任意)?写(?:入|操作)/.test(text))return true;
  if(/只允许创建(?:记录|工单)?(?:$|,|并|和)|^(?:禁止|不得|不允许)(?:修改|更新)标题$/.test(text))return true;
  return field==='excluded'&&(/^(?:需要|需|允许)?(?:修改|更新)(?:工单|记录)?标题(?:的场景|的业务|操作)?$/.test(text)||
    /^(?:所有|任何|全部)(?:更新|写入|修改)(?:操作)?$/.test(text));
}

/** Restrict prefill only where the actual title plan contains both writes.
 * Keep every original line accessible separately and never touch saved edits. */
export function reviewReference(value:unknown,reference?:CandidateReference){
  const spec=value as Partial<TemplateSpec>|undefined;
  if(spec?.ruleRef?.id!=='title-update-rule'||!reference||!Array.isArray(spec.steps)||
    spec.steps.length!==4||spec.steps.some((s,i)=>s?.operationId!==['create','query','update','query'][i]))return;
  const issues:ReferenceIssue[]=[];
  function keep(field:ReferenceIssue['field'],line:string,index:number){
    const text=normalized(line).replace(/[。;.!]+$/,'');
    if(!isAssertion(text))return true;
    const code=field==='applicable'&&assumesExistingRecord(text)?'RECORD_CREATED_BY_PLAN':
      conflictsWithWrites(text,field)?'REQUIRED_WRITE_EXCLUDED':undefined;
    if(!code)return true;
    issues.push({field,index,code});
    return false;
  }
  const prefill={
    applicable:reference.applicable.filter((line,i)=>keep('applicable',line,i)),
    excluded:reference.excluded.filter((line,i)=>keep('excluded',line,i)),
    instructions:keep('instructions',reference.instructions,0)?reference.instructions:''
  };
  return issues.length?{issues,prefill}:undefined;
}
