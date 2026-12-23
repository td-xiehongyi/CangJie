import type {InventoryAdapter,InventoryIR,InventoryPlan,LabMember} from '@website-verification/contracts/joint';
import {businessSource,safeName} from '../language/chinese.js';
import {deny} from '../language/errors.js';

/** One closed inventory flow. No inferred quantities, status codes or actors,
 * no model input, and no extraction of expected outcomes from an application. */
export function inventoryIntent(text:unknown){
  const source=businessSource(text);
  if(source.lines.length!==7)deny(0,'领料审批需完整保留 7 句，请使用示例核对每步');
  const lines=source.lines.map(s=>s.replaceAll(',','，')
    .replace(/(库存为|数量为|仍只有|应返回|库存从|减少到|库存保持) *([0-9]+) *(?=[，笔]|减少到|$)/gu,'$1$2'));
  const match=(line:number,re:RegExp,reason:string)=>{
    const found=re.exec(lines[line-1]!);
    if(!found)deny(line,reason);
    return found;
  };
  const login=match(1,/^(.+?)[、和与](.+?)[、和与](.+?)分别登录$/u,'请依次列出提交、审批和只读三个角色，分别登录');
  const actors=login.slice(1) as [string,string,string];
  if(new Set(actors).size!==3||actors.some(s=>!safeName(s)||/[、和与]/.test(s)))deny(1,'三个角色的名称应各不相同');
  const [applicant,reviewer,viewer]=actors;
  const balance=match(2,/^(.+?)确认期初库存为([1-9]\d{0,5})$/u,'请写明申请人确认的期初库存，使用正整数');
  if(balance[1]!==applicant)deny(2,'须由第一位登录的申请人确认期初库存');
  const before=Number(balance[2]);
  const submit=match(3,/^(.+?)提交一笔([\p{L}\p{N}_-]+)，数量为([1-9]\d{0,5})，状态为待审核$/u,'请写明提交人、单据名称、正整数数量和待审核状态');
  const record=submit[2]!,quantity=Number(submit[3]);
  if(submit[1]!==applicant||actors.includes(record)||!safeName(record)||quantity>before)
    deny(3,'请核对提交人、单据别名和可用库存，当前支持库存充足的一笔申请');
  const repeat=match(4,/^(.+?)使用同一请求编号重复提交(.+?)一次，仍只有1笔$/u,'仅支持同一提交人用同一请求编号再提交一次，仍只有1笔');
  if(repeat[1]!==applicant||repeat[2]!==record)deny(4,'请沿用原提交人和同一单据');
  const forbid=match(5,/^(.+?)尝试(批准|驳回)(.+?)，应返回403，状态和库存不变$/u,'请明确只读角色的审批尝试、403 拒绝、状态和库存不变');
  if(forbid[1]!==viewer||forbid[3]!==record)deny(5,'请写明由第三位只读角色尝试处理同一单据');
  const decision=match(6,/^(.+?)(批准|驳回)(.+?)，状态变为(已批准|已驳回)，库存(?:从([1-9]\d{0,5})减少到(0|[1-9]\d{0,5})|保持([1-9]\d{0,5}))$/u,
    '请明确审批人、批准或驳回、目标状态和库存变化');
  const approved=decision[2]==='批准',after=Number(decision[6]??decision[7]);
  if(decision[1]!==reviewer||decision[3]!==record||decision[4]!=='已'+decision[2])
    deny(6,'第二位审批人应处理原单据，动作与目标状态须一致');
  if(approved?Number(decision[5])!==before||after!==before-quantity:!decision[7]||after!==before)
    deny(6,'请核对库存守恒，批准后为期初库存减申请数量，驳回时库存不变');
  if(lines[6]!==applicant+'核对页面、接口和数据库的编号、归属、数量、状态和库存应一致')
    deny(7,'请由原提交人对照页面、接口和数据库的编号、归属、数量、状态和库存');
  const ir:InventoryIR={version:2,steps:[
    {line:1,kind:'login',actors},
    {line:2,kind:'balance',actor:applicant,before},
    {line:3,kind:'submit',actor:applicant,record,quantity,state:'待审核'},
    {line:4,kind:'repeat',actor:applicant,record,sameKey:true,times:1,total:1},
    {line:5,kind:'forbid',actor:viewer,record,decision:forbid[2]==='批准'?'批准':'驳回',status:403,unchanged:true},
    {line:6,kind:'decide',actor:reviewer,record,decision:approved?'批准':'驳回',state:approved?'已批准':'已驳回',before,after},
    {line:7,kind:'compare',actor:applicant,fields:['编号','归属','数量','状态','库存'],sources:['web','api','database']}
  ]};
  return {...source,ir};
}
export function inventoryPlan(intent:ReturnType<typeof inventoryIntent>,adapter:InventoryAdapter):InventoryPlan{
  const people=intent.ir.steps[0].actors.map((name,i)=>({name,role:('user'+(i+1)) as LabMember,username:'jsflow'+(i+1)}));
  return {site:'inventory',version:1,...intent,adapter,people,sync:{mode:'refresh'}};
}
