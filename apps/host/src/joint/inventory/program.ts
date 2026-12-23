import type {Expr,Json,RuleContract,TemplateSpec,ToolAction} from '@website-verification/contracts';
import type {InventoryPlan,JointRun,JointRole,JointStage} from '@website-verification/contracts/joint';
import {digest} from '../../projects/inspect.js';
import {field,type JointProgram} from '../program.js';

export function inventoryProgram(plan:InventoryPlan):JointProgram{
  const [,balance,submit,repeat,forbid,decision]=plan.ir.steps;
  const actors=Object.fromEntries(plan.people.map(p=>[p.role,p.username]));
  const stages:JointStage[]=[],steps:TemplateSpec['steps']=[],assertions:TemplateSpec['assertions']=[];
  let stage:JointStage;
  const group=(id:string,label:string)=>{stage={id,label,steps:[],conditions:[]};stages.push(stage);};
  function act(id:string,role:JointRole,label:string,operationId=id,bind=false){
    const reject=id==='forbid';
    stage.steps.push({id,role,label,...(bind?{from:'submit'}:{}),...(reject?{reject:true}:{})});
    const bindings:Record<string,Expr>=bind?{origin:{op:'const',value:'submit'}}:{};
    steps.push({stepId:id,actorRef:role,operationId,checkId:stage.id,bindings,output:id,
      ...(reject?{expectedAcceptance:'rejected'}:{})});
  }
  type Pair=[string,Json|ReturnType<typeof field>];
  function test(id:string,title:string,pairs:Pair[]){
    const args=pairs.map(([path,v]):Expr=>({op:'eq',args:[field(path),
      v&&typeof v==='object'&&'op' in v&&v.op==='field'?v as ReturnType<typeof field>:{op:'const',value:v as Json}]}));
    stage.conditions.push({id,title});
    assertions.push({id,checkId:stage.id,expr:{op:'all',args}});
  }
  group('access','第 1 句 · 三个账号与独立会话');
  for(const p of plan.people){
    const id='login_'+p.role;
    act(id,p.role,p.name+'登录并核对三方身份','login');
    test('identity_'+p.role,p.name+'的身份与分配角色一致',[
      [id+'.web',p.username],[id+'.api',p.username],[id+'.database',p.username],[id+'.userId',p.username]]);
  }
  const lanes=['web','api','db'];
  const each=(id:string,key:string,v:Pair[1]):Pair[]=>lanes.map(k=>[id+'.'+k+'.'+key,v]);
  group('initial','第 2 句 · 核对期初库存');
  act('initial','user1','读取库存和初始申请总数');
  test('initialStock','期初库存为 '+balance.before,each('initial','stock',balance.before));
  test('initialCount','本次实例尚无申请',each('initial','count',0));
  function reconcile(id:string,state:string,stock:number){
    const ledger=id+'.db';
    test(id+'_count','页面、接口和数据库中只有一笔申请',each(id,'count',repeat.total));
    test(id+'_id','三方编号均与本轮提交编号相同',each(id,'id',field(id+(id==='submit'?'.id':'.bound'))));
    test(id+'_owner','原申请人和数量不变',[...each(id,'owner',actors.user1!),...each(id,'quantity',submit.quantity)]);
    test(id+'_state','状态为'+state,[...each(id,'state',state)]);
    test(id+'_stock','库存应为 '+stock,each(id,'stock',stock));
    test(id+'_agreement','三方回读整条记录相同',[[id+'.web',field(ledger)],[id+'.api',field(ledger)]]);
  }
  group('creation','第 3 句 · 申请人从页面提交');
  act('submit','user1','提交'+submit.record+'，数量 '+submit.quantity);
  test('created','服务创建了唯一编号并保留请求键',[['submit.code',201],['submit.keyMatches',true],['submit.id',field('submit.db.id')]]);
  reconcile('submit',submit.state,balance.before);
  group('idempotence','第 4 句 · 同一请求重发一次');
  act('repeat','user1','按原内容和原请求编号再提交一次','repeat',true);
  test('singleSubmission','重发返回原编号，原请求键只出现一次',[
    ['repeat.code',200],['repeat.id',field('repeat.bound')],['repeat.keyMatches',true]]);
  reconcile('repeat',submit.state,balance.before);
  group('permission','第 5 句 · 验证无权限操作');
  act('forbid','user3','尝试'+forbid.decision+'同一笔申请，由申请人复查','forbid',true);
  test('denied','非审批人收到 '+forbid.status,[['forbid.code',forbid.status]]);
  reconcile('forbid',submit.state,balance.before);
  group('decision','第 6 句 · 审批与库存守恒');
  act('decide','user2','在审批页'+decision.decision+'原申请，读取同一编号','decide',true);
  test('decided','审批回执编号与原申请一致',[['decide.code',200],['decide.id',field('decide.bound')]]);
  reconcile('decide',decision.state,decision.after);
  group('reread','第 7 句 · 申请人重新读取');
  act('confirm','user1','刷新申请人页面，独立回读接口和 SQLite','confirm',true);
  reconcile('confirm',decision.state,decision.after);
  test('integrity','数据库完整性正常',[['confirm.integrity','ok']]);
  const ruleRef={id:'inventory-observation',version:2};
  const operations=[...new Set(steps.map(x=>x.operationId))];
  const spec:TemplateSpec={id:ruleRef.id,revision:2,ruleRef,parameters:{source:digest(plan.text),binding:digest(plan)},
    checks:stages.map(s=>s.id),steps,assertions,requiredCapabilities:operations,
    evidenceRequirements:{identityVerified:true,queryComplete:true,acceptanceKnown:true,evidenceRefs:true},
    limits:{maxActions:64,actionTimeoutMs:30000,runTimeoutMs:300000}};
  const rule:RuleContract={...ruleRef,confirmation:'confirmed',source:'local-inventory-v2',
    preconditions:['独立的领料测试实例与三种角色'],expectedChanges:plan.lines,
    invariants:['同单号、同申请人、同数量，审批决定与库存变化保持一致'],completionDeadline:300000};
  const definition:Omit<JointProgram,'planHash'>={actors,stages,spec,rule,capabilities:{
    actorRefs:Object.keys(actors),operations,expressions:['field','const','eq','all']}};
  return {...definition,planHash:digest(definition)};
}

/** Only an observed, single successful creation by the logged-in applicant
 * may supply the target ID. A plan, replay or model cannot choose it. */
export function inventoryId(action:ToolAction,run:JointRun){
  if(!['repeat','forbid','decide','confirm'].includes(action.stepId)){
    if(action.bindings.origin!==undefined)throw new Error('JOINT_BINDING');
    return;
  }
  const all=run.receipts.filter(x=>x.step==='submit');
  const source=all[0],initial=run.receipts.find(x=>x.step==='login_user1'&&x.role==='user1');
  const id=source?.result.id,account=run.actors.user1;
  if(action.bindings.origin!=='submit'||all.length!==1||source?.role!=='user1'||!source.complete||source.error||
    !initial?.complete||initial.error||initial.acceptance!=='accepted'||!source.identity||!account||
    source.acceptance!=='accepted'||source.result.code!==201||source.result.keyMatches!==true||
    ![source.identity.web,source.identity.api,source.identity.database,source.identity.userId,initial.identity?.userId].every(x=>x===account)||
    typeof id!=='number'||!Number.isSafeInteger(id)||id<1||!['web','api','db'].every(key=>{
      const r=source.result[key] as Record<string,unknown>|undefined;
      return r?.id===id&&r?.owner===account&&r?.count===1;
    }))throw new Error('JOINT_BINDING');
  return {from:'submit',id};
}
