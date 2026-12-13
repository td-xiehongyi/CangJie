import type { CapabilitySet, Expr, TemplateSpec, ValidationResult } from '@website-verification/contracts';
import { isDeepStrictEqual } from 'node:util';
import { fixedBoolean } from './values.js';

export type Dict = Record<string, unknown>;
export const interpreterVersion = '1.0.0';
export function requireThat(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}
export function object(v: unknown): Dict {
  requireThat(v !== null && typeof v === 'object' && !Array.isArray(v), 'INVALID_OBJECT');
  return v as Dict;
}
export function string(v: unknown): string {
  requireThat(typeof v === 'string', 'INVALID_STRING');
  return v;
}
export function integer(v: unknown): number {
  requireThat(Number.isSafeInteger(v), 'INVALID_INTEGER');
  return v as number;
}
export function flag(v: unknown): boolean {
  requireThat(typeof v === 'boolean', 'INVALID_BOOLEAN');
  return v;
}
export function list(v: unknown): unknown[] {
  requireThat(Array.isArray(v), 'INVALID_ARRAY');
  return v;
}
export function fields(v: unknown, required: string[], optional: string[] = []) {
  const obj = object(v);
  requireThat(Object.keys(obj).every(k => required.includes(k) || optional.includes(k)), 'UNSUPPORTED_FIELD');
  requireThat(required.every(k => Object.hasOwn(obj, k)), 'MISSING_FIELD');
}
function identifier(v: unknown) {
  const name = string(v);
  requireThat(name && Buffer.byteLength(name) <= 80, 'INVALID_ID');
  requireThat(/^[A-Za-z0-9_-]+$/.test(name) && !['__proto__','constructor','prototype'].includes(name), 'UNSAFE_PATH');
}
export function rejectAnswers(value: unknown) {
  requireThat(!/evaluation_?label|expectedanswer|answers[\\/]|answerfile|defect_?switch|answerdir|groundtruth/i.test(JSON.stringify(value)), 'ANSWER_ACCESS');
}
const operators = ['field','const','exists','eq','neq','count','contains','all','any','not'];

function checkExpression(e: Expr, vars: Set<string>, caps: CapabilitySet, depth = 0): boolean {
  requireThat(depth <= 16, 'EXPRESSION_BUDGET');
  object(e);
  requireThat(operators.includes(e.op) && caps.expressions.includes(e.op), 'UNKNOWN_EXPRESSION');
  switch (e.op) {
    case 'field':
      fields(e, ['op','var','path']);
      requireThat(vars.has(e.var), 'UNDEFINED_VARIABLE');
      requireThat(list(e.path).length <= 12, 'UNSAFE_PATH');
      e.path.forEach(identifier);
      return e.var !== 'params';
    case 'const':
      fields(e, ['op','value']);
      return false;
    case 'exists': case 'count': case 'not':
      fields(e, ['op','arg']);
      requireThat(e.op !== 'exists' || object(e.arg).op === 'field', 'INVALID_EXISTS_ARGUMENT');
      return checkExpression(e.arg, vars, caps, depth + 1);
    default: {
      fields(e, ['op','args']);
      const n = list(e.args).length;
      requireThat(e.op === 'all' || e.op === 'any' ? n >= 1 && n <= 32 : n === 2, 'INVALID_ARITY');
      // Validate every branch, including branches after the first observation.
      const reads = e.args.map(arg => checkExpression(arg, vars, caps, depth + 1));
      if (e.op === 'eq' || e.op === 'neq') requireThat(!isDeepStrictEqual(e.args[0],e.args[1]),'TAUTOLOGY');
      return reads.includes(true);
    }
  }
}
function add(set: Set<string>, key: string, code = 'DUPLICATE_ID') {
  identifier(key);
  requireThat(!set.has(key), code);
  set.add(key);
}
function check(spec: TemplateSpec, caps: CapabilitySet) {
  fields(spec, ['id','revision','ruleRef','parameters','requiredCapabilities','checks','steps','assertions','evidenceRequirements','limits']);
  rejectAnswers(spec);
  identifier(spec.id);
  requireThat(integer(spec.revision) >= 1, 'INVALID_VERSION');
  fields(spec.ruleRef, ['id','version']);
  identifier(spec.ruleRef.id);
  requireThat(integer(spec.ruleRef.version) >= 1,'INVALID_VERSION');
  object(spec.parameters);
  fields(caps, ['operations','actorRefs','expressions']);
  for (const v of [caps.operations, caps.actorRefs, caps.expressions]) list(v).forEach(identifier);
  requireThat(caps.expressions.every(op => operators.includes(op)), 'UNKNOWN_EXPRESSION');
  requireThat(list(spec.requiredCapabilities).every(op => caps.operations.includes(string(op))), 'UNKNOWN_OPERATION');
  fields(spec.evidenceRequirements, ['identityVerified','queryComplete','acceptanceKnown','evidenceRefs']);
  requireThat(Object.values(spec.evidenceRequirements).every(v => v === true), 'WEAK_EVIDENCE_REQUIREMENT');
  fields(spec.limits, ['maxActions','actionTimeoutMs','runTimeoutMs']);
  const {maxActions, actionTimeoutMs: actionMs, runTimeoutMs: runMs} = spec.limits;
  requireThat(integer(maxActions) >= 1 && maxActions <= 64 && integer(actionMs) >= 1 &&
    actionMs <= 30000 && integer(runMs) >= actionMs && runMs <= 300000, 'INVALID_BUDGET');
  const {steps, assertions, checks} = spec;
  requireThat(list(steps).length && list(assertions).length && list(checks).length &&
    checks.length <= 16 && assertions.length <= 64 && steps.length <= maxActions, 'BUDGET_EXCEEDED');
  const ids = new Set<string>(), stepIds = new Set<string>(), assertionIds = new Set<string>();
  checks.forEach(id => add(ids, id));
  for (const checkId of checks) {
    const vars = new Set(['params']);
    let ns = 0, na = 0;
    for (const step of steps) {
      fields(step, ['stepId','checkId','operationId','actorRef','bindings','output'], ['expectedAcceptance']);
      requireThat(step.expectedAcceptance === undefined || ['accepted','rejected'].includes(step.expectedAcceptance),'INVALID_ACCEPTANCE');
      requireThat(ids.has(step.checkId),'UNKNOWN_CHECK');
      if (step.checkId !== checkId) continue;
      ns++;
      add(stepIds,step.stepId);
      requireThat(caps.operations.includes(step.operationId) && spec.requiredCapabilities.includes(step.operationId),'UNKNOWN_OPERATION');
      requireThat(caps.actorRefs.includes(step.actorRef),'UNKNOWN_ACTOR');
      object(step.bindings);
      for (const [key, value] of Object.entries(step.bindings)) {
        identifier(key);
        checkExpression(value,vars,caps);
      }
      add(vars,step.output,'DUPLICATE_VARIABLE');
    }
    for (const assertion of assertions) {
      fields(assertion, ['id','checkId','expr']);
      requireThat(ids.has(assertion.checkId), 'UNKNOWN_CHECK');
      if (assertion.checkId !== checkId) continue;
      na++;
      add(assertionIds,assertion.id);
      requireThat(checkExpression(assertion.expr,vars,caps),'CONSTANT_ASSERTION');
      const fixed = fixedBoolean(assertion.expr);
      requireThat(fixed === undefined, fixed ? 'TAUTOLOGY' : 'CONSTANT_ASSERTION');
    }
    requireThat(ns && na,'EMPTY_CHECK');
  }
}
export function validateTemplate(spec: unknown, capabilities: unknown): ValidationResult {
  try {
    check(spec as TemplateSpec, capabilities as CapabilitySet);
    return {valid: true, issues: [], interpreterVersion};
  } catch (error) {
    return {valid: false, issues: [{code: error instanceof Error ? error.message : 'INVALID_TEMPLATE'}], interpreterVersion};
  }
}
