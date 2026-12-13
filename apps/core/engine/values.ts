import type { Expr, Json } from '@website-verification/contracts';

export interface Evaluation {
  value: Json;
  reason?: string;
  unknownReasons: string[];
}
export const unknown = (reason: string): Evaluation => ({value: null, reason, unknownReasons: [reason]});
const known = (value: Json, unknownReasons: string[] = []): Evaluation => ({value, unknownReasons});
const mismatch = () => unknown('TYPE_MISMATCH');
const missing = () => unknown('MISSING_VALUE');
const kind = (v: Json) => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;

// A missing property and two different values carry different evidence.
export function compare(a: Json, b: Json): Evaluation {
  if (kind(a) !== kind(b)) return mismatch();
  if (a === null || typeof a !== 'object') return known(a === b);
  const other = b as Record<string, Json>;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(other).length) return Array.isArray(a) ? known(false) : missing();
  let equal = true;
  for (const key of keys) {
    if (!Object.hasOwn(other, key)) return missing();
    const result = compare((a as Record<string, Json>)[key]!, other[key]!);
    if (result.reason) return result;
    if (!result.value) equal = false;
  }
  return known(equal);
}

export function evaluate(e: Expr, vars: Map<string, Json>): Evaluation {
  if (e.op === 'const') return known(e.value);
  if (e.op === 'field') {
    let value = vars.get(e.var);
    for (const key of e.path) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value,key)) return missing();
      value = value[key];
    }
    return value === undefined ? missing() : known(value);
  }
  if ('arg' in e) {
    const v = evaluate(e.arg, vars);
    if (e.op === 'exists' && v.reason === 'MISSING_VALUE') return known(false);
    if (v.reason) return v;
    if (v.unknownReasons.length) return unknown(v.unknownReasons[0]!);
    if (e.op === 'exists') return known(true);
    if (e.op === 'count') return Array.isArray(v.value) ? known(v.value.length) : mismatch();
    return typeof v.value === 'boolean' ? known(!v.value) : mismatch();
  }

  if (e.op === 'all' || e.op === 'any') {
    const reasons: string[] = [];
    let reason: string | undefined, hasFalse = false, hasTrue = false;
    for (const arg of e.args) {
      const item = evaluate(arg, vars);
      reasons.push(...item.unknownReasons);
      if (item.reason) reason = item.reason;
      else if (typeof item.value !== 'boolean') {reason = 'TYPE_MISMATCH'; reasons.push(reason);}
      else if (item.value) hasTrue = true;
      else hasFalse = true;
    }
    // A proved violation survives other missing evidence, but cannot be negated into a pass.
    if (e.op === 'all' && hasFalse) return known(false, reasons);
    if (reason || reasons.length) return unknown(reason ?? reasons[0]!);
    return known(e.op === 'all' ? !hasFalse : hasTrue);
  }
  const a = evaluate(e.args[0]!, vars), b = evaluate(e.args[1]!, vars);
  if (a.reason || b.reason) return a.reason ? a : b;
  const partial = a.unknownReasons[0] ?? b.unknownReasons[0];
  if (partial) return unknown(partial);
  if (e.op === 'contains') {
    if (!Array.isArray(a.value)) return mismatch();
    let found = false;
    for (const item of a.value) {
      const result = compare(item, b.value);
      if (result.reason) return result;
      if (result.value) found = true;
    }
    return known(found);
  }
  const result = compare(a.value, b.value);
  return result.reason || e.op === 'eq' ? result : known(!result.value);
}

export function fixedBoolean(e: Expr): boolean | undefined {
  switch (e.op) {
    case 'const': return typeof e.value === 'boolean' ? e.value : undefined;
    case 'exists': return e.arg.path.length === 0 ? true : undefined;
    case 'not': {
      const v = fixedBoolean(e.arg);
      return v === undefined ? undefined : !v;
    }
    case 'all': case 'any': {
      const decisive = e.op === 'any', values = e.args.map(fixedBoolean);
      return values.includes(decisive) ? decisive : values.includes(undefined) ? undefined : !decisive;
    }
    case 'eq': case 'neq': {
      const a = e.args[0]!, b = e.args[1]!;
      const x = fixedBoolean(a), y = fixedBoolean(b);
      if (x !== undefined && y !== undefined) return (x === y) === (e.op === 'eq');
      if (a.op === 'const' && b.op === 'const') {
        const result = compare(a.value, b.value);
        if (!result.reason) return result.value === (e.op === 'eq');
      }
    }
  }
  return undefined;
}
