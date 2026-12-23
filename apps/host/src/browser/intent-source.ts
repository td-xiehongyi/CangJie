import {Ajv2020} from 'ajv/dist/2020.js';
import {intentLimit,type BrowserIntent,type BrowserIntentInput} from '@website-verification/contracts/browser';
import type {ProjectRuleRef} from '@website-verification/contracts/discovery';
import {validateIntentText} from './intent.js';

export type IntentSources={
  notes:(id:string)=>Promise<string|undefined>;
  rule:(ref:ProjectRuleRef)=>Promise<string[]>;
};
const id={type:'string',pattern:'^[a-f0-9-]{36}$'};
const ruleRef={
  type:'object',additionalProperties:false,required:['projectId','id','version','contentHash'],
  properties:{projectId:id,id,version:{type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER},
    contentHash:{type:'string',pattern:'^[0-9a-f]{64}$'}}
};
const text={type:'string',minLength:1,maxLength:intentLimit};
function schema(saved:boolean){
  return {oneOf:['manual','notes','rule'].map(kind=>{
    const properties={kind:{const:kind},...(saved?{version:{const:1},reviewed:{const:true}}:{}),
      ...(saved||kind==='manual'?{text}:{}),...(kind==='rule'?{ruleRef}:{})};
    return {type:'object',additionalProperties:false,required:Object.keys(properties),properties};
  })};
}
export const intentSchema=schema(true);
const inputSchema=new Ajv2020({ownProperties:true}).compile<BrowserIntentInput>(schema(false));

// The client supplies references only. Never trust browser-supplied rule text or confirmation.
export async function readIntent(projectId:string,raw:unknown,sources:IntentSources,hasKey:(value:string)=>boolean):Promise<BrowserIntent>{
  if(!inputSchema(raw))throw new Error('INVALID_BROWSER_INTENT');
  if(raw.kind==='rule'&&raw.ruleRef.projectId!==projectId)throw new Error('RULE_PROJECT_MISMATCH');
  const value=raw.kind==='manual'?raw.text:raw.kind==='notes'?await sources.notes(projectId):
    (await sources.rule(raw.ruleRef)).join('\n');
  if(!value?.trim())throw new Error('INVALID_BROWSER_INTENT');
  validateIntentText(value);
  if(hasKey(value))throw new Error('SENSITIVE_FILE');
  return {...raw,version:1,text:value};
}

export async function requireCurrentIntent(projectId:string,intent:BrowserIntent|undefined,sources:IntentSources,hasKey:(s:string)=>boolean){
  if(!intent)return;
  if(hasKey(intent.text))throw new Error('SENSITIVE_FILE');
  if(intent.kind==='manual')return;
  const input=intent.kind==='notes'?{kind:'notes'}:{kind:'rule',ruleRef:intent.ruleRef};
  const current=await readIntent(projectId,input,sources,hasKey).catch(()=>undefined);
  if(!current||current.text!==intent.text)throw new Error('BROWSER_INTENT_CHANGED');
}
