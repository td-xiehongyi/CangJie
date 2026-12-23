export function deny(line:number,reason:string):never{
  throw new Error('JOINT_LANGUAGE|'+line+'|'+reason);
}
export function one<T>(items:T[],line:number,kind:string):T{
  if(items.length!==1)deny(line,kind+(items.length?'存在多个候选':'没有可用映射'));
  return items[0]!;
}
