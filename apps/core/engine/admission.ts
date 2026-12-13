import { isDeepStrictEqual } from 'node:util';
import type { TemplateSpec } from '@website-verification/contracts';
import { type Dict, fields, object, flag, integer, string, list, requireThat, validateTemplate, interpreterVersion } from './contract.js';

export function advanceAdmission(state: Dict, input: Dict) {
  fields(state, ['revisionIndex','status','phase','candidateHash','ruleHash','suiteHash','interpreterVersion','code']);
  const revision = integer(state.revisionIndex);
  requireThat(revision >= 0 && revision <= 2 && state.status !== 'published','INVALID_ADMISSION_STATE');
  const change = (status: string, phase: string, code: string, revisionIndex = revision) =>
    ({...state, revisionIndex, status, phase, code});
  if (state.status === 'rejected' || state.status === 'ready_for_review') return state;
  switch (input.event) {
    case 'needs_rule': return change('needs_rule','waiting','RULE_CONFIRMATION_REQUIRED');
    case 'capability_gap': return change('needs_capability','waiting','CAPABILITY_OR_REFERENCE_GAP');
    case 'provider_fault': case 'scope_fault': return change('validating','paused',string(input.code));
    case 'budget_exhausted': return change('rejected','stopped','BUDGET_EXHAUSTED');
    case 'validation_failed':
      return revision < 2 && flag(input.canRevise)
        ? change('validating','generating','REVISION_REQUIRED',revision+1)
        : change('rejected','stopped','REVISION_LIMIT_REACHED');
    case 'validated': case 'trial': {
      const record = object(input.record), gates = object(record.gateResults);
      requireThat(string(state.candidateHash) && record.candidateHash === state.candidateHash &&
        record.ruleHash === string(state.ruleHash), 'STALE_VALIDATION_RECORD');
      if (input.event === 'validated') {
        requireThat(record.scope === 'template_validation' && string(state.suiteHash) && record.suiteHash === state.suiteHash &&
          string(state.interpreterVersion) && record.interpreterVersion === state.interpreterVersion, 'STALE_VALIDATION_RECORD');
        requireThat(['static','coverage','observation','http','admitted'].every(key => gates[key] === true), 'VALIDATION_NOT_PASSED');
        return change('validating','awaiting_trial','TARGET_TRIAL_REQUIRED');
      }
      requireThat(state.phase === 'awaiting_trial' && record.scope === 'project_trial' && string(record.projectId) &&
        string(record.mappingHash) && gates.completed === true && gates.conclusive === true, 'TRIAL_NOT_COMPLETED');
      return change('ready_for_review','completed','REVIEW_REQUIRED');
    }
    default: throw new Error('UNKNOWN_ADMISSION_EVENT');
  }
}

export function publish(draft: Dict, review: Dict) {
  const spec = object(draft.spec), rule = object(draft.rule);
  requireThat(rule.confirmation === 'confirmed' && validateTemplate(spec,draft.capabilities).valid, 'INVALID_TEMPLATE_OR_RULE');
  const ref = object(spec.ruleRef);
  requireThat(ref.id === rule.id && ref.version === rule.version, 'STALE_RULE');
  const validation = object(draft.validation), trial = object(draft.trial);
  requireThat(validation.interpreterVersion === interpreterVersion && trial.interpreterVersion === interpreterVersion, 'STALE_INTERPRETER');
  const initial = {revisionIndex: 0, status:'validating', phase:'validating_draft', code:'', interpreterVersion,
    candidateHash:draft.candidateHash, ruleHash:draft.ruleHash, suiteHash:validation.suiteHash};
  const validated = advanceAdmission(initial, {event:'validated',record:validation});
  const ready = advanceAdmission(validated, {event:'trial',record:trial});
  requireThat(ready.status === 'ready_for_review','CANDIDATE_NOT_READY');
  requireThat(list(validation.evidenceRefs).length && list(trial.evidenceRefs).length, 'MISSING_EVIDENCE');
  requireThat(review.decision === 'approve' && review.scope === string(draft.draftHash) &&
    review.validationRef === string(validation.recordRef), 'REVIEW_REQUIRED_OR_STALE');
  for (const k of ['businessConfirmation','technicalReviewer','time']) requireThat(string(review[k]).trim(), 'REVIEW_REQUIRED');
  return {status:'published',candidateHash:draft.candidateHash,draftHash:draft.draftHash};
}

export type Scope = 'observation_validation' | 'published_template' | 'observation_only';
export function authorize(payload: Dict, spec: TemplateSpec): Scope {
  const scope = object(payload.scope), rule = object(payload.rule);
  const kind = scope.kind;
  requireThat(scope.confirmed === true, 'ADMISSION_REQUIRED');
  const keys = ['id','version','source','preconditions','expectedChanges','invariants','completionDeadline'];
  if (kind === 'observation_validation') {
    requireThat(string(scope.validationRef), 'ADMISSION_REQUIRED');
  } else if (kind === 'published_template' || kind === 'observation_only') {
    const qualification = object(scope.qualification);
    requireThat(qualification.status === 'published', 'ADMISSION_REQUIRED');
    publish(qualification, object(qualification.review));
    requireThat(isDeepStrictEqual(spec,qualification.spec),'TEMPLATE_VERSION_MISMATCH');
    const qualified = object(qualification.rule);
    for (const k of keys) requireThat(isDeepStrictEqual(rule[k],qualified[k]), 'RULE_VERSION_MISMATCH');
  } else throw new Error('ADMISSION_REQUIRED');
  fields(rule, [...keys, 'confirmation']);
  requireThat(rule.confirmation === (kind === 'observation_only' ? 'pending' : 'confirmed') &&
    string(rule.source) && rule.id === spec.ruleRef.id && rule.version === spec.ruleRef.version, 'RULE_CONFIRMATION_REQUIRED');
  for (const k of ['preconditions','expectedChanges','invariants']) list(rule[k]).forEach(string);
  const ms = integer(rule.completionDeadline);
  requireThat(ms >= 1 && ms <= 300000, 'INVALID_BUDGET');
  requireThat(ms >= spec.limits.runTimeoutMs, 'RULE_DEADLINE_EXCEEDED');
  return kind;
}

export function loadDecision(p: Dict) {
  let status = 'unknown';
  if (integer(p.failed)>0) status = 'fail';
  else if (integer(p.unknown) === 0 && flag(p.completed) && flag(p.targetReached) && flag(p.thresholdsConfirmed) && !flag(p.generatorLimited)) {
    status = flag(p.withinThresholds) ? 'pass' : 'fail';
  }
  return {status,higherLoadTested:false};
}
