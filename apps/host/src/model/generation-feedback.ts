import type {Expr,TemplateSpec} from '@website-verification/contracts';

// Only public contract diagnostics may cross a model or workbench boundary.
// Do not interpolate model values, internal test cases, or target observations.
const guidance={
  TITLE_UPDATE_INTENT_MISMATCH:'The create and update steps used different intent sources. Omit intent throughout this check to use automatic correlation, or use the same nonempty string source on both writes.',
  TITLE_QUERY_INTENT_MISMATCH:'A query filtered by an intent different from the created record. Query that record by ID and omit intent, or use the exact same explicit intent source as both writes.',
  TITLE_INVALID_INTENT:'An explicit intent must be a nonempty string constant or read from a declared nonempty string parameter. Prefer automatic correlation.',
  TITLE_TRANSPORT_BINDING:'Remove attemptId and intentId from step bindings. The executor supplies the attempt automatically. Omit intent for automatic correlation or use the public binding named intent.',
  TITLE_INPUT_MISMATCH:'Bind the creation title to params.title and the update title to params.newTitle using field expressions. Never copy the current parameter values into constants.',
  TITLE_RECORD_MISMATCH:'The reads and update must refer to the same created record. Bind the ID from that record, never a fixed ID or an unrelated parameter.',
  TEMPLATE_SCHEMA_OR_RULE_BINDING_INVALID:'Check the public schema, rule ID and version, parameter values, action order, actors, assertion IDs, and execution limits.',
  CANDIDATE_DID_NOT_ESTABLISH_ALL_RULE_OBLIGATIONS:'Check the bindings and every confirmed obligation against the public operation format. Verify the stored result with an independent query. Preserve each assertion and treat missing evidence as unknown.',
  INVALID_CAPABILITY_DECLARATION:'Use only available operation IDs in requiredCapabilities. Keep roles and expression operators in their own fields.',
  INVALID_CANDIDATE_RESPONSE:'Return exactly spec and reference, using the provided public schema.',
  INVALID_JSON:'Return one complete JSON object without any surrounding text.',
  EMPTY_OUTPUT:'Return the required JSON object with the executable spec.',
  TRUNCATED_OUTPUT:'Keep each explanation brief and return a complete JSON object.'
} as const;
export type CandidateDiagnostic=keyof typeof guidance;

export function publicDiagnostics(codes:readonly string[]):CandidateDiagnostic[]{
  return [...new Set(codes.filter((v):v is CandidateDiagnostic=>typeof v==='string'&&Object.hasOwn(guidance,v)))];
}
export function revisionHints(codes:readonly CandidateDiagnostic[]):string[]{
  return codes.map(code=>guidance[code]);
}

// Compare the source of a value, not only today's value. Two different params
// may happen to be equal now and diverge when the caller varies one of them.
function intentSource(expr:Expr|undefined,params:TemplateSpec['parameters']):string|null|undefined{
  if(expr===undefined)return undefined; // Executor supplies a check-scoped intent.
  if(expr.op==='const')return typeof expr.value==='string'&&expr.value.trim()?'const:'+expr.value:null;
  if(expr.op!=='field'||expr.var!=='params'||expr.path.length!==1)return null;
  const name=expr.path[0]!;
  const value=Object.hasOwn(params,name)?params[name]:undefined;
  return typeof value==='string'&&value.trim()?'param:'+name:null;
}

/** The public step order and schema have already been verified. */
export function titleBindingIssues(spec:TemplateSpec):CandidateDiagnostic[]{
  const issues:CandidateDiagnostic[]=[];
  const sources=spec.steps.map(step=>intentSource(step.bindings.intent,spec.parameters));
  const [create,before,update,after]=sources;
  if(sources.includes(null))issues.push('TITLE_INVALID_INTENT');
  else if(create!==update)issues.push('TITLE_UPDATE_INTENT_MISMATCH');
  else if([before,after].some(value=>value!==undefined&&value!==create))issues.push('TITLE_QUERY_INTENT_MISMATCH');

  // These are transport fields. Treating them as step inputs can make a
  // draft look scoped even when the adapter ignores those values.
  if(spec.steps.some(({bindings})=>Object.hasOwn(bindings,'attemptId')||Object.hasOwn(bindings,'intentId'))){
    issues.push('TITLE_TRANSPORT_BINDING');
  }
  for(const [index,name] of [[0,'title'],[2,'newTitle']] as const){
    const title=spec.steps[index]!.bindings.title;
    if(title?.op!=='field'||title.var!=='params'||title.path.length!==1||title.path[0]!==name){
      issues.push('TITLE_INPUT_MISMATCH');
      break;
    }
  }

  // Both reads and the update must use the created ID, directly or through
  // another read/write of that same record.
  const outputs=new Set([spec.steps[0]!.output]);
  for(const step of spec.steps.slice(1)){
    const id=step.bindings.id;
    if(id?.op!=='field'||!outputs.has(id.var)||id.path.length!==1||id.path[0]!=='id'){
      issues.push('TITLE_RECORD_MISMATCH');
      break;
    }
    outputs.add(step.output);
  }
  return issues;
}
