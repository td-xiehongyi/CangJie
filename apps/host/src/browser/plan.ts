import {Ajv2020} from 'ajv/dist/2020.js';
import {
  browserLimits,browserAssets,browserLocate,browserExpectations,browserRelations,
  allowedRelation,planExpectations,positiveAmount,localEntry,validBuildDirectory,type BrowserPlan,type BrowserSteps,validBrowserTarget as validTarget
} from '@website-verification/contracts/browser';
import {containsSecret,sourcePath} from '../discovery/index.js';
import {assertIntentPlan} from './intent.js';
import {intentSchema} from './intent-source.js';
const text = {type:'string',minLength:1,maxLength:160,pattern:'^[^\\x00-\\x1F\\x7F]+$'};
const position={type:'integer',minimum:1,maximum:100};
const target={by:{enum:Object.keys(browserLocate)},name:text,position};
const required=['by','name','type'];
const assertion={
  type:'object',additionalProperties:false,required,properties:{
    ...target,type:{enum:Object.keys(browserExpectations)},relation:{enum:Object.keys(browserRelations)},
    expected:{...text,maxLength:500},from:{...text,maxLength:500}
  }
};
const inputFields={
  mode:{enum:['build','local']},buildDirectory:{...text,maxLength:240},
  entry:{...text,maxLength:400},
  assets:{type:'array',maxItems:browserLimits.files-1,uniqueItems:true,items:{...text,maxLength:400}},
  actions:{type:'array',maxItems:browserLimits.actions,items:{oneOf:[
    {type:'object',additionalProperties:false,required,properties:{...target,type:{enum:['click','enter']}}},
    {type:'object',additionalProperties:false,required:[...required,'value'],properties:{...target,type:{const:'fill'},value:{...text,maxLength:500}}}
  ]}},
};
const ajv=new Ajv2020({ownProperties:true});
const stepsSchema=ajv.compile<BrowserSteps>({
  type:'object',additionalProperties:false,required:['entry','assets','actions'],properties:inputFields
});
const schema=ajv.compile<BrowserPlan>({
  type:'object',additionalProperties:false,required:['title','entry','assets','actions','assertion'],
  properties:{
    ...inputFields,intent:intentSchema,title:{...text,maxLength:80},assertion,
    additionalAssertions:{type:'array',minItems:1,maxItems:browserLimits.assertions-1,items:assertion}
  }
});
function validateInput(raw:BrowserSteps){
  if(!raw.actions.every(validTarget))throw new Error('INVALID_BROWSER_PLAN');
  const {entry,assets,mode,buildDirectory}=raw;
  if(mode&&assets.length)throw new Error('INVALID_BROWSER_FILES');
  if(mode==='build'?(!buildDirectory||!validBuildDirectory(buildDirectory)||sourcePath(buildDirectory)!==buildDirectory):
      buildDirectory!==undefined)throw new Error('INVALID_BUILD_DIRECTORY');
  if(mode==='local'){
    if(!localEntry(entry))throw new Error('INVALID_LOCAL_ENTRY');
  }else if(!/\.html$/i.test(entry)||assets.includes(entry)||[entry,...assets].some(p=>sourcePath(p)!==p||!browserAssets.test(p)))throw new Error('INVALID_BROWSER_FILES');
  if(containsSecret(JSON.stringify(raw)))throw new Error('SENSITIVE_FILE');
}

export function validateBrowserSteps(raw:unknown):BrowserSteps{
  if(!stepsSchema(raw))throw new Error('INVALID_BROWSER_PLAN');
  validateInput(raw);
  return structuredClone(raw);
}
export function validateBrowserPlan(raw:unknown):BrowserPlan {
  if(!schema(raw)||!raw.title.trim())throw new Error('INVALID_BROWSER_PLAN');
  validateInput(raw);
  assertIntentPlan(raw);
  for(const check of planExpectations(raw)){
    const {type,relation,expected,from}=check;
    if(!validTarget(check))throw new Error('INVALID_BROWSER_PLAN');
    if(relation&&(!raw.actions.length||!allowedRelation(type,relation)))throw new Error('INVALID_BROWSER_RELATION');
    if(relation==='unchanged'?expected!==undefined:!expected?.trim())throw new Error('INVALID_BROWSER_PLAN');
    if(relation==='transition'?(!from?.trim()||from===expected):from!==undefined)throw new Error('INVALID_BROWSER_TRANSITION');
    if((relation==='increase'||relation==='decrease')&&!positiveAmount(expected!))throw new Error('INVALID_BROWSER_AMOUNT');
    const values=[from,expected].filter((v):v is string=>v!==undefined);
    if(type==='count'&&(check.position!==undefined||values.some(v=>!/^[1-9]\d{0,3}$/.test(v))))throw new Error('INVALID_BROWSER_COUNT');
    if(type==='checked'&&values.some(v=>!['true','false'].includes(v)))throw new Error('INVALID_BROWSER_CHECKED');
  }
  return structuredClone(raw);
}
