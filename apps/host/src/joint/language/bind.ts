import type {
  LanguagePlan, LabAction, LabCatalog, LabEndpoint, LabMember, LabPerson, LabRecord,
  LabResource, LabValue, LabView, SyncPolicy
} from '@website-verification/contracts/joint';
import {readBusinessIR,type BusinessChannel,type BusinessField as Change,type BusinessStep} from '@website-verification/contracts/business-ir';
import type {BusinessSource} from './chinese.js';
import {deny,one} from './errors.js';
import {formRoutes} from './catalog.js';

// Vocabulary translates user terms, not applications. A candidate still has to
// match one real serializer, model field and route in the enrolled deployment.
const terms:Record<string,string[]>={
  标题:['title'],题目:['title'],名称:['name'],姓名:['name'],名字:['name'],
  描述:['description'],说明:['description'],内容:['content','body'],备注:['notes','note','remark'],
  网址:['url'],地址:['url','address'],链接:['url','link'],单价:['price'],摘要:['summary'],
  作者:['author'],搜索词:['search'],状态:['status','state'],类型:['type','kind'],
  未读:['unread','is_unread'],已读:['read','is_read'],共享:['shared','is_shared'],分享:['shared','is_shared'],
  归档:['archived','is_archived'],已归档:['archived','is_archived'],完成:['completed','is_completed','done'],
  置顶:['pinned','is_pinned'],公开:['public','is_public'],编号:['id']
};
const views:Record<string,string>={
  个人:'list',我的:'list',列表:'list',主页:'list',默认:'list',共享:'shared',分享:'shared',
  归档:'archived',已归档:'archived',收藏:'favorites',已完成:'completed',待处理:'pending',公开:'public'
};
function matches(r:LabResource,term:string){
  return (Object.hasOwn(terms,term)?terms[term]!:[term.toLowerCase()]).filter(f=>Object.hasOwn(r.fields,f));
}
function pick(catalog:LabCatalog,fields:Change[],label:string,line:number,steps:BusinessStep[]){
  const candidates=catalog.resources.filter(r=>fields.every(v=>matches(r,v.term).length>0));
  const named=catalog.resources.filter(r=>r.name.toLowerCase()===label.toLowerCase());
  if(!named.length&&candidates.length>1){
    // Only a write to this exact alias provides additional field evidence.
    // Never guess from a different record, permissions or route availability.
    const later=steps.flatMap(s=>s.kind==='modify'&&s.record===label&&s.line>line?s.fields:[]);
    const narrowed=candidates.filter(r=>later.every(f=>matches(r,f.term).length>0));
    if(narrowed.length===1)return narrowed[0]!;
    if(!narrowed.length)deny(line,'没有候选对象同时具备这条记录的创建和修改字段，请核对业务对象与字段名');
    const options=narrowed.slice(0,4).map(r=>r.name).join('、')+(narrowed.length>4?'等':'');
    deny(line,'业务对象与字段组合存在多个候选（'+options+'），请用匹配的模型名指代记录，或提供能区分对象的字段');
  }
  return one(named.length?named.filter(r=>candidates.includes(r)):candidates,line,'业务对象与字段组合');
}
function datum(resource:LabResource,list:Change[],map:Map<string,string>,line:number){
  const output:Record<string,LabValue>={};
  for(const {term,value} of list){
    const key=one(matches(resource,term),line,'字段');
    const meta=resource.fields[key]!;
    if(Object.hasOwn(output,key))deny(line,'同一句不能重复指定同一字段');
    if(!meta.writable||/^(?:public|is_public|is_admin|is_staff|active|is_active|role|user|owner|author|id|permissions?|group|access)$/i.test(key))deny(line,'请求的字段不允许写入');
    if((meta.kind==='flag')!==(typeof value==='boolean'))deny(line,'文本字段和开关值类型不一致');
    if(meta.kind==='url'||/^(?:url|link|website)$/.test(key)){
      if(typeof value!=='string'||!/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.invalid\/[a-zA-Z0-9/_-]{1,80}$/.test(value))
        deny(line,'网址仅允许 https 和 .invalid 保留域名，请使用独立测试路径');
    }else if(typeof value==='string'&&/:\/\/|^\/\/|^javascript:|^data:/i.test(value))deny(line,'地址只能写在网址字段');
    output[key]=value;map.set(term,key);
  }
  return output;
}
function endpoint(r:LabResource,operation:string,method:LabEndpoint['method'],line:number){
  return one(r.endpoints.filter(e=>e.operation===operation&&e.method===method),line,'接口');
}
function view(catalog:LabCatalog,resource:LabResource,term:string,line:number):LabView{
  const name=term.replace(/(?:页面|页)$/u,'');
  const op=Object.hasOwn(views,name)?views[name]!:name.toLowerCase();
  const get=endpoint(resource,op,'GET',line);
  if(get.path.includes('{id}'))deny(line,'该接口不是列表');
  const suffix=get.path.replace(/\/$/,'').split('/').slice(op==='list'?-1:-2).join('/');
  const page=one(catalog.pages.filter(p=>p.replace(/\/$/,'').endsWith('/'+suffix)),line,'列表页面');
  return {name,page,api:get.path};
}
function form(catalog:LabCatalog,collection:LabView,create:boolean,line:number){
  return one(formRoutes(catalog.pages,collection.page,create),line,create?'新增页':'编辑页');
}

/** An unspecified write prefers a real create form or an update API.
 * Explicit channels and ambiguous routes must never silently fall back. */
function useApi(via:BusinessChannel,catalog:LabCatalog,r:LabResource,list:LabView,create:boolean){
  if(via!=='auto')return via==='api';
  return create?formRoutes(catalog.pages,list.page,true).length===0:
    r.endpoints.some(e=>e.operation==='partial_update'&&e.method==='PATCH');
}

// Two requirements about one unchanged view must be satisfiable together.
// A deliberately wrong (but unambiguous) count is still a valid test.
function consistencyCheck(){
  type Snapshot={visibility:Map<string,boolean>;count?:number};
  const views=new Map<string,Snapshot>();
  const options=new Set<string>();
  return (a:LabAction)=>{
    if(a.kind==='option'){
      const key=[a.role,a.page,a.option??a.preference].join('|');
      if(options.has(key))deny(a.line,'同一账号重复启用同一偏好，无法证明两次变化');
      options.add(key);
    }
    if(['create','modify','command','option','restart'].includes(a.kind))views.clear();
    if(a.kind!=='observe'&&a.kind!=='list')return;
    const key=a.role+'|'+a.view!.page+'|'+a.view!.api;
    const state:Snapshot=views.get(key)??{visibility:new Map()};
    if(a.kind==='observe'){
      const record=a.target!.from;
      if(state.visibility.has(record)&&state.visibility.get(record)!==a.visible)
        deny(a.line,'同一账号、同一页面和记录的可见要求相互矛盾');
      state.visibility.set(record,a.visible!);
    }
    if(a.expectCount!==undefined&&state.count!==undefined&&state.count!==a.expectCount)
      deny(a.line,'未发生业务变更，同一列表出现了两个不同的总数');
    state.count??=a.expectCount;
    if(state.count!==undefined&&state.count<[...state.visibility.values()].filter(Boolean).length)
      deny(a.line,'同一列表的总数小于要求可见的记录数');
    views.set(key,state);
  };
}

/** Adapter for the enrolled deployment. No execution detail from an IR
 * producer is trusted. All routes, field metadata and test users are local. */
export function bindBusinessIR(raw:unknown,source:BusinessSource,catalog:LabCatalog):LanguagePlan{
  const {text:input,lines}=source;
  const {steps}=readBusinessIR(raw,lines.length);
  const login=steps[0]!;
  if(login.kind!=='login')deny(1,'请声明登录角色');
  const people=login.actors.map((name,i):LabPerson=>({role:('user'+(i+1)) as LabMember,name,username:'jslab'+(i+1)}));
  const person=(name:string)=>people.find(p=>p.name===name)!;
  const actions:LabAction[]=[],records=new Map<string,LabRecord>(),bindings=new Map<string,string>();
  let resource:LabResource|undefined,display:string[]|undefined;
  let sync:SyncPolicy|undefined;
  const review=consistencyCheck();
  const add=(a:Omit<LabAction,'id'>)=>{
    if(actions.length>=62)deny(a.line,'拆分后动作过多，请分成两轮');
    const step={...a,id:'a'+(actions.length+1)};
    review(step);actions.push(step);
    return step;
  };
  for(const {name,role} of people)add({line:1,kind:'login',role,label:name+'登录并核对页面、接口和库中身份'});
  for(const step of steps.slice(1)){
    const {line}=step;
    const wording=lines[line-1]!.replace(/“[^”]*”/g,'');
    if(step.kind==='sharing'){
      const page=one(catalog.pages.filter(p=>/^\/settings\/(?:general|preferences|profile)\/?$/.test(p)),line,'个人设置页面');
      for(const p of step.actors.map(person))add({kind:'option',line,role:p.role,label:p.name+'在个人设置开启共享功能',page,preference:'sharing'});
      continue;
    }
    if(step.kind==='option'){
      const {label,section}=step;
      const segment=section.toLowerCase().replaceAll(' ','-');
      const page=one(catalog.pages.filter(p=>p.replace(/\/$/,'').endsWith('/settings/'+segment)),line,'设置页面');
      for(const p of step.actors.map(person)){
        add({kind:'option',line,role:p.role,label:p.name+'启用 '+label,page,option:label});
      }
      continue;
    }
    if(step.kind==='create'){
      const p=person(step.actor),label=step.record,fields=step.fields;
      if(!resource)resource=pick(catalog,fields,label,line,steps);
      else if(catalog.resources.some(r=>r!==resource&&r.name.toLowerCase()===label.toLowerCase()))
        deny(line,'同一方案只能核对一组原表和接口，请分别描述不同对象');
      const values=datum(resource,fields,bindings,line);
      if(!Object.values(values).some(x=>typeof x==='string'))deny(line,'新记录至少要有一个可核对的文本字段');
      const collection=view(catalog,resource,'个人',line);
      endpoint(resource,'retrieve','GET',line);
      const api=useApi(step.via,catalog,resource,collection,true);
      const channel=api?'通过接口':wording.match(/在(?:新增|新建|创建)页/u)?.[0]??'在新增页';
      const a=add({kind:'create',line,role:p.role,label:p.name+channel+'创建'+label,
        data:values,view:collection,...(api?{endpoint:endpoint(resource,'create','POST',line)}:{page:form(catalog,collection,true,line)})});
      const latest={label,from:a.id,author:p.role,values};
      a.target=latest;
      records.set(label,latest);
      continue;
    }
    if(!resource)deny(line,'请先明确谁通过接口或在新增页创建一条记录');
    if(step.kind==='compare'){
      if(step.sources.length!==3)deny(line,'此执行器要求页面、接口和数据库三方对照');
      const keys=step.fields.map(t=>{
        const key=t==='编号'||/^id$/i.test(t)?'id':one(matches(resource!,t),line,'三方字段');
        if(key!=='id'&&(resource!.fields[key]?.kind==='flag'||![...records.values()].every(row=>key in row.values)))
          deny(line,'指定的页面字段缺少明确初值，或仅在接口和原表可核对');
        bindings.set(t,key);return key;
      });
      if(!keys.includes('id')||keys.length<2||new Set(keys).size!==keys.length)deny(line,'三方对照至少应包含编号和一个明确的可见字段，字段不可重复');
      display=keys.filter(k=>k!=='id');continue;
    }
    if(step.kind==='restart'){
      add({kind:'restart',line,role:people[0]!.role,label:'重启同一测试实例，重新登录并核对全部账号'});continue;
    }
    if(step.kind==='tally'){
      const total=step.count;
      const counts=new Map(step.owners?.map(o=>[o.actor,o.count]));
      const owners=counts.size?Object.fromEntries(people.map(p=>[p.username,counts.get(p.name)!])):undefined;
      add({kind:'tally',line,role:people[0]!.role,label:'只读核对原表 '+total+' 条记录、已创建编号'+(owners?'和各账号名下的数量':''),
        expectCount:total,...(owners?{owners}:{})});continue;
    }
    if(step.kind==='denied'){
      const target=records.get(step.record)!,expectedStatus=step.status;
      for(const p of step.actors.map(person)){
        add({kind:'denied',line,role:p.role,label:p.name+'访问'+target.label+'的详情接口应被拒绝'+(expectedStatus?'并返回 '+expectedStatus:''),
          ...(expectedStatus?{expectedStatus}:{}),target,endpoint:endpoint(resource,'retrieve','GET',line)});
      }continue;
    }
    if(step.kind==='watch'){
      const last=actions.at(-1)!;
      const keys=matches(resource,step.term);
      if(!keys.length&&step.term==='名字'&&last.data&&Object.keys(last.data).length===1&&'title' in last.data)keys.push('title');
      const key=one(keys,line,'同步字段');
      if(sync||last.kind!=='modify'||last.endpoint?.method!=='PATCH'||last.line!==line-1||!last.data||!(key in last.data)||
        typeof last.data[key]!=='string')deny(line,'保留页要求请紧跟一次接口文本修改，每份方案允许一处');
      const p=person(step.actor);
      const seen=new Map<string,LabAction>();
      for(const a of actions.slice(0,-1)){
        if(a.kind==='restart')seen.clear();
        else if(a.role===p.role&&a.kind==='observe'&&a.target?.from===last.target!.from)seen.set(a.view!.page,a);
      }
      const previous=step.view?seen.get(view(catalog,resource,step.view,line).page):
        one([...seen.values()].filter(a=>a.visible),line,'需要保留的可见页面');
      if(!previous?.visible||previous.target!.values[key]===last.data[key]||previous.target!.values[key]===undefined)
        deny(line,'先明确该账号在此页可见的旧记录，且修改前后值须不同');
      const held=previous.view!;
      sync=step.policy;
      last.id='change';
      const prior=actions.slice(actions.indexOf(previous)+1,-1);
      if(prior.some(a=>a.kind==='restart'||(a.target?.from===last.target!.from&&a.kind!=='observe'&&a.kind!=='denied')))
        deny(line,'保留页面之前出现了重启或另一次修改，请在修改前重新说明可见记录');
      last.watch={role:p.role,view:held,line,field:key,from:previous.id};
      bindings.set(step.term,key);
      continue;
    }
    if(step.kind==='list'){
      const v=view(catalog,resource,step.view,line);
      for(const p of step.actors.map(person)){
        add({kind:'list',line,role:p.role,label:p.name+'的'+v.name+'页应'+(step.count?'有 '+step.count+' 条':'为空'),view:v,expectCount:step.count});
      }
      continue;
    }
    if(step.kind==='isolation'){
      // Expand at this point in the scenario, before any later writes. A
      // negative-only requirement says nothing about the owner's list size.
      const personal=view(catalog,resource,step.view,line);
      const targets=[...records.values()];
      for(const p of people){
        const exact=step.mode==='exact';
        const count=targets.filter(t=>t.author===p.role).length;
        for(const target of targets){
          const visible=target.author===p.role;
          if(visible&&!exact)continue;
          add({kind:'observe',line,role:p.role,view:personal,target,visible,
            label:p.name+'在个人页'+(visible?'可见':'不可见')+target.label,...(exact?{expectCount:count}:{})});
        }
      }
      continue;
    }
    if(step.kind==='observe'){
      const target=records.get(step.record)!;
      const {visible,count}=step;
      const pages=step.views.map(t=>view(catalog,resource!,t,line));
      if(count!==undefined&&(count>50||visible&&!count)||new Set(pages.map(v=>v.page)).size!==pages.length)deny(line,'请核对是否有矛盾、重复或超出 50 条的列表要求');
      for(const p of step.actors.map(person))for(const v of pages){
        add({kind:'observe',line,role:p.role,label:p.name+'在'+v.name+'页'+(visible?'可见':'不可见')+target.label,
          view:v,target,visible,...(count===undefined?{}:{expectCount:count})});
      }
      continue;
    }
    if(step.kind==='archive'||step.kind==='modify'){
      const p=person(step.actor),old=records.get(step.record)!;
      const command=step.kind==='archive';
      const data=datum(resource,command?[{term:'归档',value:step.archived}]:step.fields,bindings,line);
      if(Object.keys(data).some(k=>old.values[k]===data[k]))deny(line,'修改后的值与已声明的原值相同，不能证明发生了变更');
      const target={...old,values:{...old.values,...data}};
      const collection=view(catalog,resource,'个人',line);
      const api=command||useApi(step.via,catalog,resource,collection,false);
      const op=command?(step.archived?'archive':'unarchive'):'partial_update';
      const verb=command?(step.archived?'归档':wording.includes('恢复归档')?'恢复归档':'取消归档'):'';
      const ep=api?endpoint(resource,op,command?'POST':'PATCH',line):undefined;
      add({kind:command?'command':'modify',line,role:p.role,label:p.name+(command?'通过接口'+verb:api?'通过接口修改':'在编辑页修改')+target.label,
        target,data,...(ep?{endpoint:ep}:{page:form(catalog,collection,false,line)})});
      records.set(target.label,target);continue;
    }
    deny(line,'当前执行器不支持该步骤');
  }
  if(!resource||!display)deny(lines.length,'末句请写明页面、接口和数据库应一致的字段');
  const reads=actions.filter(a=>a.kind==='observe');
  if(!reads.some(a=>a.visible)||!reads.some(a=>a.target?.author!==a.role)||
    new Set(reads.map(a=>a.view!.page).concat(actions.filter(a=>a.page&&a.kind!=='option').map(a=>a.page!))).size<2)
    deny(0,'请包含跨账号检查、至少一次正向显示和两个不同的业务页面');
  if(people.some(p=>!actions.some(a=>a.role===p.role&&!['login','option','restart','tally'].includes(a.kind))))
    deny(0,'每个角色都需要至少一次实际业务操作或观察');
  if(actions.at(-1)!.kind==='restart')deny(lines.length-1,'重启后请再核对原记录');
  for(const a of actions){
    if(a.preference==='sharing'&&!matches(resource,'共享').some(k=>resource!.fields[k]?.kind==='flag'))deny(a.line,'未找到可共享的业务对象');
    if(a.target&&a.kind==='observe'&&display.some(k=>!Object.hasOwn(a.target!.values,k)))deny(a.line,'本次观察前未声明全部展示字段的预期值');
    if(a.watch&&!display.includes(a.watch.field))deny(a.watch.line,'时限要求中的变更字段也须列入三方对照');
  }
  return {site:'language',version:2,text:input,lines,people,resource,login:catalog.login,userTable:catalog.userTable,csrf:catalog.csrf,
    display,actions,sync:sync??{mode:'refresh'},bindings:[...bindings].map(([term,field])=>({term,field}))};
}
