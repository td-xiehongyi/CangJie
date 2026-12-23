/** A local IR v2 profile. These terms express obligations only. The checked
 * target manifest supplies routes and identifiers, never desired values. */
export type InventoryIR={
  version:2;steps:[
    {line:1;kind:'login';actors:[string,string,string]},
    {line:2;kind:'balance';actor:string;before:number},
    {line:3;kind:'submit';actor:string;record:string;quantity:number;state:'待审核'},
    {line:4;kind:'repeat';actor:string;record:string;sameKey:true;times:1;total:1},
    {line:5;kind:'forbid';actor:string;record:string;decision:'批准'|'驳回';status:403;unchanged:true},
    {line:6;kind:'decide';actor:string;record:string;decision:'批准'|'驳回';state:'已批准'|'已驳回';before:number;after:number},
    {line:7;kind:'compare';actor:string;fields:['编号','归属','数量','状态','库存'];sources:['web','api','database']}
  ]
};
export interface InventoryAdapter {
  protocol:1;framework:'express-sqlite';entry:string;files:string[];
  routes:{page:string;login:string;viewer:string;list:string;submit:string;approve:string;reject:string};
  users:{table:string;id:string;username:string;role:string};
  requests:{table:string;id:string;owner:string;quantity:string;state:string;key:string};
  stock:{table:string;available:string};
}
export function inventoryExample(reject=false){
  return [
    '申请人、审核员和旁观者分别登录。',
    '申请人确认期初库存为10。',
    '申请人提交一笔领料单，数量为3，状态为待审核。',
    '申请人使用同一请求编号重复提交领料单一次，仍只有1笔。',
    '旁观者尝试批准领料单，应返回403，状态和库存不变。',
    reject?'审核员驳回领料单，状态变为已驳回，库存保持10。':'审核员批准领料单，状态变为已批准，库存从10减少到7。',
    '申请人核对页面、接口和数据库的编号、归属、数量、状态和库存应一致。'
  ].join('\n');
}
