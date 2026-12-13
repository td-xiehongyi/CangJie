import {ClipboardCheck,FlaskConical,House} from 'lucide-react';
const spaces = [
  {title:'项目概览',icon:House,step:1},
  {title:'业务检查',icon:ClipboardCheck,step:2},
  {title:'结果与复测',icon:FlaskConical,step:11}
];

export default function WorkflowJourney({step=1,settings=false,onStep}:{step?:number;settings?:boolean;onStep:(step:number)=>void}) {
  const active = step === 1 ? 1 : step < 11 ? 2 : 11;
  return <nav className="spaces" aria-label="项目检查流程">
    {spaces.map(({title,step:target,icon:Icon})=>
      <button key={target} type="button" aria-current={!settings&&active===target?'step':undefined}
        onClick={()=>onStep(active===target?step:target)}><Icon size={19} aria-hidden/>{title}</button>)}
  </nav>;
}
