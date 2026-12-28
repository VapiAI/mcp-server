// Progressive disclosure: overviews that omit heavy detail fields and say what was omitted.
import type { FieldRules, Limits } from './catalog.js';
import { formatPath, getAt, globMatch } from './paths.js';

export interface Omitted { field: string; bytes: number; kind: string; preview?: string }

export const bytes = (v: unknown) => (v === undefined ? 0 : Buffer.byteLength(JSON.stringify(v) ?? ''));

const isPlainObject = (v: any) => v && typeof v === 'object' && !Array.isArray(v);

function describeKind(v: any): string {
  if (typeof v === 'string') return 'text';
  if (Array.isArray(v)) return `array(${v.length})`;
  return 'object';
}

function previewOf(v: any): string | undefined {
  let text: string | undefined;
  if (typeof v === 'string') text = v;
  else if (Array.isArray(v) && v.length && typeof v[0] === 'object' && v[0] && 'content' in v[0]) {
    // chat-style messages: show role and the start of the first message
    text = v.map((m: any) => `${m.role ?? '?'}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`).join(' | ');
  } else if (Array.isArray(v) && v.length && typeof v[0] === 'object' && v[0]) {
    text = `items with keys: ${Object.keys(v[0]).slice(0, 8).join(', ')}`;
  } else if (isPlainObject(v)) {
    text = `keys: ${Object.keys(v).slice(0, 12).join(', ')}`;
  }
  if (text === undefined) return undefined;
  const flat = text.replace(/\s+/g, ' ');
  return flat.length > 140 ? flat.slice(0, 140) + '…' : flat;
}

export interface OverviewOptions {
  rules: FieldRules;
  limits: Limits;
  include?: string[];     // field paths the caller asked to see in full
  full?: boolean;         // detail: "full"
  prefix?: Array<string | number>;
}

/** Return the value with detail fields removed, and the list of what was removed. */
export function overview(value: any, opts: OverviewOptions): { data: any; omitted: Omitted[] } {
  const omitted: Omitted[] = [];
  if (opts.full) return { data: value, omitted };
  const include = (opts.include ?? []).map(s => s.replace(/\[[^\]]*\]/g, ''));
  const isKeep = (keys: string[]) => opts.rules.keep.some(p => globMatch(p, keys));
  const isDetail = (keys: string[]) => opts.rules.detail.some(p => globMatch(p, keys));
  const isIncluded = (keys: string[]) => include.some(p => {
    const k = keys.join('.');
    return k === p || k.startsWith(p + '.');
  });

  const walk = (v: any, concrete: Array<string | number>, keys: string[]): any => {
    if (v === null || typeof v !== 'object' && typeof v !== 'string') return v; // scalars are never hidden
    if (keys.length && (isKeep(keys) || isIncluded(keys))) return v;
    const size = bytes(v);
    const tagged = keys.length > 0 && isDetail(keys);
    const heavy = tagged ? size > opts.limits.detailMinBytes : size > opts.limits.autoDetailBytes;
    if (typeof v === 'string') {
      if (heavy && keys.length) { omitted.push({ field: formatPath(concrete), bytes: size, kind: 'text', preview: previewOf(v) }); return undefined; }
      return v;
    }
    if (heavy && tagged) {
      // Keep any explicitly kept descendants (e.g. call.analysis.summary) of an omitted subtree.
      const kept = keptDescendants(v, keys, isKeep);
      omitted.push({ field: formatPath(concrete) + (kept !== undefined ? ' (other fields)' : ''), bytes: size, kind: describeKind(v), preview: previewOf(v) });
      return kept;
    }
    const mark = omitted.length;
    let out: any;
    if (Array.isArray(v)) out = v.map((x, i) => walk(x, [...concrete, i], keys));
    else {
      out = {};
      for (const [k, x] of Object.entries(v)) {
        const r = walk(x, [...concrete, k], [...keys, k]);
        if (r !== undefined) out[k] = r;
      }
    }
    // An untagged array that is still large after trimming its items (e.g. 1,000 campaign
    // customers) is omitted as a whole; objects are never omitted unless tagged.
    if (Array.isArray(v) && keys.length && bytes(out) > opts.limits.autoDetailBytes) {
      omitted.length = mark;
      omitted.push({ field: formatPath(concrete), bytes: size, kind: describeKind(v), preview: previewOf(v) });
      return undefined;
    }
    return out;
  };
  const data = walk(value, [...(opts.prefix ?? [])], []);
  return { data, omitted };
}

function keptDescendants(v: any, keys: string[], isKeep: (k: string[]) => boolean): any {
  if (!isPlainObject(v)) return undefined;
  let any = false;
  const out: any = {};
  for (const [k, x] of Object.entries(v)) {
    const ks = [...keys, k];
    if (isKeep(ks)) { out[k] = x; any = true; continue; }
    const deeper = keptDescendants(x, ks, isKeep);
    if (deeper !== undefined) { out[k] = deeper; any = true; }
  }
  return any ? out : undefined;
}

/** Compact one list item: configured listFields, else small top-level values. */
export function listItem(item: any, rules: FieldRules): any {
  if (!isPlainObject(item)) return item;
  if (rules.listFields?.length) {
    const out: any = {};
    for (const f of rules.listFields) {
      const val = pluck(item, f.split('.'));
      if (val !== undefined) out[f] = val;
    }
    return out;
  }
  const out: any = {};
  for (const [k, v] of Object.entries(item)) {
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'string' && v.length > 200) continue;
      out[k] = v;
    } else if (bytes(v) <= 200 && !rules.detail.some(p => globMatch(p, [k]))) out[k] = v;
  }
  return out;
}

function pluck(v: any, keys: string[]): any {
  if (!keys.length) return v;
  if (Array.isArray(v)) {
    const r = v.map(x => pluck(x, keys)).filter(x => x !== undefined);
    return r.length ? r : undefined;
  }
  if (!isPlainObject(v)) return undefined;
  return pluck(v[keys[0]], keys.slice(1));
}

/** Search the full value (including detail fields) for a pattern; return snippets with their field paths. */
export function grep(value: any, pattern: RegExp, max = 5, fields?: string[]): Array<{ field: string; snippet: string }> {
  const hits: Array<{ field: string; snippet: string }> = [];
  if (fields?.length) {
    for (const f of fields) {
      const got = getAt(value, f);
      if (got.found) for (const h of grep(got.value, pattern, max - hits.length)) hits.push({ field: f + (h.field ? (h.field.startsWith('[') ? '' : '.') + h.field : ''), snippet: h.snippet });
    }
    return hits;
  }
  const walk = (v: any, path: Array<string | number>) => {
    if (hits.length >= max) return;
    if (typeof v === 'string') {
      pattern.lastIndex = 0;
      const m = pattern.exec(v);
      if (m) {
        const start = Math.max(0, m.index - 100);
        const end = Math.min(v.length, m.index + m[0].length + 100);
        hits.push({ field: formatPath(path), snippet: (start > 0 ? '…' : '') + v.slice(start, end).replace(/\s+/g, ' ') + (end < v.length ? '…' : '') });
      }
      return;
    }
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]));
    else if (isPlainObject(v)) for (const [k, x] of Object.entries(v)) walk(x, [...path, k]);
  };
  walk(value, []);
  return hits;
}

export function toRegExp(p: string): RegExp {
  const m = /^\/(.+)\/([a-z]*)$/.exec(p);
  if (m) return new RegExp(m[1], m[2].includes('i') ? m[2] : m[2] + 'i');
  return new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

export { getAt };
