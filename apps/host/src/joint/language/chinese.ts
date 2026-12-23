import {businessClauses,businessLoginNames,readBusinessIR,type BusinessField,type BusinessIR,type BusinessStep,type BusinessTiming} from '@website-verification/contracts/business-ir';
import {containsSecret} from '../../discovery/index.js';
import {deny,one} from './errors.js';

const flag=(v:string)=>/^(?:是|真|开启|true)$/iu.test(v)?true:/^(?:否|假|关闭|false)$/iu.test(v)?false:undefined;
const fresh=(s:string)=>s.replace(/^这(?:条|份|个|篇|张)|^该/,'');
const pieces=(s:string)=>s.split(/、|和|与|及/).map(v=>v.trim());
export const safeName=(s:string)=>!/^(?:大家|各角色|全部账号|所有账号|所有用户|各账号|各用户|自己|本人|其他人|别人|其他账号|[二两三四]人)$/.test(s)&&/^[\p{L}][\p{L}\p{N}_-]{0,15}$/u.test(s)&&
  !/如果|除非|或者|任意|所有人|仅当|至少|至多|不应|不能|不得|只有|自动|必须|不再|之后|以内|批量|重复|多次|并且|且|^(?:未|无)登录|^每/.test(s);
// Normalize only syntax. Quoted data, including spaces, aliases and punctuation,
// must survive verbatim. Keep the original sentence separately for review.
const numerals:Record<string,string>={零:'0',一:'1',两:'2',二:'2',三:'3',四:'4',五:'5',六:'6',七:'7',八:'8',九:'9',十:'10'};
export function phrasing(source:string){
  const s=source.split(/(“[^”]*”)/u).map((part,i)=>i%2?part:part
    .replace(/([共计有占在]) *([零一二两三四五六七八九十]) *(?=条|秒)/g,(_,lead,n)=>lead+numerals[n])
    .replace(/ *(\d{1,5}) *(?=条|毫秒|秒)/g,'$1').replace(/在(新增|新建|创建|编辑)页面/g,'在$1页')
    .replace(/(个人|我的|共享|分享|归档|已归档|默认|待处理|已完成|公开|收藏)列表(?:页(?:面)?)?(?:里|中|内)?(?=应|不|能|还|也|仍|可以|都|看到|看不|找到|找不到|有且仅有|只能|仅能|要|需|必须|开着|$)/gu,'$1页')
    .replace(/不应(?:该|当)?(?:再)?有(?=[该这])/g,'不应看到')
    .replace(/^(.+?)(?:都|分别)?(?:开启|启用|打开)(?:个人)?设置(?:里|中)的(?:共享|分享)(?:功能)?$/u,'$1在个人设置开启共享功能')
    .replace(/^(.+?)通过详情接口(?:访问|查看|读取)([\p{L}\p{N}_-]+?)时[，,](?:应当|应该|应|必须)返回(?:状态码)? *(403|404)$/u,'$1不能通过详情接口读取$2，应返回$3')
    .replace(/用接口/g,'通过接口').replace(/一共(?=\d+条)/g,'共')
    .replace(/已经打开的/g,'已打开的').replace(/看不到|看不见|找不到/g,'不能看到')
    .replace(/(?:应当|应该|应|要)(?:都|仍)?不能(?=看到|在)/g,'不能')
    .replace(/不应(?:当|该)(?=在|看到|找到|看见)/g,'不应')
    .replace(/(?:应该|应当|应)在([\p{L}_]+?页(?:面)?)不能(?=看到|找到|看见)/gu,'在$1不能')
    .replace(/^(?:页面|网页|界面) *[、,，] *(?:接口|API) *(?:和|与|及|、) *(?:数据库|原表)/i,'页面、接口和数据库')
    .replace(/^(服务)(?:重新启动|重启)后/,'重启$1后')
  ).join('');
  const prior=/^(.+?)(?:都|也)?(不能|不应|应当|应该能|应该|应|可以|能)在([\p{L}_]+?页(?:面)?)(看到|找到|看见)(.+)$/u.exec(s);
  if(prior)return prior[1]+'在'+prior[3]+prior[2]+prior[4]+prior[5];
  const after=/^(.+?)(?:都|也)?(不能|不应|可以|应该能|应该|应|能)(看到|找到|看见)([\p{L}_]+?页(?:面)?)上?的([\p{L}\p{N}_-]+)$/u.exec(s);
  if(after)return after[1]+'在'+after[4]+after[2]+after[3]+after[5];
  return s;
}
function changes(input:string,line:number,edit:boolean):BusinessField[]{
  const parts=input.split(/[，,](?=(?:[^“”]*“[^“”]*”)*[^“”]*$)/u);
  return parts.map(chunk=>{
    let s=chunk.trim().replace(/^并(?:且)?/u,'');
    if(edit)s=s.replace(/^(?:将|把)/u,'');
    if(/^不(?:共享|分享)$/.test(s))return {term:s.slice(1),value:false};
    if(/^标(?:为|记为)(?:已读|未读|完成|置顶)$/.test(s))return {term:s.replace(/^标(?:为|记为)/,''),value:true};
    const toggle=/^(打开|勾选|启用|开启|关闭|取消|停用)([\p{L}_]{1,32})$/u.exec(s);
    if(toggle)return {term:toggle[2]!,value:/^(打开|勾选|开启|启用)$/u.test(toggle[1]!)};
    const m=/^([\p{L}_][\p{L}\p{N}_]{0,39}?)(改为|改成|更新为|设为|设置为|为|是)\s*(?:“([^“”]{1,180})”|(是|否|真|假|开启|关闭|true|false))$/iu.exec(s);
    if(!m||!edit&&/改|更新/u.test(m[2]!))deny(line,'请完整指定每个字段和值，条件、范围或重复要求不能省略');
    const value=m[3]??flag(m[4]!);
    if(value===undefined||typeof value==='string'&&(value.trim()!==value||!/^[\p{L}\p{N} /:.，。、（）()_\-]+$/u.test(value)))
      deny(line,'只支持合成文本、保留测试网址和明确的开关值');
    return {term:m[1]!,value};
  });
}
function signIn(input:string){
  const aliases=businessLoginNames(input);
  if(!aliases)deny(1,'第一句请写明两个至四个测试角色分别登录');
  if(aliases.length<2||aliases.length>4||aliases.some(name=>!safeName(name)||/[,，]/.test(name))||new Set(aliases).size!==aliases.length)
    deny(1,'需要两个至四个名称明确且不重复的角色');
  return aliases;
}
function selected(text:string,people:string[],line:number){
  const chosen=pieces(text).map(name=>one(people.filter(p=>p===name),line,'角色'));
  if(new Set(chosen).size!==chosen.length)deny(line,'同一句角色重复');
  return chosen;
}

// A creator qualifies a record, never the actor performing the check. Never
// choose the latest record or use a display value as an identity.
function reference(text:string,actors:string[],prior:BusinessStep[],line:number){
  const label=fresh(text);
  if(label==='记录'&&text!==label){
    const names=prior.flatMap(s=>s.kind==='create'?[s.record]:[]);
    if(!names.includes(label))return one(names,line,'“'+text+'”所指的记录');
  }
  const qualified=/^([\p{L}\p{N}_-]{1,16}?)(?:创建|新建|新增)的([\p{L}\p{N}_-]{1,18})$/u.exec(label);
  if(!qualified)return label;
  const owner=/^(?:自己|本人)$/u.test(qualified[1]!)?one(actors,line,'“自己”对应的角色'):qualified[1]!;
  const name=fresh(qualified[2]!);
  const records=prior.flatMap(s=>s.kind==='create'?[s]:[]);
  if(records.some(r=>r.record===label))deny(line,'记录别名与创建者指代重叠，请明确区分');
  const candidates=records.filter(r=>r.actor===owner&&(name==='记录'||r.record===name));
  if(candidates.length!==1)deny(line,candidates.length?'该创建者有多条记录，请写明唯一的记录别名':'该创建者没有这条记录，请核对角色和别名');
  return candidates[0]!.record;
}

function isolation(text:string,line:number):BusinessStep|undefined{
  const match=/^(?:每个人|每人|每个账号|每个用户|每位用户|各账号|各用户|所有人|所有用户|所有账号)(?:在|的)个人页(?:面)?(?:都)?(.+)$/u.exec(text);
  if(!match)return;
  const rule=match[1]!;
  if(/^(?:应当|应该|应|必须|要)?(?:有且仅有|包含且仅包含|显示且仅显示)(?:自己|本人)创建的(?:全部|所有)?记录$/u.test(rule))
    return {kind:'isolation',line,view:'个人页',mode:'exact'};
  if(/^(?:不能|不应|不得)(?:看到|看见|找到|显示)(?:其他人|别人|其他账号)(?:创建)?的记录$/u.test(rule)||
     /^(?:应该|应当|应)?(?:只能|仅能)(?:看到|看见)(?:自己|本人)创建的记录$/u.test(rule))
    return {kind:'isolation',line,view:'个人页',mode:'hideOthers'};
  deny(line,'请明确个人列表是“应有且仅有自己创建的全部记录”，还是“不应看到其他人创建的记录”');
}
function timing(text:string,line:number):BusinessTiming{
  if(text==='立即')return {mode:'immediate'};
  if(text==='刷新后'||text==='主动刷新后')return {mode:'refresh'};
  const limit=/^(\d{1,5})(毫秒|秒)内自动$/u.exec(text);
  if(!limit)deny(line,'请指定立即、刷新后，或明确几秒内自动更新');
  const ms=Number(limit[1])*(limit[2]==='秒'?1000:1);
  if(ms<500||ms>15000)deny(line,'自动同步时限须为 500 至 15000 毫秒');
  return {mode:'within',ms};
}

function watchTerms(s:string){
  const standard=/^(.+?)已打开的([\p{L}_]+?页(?:面)?)(?:应(?:该|当)?|要|需|必须)(?:在)?(.+?)(?:显示|同步)(?:新的?|修改后的)([\p{L}_]+)$/u.exec(s);
  if(standard)return {actor:standard[1]!,page:standard[2],policy:standard[3]!.trim(),term:standard[4]!};
  const keep=/^保持(.+?)的([\p{L}_]+?页(?:面)?)开着[，,](?:在)?(\d{1,5}|[一二两三四五六七八九十]) *(毫秒|秒)(?:之)?内新([\p{L}_]+?)(?:要|应|需|必须)?(?:自动|自己)(?:出现|显示)$/u.exec(s);
  const live=/^别让(.+?)手动(?:按)?刷新[，,](\d{1,5}|[一二两三四五六七八九十]) *(毫秒|秒)(?:之)?内让(?:他|她|该账号)看到(?:改完的|新的?|修改后的)([\p{L}_]+)$/u.exec(s);
  if(!keep&&!live)return;
  const n=keep?keep[3]!:live![2]!,unit=keep?keep[4]!:live![3]!;
  return {actor:(keep??live)![1]!,page:keep?.[2],policy:(numerals[n]??n)+unit+'内自动',term:keep?keep[5]!:live![4]!};
}

export type BusinessSource={text:string;lines:string[]};
export function businessSource(input:unknown):BusinessSource{
  if(typeof input!=='string'||input.length>4000||/[\u0000-\u0009\u000b\u000c\u000e-\u001f]/.test(input)||
     containsSecret(input)||/密[码钥]|访问令牌|口令|evaluation_?label|ground.?truth|expectedanswer|authorization:|api.?key|password/i.test(input))
    throw new Error('JOINT_SENSITIVE');
  const lines=businessClauses(input).map(clause=>clause.text);
  if(lines.length<4||lines.length>42)deny(0,'需要 4 至 42 句业务预期');
  return {text:input,lines};
}
export function languageSource(input:unknown):BusinessSource{
  const {text,lines}=businessSource(input);
  for(const [i,source] of lines.entries()){
    if(/如果|除非|仅当|否则|或者|至少|至多|大于|小于|不足|不超过|不得超过|每隔|重复|再试|次以上|条件是|任意|批量/u.test(source.replace(/“[^”]*”/g,'')))
      deny(i+1,'暂不支持分支、数量范围或重复指令，请单独列出可独立核对的要求');
  }
  return {text,lines};
}

/** A deterministic producer. No project files, accounts or driver details
 * enter the grammar. Resolve implicit record references before binding. */
export function readClause(source:string,line:number,prior:BusinessStep[]):BusinessStep{
  const s=phrasing(source);
  if(line===1)return {kind:'login',line,actors:signIn(s)};
  const login=prior[0];
  if(login?.kind!=='login')deny(1,'第一句请写明两个至四个测试角色分别登录');
  const people=login.actors;
  const sharing=/^(.+?)(?:都|分别)?在(?:个人)?设置(?:里|中|页面|页)?(?:启用|开启|打开)(?:共享|分享)(?:功能)?$/u.exec(s);
  if(sharing){
    const subject=sharing[1]!;
    const numbers=new Map([['两人',2],['二人',2],['三人',3],['四人',4]]);
    if(numbers.has(subject)&&numbers.get(subject)!==people.length)deny(line,'人数与登录账号不一致');
    const members=numbers.has(subject)||/^(?:所有人|大家|全部账号|各角色)$/.test(subject)?people:selected(subject,people,line);
    return {kind:'sharing',line,actors:members};
  }
  const option=/^(.+?)在“([a-zA-Z][a-zA-Z0-9 _-]{0,38})”设置页(?:勾选|启用|开启)“([a-zA-Z][a-zA-Z0-9 _-]{1,68})”$/u.exec(s);
  if(option){
    return {kind:'option',line,actors:selected(option[1]!,people,line),section:option[2]!,label:option[3]!};
  }
  const create=/^(.+?)(通过接口|在新增页|在新建页|在创建页)?(?:创建|新建|新增|添加|录入)(?:一条|一份|一个|一篇|一张)([\p{L}\p{N}_-]{1,16})[，,](.+)$/u.exec(s);
  if(create){
    const p=one(selected(create[1]!,people,line),line,'创建者');
    const label=create[3]!;
    if(!safeName(label)||fresh(label)!==label)deny(line,'每条新记录需要单独且明确的业务名称');
    return {kind:'create',line,actor:p,record:label,via:create[2]==='通过接口'?'api':create[2]?'form':'auto',fields:changes(create[4]!,line,false)};
  }
  const fieldFirst=/^([\p{L}\p{N}_、 ]+?)在(?:网页|页面|界面) *[、，,] *(?:接口|API) *(?:和|与|及|、) *(?:数据库|原表)(?:中|里)?(?:必须|应当|应该|应|需|要)(?:保持)?(?:完全)?(?:相同|一致)$/iu.exec(s);
  if(fieldFirst){
    const fields=pieces(fieldFirst[1]!);
    if(!fields.every(v=>/^[\p{L}_][\p{L}\p{N}_]{0,39}$/u.test(v)&&!/不|排除|除外|以外|无需|禁止|只要|部分/.test(v)))
      deny(line,'请逐项列出三端必须一致的字段');
    return {kind:'compare',line,fields,sources:['web','api','database']};
  }
  const policy=/^页面、接口和数据库(?:中|里)?的 *(.+?)(?:应(?:该|当)?|要|需|必须)(?:保持)?(?:完全)?一致$/u.exec(s);
  if(policy)return {kind:'compare',line,fields:pieces(policy[1]!),sources:['web','api','database']};
  const again=/^(?:把|将)?(?:站点|网站|服务)(?:重启|重新启动)(?:一次)?[，,](?:再)?(?:让)?(?:上述)?([两二三四2-4])位(?:用户|成员|账号|角色)(?:再|重新)(?:登录|登入|登陆)$/u.exec(s);
  if(again||/^(?:重启|重新启动)服务后[，,](?:所有人|各角色|全部账号)(?:分别)?重新登录$/u.test(s)){
    if(again&&Number(numerals[again[1]!]??again[1])!==people.length)deny(line,'重登人数与初始登录账号不一致');
    return {kind:'restart',line};
  }
  const tally=/^(?:最后|最终)?(?:数据库|库)(?:里|中)?(?:(?:一共|总共|共)?(?:应该有|应有|应只有|只有|有)|一共|总共|共)(\d{1,2})条(?:记录)?(?:[，,](?:其中)?(.+))?$/u.exec(s);
  if(tally){
    const total=Number(tally[1]);
    if(total>50)deny(line,'单次只能核对 50 条以内的原表记录');
    const counts=new Map<string,number>();
    if(tally[2]){
      const set=(who:string,n:number)=>{
        if(counts.has(who))deny(line,'同一账号不能出现两次');
        counts.set(who,n);
      };
      const sole=/^归(.+?)所有$/u.exec(tally[2]);
      if(sole){
        const owner=one(selected(sole[1]!,people,line),line,'归属账号');
        for(const p of people)set(p,p===owner?total:0);
      }else for(const part of tally[2].split(/[，,]/)){
        const grouped=/^各(?:有|占)(\d{1,2})条(?:记录)?的是(.+)$/u.exec(part.trim());
        const each=/^(.+?)(?:名下)?各(?:有|占)(\d{1,2})条(?:记录)?$/u.exec(part.trim());
        if(grouped||each){
          const members=selected(grouped?grouped[2]!:each![1]!,people,line);
          if(members.length<2)deny(line,'请列明各自持有相同数量的账号');
          for(const p of members)set(p,Number(grouped?grouped[1]:each![2]));
          continue;
        }
        for(const phrase of part.split('、')){
          const empty=/^(.+?)(?:名下为空|没有记录|一条也没有)$/u.exec(phrase.trim());
          const match=/^(.+?)(?:应有|有|占)?(\d{1,2}|[零一二两三四五六七八九十])条(?:记录)?$/u.exec(phrase.trim());
          if(!match&&!empty)deny(line,'请列出每个已登录账号的确切记录数');
          set(one(selected((match??empty)![1]!,people,line),line,'归属账号'),match?Number(numerals[match[2]!]??match[2]):0);
        }
      }
      if(counts.size!==people.length||[...counts.values()].reduce((a,b)=>a+b,0)!==total)
        deny(line,'请列全每个账号的记录数，并确认合计与总数一致');
    }
    return {kind:'tally',line,count:total,...(counts.size?{owners:people.map(actor=>({actor,count:counts.get(actor)!}))}:{})};
  }
  const denial=/^(.+?)(?:不能|不应|不得|无法)通过详情接口(?:查看|读取|访问)([\p{L}\p{N}_-]+)(?:[，,](?:接口)?(?:应|应当|应该|必须)?返回(?:状态码)? *(403|404))?$/u.exec(s);
  if(denial){
    const actors=selected(denial[1]!,people,line);
    return {kind:'denied',line,actors,record:reference(denial[2]!,actors,prior,line),
      ...(denial[3]?{status:Number(denial[3]) as 403|404}:{})};
  }
  const watch=watchTerms(s);
  if(watch)return {kind:'watch',line,actor:one(selected(watch.actor,people,line),line,'保留页面的角色'),
    ...(watch.page?{view:watch.page}:{}),term:watch.term,policy:timing(watch.policy,line)};
  const scope=isolation(s,line);
  if(scope)return scope;
  const total=/^(.+?)(?:的|在)([\p{L}_]+?页(?:面)?)(?:应当|应该|应|必须|要|需)(?:共有|有且仅有|只有|有)(\d{1,2})条(?:记录)?$/u.exec(s);
  if(total)return {kind:'list',line,actors:selected(total[1]!,people,line),view:total[2]!,count:Number(total[3])};
  const empty=/^(.+?)(?:的|在)([\p{L}_]+?页(?:面)?)(?:应(?:该|当)?|必须|要|需)(?:为空|没有任何记录|没有记录|不再有任何记录)$/u.exec(s);
  if(empty)return {kind:'list',line,actors:selected(empty[1]!,people,line),view:empty[2]!,count:0};
  const observe=/^(.+?)(?:在|的)([\p{L}_]+?(?:页|页面))(?:都|仍|也)?(不应(?:该|当)?|不能|不可以|应(?:该|当)?(?:能|可以)?|可以|能)(?:看到|看见|显示|找到)([\p{L}\p{N}_-]+?)(?:[，,](?:共有|共|总计)(\d{1,2})条(?:记录)?)?$/u.exec(s);
  if(observe){
    const actors=selected(observe[1]!,people,line);
    return {kind:'observe',line,actors,record:reference(observe[4]!,actors,prior,line),
      views:pieces(observe[2]!),visible:!observe[3]!.startsWith('不'),...(observe[5]?{count:Number(observe[5])}:{})};
  }
  const lookup=/^(.+?)打开(个人|共享|分享|公开|归档|收藏|已完成|待处理)(?:列表|页(?:面)?)(?:查找|查看)([\p{L}\p{N}_-]+)[，,]结果(?:应当|应该|应|必须)?(不能看到|能看到|可见|不可见)(?:[，,](?:共有|共|总计)(\d{1,2})条(?:记录)?)?$/u.exec(s);
  if(lookup){
    const actors=selected(lookup[1]!,people,line);
    return {line,kind:'observe',actors,views:[lookup[2]!],record:reference(lookup[3]!,actors,prior,line),
      visible:!lookup[4]!.startsWith('不'),...(lookup[5]?{count:Number(lookup[5])}:{})};
  }
  // Split at the last 的 so that "自己创建的申请" stays a single reference.
  const rename=/^(?:由)?([\p{L}\p{N}_-]{1,16}?)(通过接口|在编辑页)?(?:把|将) *([\p{L}\p{N}_-]{1,38}) *的([\p{L}_][\p{L}\p{N}_]{0,39}?)(?:换成|改成|改为|更新为) *(“[^“”]+”)$/u.exec(s);
  if(rename){
    const actor=one(selected(rename[1]!,people,line),line,'修改者');
    return {line,kind:'modify',actor,record:reference(rename[3]!,[actor],prior,line),
      via:rename[2]==='通过接口'?'api':rename[2]?'form':'auto',fields:changes(rename[4]+'为'+rename[5],line,false)};
  }
  const command=/^(.+?)通过接口(归档|取消归档|恢复归档)([\p{L}\p{N}_-]+)$/u.exec(s);
  const update=/^(.+?)(通过接口|在编辑页)(?:修改([\p{L}\p{N}_-]+?)[，,])?(.+)$/u.exec(s);
  if(command||update){
    const actor=one(selected((command??update)![1]!,people,line),line,'修改者');
    if(command)return {kind:'archive',line,actor,record:reference(command[3]!,[actor],prior,line),archived:command[2]==='归档'};
    const record=update![3]?reference(update![3],[actor],prior,line):one(prior.flatMap(p=>p.kind==='create'&&p.actor===actor?[p.record]:[]),line,'该账号名下待修改的记录');
    return {kind:'modify',line,actor,record,via:update![2]==='通过接口'?'api':'form',fields:changes(update![4]!,line,true)};
  }
  deny(line,'没有完整识别本句。请写明角色、页面和期望，或单列未支持的条件');
}

export function parseBusinessText(source:BusinessSource):BusinessIR{
  const steps:BusinessStep[]=[];
  for(const [index,s] of source.lines.entries())steps.push(readClause(s,index+1,steps));
  return readBusinessIR({version:1,steps},source.lines.length);
}
