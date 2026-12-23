import type {Expr,FieldExpr,Json,RuleContract,TemplateSpec,ToolAction} from '@website-verification/contracts';
import {syncLabel,type JointReceipt,type JointRun,type JointStage,type LanguagePlan,type LabAction} from '@website-verification/contracts/joint';
import {digest} from '../../projects/inspect.js';
import {field,type JointProgram} from '../program.js';

type Term=[string,Json|FieldExpr];
const limits=()=>new Error('JOINT_LANGUAGE|0|生成结果超过 16 阶段、64 条条件或单项字段上限，请分开验收');
function groupKind(a:LabAction){
  if(a.watch)return 'synchronize';
  if(a.kind==='login'||a.kind==='option')return 'access';
  if(a.kind==='denied'||a.kind==='restart')return a.kind;
  return 'business';
}

export function compileLanguage(plan:LanguagePlan):JointProgram{
  const stages:JointStage[]=[],steps:TemplateSpec['steps']=[],assertions:TemplateSpec['assertions']=[];
  const actors=Object.fromEntries(plan.people.map(p=>[p.role,p.username]));
  let last='',stage:JointStage|undefined;
  for(const a of plan.actions){
    const section=groupKind(a);
    if(!stage||section!==last||stage.steps.length>=6||section==='business'&&stage.steps.length>1&&a.kind!=='observe'){
      stage={id:a.watch?'synchronize':'stage'+(stages.length+1),label:'',steps:[],conditions:[]};
      stages.push(stage);last=section;
    }
    const id=a.id,from=a.kind==='create'?undefined:a.target?.from,ref=a.kind==='create'?'.id':'.bound';
    const reject=a.kind==='denied';
    stage.steps.push({id,role:a.role,label:'第 '+a.line+' 句 · '+a.label+(a.watch?'，按第 '+a.watch.line+' 句核对保留页':''),
      ...(from?{from}:{}),...(reject?{reject:true as const}:{})});
    steps.push({stepId:id,actorRef:a.role,operationId:a.kind,checkId:stage.id,
      bindings:from?{origin:{op:'const',value:from}}:{},output:id,...(reject?{expectedAcceptance:'rejected' as const}:{})});
    const test=(title:string,...terms:Term[])=>{
      const current=id+'_'+(stage!.conditions.length+1);
      if(terms.length<1||terms.length>32)throw limits();
      const args=terms.map(([k,v]):Expr=>({op:'eq',args:[field(id+'.'+k),
        v&&typeof v==='object'&&'op' in v&&v.op==='field'?v as FieldExpr:{op:'const',value:v as Json}]}));
      const caption='第 '+(a.watch&&title.startsWith('保留页')?a.watch.line:a.line)+' 句 · '+title;
      stage!.conditions.push({id:current,title:caption});
      assertions.push({id:current,checkId:stage!.id,expr:{op:'all',args}});
    };
    const username=actors[a.role]!;
    if(a.kind==='login'){
      test(username+' 使用独立会话，页面、接口和原表身份一致',['web',username],['api',username],['database',username]);
    }else if(a.kind==='option'){
      test(a.label+'，重新打开设置后仍已勾选',['selected',true],['persisted',true]);
    }else if(a.kind==='list'){
      test(a.label+'，核对完整列表、编号和原表记录',['webCount',a.expectCount!],['apiCount',a.expectCount!],
        ['webIds',field(id+'.apiIds')],['allCreated',true]);
    }else if(a.kind==='tally'){
      const terms:Term[]=[['total',a.expectCount!],['allCreated',true]];
      if(a.owners)terms.push(['owners',a.owners]);
      test(a.label,...terms);
    }else if(a.kind==='restart'){
      test('原库重启后，所有账号重新登录，身份、原记录与完整性检查通过',
        ['identities',plan.people.map(p=>p.username)],['snapshotAfter',field(id+'.snapshotBefore')],['integrity','ok']);
    }else{
      const record=a.target!;
      const stored:Term[]=[['stored.id',field(id+ref)],['owner',actors[record.author]!],['values',record.values]];
      if(a.kind==='denied'){
        if(a.expectedStatus)stored.push(['status',a.expectedStatus]);
        test(a.label+'，无业务字段返回且原表不变',['denied',true],['disclosed',false],['unchanged',true],...stored);
      }else if(a.kind==='observe'){
        const list:Term[]=[['webIds',field(id+'.apiIds')],['webVisible',a.visible!],['apiVisible',a.visible!]];
        if(a.expectCount!==undefined)list.push(['webCount',a.expectCount],['apiCount',a.expectCount]);
        test(a.label+'，核对完整列表、数量和业务编号',...list);
        test('页面和接口遵循可见范围，记录归属和原表业务值符合预期',...stored,
          ['web',a.visible?field(id+'.db'):null],['api',a.visible?field(id+'.db'):null],
          ['apiValues',a.visible?record.values:null]);
      }else{
        const write:Term[]=[['accepted',true],['detail',field(id+'.stored')]];
        if(a.kind==='create'){
          write.push(['fresh',true],['added',1]);
          if(!a.endpoint)write.push(['web',field(id+'.db')]);
        }
        test(a.label+'，写入回执、详情接口与原表指向同一编号',...write);
        test('原表字段逐项符合要求，业务归属正确',...stored);
        if(a.watch){
          test('保留页在'+syncLabel(plan.sync)+'条件下与接口和原表同时一致',
            ['web',field(id+'.db')],['api',field(id+'.db')],['webIds',field(id+'.apiIds')],['apiValues',record.values]);
        }
      }
    }
  }
  if(stages.length>16||assertions.length>64)throw limits();
  for(const s of stages){
    const batch=s.steps.map(x=>plan.actions.find(a=>a.id===x.id)!);
    const start=batch[0]!,end=batch.at(-1)!;
    const lastLine=end.watch?.line??end.line;
    const section=groupKind(start);
    const topic=section==='access'?'登录与偏好':section==='denied'?'访问范围':section==='restart'?'重启与回读':
      section==='synchronize'?'跨账号同步':start.label;
    s.label=(start.line===lastLine?'第 '+start.line:'第 '+start.line+'–'+lastLine)+' 句 · '+topic;
  }
  const ruleRef={id:'language-observation',version:2};
  const operations=[...new Set(steps.map(x=>x.operationId))];
  const spec:TemplateSpec={id:ruleRef.id,revision:2,ruleRef,parameters:{source:digest(plan.text),binding:digest(plan)},
    checks:stages.map(g=>g.id),steps,assertions,requiredCapabilities:operations,
    evidenceRequirements:{identityVerified:true,queryComplete:true,acceptanceKnown:true,evidenceRefs:true},
    limits:{maxActions:64,actionTimeoutMs:30000,runTimeoutMs:300000}};
  const rule:RuleContract={...ruleRef,confirmation:'confirmed',source:'language-local-v2',
    preconditions:['已登记的隔离副本和独立合成账号'],expectedChanges:plan.lines,
    invariants:['同一条目标记录的主键、创建者和未修改字段不变'],completionDeadline:300000};
  const definition:Omit<JointProgram,'planHash'>={actors,stages,rule,spec,capabilities:{actorRefs:Object.keys(actors),operations,expressions:['field','const','eq','all']}};
  return {...definition,planHash:digest(definition)};
}

export function languageId(action:ToolAction,run:JointRun):JointReceipt['link']{
  if(run.plan.site!=='language')throw new Error('JOINT_BINDING');
  const plan=run.plan;
  const step=plan.actions[run.receipts.length],from=action.bindings.origin;
  if(!step||step.id!==action.stepId||step.role!==action.actorRef||step.kind!==action.operationId||
    (step.kind==='create'?undefined:step.target?.from)!==from)throw new Error('JOINT_BINDING');
  if(from===undefined)return;
  const source=plan.actions.find(s=>s.id===from&&s.kind==='create');
  const entries=run.receipts.filter(r=>r.step===from),r=entries[0],id=r?.result.id;
  const user=source&&run.actors[source.role];
  const initial=run.receipts.find(r=>r.role===source?.role&&plan.actions.find(s=>s.id===r.step)?.kind==='login');
  const seen=run.receipts.filter(r=>plan.actions.some(a=>a.id===r.step&&a.kind==='create')&&r.result.id===id);
  if(!source||!r||seen.length!==1||entries.length!==1||!user||!r.complete||r.error||r.acceptance!=='accepted'||
    r.role!==source.role||step.target?.author!==source.role||step.target.label!==source.target?.label||
    !r.identity||[r.identity.web,r.identity.api,r.identity.database,r.result.owner].some(x=>x!==user)||
    !initial?.complete||initial.acceptance!=='accepted'||initial.identity?.userId!==r.identity.userId||
    !Number.isSafeInteger(r.identity.userId)||typeof id!=='number'||!Number.isSafeInteger(id)||id<=0||
    r.result.fresh!==true||r.result.added!==1||!r.result.accepted||
    (r.result.detail as {id?:unknown})?.id!==id||(r.result.stored as {id?:unknown})?.id!==id)
    throw new Error('JOINT_BINDING');
  return {from:source.id,id};
}
