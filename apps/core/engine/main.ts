import { createInterface } from 'node:readline';
import type { Observation, TemplateSpec, Transition } from '@website-verification/contracts';
import { object, string, requireThat, list, flag, validateTemplate } from './contract.js';
import { advanceAdmission, authorize, publish, loadDecision } from './admission.js';
import { Run } from './run.js';

const used = new Set<string>();
const replies = new Map<string, {line: string, result: Transition}>();
let current: Run | undefined, waiting: {runId: string, messageId: string} | undefined;

function handle(line: string) {
  let runId = '', messageId = '';
  function emit(status: string, code: string, data: unknown = null, id = messageId) {
    process.stdout.write(JSON.stringify({schemaVersion:1,messageId:id,runId,kind:'event',payload:{status,code,data}}) + '\n');
  }
  const done = (data: unknown) => emit('completed','OK',data);
  try {
    const msg = object(JSON.parse(line));
    messageId = string(msg.messageId);
    runId = string(msg.runId);
    requireThat(messageId && runId && Buffer.byteLength(line) < 1024 * 1024,'INVALID_MESSAGE');
    requireThat(msg.schemaVersion === 1, 'UNSUPPORTED_VERSION');
    const kind = string(msg.kind), p = object(msg.payload);
    const run = current?.id === runId ? current : undefined;
    const cached = run && replies.get(messageId);
    if (cached) {
      requireThat(cached.line === line,'MESSAGE_ID_CONFLICT');
      if (run.state !== 'running') return done(run.transition('TERMINAL'));
      if (cached.result.actions.some(a => run.consumed.has(a.actionId))) return done(run.transition('DUPLICATE_MESSAGE'));
      return done(cached.result);
    }
    if (kind === 'start' && p.operation === 'tick') {
      requireThat(run,'UNKNOWN_RUN');
      return done(run.tick());
    }
    if (kind === 'observation' || (kind === 'cancel' && run)) {
      requireThat(run,'UNKNOWN_RUN');
      const active = run.state === 'running';
      const result = kind === 'cancel' ? run.cancel() : run.observe(p.observation as Observation);
      if (active && result.code !== 'DUPLICATE_OBSERVATION') replies.set(messageId,{line,result});
      return done(result);
    }
    if (kind === 'cancel') {
      if (waiting?.runId === runId) {
        emit('cancelled','CANCELLED',null,waiting.messageId);
        waiting = undefined;
      }
      return emit('cancelled','CANCELLED');
    }
    requireThat(kind === 'start', 'UNKNOWN_KIND');
    requireThat(!waiting, 'CORE_BUSY');
    switch (p.operation ?? 'echo') {
      case 'echo': return done(p);
      case 'wait':
        waiting = {messageId,runId};
        return emit('running','WAITING');
      case 'loadDecision': return done(loadDecision(p));
      case 'advanceAdmission': return done(advanceAdmission(object(p.candidate),object(p.record)));
      case 'matchTemplate': return done({matched:validateTemplate(p.spec,p.capabilities).valid && list(p.ruleHashes).includes(string(p.ruleHash))});
      case 'publishCandidate': case 'checkQualification':
        if (p.operation === 'checkQualification') requireThat(!flag(p.disabled),'VERSION_DISABLED');
        return done(publish(object(p.draft),object(p.review)));
      case 'validateTemplate': case 'runTemplate': {
        const validation = validateTemplate(p.spec,p.capabilities);
        if (p.operation === 'validateTemplate') return done(validation);
        if (!validation.valid) return emit('error','INVALID_TEMPLATE',validation);
        requireThat(!used.has(runId),'RUN_ID_REUSED');
        requireThat(used.size < 256,'RUN_BUDGET_EXCEEDED');
        requireThat(current?.state !== 'running','CORE_BUSY');
        const spec = p.spec as TemplateSpec;
        current = new Run(runId,spec,authorize(p,spec));
        used.add(runId);
        replies.clear();
        const result = current.dispatch();
        replies.set(messageId,{line,result});
        return done(result);
      }
      default: return emit('error','UNKNOWN_OPERATION');
    }
  } catch (e) {
    emit('error', e instanceof Error && /^[A-Z_]+$/.test(e.message) ? e.message : 'INVALID_MESSAGE');
  }
}
process.stderr.write('protocol ready: schema v1; interpreter 1.0.0; TypeScript\n');
createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false}).on('line',handle);
