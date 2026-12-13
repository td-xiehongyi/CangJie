import type {AnalysisScope,SourceSnapshot,SourceExcerpt} from '@website-verification/contracts/discovery';
import {sourceLimits} from '@website-verification/contracts/discovery';
import {MODEL_PRESET} from '../model/budget.js';
import {scopedSourceFiles} from './access.js';
import {readIndexedFile,sourceHash,sourceLines,containsSecret} from './index.js';
import {serviceUrl} from '../model/endpoint.js';
export interface FullAnalysisInput {mode:'automatic'|'prompt';prompt:string;manifestHash?:string}
export const fullInputLimits=Object.freeze({fileBytes:sourceLimits.fullFileBytes,totalBytes:sourceLimits.fullFileBytes,promptCharacters:8000,requestBytes:MODEL_PRESET.maxInputBytes});
export async function prepareFullFileInput(snapshot:SourceSnapshot,scope:AnalysisScope,config:{model:string;serviceUrl:string},input:FullAnalysisInput){
 if(!input||!['automatic','prompt'].includes(input.mode)||typeof input.prompt!=='string'||input.prompt.length>fullInputLimits.promptCharacters||input.mode==='prompt'&&!input.prompt.trim())throw new Error('INVALID_ANALYSIS_INPUT');
 if(containsSecret(input.prompt))throw new Error('SENSITIVE_FILE');
 const files=scopedSourceFiles(snapshot,scope);
 if(!files.length)throw new Error('EMPTY_ANALYSIS_INPUT');
 const reads:SourceExcerpt[]=[];let totalBytes=0;
 for(const file of files){
  totalBytes+=file.bytes;
  if(file.bytes>fullInputLimits.fileBytes)throw new Error('FULL_INPUT_TOO_LARGE: '+file.path+' 单文件超过'+fullInputLimits.fileBytes+'字节');
  if(totalBytes>fullInputLimits.totalBytes)throw new Error('FULL_INPUT_TOO_LARGE: 完整正文合计超过'+fullInputLimits.totalBytes+'字节');
  const text=await readIndexedFile(snapshot,file);
  reads.push({kind:'full-file',text,bytes:Buffer.byteLength(text),ref:{snapshotId:snapshot.id,path:file.path,fileHash:file.hash,startLine:1,endLine:sourceLines(text).length,excerptHash:sourceHash(text)}});
 }
 const binding={scopeHash:scope.scopeHash,snapshotId:snapshot.id,sourceHash:snapshot.sourceHash,model:config.model,serviceUrl:serviceUrl(config.serviceUrl),mode:input.mode,prompt:input.prompt,files:reads.map(r=>r.ref)};
 // Conservative visible preview bound. The provider checks the exact encoded envelope again before any network call.
 const estimatedRequestBytes=estimateEnvelope({binding,reads,index:files});
 if(estimatedRequestBytes>fullInputLimits.requestBytes)throw new Error('FULL_INPUT_TOO_LARGE: 包含索引与转义后的请求超过预算，请缩小范围或改用按需分析');
 return {model:config.model,serviceUrl:binding.serviceUrl,mode:input.mode,prompt:input.prompt,reads,totalBytes,estimatedRequestBytes,manifestHash:sourceHash(JSON.stringify(binding)),limits:fullInputLimits,excluded:snapshot.indexIssues};
}

// Account for the second JSON encoding of message.content, including quoted
// code and backslashes. Allow 8 KiB for instructions and provider metadata.
// ModelProvider still checks the exact encoded request before dispatch.
function estimateEnvelope(value:unknown) {
  return Buffer.byteLength(JSON.stringify(JSON.stringify(value)))+8192;
}

// A scoped, multi-turn discovery starts with metadata only. The user grants
// access to this precise file set, never to the unfiltered project directory.
export function prepareIndexInput(snapshot:SourceSnapshot,scope:AnalysisScope,config:{model:string;serviceUrl:string}){
  const files=scopedSourceFiles(snapshot,scope);
  if (!files.length) throw new Error('EMPTY_ANALYSIS_INPUT');
  const index=files.map(({path,hash,bytes,language,lineCount,symbols,imports,routes})=>({path,hash,bytes,language,lineCount,symbols,imports,routes}));
  const binding={mode:'indexed',scopeHash:scope.scopeHash,snapshotId:snapshot.id,sourceHash:snapshot.sourceHash,model:config.model,serviceUrl:serviceUrl(config.serviceUrl),index};
  const estimatedRequestBytes=estimateEnvelope(binding);
  if(estimatedRequestBytes>fullInputLimits.requestBytes)throw new Error('INDEX_TOO_LARGE');
  return {mode:binding.mode,model:config.model,serviceUrl:binding.serviceUrl,index,estimatedRequestBytes,manifestHash:sourceHash(JSON.stringify(binding)),totalBytes:files.reduce((sum,f)=>sum+f.bytes,0)};
}
