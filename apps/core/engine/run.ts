import type { Json, Observation, TemplateSpec, ToolAction, Transition, Verdict } from '@website-verification/contracts';
import type { Scope } from './admission.js';
import { fields, flag, list, rejectAnswers, requireThat, string } from './contract.js';
import { evaluate, unknown } from './values.js';

export class Run {
  state: Transition['state'] = 'running';
  readonly consumed = new Set<string>();
  private readonly started = performance.now();
  private sentAt = 0;
  private index = 0;
  private step = 0;
  private sent = 0;
  private pending?: ToolAction;
  private readonly variables = new Map<string, Json>();
  private readonly verdicts: Verdict[] = [];
  private evidence: string[] = [];

  constructor(readonly id: string, private readonly spec: TemplateSpec, private readonly scope: Scope) {
    this.variables.set('params', spec.parameters);
  }

  private get check() {return this.spec.checks[this.index]!;}
  private get steps() {return this.spec.steps.filter(s => s.checkId === this.check);}
  private get remaining() {return this.spec.limits.runTimeoutMs - Math.floor(performance.now() - this.started);}
  private get expired() {return performance.now() - this.sentAt >= this.spec.limits.actionTimeoutMs;}
  transition(code: string, actions: ToolAction[] = []): Transition {
    return {runId:this.id,state:this.state,code,actions,verdicts:[...this.verdicts]};
  }

  private finish(reason = '') {
    for (const a of this.spec.assertions) {
      if (a.checkId !== this.check || this.scope === 'observation_only') continue;
      const v = reason ? unknown(reason) : evaluate(a.expr, this.variables);
      let status: Verdict['status'] = 'inconclusive', reasonCode = v.reason;
      if (reasonCode === 'EXPECTED_REJECTION_VIOLATED') status = 'fail';
      else if (!reasonCode) {
        if (typeof v.value !== 'boolean') reasonCode = 'TYPE_MISMATCH';
        else if (v.value && v.unknownReasons.length) reasonCode = v.unknownReasons[0]!;
        else {
          status = v.value ? 'pass' : 'fail';
          reasonCode = v.value ? 'ASSERTION_TRUE' : 'ASSERTION_FALSE';
        }
      }
      this.verdicts.push({status,reasonCode,ruleRef:this.spec.ruleRef,checkId:this.check,assertionRef:a.id,
        evidenceRefs:this.evidence,unknownReasons:v.unknownReasons,scope:this.scope});
    }
    this.index++;
    this.step = 0;
    this.pending = undefined;
    this.variables.clear();
    this.variables.set('params', this.spec.parameters);
    this.evidence = [];
  }

  dispatch(): Transition {
    if (this.state !== 'running') return this.transition('TERMINAL');
    while (this.index < this.spec.checks.length) {
      if (this.remaining <= 0) {this.finish('RUN_DEADLINE'); continue;}
      const current = this.steps[this.step];
      if (!current) {this.finish(); continue;}
      const bindings: Record<string, Json> = {};
      let reason = '';
      for (const [key, expr] of Object.entries(current.bindings)) {
        const v = evaluate(expr, this.variables);
        if (v.reason) reason = v.reason;
        else bindings[key] = v.value;
      }
      if (reason) {this.finish(reason); continue;}
      if (this.sent >= this.spec.limits.maxActions) {this.finish('BUDGET_EXCEEDED'); continue;}
      const deadline = Math.min(this.remaining, this.spec.limits.actionTimeoutMs);
      if (deadline < 1) {this.finish('RUN_DEADLINE'); continue;}
      const intentId = this.id + ':' + this.check;
      this.pending = {
        actionId: this.id + ':a' + (++this.sent), intentId, attemptId: intentId + ':attempt-1',
        operationId: current.operationId, actorRef: current.actorRef, checkId: this.check, stepId: current.stepId,
        bindings,deadline,isolationKey:intentId,requiresBaseline:this.step === 0
      };
      this.sentAt = performance.now();
      return this.transition('ACTION_READY', [this.pending]);
    }
    this.state = 'completed';
    return this.transition('COMPLETED');
  }

  tick(): Transition {
    if (this.state !== 'running') return this.transition('TERMINAL');
    if (this.remaining <= 0) this.finish('RUN_DEADLINE');
    else if (this.pending && this.expired) {
      this.consumed.add(this.pending.actionId);
      this.finish('ACTION_DEADLINE');
    } else return this.transition('WAITING');
    return this.dispatch();
  }

  observe(o: Observation): Transition {
    if (this.state !== 'running') return this.transition('TERMINAL');
    if (this.consumed.has(string(o.actionId))) return this.transition('DUPLICATE_OBSERVATION');
    const p = this.pending;
    requireThat(p && p.actionId === o.actionId && p.attemptId === o.attemptId && p.intentId === o.intentId, 'UNKNOWN_ACTION');
    fields(o, ['actionId','attemptId','intentId','transportStatus','identityVerified','acceptance','result','queryComplete','evidenceRefs']);
    requireThat(['ok','timeout','error'].includes(o.transportStatus), 'INVALID_TRANSPORT_STATUS');
    const identified = flag(o.identityVerified), complete = flag(o.queryComplete);
    let reason = this.remaining <= 0 ? 'RUN_DEADLINE' : this.expired ? 'ACTION_DEADLINE' : '';
    requireThat(list(o.evidenceRefs).every(ref => string(ref).length > 0),'INVALID_EVIDENCE');
    requireThat(['accepted','rejected','unknown'].includes(o.acceptance),'INVALID_ACCEPTANCE');
    if (!reason && (o.transportStatus !== 'ok' || !identified || !complete || o.acceptance === 'unknown' || !o.evidenceRefs.length)) {
      reason = 'INSUFFICIENT_EVIDENCE';
    }
    rejectAnswers(o.result);
    const step = this.steps[this.step]!;
    if (!reason && o.acceptance !== (step.expectedAcceptance ?? 'accepted')) {
      reason = step.expectedAcceptance === 'rejected' ? 'EXPECTED_REJECTION_VIOLATED' : 'UNEXPECTED_ACCEPTANCE';
    }
    // A malformed observation must not consume a pending action or its evidence.
    this.consumed.add(o.actionId);
    this.pending = undefined;
    this.evidence = this.evidence.concat(o.evidenceRefs);
    if (reason) this.finish(reason);
    else {this.variables.set(step.output, o.result); this.step++;}
    return this.dispatch();
  }

  cancel(): Transition {
    if (this.state === 'running') {this.state = 'cancelled'; this.pending = undefined;}
    return this.transition('CANCELLED');
  }
}
