/** Versioned business intent. Symbols are scoped to one scenario, never runtime
 * identities, selectors, request paths, table names, scripts or verdicts.
 * A line refers to the numbered requirement in the separately retained source. */
export type BusinessTiming={mode:'immediate'}|{mode:'refresh'}|{mode:'within';ms:number};
export type BusinessValue=string|boolean;
export type BusinessField={term:string;value:BusinessValue};
export type BusinessChannel='api'|'form'|'auto';
export type BusinessStep={line:number}&(
  |{kind:'login';actors:string[]}
  |{kind:'sharing';actors:string[]}
  |{kind:'option';actors:string[];section:string;label:string}
  |{kind:'create'|'modify';actor:string;record:string;via:BusinessChannel;fields:BusinessField[]}
  |{kind:'archive';actor:string;record:string;archived:boolean}
  |{kind:'observe';actors:string[];views:string[];record:string;visible:boolean;count?:number}
  |{kind:'isolation';view:'个人页';mode:'exact'|'hideOthers'}
  |{kind:'list';actors:string[];view:string;count:number}
  |{kind:'denied';actors:string[];record:string;status?:403|404}
  |{kind:'watch';actor:string;view?:string;term:string;policy:BusinessTiming}
  |{kind:'restart'}
  |{kind:'tally';count:number;owners?:{actor:string;count:number}[]}
  |{kind:'compare';fields:string[];sources:('web'|'api'|'database')[]}
);
export type BusinessIR={version:1;steps:BusinessStep[]};

/** Keep the role list in the editor identical to the parser's reading. */
export function businessLoginNames(text:string){
  const separate=/^(?:请|让)?(.+?)(?:分别|依次|各自)?(?:登录|登陆)(?:系统)?[，,] *(?:各自独立|各用各的账号|使用各自的账号)$/u.exec(text);
  if(separate&&/不|勿|拒绝|无需|禁止|除外|尚未/u.test(separate[1]!))return;
  const names=separate?.[1]??/^(.+?)(?:分别|依次|各自)?(?:登录|登陆)(?:系统)?$/u.exec(text)?.[1];
  return names?.split(/、|和|与|及/).map(s=>s.trim());
}

/** Shared by the parser and the sentence editor. Offsets refer to the original
 * UTF-16 input, including CRLF and quote style, even after normalization. */
export function businessClauses(source:string){
  const parts:{start:number;end:number;raw:string;text:string}[]=[];
  let quote='',from=0;
  function reject(reason:string):never{throw new Error('JOINT_LANGUAGE|'+(parts.length+1)+'|'+reason);}
  function flush(index:number){
    const part=source.slice(from,index),raw=part.trim();
    const start=from+part.length-part.trimStart().length;
    if(raw)parts.push({start,end:start+raw.length,raw,text:raw.replace(/"([^"]*)"/gu,'“$1”').replace(/「([^」]*)」/gu,'“$1”')});
    from=index+1;
  }
  for(let i=0;i<source.length;i++){
    const ch=source[i]!;
    if(quote){
      if(ch===quote)quote='';
      else if(/[\n\r“”"「」]/u.test(ch))reject('请成对使用引号，单个值不跨行');
    }else if(ch==='“'||ch==='"'||ch==='「')quote=ch==='“'?'”':ch==='「'?'」':'"';
    else if(/[。\n\r；;]/u.test(ch))flush(i);
    else if(ch==='”'||ch==='」')reject('缺少左引号');
  }
  if(quote)reject('缺少右引号');
  flush(source.length);
  return parts;
}

/** Do not coerce, drop extra properties or invent defaults when decoding
 * external JSON. Adapters must still prove availability and enforce scope. */
function requireIR(test:unknown,line:number,reason='业务 IR 结构、字段或取值不合法'):asserts test{
  if(!test)throw new Error('JOINT_LANGUAGE|'+line+'|'+reason);
}
function shape(value:unknown,line:number,required:string,optional=''){
  requireIR(value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype,line);
  const keys=required.split(' '),allowed=new Set([...keys,...(optional?optional.split(' '):[])]);
  requireIR(keys.every(k=>Object.hasOwn(value,k))&&Object.keys(value).every(k=>allowed.has(k)),line);
}
const symbol=(s:unknown):s is string=>typeof s==='string'&&/^[\p{L}][\p{L}\p{N}_-]{0,15}$/u.test(s)&&!['constructor','prototype'].includes(s);
const field=(s:unknown):s is string=>typeof s==='string'&&/^[\p{L}_][\p{L}\p{N}_]{0,62}$/u.test(s)&&!['__proto__','constructor','prototype'].includes(s);
const count=(n:number)=>Number.isInteger(n)&&n>=0&&n<=50;
const distinct=(xs:unknown,validate:(x:any)=>boolean,max=64)=>Array.isArray(xs)&&xs.length>0&&xs.length<=max&&new Set(xs).size===xs.length&&xs.every(validate);
function assignments(fields:BusinessField[],line:number,create:boolean){
  requireIR(Array.isArray(fields)&&fields.length>0&&fields.length<=64,line);
  const used=new Set<string>();
  for(const f of fields){
    shape(f,line,'term value');
    requireIR(field(f.term)&&!used.has(f.term),line,'请核对字段名，同一句不能重复指定同一字段');
    used.add(f.term);
    requireIR(typeof f.value==='boolean'||(typeof f.value==='string'&&f.value.trim()===f.value&&
      /^[\p{L}\p{N} /:.，。、（）()_\-]{1,180}$/u.test(f.value)),line,'只支持合成文本、保留测试网址和明确的开关值');
  }
  if(create)requireIR(fields.some(f=>typeof f.value==='string'),line,'新记录至少要有一个可核对的文本字段');
}

export function readBusinessIR(raw:unknown,lineCount:number):BusinessIR{
  shape(raw,0,'version steps');
  const ir=raw as BusinessIR;
  requireIR(ir.version===1&&Array.isArray(ir.steps)&&ir.steps.length>=4&&ir.steps.length<=42&&ir.steps.length===lineCount,0,
    '需要 IR v1，每句业务预期必须按原顺序对应一个步骤');
  const actors=new Set<string>(),records=new Map<string,string>();
  let restarted=false,watched=false;
  for(const [index,s] of ir.steps.entries()){
    const line=index+1;
    requireIR(s&&s.line===line&&typeof s.kind==='string',line,'步骤缺失、重复或顺序与原文不一致');
    const keys=(required:string,optional='')=>shape(s,line,'line kind'+(required?' '+required:''),optional);
    requireIR((index===0)===(s.kind==='login'),line,'第一步应声明所有登录角色，且只能声明一次');
    requireIR((line===lineCount)===(s.kind==='compare'),line,'末句请写明页面、接口和数据库应一致的字段');
    if(s.kind==='login'){
      keys('actors');
      requireIR(distinct(s.actors,symbol,4)&&s.actors.length>=2,line,'需要两个至四个名称明确且不重复的角色');
      for(const actor of s.actors)actors.add(actor);
      continue;
    }
    if('actors' in s)requireIR(distinct(s.actors,a=>actors.has(a),4),line,'角色未声明或同一句角色重复');
    if('actor' in s)requireIR(actors.has(s.actor),line,'角色未声明');
    if('record' in s&&s.kind!=='create')requireIR(records.has(s.record),line,'没有找到此前唯一创建的同名记录');
    if(!['sharing','option','create'].includes(s.kind))requireIR(records.size,line,'请先明确谁通过接口或在新增页创建一条记录');
    switch(s.kind){
      case 'sharing':keys('actors');break;
      case 'option':
        keys('actors section label');
        requireIR(typeof s.section==='string'&&/^[a-zA-Z][a-zA-Z0-9 _-]{0,38}$/.test(s.section)&&
          typeof s.label==='string'&&/^[a-zA-Z][a-zA-Z0-9 _-]{1,68}$/.test(s.label)&&/^(?:enable|show|display|allow) /i.test(s.label)&&
          !/\b(?:public|all|guest|admin|delete|publish|external|upload|email|token|invite|export|notification|billing|anonymous|password|webhook|sync)\b/i.test(s.label),
          line,'只允许非公开的个人显示或协作偏好');
        break;
      case 'create':case 'modify':
        keys('actor record via fields');
        requireIR(['form','api','auto'].includes(s.via),line);
        assignments(s.fields,line,s.kind==='create');
        if(s.kind==='create'){
          requireIR(symbol(s.record)&&!records.has(s.record),line,'每条新记录需要单独且明确的业务名称');
          records.set(s.record,s.actor);
        }else requireIR(records.get(s.record)===s.actor,line,'只允许创建者写入已有记录');
        break;
      case 'archive':
        keys('actor record archived');
        requireIR(typeof s.archived==='boolean'&&records.get(s.record)===s.actor,line,'只允许创建者写入已有记录');
        break;
      case 'observe':
        keys('actors views record visible','count');
        requireIR(distinct(s.views,field)&&typeof s.visible==='boolean'&&(!('count' in s)||count(s.count!)&&(!s.visible||s.count!>0)),line,
          '请核对是否有矛盾、重复或超出 50 条的列表要求');
        break;
      case 'isolation':
        keys('view mode');
        requireIR(s.view==='个人页'&&(s.mode==='exact'||s.mode==='hideOthers'),line,'请明确个人列表的隔离要求');
        break;
      case 'list':keys('actors view count');requireIR(field(s.view)&&count(s.count),line);break;
      case 'denied':
        keys('actors record','status');
        requireIR(!('status' in s)||s.status===403||s.status===404,line);
        requireIR(!s.actors.includes(records.get(s.record)!),line,'本人详情拒绝要求与后续的本人回读冲突');
        break;
      case 'watch':{
        keys('actor term policy','view');
        requireIR(field(s.term)&&(!('view' in s)||field(s.view)),line);
        const prev=ir.steps[index-1];
        requireIR(!watched&&prev?.kind==='modify'&&prev.via!=='form',line,'保留页要求请紧跟一次接口文本修改，每份方案允许一处');
        watched=true;
        shape(s.policy,line,s.policy?.mode==='within'?'mode ms':'mode');
        requireIR(s.policy.mode==='immediate'||s.policy.mode==='refresh'||(s.policy.mode==='within'&&
          Number.isInteger(s.policy.ms)&&s.policy.ms>=500&&s.policy.ms<=15000),line,'自动同步时限须为 500 至 15000 毫秒');
        break;
      }
      case 'restart':
        keys('');requireIR(!restarted,line,'每份方案支持一次保留数据库的重启');restarted=true;break;
      case 'tally':
        keys('count','owners');requireIR(count(s.count),line,'单次只能核对 50 条以内的原表记录');
        if('owners' in s){
          requireIR(Array.isArray(s.owners)&&s.owners.length===actors.size,line,'请列全每个账号的记录数');
          const seen=new Set<string>();let total=0;
          for(const o of s.owners){
            shape(o,line,'actor count');
            requireIR(actors.has(o.actor)&&!seen.has(o.actor)&&count(o.count),line,'同一账号不能出现两次，且需声明合法数量');
            seen.add(o.actor);total+=o.count;
          }
          requireIR(total===s.count,line,'请列全每个账号的记录数，并确认合计与总数一致');
        }
        break;
      case 'compare':
        keys('fields sources');
        requireIR(distinct(s.fields,field)&&distinct(s.sources,v=>['web','api','database'].includes(v)),line);
        break;
      default:requireIR(false,line,'本句未形成可核对的业务步骤，请明确参与角色、对象、时限和判定条件');
    }
  }
  return ir;
}
