import {Ajv2020} from 'ajv/dist/2020.js';
import {browserLimits,browserAssets,browserLocate,browserExpectations,type BrowserPlan,type BrowserTarget} from '@website-verification/contracts/browser';
import {containsSecret,sourcePath} from '../discovery/index.js';
const text = {type:'string',minLength:1,maxLength:160,pattern:'^[^\\x00-\\x1F\\x7F]+$'};
const position={type:'integer',minimum:1,maximum:100};
const target={by:{enum:Object.keys(browserLocate)},name:text,position};
const required=['by','name','type'];
const schema=new Ajv2020({ownProperties:true}).compile<BrowserPlan>({
  type:'object',additionalProperties:false,required:['title','entry','assets','actions','assertion'],
  properties:{
    title:{...text,maxLength:80},entry:{...text,maxLength:400},
    assets:{type:'array',maxItems:browserLimits.files-1,uniqueItems:true,items:{...text,maxLength:400}},
    actions:{type:'array',maxItems:browserLimits.actions,items:{oneOf:[
      {type:'object',additionalProperties:false,required,properties:{...target,type:{enum:['click','enter']}}},
      {type:'object',additionalProperties:false,required:[...required,'value'],properties:{...target,type:{const:'fill'},value:{...text,maxLength:500}}}
    ]}},
    assertion:{type:'object',additionalProperties:false,required:[...required,'expected'],properties:{
      ...target,type:{enum:Object.keys(browserExpectations)},expected:{...text,maxLength:500}
    }}
  }
});
function validTarget(t:BrowserTarget) {
  if (t.name!==t.name.trim()) return false;
  if (['id','testId','class'].includes(t.by))return /^[a-zA-Z_][\w-]*$/.test(t.name);
  if (t.by==='tag')return /^(?:h[1-6]|span|div|p|ul|ol|li|label|option|button|input|output|strong|small|mark|td|tr|a)$/.test(t.name);
  return !!t.name;
}

export function validateBrowserPlan(raw:unknown):BrowserPlan {
  if (!schema(raw)||!raw.title.trim()||!raw.assertion.expected.trim()||!raw.actions.every(validTarget)||!validTarget(raw.assertion)) throw new Error('INVALID_BROWSER_PLAN');
  const {entry,assets,assertion}=raw;
  if(!/\.html$/i.test(entry)||assets.includes(entry)||[entry,...assets].some(p=>sourcePath(p)!==p||!browserAssets.test(p)))throw new Error('INVALID_BROWSER_FILES');
  if(assertion.type==='count'&&(assertion.position!==undefined||!/^[1-9]\d{0,3}$/.test(assertion.expected)))throw new Error('INVALID_BROWSER_COUNT');
  if(assertion.type==='checked'&&!['true','false'].includes(assertion.expected))throw new Error('INVALID_BROWSER_CHECKED');
  if(containsSecret(JSON.stringify(raw)))throw new Error('SENSITIVE_FILE');
  return structuredClone(raw);
}
