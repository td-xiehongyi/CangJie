import {ModelCredentials} from './credentials.js';
import {ModelBudget} from './budget.js';
import {serviceUrl,OFFICIAL_SERVICE} from './endpoint.js';
import {filterContext,filterDiscoveryContext,type DiscoveryContext,type ContextRequest,type DisclosureConsent} from './context.js';
import {randomUUID} from 'node:crypto';
import {digest} from '../projects/inspect.js';
import {readJson} from '../execution/http-json.js';
export interface ModelConfig {serviceUrl:string;model:string;credentialRef?:string}
export class ModelFault extends Error {constructor(readonly code:string,readonly category:'provider'|'output'|'budget'|'scope'|'config'){super(code);}}
export interface ModelRequest {purpose:'connection'|'proposal'|'candidate'|'discovery'|'business_ir';confirmedRequestHash?:string;instructions:string;payload:unknown;context?:ContextRequest;consent?:DisclosureConsent;discovery?:DiscoveryContext;signal?:AbortSignal}
export class ModelProvider {
  readonly config:ModelConfig;readonly audit:Record<string,unknown>[]=[];
  constructor(config:ModelConfig,readonly credentials:ModelCredentials,readonly budget:ModelBudget,private readonly checkpoint:()=>Promise<void>=async()=>{}){this.config=Object.freeze({...config,serviceUrl:serviceUrl(config.serviceUrl)});}
  async checkConnection(signal?:AbortSignal){
    return this.json({purpose:'connection',instructions:'Return JSON only: copy the JSON object in the user message exactly. Keep the boolean true. No Markdown, explanation or trailing punctuation.',payload:{ok:true},signal});
  }
  /** Local request construction only; no reservation, checkpoint or network. */
  async prepare(request:ModelRequest){
    if(!this.config.model||this.config.model!==this.config.model.trim())throw new ModelFault('MODEL_REQUIRED','config');
    const key=await this.credentials.get(this.config.credentialRef,this.config.serviceUrl);
    let context:{files:unknown[];manifest:unknown[];index?:unknown[];sourceBytes?:number}={files:[],manifest:[]};
    if(request.purpose==='business_ir'){
      if(request.context||request.consent||request.discovery)throw new ModelFault('SCOPE_NOT_ALLOWED','scope');
      const material=[request.instructions,request.payload,this.config.serviceUrl,this.config.model];
      if(JSON.stringify(material)!==JSON.stringify(this.credentials.redact(material)))throw new ModelFault('JOINT_SENSITIVE','scope');
    }else if(request.purpose==='discovery'){
      if(!request.discovery)throw new ModelFault('SENDING_NOT_CONFIRMED','scope');
      context=await filterDiscoveryContext(request.discovery,this.config.serviceUrl,[key]);
    }else if(request.purpose!=='connection'){
      if(!request.context)throw new ModelFault('SENDING_NOT_CONFIRMED','scope');
      context=await filterContext(request.context,request.consent,this.config.serviceUrl,[key]);
    }
    // A probe carries only its expected JSON, with no analysis envelope or project files.
    const material=request.purpose==='connection'?request.payload:{input:request.payload,...(context.index?{index:context.index}:{}),files:context.files};
    const encodedMaterial=JSON.stringify(request.purpose==='discovery'?material:this.credentials.redact(material));
    if(request.purpose==='discovery'&&encodedMaterial.includes(key))throw new ModelFault('SENSITIVE_FILE','scope');
    const messages=[{role:'system',content:this.credentials.redact(request.instructions+'\nRespond with a JSON object only.')},{role:'user',content:encodedMaterial}];
    const body={model:this.config.model,messages,response_format:{type:'json_object'},max_tokens:this.budget.preset.maxOutputTokens,stream:false,...(new URL(this.config.serviceUrl).origin===OFFICIAL_SERVICE?{thinking:{type:'disabled'}}:{})};
    const encoded=JSON.stringify(body);
    return {encoded,context,key,requestHash:digest({serviceUrl:this.config.serviceUrl,encoded})};
  }
  async json(request:ModelRequest):Promise<{value:any;usage:{totalTokens:number;estimated:boolean};audit:Record<string,unknown>}>{
    const {encoded,context,key,requestHash}=await this.prepare(request);
    if(request.purpose==='business_ir'&&request.confirmedRequestHash!==requestHash)throw new ModelFault('JOINT_DISCLOSURE','scope');
    const reservation=this.budget.reserve(Buffer.byteLength(encoded));
    const audit:Record<string,unknown>={id:randomUUID(),purpose:request.purpose,model:this.config.model,serviceUrl:this.config.serviceUrl,presetVersion:this.budget.preset.version,manifest:context.manifest,inputBytes:Buffer.byteLength(encoded),sourceBytes:context.sourceBytes??0,startedAt:new Date().toISOString(),status:'started',usageUnknown:true};this.audit.push(audit);
    // Durably reserve the call before the network side effect. A crashed task
    // retains that reservation; reopening never resets spent/uncertain usage.
    await this.checkpoint();
    try{
      const timeout=AbortSignal.timeout(Math.min(this.budget.preset.timeoutMs,Math.max(1,this.budget.preset.deadlineMs-(Date.now()-this.budget.usage.startedAt))));
      const interrupted=()=>request.signal?.aborted?'ANALYSIS_PAUSED':timeout.aborted?'MODEL_TIMEOUT':undefined;
      let response:Response;try{response=await fetch(this.config.serviceUrl+'/chat/completions',{method:'POST',headers:{authorization:`Bearer ${key}`,'content-type':'application/json'},body:encoded,redirect:'manual',signal:request.signal?AbortSignal.any([timeout,request.signal]):timeout});}catch{throw new ModelFault(interrupted()??'PROVIDER_UNAVAILABLE','provider');}
      if(response.status===401||response.status===403)throw new ModelFault('AUTHENTICATION_FAILED','provider');
      if(response.status===404)throw new ModelFault('MODEL_NOT_FOUND','provider');
      if(!response.ok){
        // Never expose provider response bodies: they may echo credentials or source text.
        await response.body?.cancel().catch(()=>{});
        const code=response.status===429?'MODEL_RATE_LIMITED':response.status===402?'MODEL_PAYMENT_REQUIRED':[400,405,413,415,422].includes(response.status)?'MODEL_REQUEST_REJECTED':'PROVIDER_UNAVAILABLE';
        throw new ModelFault(code,'provider');
      }
      let raw:any;try{raw=await readJson(response);}catch{throw new ModelFault(interrupted()??'INCOMPATIBLE_RESPONSE','provider');}
      if(interrupted())throw new ModelFault(interrupted()!,'provider');
      const total=raw?.usage?.total_tokens;
      if(total!==undefined){
        if(!Number.isSafeInteger(total)||total<0)throw new ModelFault('INCOMPATIBLE_RESPONSE','provider');
        this.budget.settle(reservation,total);audit.totalTokens=total;audit.usageUnknown=false;
      }
      // Missing usage retains the conservative reservation; valid content is still usable.
      const choice=raw?.choices?.[0];if(!choice?.message||typeof choice.message.content!=='string'||typeof choice.finish_reason!=='string')throw new ModelFault('INCOMPATIBLE_RESPONSE','provider');
      if(choice.finish_reason==='length')throw new ModelFault('TRUNCATED_OUTPUT','output');if(choice.finish_reason!=='stop')throw new ModelFault('INCOMPATIBLE_RESPONSE','provider');
      if(!choice.message.content.trim())throw new ModelFault('EMPTY_OUTPUT','output');
      const probe=request.purpose==='connection';
      let value:any;
      try{value=JSON.parse(choice.message.content);}catch{
        // Classify the shape only. Never log or repair a provider's output here.
        if(probe&&choice.message.content.trimStart().startsWith('```'))throw new ModelFault('CONNECTION_MARKDOWN','output');
        throw new ModelFault('INVALID_JSON','output');
      }
      if(!value||typeof value!=='object'||Array.isArray(value)){
        if(!probe)throw new ModelFault('INVALID_JSON','output');
        throw new ModelFault(Array.isArray(value)?'CONNECTION_JSON_ARRAY':'CONNECTION_JSON_SCALAR','output');
      }
      if(probe){
        if(!Object.hasOwn(value,'ok'))throw new ModelFault('INCOMPATIBLE_STRUCTURED_OUTPUT','output');
        if(typeof value.ok!=='boolean')throw new ModelFault('CONNECTION_OK_TYPE','output');
        if(!value.ok)throw new ModelFault('CONNECTION_OK_FALSE','output');
        value={ok:true};
      }
      // Removing an extra member would hide a schema violation or change a literal.
      if(request.purpose==='business_ir'&&JSON.stringify(value)!==JSON.stringify(this.credentials.redact(value)))
        throw new ModelFault('JOINT_SENSITIVE','output');
      audit.status='completed';
      if(request.purpose==='discovery')audit.response=this.credentials.redact(value);
      return {value:this.credentials.redact(value),usage:{totalTokens:total??reservation,estimated:total===undefined},audit};
    }catch(error){audit.status='failed';audit.code=error instanceof ModelFault?error.code:'MODEL_REQUEST_FAILED';throw error;}finally{await this.checkpoint();}
  }
}
