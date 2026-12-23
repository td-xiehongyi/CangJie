import {businessClauses,businessLoginNames} from '@website-verification/contracts/business-ir';

const numbers:Record<string,number>={零:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
const decimal=(value:string)=>numbers[value]??Number(value);
const pages=['个人页','共享页','归档页','收藏页','公开页','待处理页','已完成页'];
export const pageOptions=(kind:Choice['kind'])=>kind==='observe'?[...pages,'个人页和共享页']:pages;

export function clarification(text:string,line:number){
  let clauses;
  try{clauses=businessClauses(text);}catch{return;}
  const current=clauses[line-1];
  if(!current)return;
  const earlier=clauses.slice(0,line-1);
  const people=businessLoginNames(earlier[0]?.text??'')??[];
  const records=[...new Set(earlier.flatMap(({text})=>{
    const label=/(?:创建|新建|新增|添加|录入)(?:一条|一份|一个|一篇|一张)([\p{L}\p{N}_-]{1,16})[，,]/u.exec(text)?.[1];
    return label?[label]:[];
  }))];
  const s=current.text.replace(/“[^”]*”/g,'');
  // A narrower page or a different time limit must never be suggested as
  // covering a condition, an operation, a range or a quoted data value.
  const deadlines=[...s.matchAll(/([\d零一二两三四五六七八九十]+)\s*(毫秒|秒|分钟)/gu)].map(([,n,u])=>decimal(n!)*(u==='毫秒'?1:u==='秒'?1000:60000));
  const amounts=[...s.matchAll(/([\d零一二两三四五六七八九十]+)\s*条|数量(?:为|是)\s*([\d零一二两三四五六七八九十]+)|有且只有(?:这)?(一)个/gu)].map(([,n,q,one])=>decimal((n??q??one)!));
  if(/为空/.test(s))amounts.push(0);
  const limit=deadlines[0],total=amounts[0];
  const manual=deadlines.length>1||amounts.length>1||deadlines.length>0&&amounts.length>0||
    limit!==undefined&&!(limit>=500&&limit<=15000)||total!==undefined&&!(total>=0&&total<=50)||
    /(?:[\d零一二两三四五六七八九十])\s*(?:~|～|至|到|[-.])\s*[\d零一二两三四五六七八九十]|40[34].*40[34]|如果|除非|仅当|否则|或者|至少|至多|大于|小于|不足|不超过|不得超过|每隔|重复|再试|次以上|条件是|任意|批量|“|写入|删除|扣减|支付|撤销|取消|关闭|禁止|不要开启|不开启/u.test(current.text);
  const timing=/(?:\d+|[一二两三四五六七八九十]+)\s*(?:毫秒|秒|分钟)|刷新|自动|立即|同步|一会|稍后|过会|过段时间/u.test(s);
  const denial=/40[34]|拒绝|详情/u.test(s);
  const count=total!==undefined||/\d+\s*条|仅有|只有|有且|数量|总计|共有|共[零一二两三四五六七八九十]|为空/u.test(s);
  const kinds:(keyof typeof labels)[]=[];
  if(!manual){
    if(line===1)kinds.push('login');
    else if(timing)kinds.push('watch');
    else if(denial)kinds.push('denied');
    else if(/三边|一致|相同|对齐|比对/.test(s))kinds.push('compare');
    else if(/开启|启用|允许/.test(s)&&/共享|分享/.test(s))kinds.push('sharing');
    else if(/看|清单|内|列表|可见|找到|个人|视图|显示|页|收藏|记录|数量|条|私密/.test(s))
      kinds.push('observe','list');
  }
  const policy=limit!==undefined?'限时自动':/立即/.test(s)?'立即':/刷新后/.test(s)?'刷新后':'';
  return {line,people,records,kinds,raw:current.raw,count,limit,total,policy,
    replace:(proposal:string)=>text.slice(0,current.start)+proposal+text.slice(current.end)};
}

export const labels={
  login:'列出登录角色',sharing:'指定开启共享的角色',observe:'检查记录是否可见',
  list:'仅核对页面总数',denied:'核对详情接口拒绝访问',watch:'观察已打开页面的更新',compare:'逐项对照页面、接口和数据库'
};
export type Choice={
  kind:keyof typeof labels|'';who:string[];record:string;view:string;visible:string;count:string;
  status:string;timing:string;ms:string;fields:string;
};
export const emptyChoice:Choice={kind:'',who:[],record:'',view:'',visible:'',count:'',status:'',timing:'',ms:'',fields:''};
export function proposal(context:NonNullable<ReturnType<typeof clarification>>,choice:Choice){
  const {kind,who,record,view,visible,count,status,timing,ms,fields}=choice;
  if(!kind||!context.kinds.includes(kind))return '';
  const name=/^[\p{L}][\p{L}\p{N}_-]{0,15}$/u;
  const names=fields.split(/[、,，]/).map(x=>x.trim());
  if(kind==='login'||kind==='compare'){
    if(!names.every(n=>name.test(n))||new Set(names).size!==names.length||names.length<2||names.length>(kind==='login'?4:16))return '';
    return kind==='login'?names.join('、')+'分别登录':'页面、接口和数据库的'+names.join('、')+'应一致';
  }
  if(!who.length||who.some(n=>!context.people.includes(n)))return '';
  const subject=who.join('、');
  if(kind==='sharing')return subject+'在个人设置开启共享功能';
  if(kind==='denied'){
    const explicit=context.raw.match(/40[34]/)?.[0];
    if(!context.records.includes(record)||!['403','404'].includes(status)||explicit&&explicit!==status)return '';
    return subject+'不能通过详情接口读取'+record+'，应返回'+status;
  }
  if(!pageOptions(kind).includes(view))return '';
  if(kind==='watch'){
    if(who.length!==1||!name.test(fields)||!['立即','刷新后','限时自动'].includes(timing))return '';
    if(context.policy&&timing!==context.policy||context.limit!==undefined&&context.limit!==Number(ms))return '';
    if(timing==='刷新后'&&/自动|无需刷新|不刷新|不.*手动/.test(context.raw))return '';
    if(timing==='限时自动'&&(!/^[1-9]\d{2,4}$/.test(ms)||Number(ms)<500||Number(ms)>15000))return '';
    const policy=timing==='限时自动'?'在'+ms+'毫秒内自动':timing;
    return subject+'已打开的'+view+'应'+policy+'显示新'+fields;
  }
  if((kind==='list'||context.count||count!=='')&&(!/^(?:0|[1-9]\d?)$/.test(count)||Number(count)>50))return '';
  if(context.total!==undefined&&Number(count)!==context.total)return '';
  if(kind==='list')return subject+'在'+view+'应有'+count+'条记录';
  if(!context.records.includes(record)||!['应','不应'].includes(visible)||visible==='应'&&count==='0')return '';
  return subject+'在'+view+visible+'看到'+record+(count?',共'+count+'条':'');
}
