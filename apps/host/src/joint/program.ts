import type {CapabilitySet, Expr, FieldExpr, Json, RuleContract, TemplateSpec} from '@website-verification/contracts';
import {jointSites,syncLabel,type JointPlan,type JointRole,type JointStage} from '@website-verification/contracts/joint';
import {containsSecret} from '../discovery/index.js';
import {digest} from '../projects/inspect.js';

function exact(obj:unknown,keys:string[]):obj is Record<string,unknown>{
  return !!obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join('|')===keys.sort().join('|');
}
function text(v:unknown):v is string {
  return typeof v==='string'&&v.trim()===v&&!/\s{2}/u.test(v)&&/^[\p{L}\p{N} ，。（）【】、-]{1,60}$/u.test(v)
    &&!containsSecret(v)&&!/evaluation_?label|expectedanswer|answerfile|defect_?switch|answerdir|groundtruth/i.test(v);
}
export function parsePlan(input:unknown):JointPlan{
  if(exact(input,['version','site','actor','before','after','sync'])){
    const {version,site,actor,before,after,sync}=input;
    if(version===1&&typeof site==='string'&&Object.hasOwn(jointSites,site)&&
       (actor==='owner'||site==='gitea'&&actor==='writer'||site!=='gitea'&&actor==='other')&&text(before)&&text(after)&&before!==after&&
       (site!=='status-ticket'||after==='closed')&&
       (exact(sync,['mode'])&&(sync.mode==='immediate'||sync.mode==='refresh')||
        exact(sync,['mode','ms'])&&sync.mode==='within'&&typeof sync.ms==='number'&&Number.isSafeInteger(sync.ms)&&sync.ms>=500&&sync.ms<=15000)){
      return {version,site:site as JointPlan['site'],actor,before,after,
        sync:sync.mode==='within'?{mode:'within',ms:sync.ms as number}:{mode:sync.mode as 'immediate'|'refresh'}};
    }
  }
  throw new Error('JOINT_PLAN');
}
type Term=[path:string,expected:Json|FieldExpr];
export function field(s:string):FieldExpr{
  const [name,...path]=s.split('.');
  return {op:'field',var:name!,path};
}
export const giteaUsers={owner:'jsowner',writer:'jswriter',reader:'jsreader',outside:'jsoutside'} as const;
export const sampleUsers={owner:'jsowner',other:'jsother'} as const;
export const sampleId=(actor:JointRole)=>'participant-'+actor;
export const controlTitle='对照工单 保留原始信息';
export const note='核对完成 地址已确认';
export const description='提交后保留正文和原始作者';

/** The workbench supplies values and a policy, never executable steps. Each stage
 * has its own core variables. Only an identified creation receipt can export an ID. */
export function compileJoint(plan:JointPlan){
  const stages:JointStage[]=[],steps:TemplateSpec['steps']=[],assertions:TemplateSpec['assertions']=[];
  let stage:JointStage;
  function group(id:string,label:string){
    stage={id,label,steps:[],conditions:[]};stages.push(stage);
  }
  function step(id:string,role:JointRole,label:string,from?:string,reject=false,op=id){
    if(from&&!steps.some(s=>s.stepId===from&&['submit','control'].includes(from)))throw new Error('JOINT_BINDING');
    stage.steps.push({id,role,label,...(from?{from}:{}),...(reject?{reject:true as const}:{})});
    const bindings:Record<string,Expr>=from?{origin:{op:'const',value:from}}:{};
    steps.push({stepId:id,actorRef:role,operationId:op,checkId:stage.id,bindings,output:id,...(reject?{expectedAcceptance:'rejected' as const}:{})});
  }
  function test(id:string,title:string,...terms:Term[]){
    stage.conditions.push({id,title});
    const args=terms.map(([path,value]):Expr=>({op:'eq',args:[field(path),
      value&&typeof value==='object'&&'op' in value&&value.op==='field'?value as FieldExpr:{op:'const',value:value as Json}]}));
    assertions.push({id,checkId:stage.id,expr:{op:'all',args}});
  }
  const {site,actor,before,after}=plan;
  const actors=site==='gitea'?giteaUsers:sampleUsers;
  group('access','登录与身份核对');
  for(const [role,name] of Object.entries(actors)){
    const id='login_'+role;
    step(id,role as JointRole,'登录独立会话并查验身份',undefined,false,'login');
    test('account_'+role,name+' 的页面、接口和数据库身份一致',[id+'.web',name],[id+'.api',name],[id+'.database',name]);
  }
  if(site==='gitea'){
    const handler=actor==='owner'?'owner':'writer',assignee=giteaUsers[handler];
    step('roles','owner','读取私有仓库权限和初始记录');
    test('private','确认私有空仓库与三种权限',['roles.private',true],['roles.count',0],
      ['roles.owner',[true,true,true]],['roles.writer',[true,true,false]],['roles.reader',[true,false,false]]);
    test('initialMembers','协作表只含最初的两个成员',['roles.members',[[giteaUsers.reader,1],[giteaUsers.writer,2]]]);

    function detail(key:string,role:JointRole,label:string,title:string,state:string,assigned=true,commented=true,source='submit'){
      step(key,role,label,source,false,'detail');
      const v=(path:string)=>key+'.'+path;
      const author=source==='submit'?giteaUsers.reader:giteaUsers.owner;
      test(key+'Data','接口记录符合预期且编号取自创建回执',[v('api.id'),field(v('bound'))],
        [v('api.title'),title],[v('api.state'),state],[v('api.author'),author],[v('api.body'),description],
        [v('api.assignees'),assigned?[assignee]:[]],[v('api.comments'),commented?[[giteaUsers.reader,note]]:[]]);
      test(key+'Page','详情页的编号、标题、正文、作者、状态、处理人及评论与接口一致',[v('web'),field(v('api'))]);
      test(key+'Storage','数据库原表、工单主键、评论编号与接口逐项一致',
        [v('db'),field(v('api'))],[v('dbKey'),field(v('apiKey'))],[v('dbComments'),field(v('apiComments'))],
        [v('storedCount'),commented?1:0],[v('apiCount'),field(v('storedCount'))]);
    }

    group('create','建立对照记录并从页面提单');
    step('control','owner','通过接口新建独立对照工单');
    test('controlCreated','对照工单创建成功',['control.status',201],['control.title',controlTitle]);
    step('submit','reader','从仓库列表进入新建页并提交');
    test('submitted','跳转后的标题、网址编号与详情编号相符',['submit.title',before],['submit.headingId',field('submit.id')]);
    detail('created','reader','按新工单编号读取详情、接口和数据表',before,'open',false,false);
    test('totals','两条记录均打开，编号不重复',['created.counts',[2,0]],['created.stored',field('created.counts')],['created.distinct',2]);

    group('hidden','非成员访问范围');
    step('blockedPage','outside','对照私有仓库与工单详情的未授权页面','submit',true);
    step('blockedApi','outside','对照私有仓库与工单的未授权接口','submit',true);
    test('hiddenWeb','两页均返回 404，排除相同的错误提示后未发现工单内容',['blockedPage.referenceStatus',404],['blockedPage.status',404],['blockedPage.exposed',false]);
    test('hiddenApi','仓库和工单接口均返回 404 且未暴露工单内容',['blockedApi.referenceStatus',404],['blockedApi.status',404],['blockedApi.exposed',false]);

    group('restricted','只读协作者的操作边界');
    step('denyEdit','reader','尝试修改他人对照工单的标题','control',true);
    test('noWrite','接口拒绝对他人工单的修改',['denyEdit.status',403]);

    group('protect','核对拒绝后的记录');
    detail('protected','reader','回读对照工单',controlTitle,'open',false,false,'control');
    test('noTrace','没有编辑控件或新增历史',['protected.edit',false],['protected.action',''],['protected.events',[]]);

    group('claim','分派处理人和个人列表');
    step('assign',handler,'通过接口认领目标工单','submit');
    test('claimResponse','认领回执指向原工单及所选处理人',['assign.id',field('assign.bound')],['assign.assignees',[assignee]]);
    detail('claimed','reader','查看认领后的工单',before,'open',true,false);
    step('assignedList',handler,'打开个人待办','submit');
    step('createdList','reader','打开本人提交列表','submit');
    test('assignedTo','待办筛选生效且仅含目标工单',['assignedList.filter','assigned'],['assignedList.ids',field('assignedList.target')],['assignedList.titles',[before]]);
    test('filedBy','提交列表与处理人列表指向同一工单',['createdList.filter','created_by'],['createdList.items',field('assignedList.items')]);

    group('comment','追加评论与翻页核对');
    step('comment','reader','在详情页提交评论','submit');
    test('posted','评论提交成功并显示原作者',['comment.comments',[[giteaUsers.reader,note]]]);
    detail('noted',handler,'核对评论及处理人',before,'open');
    step('pages','reader','接口每页一条，并对照仓库列表和数据库','submit');
    test('pagesComplete','分页总数、每页大小与下一页标记相符',['pages.total',2],['pages.sizes',[1,1]],['pages.next',[true,false]],['pages.unique',2]);
    test('pageContent','分页内容与仓库列表、原表相同',['pages.api',field('pages.web')],['pages.db',field('pages.web')],['pages.counts',[2,0]]);

    group('hold','提交者保留三个标签页');
    step('hold','reader','保持详情、打开列表和关闭列表不刷新','submit');
    test('holdState','变更前页面、接口和数据库均指向打开的工单',['hold.web',field('hold.api')],['hold.api',field('hold.db')],
      ['hold.web.id',field('hold.bound')],['hold.web.title',before],['hold.web.state','open']);
    test('holdList','变更前页面、接口列表和数据库计数正确',['hold.open',field('hold.dbOpen')],['hold.closed',[]],['hold.tabs',[[2,0],[2,0]]],
      ['hold.apiLists',field('hold.dbLists')],['hold.apiCounts',[2,0]],['hold.counts',[2,0]],['hold.stored',[2,0]]);

    group('synchronize','跨页面同步 · '+syncLabel(plan.sync));
    step('change',handler,'通过接口改名并关闭，核对提交者保留的三个页面','submit');
    test('serverState','写入回执、接口详情、两个接口列表与原表的编号、标题、状态和计数一致',
      ['change.api.id',field('change.bound')],['change.api.title',after],['change.api.state','closed'],
      ['change.api',field('change.db')],['change.saved',field('change.api')],['change.counts',[1,1]],
      ['change.apiLists',field('change.dbLists')],['change.apiCounts',field('change.counts')],['change.stored',field('change.counts')]);
    test('sameDetail','详情页显示新标题、状态与原编号',['change.web',field('change.api')]);
    test('sameOpen','打开列表与数据库一致，仅余对照工单',['change.open',field('change.dbOpen')],['change.openTitles',[controlTitle]]);
    test('sameClosed','关闭列表与数据库一致，标题已更新',['change.closed',field('change.dbClosed')],['change.closedTitles',[after]]);
    test('sameTabs','两个列表的打开与关闭计数均已同步',['change.tabs',[[1,1],[1,1]]]);

    group('resume','重新打开和再次关闭');
    detail('done','reader','重新访问目标工单，独立核对写入结果',after,'closed');
    step('resume',handler,'从接口重新打开','submit');
    test('reopened','重开回执保留编号',['resume.state','open'],['resume.id',field('resume.bound')]);
    detail('again','owner','跨账号查看重开后的工单',after,'open');
    test('restoreCounts','重开后仓库恢复两条打开记录',['again.counts',[2,0]],['again.stored',field('again.counts')]);
    step('close',handler,'从打开列表进入详情并点击关闭','submit');
    test('closed','页面关闭后提供重开操作',['close.state','closed'],['close.action','reopen'],['close.id',field('close.bound')]);
    step('lists','reader','按状态核对两个列表、接口和原表','submit');
    test('closedFilter','两个筛选器返回的编号、标题和计数准确',['lists.web',field('lists.api')],['lists.db',field('lists.api')],['lists.counts',[1,1]],
      ['lists.closedId',field('lists.bound')],['lists.openTitle',controlTitle]);

    group('grant','同一会话追加只读权限');
    step('grant','owner','授予原非成员只读权限');
    test('grantSuccess','授权成功',['grant.status',204]);
    detail('admitted','outside','原非成员使用保留的会话重新读取',after,'closed');
    test('newRole','新成员仅有读取权限且不能编辑或重开',['admitted.flags',[true,false,false]],['admitted.edit',false],['admitted.action',''],
      ['admitted.members',[[giteaUsers.outside,1],[giteaUsers.reader,1],[giteaUsers.writer,2]]]);

    group('restart','重启服务后重新登录');
    step('restart','owner','停止旧进程、重启服务并用新会话登录');
    test('restartProof','服务正常关闭，数据库完整，四个账号重新登录',['restart.code',0],['restart.integrity','ok'],['restart.users',Object.values(giteaUsers)]);
    detail('persist','outside','重启后新成员回读目标工单',after,'closed');
    test('finalCounts','仓库统计、数据库原表和唯一记录数一致',['persist.stored',[1,1]],['persist.counts',[1,1]],['persist.distinct',2]);
    test('eventHistory','保留认领、评论、改名、关闭、重开和再次关闭的操作者及顺序',
      ['persist.events',[[9,assignee],[0,giteaUsers.reader],[10,assignee],[2,assignee],[1,assignee],[2,assignee]]],
      ['persist.renames',[[before,after]]],['persist.assignedTo',[assignee]]);
    detail('finalControl','owner','检查对照工单是否被误改',controlTitle,'open',false,false,'control');
    test('untouched','对照工单无新增变更历史',['finalControl.events',[]]);
  }else{
    const other=actor==='owner'?'other':'owner',status=site==='status-ticket',reg=site==='registration';
    const original=status?'open':reg?'advanced':'high';
    const target={title:status?before:after,attribute:status?'closed':original,owner:sampleId(actor)};
    const initial={title:before,attribute:original,owner:sampleId(actor)};
    function read(key:string,values:typeof target){
      test(key+'Api','接口编号、内容、归属及业务属性符合约定',[key+'.api.id',field(key+'.bound')],
        [key+'.api.owner',values.owner],[key+'.api.title',values.title],[key+'.api.attribute',values.attribute]);
      if(reg)test(key+'Creator','访问回执的创建者身份保持不变',[key+'.creator',sampleId(actor)],[key+'.storedCreator',sampleId(actor)]);
      test(key+'Store','原表与接口的同一条记录相符',[key+'.db',field(key+'.api')],[key+'.count',1]);
      test(key+'View','页面与接口的同一条记录相符',[key+'.web',field(key+'.api')],[key+'.visible',1]);
    }
    group('create','页面提交与跨来源核对');
    step('submit',actor,'从已登录的页面提交并提取回执编号');
    test('createResponse','提交回执与页面编号一致',['submit.status',201],['submit.id',field('submit.webId')]);
    step('created',actor,'按回执编号核对页面、接口与原表','submit',false,'detail');
    read('created',initial);
    if(!status){
      group('dedup','同一提交意图只生成一条记录');
      step('repeat',actor,'沿用原账号、批次和提交意图，在页面再提交一次','submit');
      test('singleSubmission','两次回执、页面、完整查询与数据库只指向同一编号',
        ['repeat.id',field('repeat.bound')],['repeat.status',201],['repeat.webIds',field('repeat.target')],
        ['repeat.apiIds',field('repeat.target')],['repeat.dbIds',field('repeat.target')]);
    }
    group('privacy','同批次账号隔离');
    step('hidden',other,'切换至另一账号的同批次列表及查询接口','submit');
    test('hiddenRows','相同批次下另一账号看不到该记录',['hidden.visible',0],['hidden.total',0]);
    group('denial','他人写入限制');
    step('denyEdit',other,'尝试修改他人记录','submit',true);
    test('noEdit','接口拒绝他人的修改',['denyEdit.status',404]);
    group('hold','核对拒绝后的数据');
    step('hold',actor,'保留原页面并读取拒绝后的记录','submit',false,'detail');
    read('hold',initial);
    group('synchronize','跨来源同步 · '+syncLabel(plan.sync));
    step('change',actor,status?'通过接口关闭工单并核对原页面':'通过接口更新后核对原页面','submit');
    test('writeResponse','写入回执与接口相符',['change.saved',field('change.api')]);
    read('change',target);
    if(status){
      group('irreversible','关闭不可逆');
      step('reopen',actor,'尝试重新打开已关闭的工单','submit',true);
      test('conflict','服务器拒绝重开',['reopen.status',409]);
    }
    group('final','新会话与数据回读');
    step('final',actor,'重新登录并核对原编号、归属和统计','submit',false,'detail');
    read('final',target);
    test('integrity','测试库完整性检查通过',['final.integrity','ok']);
    step('isolated',other,'再次查看另一账号的数据','submit',false,'hidden');
    test('stillPrivate','变更后相同批次仍隔离',['isolated.visible',0],['isolated.total',0]);
  }
  const ruleRef={id:'joint-'+site,version:1};
  const operations=[...new Set(steps.map(v=>v.operationId))];
  const spec:TemplateSpec={id:ruleRef.id,revision:1,ruleRef,parameters:{...plan},requiredCapabilities:operations,
    checks:stages.map(g=>g.id),steps,assertions,
    evidenceRequirements:{identityVerified:true,queryComplete:true,acceptanceKnown:true,evidenceRefs:true},
    limits:{maxActions:64,actionTimeoutMs:30000,runTimeoutMs:300000}};
  const rule:RuleContract={...ruleRef,confirmation:'confirmed',source:'joint-local-v1',
    preconditions:['本机独立测试实例、合成账号、空库'],expectedChanges:stages.flatMap(s=>s.conditions.map(c=>c.title)),
    invariants:['原业务编号、归属与访问范围不变更，明确授权的操作除外'],completionDeadline:300000};
  const capabilities:CapabilitySet={actorRefs:Object.keys(actors),operations,expressions:['field','const','eq','all']};
  const definition={stages,actors,spec,rule,capabilities};
  return {...definition,planHash:digest(definition)};
}
export interface JointProgram {
  stages:JointStage[];actors:Partial<Record<JointRole,string>>;spec:TemplateSpec;
  rule:RuleContract;capabilities:CapabilitySet;planHash:string;
}
