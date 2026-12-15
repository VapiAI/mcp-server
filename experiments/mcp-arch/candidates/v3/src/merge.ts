// Merge-safe writes: JSON-merge-patch over the current resource, provider-switch
// awareness, and in-place edits so long strings are never resent.
import { mcpError } from './http.js';
import { parsePath, step, formatPath } from './paths.js';
import { REDACTED } from './redact.js';

const isObj = (v: any) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export interface MergeContext {
  /** Property names allowed for an object at `keys` whose discriminator `provider` is `value`. */
  variantProps(keys: string[], provider: string): string[] | undefined;
  carry: string[];
  notes: string[];
}

/**
 * RFC 7386 JSON merge patch, with two additions:
 *  - a "[REDACTED]" string in the patch keeps the stored value (agents only ever see the mask);
 *  - when the patch changes an object's `provider`, settings the new provider's schema does
 *    not accept are dropped (and reported) instead of being merged into an invalid object.
 */
export function mergePatch(current: any, patch: any, ctx: MergeContext, keys: string[] = []): any {
  if (patch === REDACTED && typeof current === 'string') return current;
  if (!isObj(patch)) return clone(patch);
  let base: any = isObj(current) ? clone(current) : {};
  if (isObj(current) && 'provider' in patch && current.provider !== undefined && patch.provider !== current.provider) {
    const allowed = ctx.variantProps(keys, String(patch.provider));
    const keep = new Set([...(allowed ?? []), ...ctx.carry]);
    const dropped = Object.keys(base).filter(k => !keep.has(k) && !(k in patch));
    for (const k of dropped) delete base[k];
    ctx.notes.push(`${keys.join('.') || '(root)'}: provider changed ${current.provider} → ${patch.provider}` +
      (dropped.length ? `; dropped settings the new provider does not accept: ${dropped.join(', ')}` : '; all other settings kept'));
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete base[k];
    else base[k] = mergePatch(base[k], v, ctx, [...keys, k]);
  }
  return base;
}

export type Edit =
  | { op: 'set'; field: string; value: any }
  | { op: 'unset'; field: string }
  | { op: 'append' | 'prepend'; field: string; text: string; separator?: string }
  | { op: 'replace'; field: string; find: string; text: string; all?: boolean }
  | { op: 'add'; field: string; value?: any; values?: any[] }
  | { op: 'remove'; field: string; value?: any; match?: Record<string, any> };

function locate(root: any, field: string, create: boolean): { parent: any; key: string | number; concrete: Array<string | number> } {
  const segs = parsePath(field);
  if (!segs.length) throw mcpError('INVALID_EDIT', `Empty field path in edit.`);
  let cur = root;
  const concrete: Array<string | number> = [];
  for (let i = 0; i < segs.length - 1; i++) {
    let k = step(cur, segs[i]);
    if (k === undefined) throw mcpError('INVALID_EDIT', `Edit path ${field}: nothing at ${formatPath(concrete)}${concrete.length ? '' : '(root)'} matches ${JSON.stringify(segs[i])}.`);
    if (cur[k] === undefined || cur[k] === null) {
      if (!create) throw mcpError('INVALID_EDIT', `Edit path ${field}: ${formatPath([...concrete, k])} does not exist.`);
      const next = segs[i + 1];
      cur[k] = 'key' in next ? {} : [];
    }
    concrete.push(k);
    cur = cur[k];
  }
  const last = segs[segs.length - 1];
  let k = step(cur, last);
  if (k === undefined && 'key' in last && cur && typeof cur === 'object') k = last.key;
  if (k === undefined) throw mcpError('INVALID_EDIT', `Edit path ${field}: no element matches the last segment.`);
  return { parent: cur, key: k, concrete: [...concrete, k] };
}

const deepEqual = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);

/** Apply edits in place; returns a one-line description per edit. */
export function applyEdits(root: any, edits: Edit[]): { touchedTopLevel: Set<string>; log: string[] } {
  const log: string[] = [];
  const touchedTopLevel = new Set<string>();
  for (const e of edits) {
    const create = e.op === 'set' || e.op === 'add';
    const { parent, key, concrete } = locate(root, e.field, create);
    touchedTopLevel.add(String(concrete[0]));
    const where = formatPath(concrete);
    const cur = parent[key as any];
    switch (e.op) {
      case 'set':
        parent[key as any] = clone(e.value);
        log.push(`${where}: set`);
        break;
      case 'unset':
        if (Array.isArray(parent)) parent.splice(Number(key), 1); else delete parent[key as any];
        log.push(`${where}: removed`);
        break;
      case 'append':
      case 'prepend': {
        if (cur !== undefined && typeof cur !== 'string') throw mcpError('INVALID_EDIT', `${where} is not text.`);
        const sep = e.separator ?? '\n';
        const before = cur ?? '';
        const joiner = !before ? '' : e.op === 'append'
          ? (before.endsWith(sep) || e.text.startsWith(sep) ? '' : sep)
          : (e.text.endsWith(sep) || before.startsWith(sep) ? '' : sep);
        parent[key as any] = e.op === 'append' ? before + joiner + e.text : e.text + joiner + before;
        log.push(`${where}: ${e.op}ed ${e.text.length} chars (${before.length} → ${parent[key as any].length})`);
        break;
      }
      case 'replace': {
        if (typeof cur !== 'string') throw mcpError('INVALID_EDIT', `${where} is not text.`);
        const count = cur.split(e.find).length - 1;
        if (count === 0) throw mcpError('FIND_NOT_FOUND', `${where} does not contain the text to find (match is exact and case-sensitive). Read the field to copy the exact text.`, { field: where });
        if (count > 1 && !e.all) throw mcpError('FIND_AMBIGUOUS', `${where} contains the text ${count} times. Add surrounding text to make it unique, or pass all: true.`, { field: where, occurrences: count });
        parent[key as any] = e.all ? cur.split(e.find).join(e.text) : cur.replace(e.find, () => e.text);
        log.push(`${where}: replaced ${e.all ? count : 1} occurrence(s) (${cur.length} → ${parent[key as any].length} chars)`);
        break;
      }
      case 'add': {
        if (cur !== undefined && !Array.isArray(cur)) throw mcpError('INVALID_EDIT', `${where} is not an array.`);
        const arr = cur ?? (parent[key as any] = []);
        const items = e.values ?? (e.value !== undefined ? [e.value] : []);
        let added = 0;
        for (const it of items) if (!arr.some((x: any) => deepEqual(x, it))) { arr.push(clone(it)); added++; }
        log.push(`${where}: added ${added} item(s), ${items.length - added} already present (now ${arr.length})`);
        break;
      }
      case 'remove': {
        if (!Array.isArray(cur)) throw mcpError('INVALID_EDIT', `${where} is not an array.`);
        const before = cur.length;
        const keep = cur.filter((x: any) => e.match
          ? !Object.entries(e.match).every(([k, v]) => x && deepEqual(x[k], v))
          : !deepEqual(x, e.value));
        parent[key as any] = keep;
        log.push(`${where}: removed ${before - keep.length} item(s) (now ${keep.length})`);
        break;
      }
      default:
        throw mcpError('INVALID_EDIT', `Unknown edit op ${(e as any).op}.`);
    }
  }
  return { touchedTopLevel, log };
}
