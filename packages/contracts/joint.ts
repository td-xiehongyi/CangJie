import type {Json, Verdict} from './types.js';
import type {BusinessIR,BusinessTiming,BusinessValue} from './business-ir.js';
import type {InventoryAdapter,InventoryIR} from './workflow.js';
export type {InventoryAdapter,InventoryIR} from './workflow.js';
export {inventoryExample} from './workflow.js';

/** Closed local connectors. No addresses, credentials, scripts or SQL in a plan. */
export const jointSites={
  gitea:'Gitea 1.26.4 · 私有仓库工单',
  ticket:'工单提交 · 修改标题',
  registration:'活动报名 · 修改姓名',
  'status-ticket':'工单流转 · 关闭与重开限制'
} as const;
export type JointSite=keyof typeof jointSites;
export const syncModes={immediate:'立即一致',within:'限时一致',refresh:'刷新后一致'} as const;
export type SyncPolicy=BusinessTiming;
export function syncLabel(p:SyncPolicy){
  return p.mode==='within'?p.ms/1000+' 秒内自动同步':syncModes[p.mode];
}
export const jointRoles={owner:'所有者',writer:'可写协作者',reader:'只读协作者',outside:'非成员',other:'另一账号',
  user1:'账号一',user2:'账号二',user3:'账号三',user4:'账号四'} as const;
export type JointRole=keyof typeof jointRoles;
export interface JointPlan{
  version:1;site:JointSite;actor:'owner'|'writer'|'other';before:string;after:string;sync:SyncPolicy;
}
export function jointDefaults(site:JointSite):JointPlan{
  const reg=site==='registration';
  return {version:1,site,actor:site==='gitea'?'writer':'owner',
    before:reg?'学员甲':'待确认的收货地址',after:site==='status-ticket'?'closed':reg?'学员乙':'已核对的收货地址',
    sync:{mode:'refresh'}};
}
// A generated plan is server output only. Preview accepts original business text,
// never client-authored operations, locators, SQL or account credentials.
export type LabMember='user1'|'user2'|'user3'|'user4';
export type LabPerson={role:LabMember;name:string;username:string};
export type LabValue=BusinessValue;
export type LabField={column:string;kind:'url'|'text'|'flag';writable:boolean};
export type LabEndpoint={method:'GET'|'PATCH'|'POST';path:string;operation:string};
export type LabResource={
  name:string;table:string;pk:string;owner:string;fields:Record<string,LabField>;
  collection:string;endpoints:LabEndpoint[];
};
export type LabCatalog={
  protocol:1;framework:'django-rest-sqlite';versions:string[];payloadHash:string;fileCount:number;
  login:string;userTable:string;csrf:string;settings:string;pages:string[];resources:LabResource[];
};
export type LabView={name:string;page:string;api:string};
export type LabRecord={label:string;from:string;author:LabMember;values:Record<string,LabValue>};
export type LabAction={
  id:string;line:number;label:string;role:LabMember;
  kind:'login'|'option'|'create'|'modify'|'command'|'observe'|'list'|'denied'|'restart'|'tally';
  target?:LabRecord;data?:Record<string,LabValue>;page?:string;endpoint?:LabEndpoint;
  option?:string;preference?:'sharing';view?:LabView;visible?:boolean;expectCount?:number;
  owners?:Record<string,number>;expectedStatus?:403|404;
  watch?:{role:LabMember;view:LabView;line:number;field:string;from:string};
};
export type LanguagePlan={
  site:'language';version:2;text:string;lines:string[];people:LabPerson[];resource:LabResource;
  login:string;userTable:string;csrf:string;display:string[];
  actions:LabAction[];sync:SyncPolicy;bindings:{term:string;field:string}[];
};
export type InventoryPlan={
  site:'inventory';version:1;text:string;lines:string[];people:LabPerson[];
  adapter:InventoryAdapter;ir:InventoryIR;sync:{mode:'refresh'};
};
export type RunPlan=JointPlan|LanguagePlan|InventoryPlan;
export type JointDraft=JointPlan|{site:'language';text:string;ruleRef?:import('./discovery.js').ProjectRuleRef};
export type LabVersionRef={id:string;revision:number;catalogHash:string;createdAt:string};
export type LabVersionInfo={
  id:string;createdAt:string;catalogHash:string;fileCount:number;settings:string;
  resources:string[];directory:string;python:string;kind:'source'|'catalog';
};
export type LabLibrary={revision:number;active?:string;versions:LabVersionInfo[]};
export type LabInspection={
  token:string;kind:LabVersionInfo['kind'];directory:string;python:string;settings?:string;
  fileCount:number;payloadHash:string;resources?:string[];expiresAt:string;
};
export const runSites={...jointSites,language:'中文业务预期 · Django REST / SQLite',inventory:'领料审批 · Express / SQLite'} as const;
export function roleLabel(plan:RunPlan,role:JointRole){
  return ('people' in plan?plan.people.find(p=>p.role===role)?.name:undefined)??jointRoles[role];
}
export function policyLabel(plan:RunPlan){
  if(plan.site==='inventory')return '独立账号 · 每步回读状态与库存';
  return plan.site==='language'&&!plan.actions.some(a=>a.watch)?'按步骤重新读取':syncLabel(plan.sync);
}

export const jointStates={pass:'通过',fail:'发现差异',inconclusive:'证据不足',interrupted:'中断'} as const;
export const jointReasons:Record<string,string>={
  JOINT_PICK_CANCELLED:'已取消选择。原测试版本保持不变。',
  JOINT_PYTHON:'请选择项目之外的 Python 虚拟环境目录，其中应有 Scripts/python.exe 或 python.exe。请核对解释器及依赖是否仍可用。',
  JOINT_PREPARE:'准备测试副本失败。请核对 manage.py、设置模块、虚拟环境中的 Django 与 REST 依赖，以及独立 SQLite 配置。',
  JOINT_REGISTRATION:'登记信息已失效或项目内容已改变。请重新检查来源，核对后再登记。',
  JOINT_RULE_CHANGED:'原规则版本、确认状态或来源已改变。请回到业务规则核实，不能自动改用新版本。',
  JOINT_PLAN:'请核对项目类型、角色、测试内容和时间设置。新旧内容须不同，各限 1 至 60 个中文、字母、数字、空格或常用标点。',
  JOINT_LAB:'请先在受信任的测试副本准备 Django 元数据，并为工作台指定该副本的指纹与虚拟环境。',
  JOINT_CATALOG:'页面、接口或模型映射不唯一，或接入目录与实际源码不符。请重新准备副本并核对。',
  JOINT_LANGUAGE:'预期含未支持或含义不明确的要求，请逐句核对。',
  JOINT_DISCLOSURE:'发送内容、模型或项目已变化，或本次确认已用过或过期。请重新核对模型发送内容。',
  JOINT_REVIEW:'请单独核对模型生成的业务步骤及其与原文的对应关系。',
  JOINT_MODEL_BUSY:'有一份业务预期正在生成方案，请稍后再试。',
  JOINT_FORM:'无法唯一定位表单、页面记录或可见字段，未判为通过。',
  JOINT_SCOPE:'当前授权范围或项目文件有变化，请重新导入并核对。',
  JOINT_UNSUPPORTED:'未找到匹配的测试入口。请核对项目类型、verification.json、读写范围和独立初始化条件。',
  JOINT_BINARY:'需要在所选目录中提供匹配的 Windows x64 版 gitea.exe。仅支持指定 SHA-256 的 Gitea 1.26.4。',
  JOINT_APPROVAL:'请先核对当前方案并单独授权。授权仅限当前会话使用一次，10 分钟内有效。',
  JOINT_GRANT:'授权不可用，可能已撤销、超时或范围变化。请先查看历史，核对是否已经运行。',
  JOINT_NODE:'未能核对 Express 测试入口、项目文件或清单。请确认可信源码、完整读取范围和接入协议。',
  JOINT_GUARD:'前置检查没有通过，已停止后续业务写入。尚未执行的步骤没有判定。',
  JOINT_VERSION:'原方案的判定定义或执行器版本已变，请重新建立方案，不能沿用旧复测关联。',
  JOINT_BUSY:'已有联合验收在进行，请等待完成。',
  JOINT_CONFLICT:'该请求与已有验收不符，请从历史核对原运行。',
  JOINT_IDENTITY:'页面、接口或数据库的账号身份无法核实，已停止后续操作。',
  JOINT_INCOMPLETE:'查询范围、分页或目标记录不完整，已停止后续操作。',
  JOINT_DUPLICATE:'重复提交后记录不再唯一，已停止后续写入。',
  JOINT_BINDING:'无法从可信的上一步取得唯一业务编号，未执行依赖操作。',
  JOINT_CLOCK:'未能在规定的时间窗口内完成有效采样。',
  JOINT_SENSITIVE:'观察可能含敏感信息，已停止并省略该步内容。',
  JOINT_START:'独立服务、测试数据库或 Edge 未正常就绪，请检查本机环境与版本。',
  JOINT_STOP:'未能确认测试进程已关闭，请核对本机运行状态。',
  JOINT_EVIDENCE:'未取得可靠的页面、接口或数据库证据。',
  JOINT_CANCELLED:'已取消，未完成的条件不作通过判定。',
  JOINT_INTERRUPTED:'运行中断，无法确认最终状态。请核对隔离实例，重新授权后再复测。',
  JOINT_TIMEOUT:'超出执行预算，未完成的条件不作通过判定。',
  JOINT_CORE:'核心无法完成方案校验或判定，请检查 TypeScript 核心构建。',
  JOINT_NETWORK:'页面出现异常或尝试连接测试实例之外的资源，已停止。',
  JOINT_CONSENT:'请明确确认测试副本和本轮读写授权。',
  CORRUPT_RUN_RECORD:'原记录或关联证据未通过完整性核对。'
};
export type JointStep={id:string;role:JointRole;label:string;from?:string;reject?:true};
export type JointStage={id:string;label:string;steps:JointStep[];conditions:{id:string;title:string}[]};
export type JointPlanning={irHash:string}&(
  |{origin:'local';ir:BusinessIR|InventoryIR}
  |{origin:'model';ir:BusinessIR;model:string;requestHash:string;auditId:string;assistedLines:number[];usage:{totalTokens:number;estimated:boolean}}
);
export interface JointDisclosure{
  disclosureId:string;expiresAt:string;serviceUrl:string;model:string;requestHash:string;
  body:string;bytes:number;assistedLines:number[];maxOutputTokens:number;
}
export interface JointSummary{
  labVersion?:LabVersionRef;
  ruleRef?:import('./discovery.js').ProjectRuleRef;
  /** Optional only for presets and pre-IR history. Does not change v2 plan fingerprints. */
  planning?:JointPlanning;
  version:1;plan:RunPlan;planHash:string;sourceHash:string;snapshotId:string;stages:JointStage[];
  files:string[];actors:Partial<Record<JointRole,string>>;scope:'observation_validation';
}
export interface JointPreview extends JointSummary{
  approval:string;expiresAt:string;parentRunId?:string;sourceChanged:boolean;
}
export type JointSample={elapsedMs:number;reloaded:boolean;values:Json};
export type JointProof={web:string;api:string;database:string;userId:string|number};
export interface JointReceipt{
  step:string;role:JointRole;identity?:JointProof;observer?:JointProof;link?:{from:string;id:string|number};
  route?:string;accountEvidence?:{page:number;api:number;database:number};
  acceptance:'accepted'|'rejected'|'unknown';complete:boolean;result:Record<string,Json>;
  samples?:JointSample[];elapsedMs:number;error?:string;
  network:{method:string;path:string;status:number;role?:JointRole}[];
  queries:{table:string;rows:number}[];
  images?:{name:string;sha256:string}[];
}
export interface JointCheck{
  id:string;stage:string;status:Verdict['status'];reason:string;evidence:string[];
  comparisons:{field:string;reference?:string;expected?:Json;observed?:Json}[];
}
export interface JointRun extends JointSummary{
  id:string;projectId:string;parentRunId?:string;startedAt:string;finishedAt?:string;
  status:keyof typeof jointStates;reason?:string;checks:JointCheck[];receipts:JointReceipt[];
  instanceId?:string;browser?:string;stopped:boolean;running?:boolean;
}
export type JointRow=Pick<JointRun,'id'|'projectId'|'parentRunId'|'startedAt'|'status'|'planHash'|'sourceHash'|'plan'|'running'>&{
  outcomes:Pick<JointCheck,'id'|'status'>[];
};
/** A missing observation never resolves a previously failing condition. */
export function retestDelta(parent:JointRow|undefined,run:JointRun){
  if(!parent||run.running||parent.running||run.parentRunId!==parent.id||run.projectId!==parent.projectId||parent.planHash!==run.planHash)return;
  const before=new Map(parent.outcomes.map(c=>[c.id,c.status]));
  const after=new Map(run.checks.map(c=>[c.id,c.status]));
  const result={resolved:0,persistent:0,regressed:0,unconfirmed:0,nowVerified:0};
  for(const c of run.stages.flatMap(s=>s.conditions)){
    const a=before.get(c.id),b=after.get(c.id);
    if(a==='fail'){
      if(b==='pass')result.resolved++;
      else if(b==='fail')result.persistent++;
      else result.unconfirmed++;
    }else if(a==='pass'&&b==='fail')result.regressed++;
    else if(a!=='pass'&&b==='pass')result.nowVerified++;
  }
  return result;
}
// Report only the actual evidence sources. An API creation reads the personal
// list endpoint but does not open that list in the browser.
export function languageSources(plan:LanguagePlan,a:LabAction):string[]{
  const {table,owner,endpoints,collection}=plan.resource;
  const detail=endpoints.find(e=>e.operation==='retrieve'&&e.method==='GET')?.path;
  const request=a.endpoint?a.endpoint.method+' '+a.endpoint.path:'表单提交';
  const page=a.page?'GET '+a.page:undefined;
  if(a.kind==='login')return ['POST '+plan.login,'GET '+collection,plan.userTable];
  if(a.kind==='option')return ['GET '+a.page,'表单提交','重新读取设置'];
  if(a.kind==='restart')return ['同一测试库','重新登录','完整性检查'];
  if(a.kind==='tally')return [table,'按 '+owner+' 核对原表和编号'];
  if(a.kind==='denied')return [request,table];
  if(a.kind==='observe'||a.kind==='list')return ['GET '+a.view!.page,'GET '+a.view!.api,table];
  const links=[page,request,a.kind==='create'?'GET '+collection:undefined,
    detail?'GET '+detail:undefined,a.kind==='create'&&!a.endpoint?'GET '+a.view!.page:undefined,table];
  return links.filter((x):x is string=>!!x);
}

export function planningLabel(p:JointPlanning){
  if(p.origin==='local')return '本地规则生成';
  const lines=p.assistedLines.length?'模型补全第 '+p.assistedLines.join('、')+' 句':'全部步骤与本地规则一致';
  return '模型生成 · '+p.model+' · '+lines+' · '+(p.usage.estimated?'预留 ':'用量 ')+p.usage.totalTokens+' tokens';
}
function planningReport(p?:JointPlanning){
  return p?['','## 业务检验 IR v'+p.ir.version,'',planningLabel(p),'','IR SHA-256 '+p.irHash,
    ...(p.origin==='model'?['请求 SHA-256 '+p.requestHash]:[]),'','```json',JSON.stringify(p.ir,null,2),'```','']:[];
}

function provenance(summary:JointSummary){
  const v=summary.labVersion,r=summary.ruleRef;
  return [...(v?['测试版本 '+v.id+' · 第 '+v.revision+' 次启用 · '+v.createdAt,'清单 SHA-256 '+v.catalogHash]:[]),
    ...(r?['已确认项目规则 '+r.projectId+' / '+r.id+' / v'+r.version,'预期内容 SHA-256 '+r.contentHash]:[])];
}
/** Public text only. Never serialize the approval, host settings or private execution metadata. */
export function languageOutline(summary:JointSummary){
  const {plan,stages,sourceHash,planHash}=summary;
  if(plan.site!=='language')throw new Error('JOINT_PLAN');
  const model=plan.resource;
  const rows=[
    '# 中文业务验收方案 · '+model.name,'',
    plan.lines.length+' 句预期 · '+plan.people.length+' 个独立账号 · '+stages.length+' 个阶段 · '+
    plan.actions.length+' 个动作 · '+stages.flatMap(s=>s.conditions).length+' 条判定条件','',
    '该方案只在本地可信测试副本执行。导出文件不含运行授权，运行结果另存。','',
    '## 原文','','```text',plan.text,'```','',
    ...planningReport(summary.planning),
    '## 业务对象与角色','',
    '通过模型和序列化字段识别 '+model.name+'。请核对原文所指的对象、角色与实际数据源。','',
    '- 登录页 '+plan.login+'，账号表 '+plan.userTable,
    '- 集合接口 GET '+model.collection+'，原表 '+model.table+'，主键 '+model.pk+'，归属 '+model.owner,
    '- 页面、接口和原表对照 id、'+plan.display.join('、'),
    '- '+policyLabel(plan),
    ...plan.people.map(p=>'- '+p.name+' → '+p.username+'，独立普通账号'),
    '','| 原文 | 接口字段 | 数据库列 |','| --- | --- | --- |',
    ...plan.bindings.map(({term,field})=>'| '+term+' | '+field+' | '+(model.fields[field]?.column??model.pk)+' |'),
    '','## 操作与判定','',
    '新增后从本轮回执和数据库增量取得主键。后续步骤沿用该编号。不可见要求仍需完整读取对应列表，不能把无证据当作通过。',''
  ];
  for(const stage of stages){
    rows.push('### '+stage.label,'');
    for(const s of stage.steps){
      const a=plan.actions.find(x=>x.id===s.id)!;
      const links=languageSources(plan,a);
      rows.push('- **'+a.id+'** '+s.label+(s.from?'，取 '+s.from+' 的编号':'')+(links.length?'　'+links.join(' → '):''));
      if(a.data)rows.push('  - 写入 '+JSON.stringify(a.data));
      if((a.kind==='observe'||a.kind==='list')&&a.expectCount!==undefined)rows.push('  - 页面和接口各 '+a.expectCount+' 条记录');
      if(a.owners)rows.push('  - 归属计数 '+JSON.stringify(a.owners));
      if(a.watch)rows.push('  - 第 '+a.watch.line+' 句 · '+roleLabel(plan,a.watch.role)+' 保留 '+a.watch.from+' 的原标签页，对照 '+a.watch.field+
        ' · '+a.watch.view.page+' → GET '+a.watch.view.api+' → '+model.table+' · '+policyLabel(plan));
    }
    rows.push('','判定条件','',...stage.conditions.map(c=>'- '+c.id+'　'+c.title),'');
  }
  rows.push('## 本轮范围','','- 方案 SHA-256 '+planHash,'- 来源 SHA-256 '+sourceHash,
    ...provenance(summary).map(s=>'- '+s),
    ...summary.files.map(f=>'- '+f),'- 采用独立账号与测试数据库。仅检查本方案列出的业务，不授予容量验证资格。','');
  return rows.join('\n');
}

export function jointReport(run:JointRun){
  const {plan}=run;
  return ['# '+runSites[plan.site],'',jointStates[run.status]+' · '+policyLabel(plan),
    ...(run.reason?[jointReasons[run.reason]??run.reason]:[]),
    '本机合成账号及独立 SQLite。按已核对的固定方案验证观察，未作正式审核或容量验证。',
    ...(plan.site==='language'?['','## 业务预期原文','','```text',plan.text,'```','','## 业务预期与动作',...plan.lines.flatMap((s,i)=>{
      const refs=plan.actions.filter(a=>a.line===i+1||a.watch?.line===i+1).map(a=>a.id);
      return [(i+1)+'. '+s+'　→ '+(refs.length?refs.join('、'):'每次可见记录的编号与 '+plan.display.join('、'))];
    }),
      '','模型 '+plan.resource.name+' · 原表 '+plan.resource.table+' · 集合接口 '+plan.resource.collection,
      '本轮账号 '+plan.people.map(p=>p.name+' / '+p.username).join('、')]:plan.site==='inventory'?[
      '','## 业务预期原文','',...plan.lines.map((s,i)=>(i+1)+'. '+s),
      '本轮账号 '+plan.people.map(p=>p.name+' / '+p.username).join('、'),
      '原表 '+plan.adapter.requests.table+' · '+plan.adapter.stock.table]:[
      plan.site==='status-ticket'?'工单 '+plan.before+' · 处理中 → 已关闭':'原始值 '+plan.before+' → '+plan.after]),
    ...planningReport(run.planning),
    '运行 '+run.id,
    ...(run.parentRunId?['原运行 '+run.parentRunId]:[]),'开始 '+run.startedAt,'方案 SHA-256 '+run.planHash,'来源 SHA-256 '+run.sourceHash,
    ...provenance(run),
    ...run.stages.flatMap(stage=>['','## '+stage.label,
      ...stage.steps.map(s=>{
        const r=run.receipts.find(x=>x.step===s.id);
        return '- '+roleLabel(plan,s.role)+' · '+s.label+(r?.link?' · '+r.link.from+' → '+r.link.id:'')+
          (!r?' · 未执行':r.error?' · '+(jointReasons[r.error]??r.error):' · '+r.elapsedMs+' ms');
      }),
      ...stage.conditions.flatMap(c=>{
        const v=run.checks.find(k=>k.id===c.id);
        return ['','### '+c.title+' · '+(v?jointStates[v.status]:'未完成'),
          ...(v?.comparisons??[]).map(p=>'- '+p.field+'　预期 '+JSON.stringify(p.expected===undefined?'未取得':p.expected)+'　实际 '+JSON.stringify(p.observed===undefined?'未取得':p.observed)),
          ...(v?.evidence??[]).map(e=>'    '+e)];
      })]),
    '','## 取值与采样','时间从写入成功回执起算。保留页只读取现有内容，刷新动作单独标记。',
    '','```json',JSON.stringify(run.receipts,null,2),'```'].join('\n');
}
