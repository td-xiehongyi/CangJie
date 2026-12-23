import {browserActions,validBrowserTarget} from '@website-verification/contracts/browser';
import type {
  BrowserAction,BrowserExpectation,BrowserPick,BrowserPlan,BrowserProposal,BrowserTarget,IntentAction,IntentCheck
} from '@website-verification/contracts/browser';

export type IntentItem=IntentAction|IntentCheck;
export type Binding={selection:string;name?:string};
type Mapping={target?:BrowserTarget;selection:string;choices:number[];note:string};

const field=(item:IntentItem)=>item.type==='fill'||item.type==='enter'||item.type==='value';
function suitable(item:IntentItem,pick:BrowserPick){
  if(field(item))return pick.type==='value';
  if(item.type==='checked')return pick.type==='checked';
  if(item.type==='click')return true;
  // A visible count refers to the full collection, not one highlighted row.
  if(item.type==='count')return false;
  return pick.type==='text';
}
function named(item:IntentItem,pick:BrowserPick){
  if(item.type==='click'&&pick.role!=='button'&&pick.role!=='toggle')return false;
  const {target,hints=[]}=pick;
  return (['id','testId','button','label'].includes(target.by)&&item.subject===target.name)||
    hints.some(name=>name===item.subject||pick.role==='output'&&name+'数量'===item.subject);
}

// A label is a suggestion, never evidence. Leave zero or multiple matches unresolved.
export function mapIntent(item:IntentItem,picks:BrowserPick[],binding?:Binding):Mapping{
  if(item.fixed)return {target:item.fixed,selection:'fixed',choices:[],note:'原文指定的定位，运行时核对。'};
  const choices=picks.flatMap((pick,i)=>suitable(item,pick)?[i]:[]);
  const hits=choices.filter(i=>named(item,picks[i]));
  if(binding){
    const {selection,name}=binding;
    if(selection==='id'||selection==='testId'||selection==='class'){
      const valid=name&&validBrowserTarget({by:selection,name});
      return {selection,choices,target:valid?{by:selection,name}:undefined,
        note:valid?'手动指定，运行时核对。':'请输入字母或下划线开头的名称，不带 # 或句点。'};
    }
    const i=Number(selection);
    if(selection!==''&&choices.includes(i))
      return {selection,choices,target:picks[i].target,note:'已手动选择预览元素。'};
  }else if(hits.length===1){
    return {choices,selection:String(hits[0]),target:picks[hits[0]].target,note:'已匹配预览中的名称，请核对。'};
  }else if(!picks.length&&(item.type==='click'||item.type==='checked'||field(item))){
    return {choices,selection:'named',target:{by:item.type==='click'?'button':'label',name:item.subject},
      note:'按名称定位，尚未预览。'};
  }
  return {choices,selection:'',note:item.type==='count'?'请指定整组元素的类名。':
    hits.length>1?'存在多个同名目标，请手动选择。':'未匹配到唯一目标。可先加载操作预览，或手动指定。'};
}

export function mapProposal(q:BrowserProposal,picks:BrowserPick[],bindings:Record<number,Binding>){
  const mappings:Mapping[]=[];
  for(const [i,item] of [...q.actions,...q.checks].entries()){
    mappings.push(item.type==='enter'&&item.afterFill?
      {target:mappings[i-1]?.target,selection:'previous',choices:[],note:'沿用上一步填写的输入框。'}:
      mapIntent(item,picks,bindings[i]));
  }
  return mappings;
}

export function validRecordedAction(action:BrowserAction){
  const {position}=action;
  return validBrowserTarget(action)&&(position===undefined||Number.isSafeInteger(position)&&position>0&&position<=100)&&
    (action.type!=='fill'||!!action.value&&action.value.length<=500);
}

// Keep input data and expected values out of automatically named history entries.
function suggestedTitle(q:BrowserProposal){
  const step=q.actions.find(a=>a.type==='click')??q.actions[0];
  const label=(step?browserActions[step.type]+'“'+step.subject+'” · ':'')+'核对'+q.checks[0].subject;
  return label.slice(0,80).replace(/[\uD800-\uDBFF]$/,'');
}

export function assembleIntent(plan:BrowserPlan,q:BrowserProposal,targets:(BrowserTarget|undefined)[],reviewed:boolean):BrowserPlan|undefined{
  if(!reviewed||q.issues.length||!q.checks.length||targets.length!==q.actions.length+q.checks.length||
    targets.some(t=>!t))return;
  const actions:BrowserAction[]=q.actions.length?q.actions.map((a,i)=>{
    const target=targets[i]!;
    return a.type==='fill'?{...target,type:a.type,value:a.value}:{...target,type:a.type};
  }):plan.actions;
  if(actions.some(a=>!validRecordedAction(a))||!actions.length&&q.checks.some(c=>c.relation))return;
  const checks:BrowserExpectation[]=q.checks.map(({subject,fixed,...check},i)=>({
    ...targets[q.actions.length+i]!,...check
  }));
  const title=plan.title.trim()?plan.title:suggestedTitle(q);
  return {...plan,title,intent:{...q.intent,reviewed:true},actions,assertion:checks[0],additionalAssertions:checks.length>1?checks.slice(1):undefined};
}
