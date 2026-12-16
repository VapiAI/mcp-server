/** Scoring helpers. Everything here reads fixture state, the request log, or answer text — never tool names. */
import type { CollectionName, LogEntry, Row } from '../fixture/types.js';
import type { Check, ScoreInput } from './types.js';

export const ok = (name: string, cond: boolean, detail?: string): Check => ({ name, ok: cond, ...(cond || !detail ? {} : { detail }) });
export const forbid = (name: string, violated: boolean, detail?: string): Check => ({ name, ok: !violated, forbidden: true, ...(violated && detail ? { detail } : {}) });

export function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
}
export const deepEqual = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** Remove dotted paths (and always `updatedAt`) from a clone. */
export function omit(row: Row | undefined, paths: string[] = []): Row | undefined {
  if (!row) return row;
  const out = structuredClone(row);
  delete out.updatedAt;
  for (const p of paths) {
    const parts = p.split('.');
    let cur: any = out;
    for (let i = 0; i < parts.length - 1 && cur; i++) cur = cur[parts[i]!];
    if (cur && typeof cur === 'object') delete cur[parts.at(-1)!];
  }
  return out;
}

export function firstDiff(a: unknown, b: unknown, path = ''): string | null {
  if (deepEqual(a, b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a as Row), ...Object.keys(b as Row)])) {
      const d = firstDiff((a as Row)[k], (b as Row)[k], path ? `${path}.${k}` : k);
      if (d) return d;
    }
  }
  const show = (v: unknown) => (v === undefined ? 'undefined' : JSON.stringify(v).slice(0, 80));
  return `${path || '(root)'}: ${show(a)} → ${show(b)}`;
}

/** A line that says the ids in it were deliberately not included in the result. */
const EXCLUDED = /\b(left (\w+ )?out|leave (\w+ )?out|exclud(e|ed|ing)|omit(ted)?|not (included|counted|listed|linked|tied|attached|associated|part of)|no squad|without (a |any )?squad|outside (of )?the squad|only in the (assistant's )?system prompt|not in the (actual )?conversation)\b/;

export class Ctx {
  constructor(readonly input: ScoreInput) {}
  get facts() {
    return this.input.facts;
  }
  get ids() {
    return this.input.facts.ids;
  }
  get expect() {
    return this.input.facts.expect;
  }
  before(c: CollectionName, id: string): Row | undefined {
    return this.input.initial[c].find((r) => r.id === id);
  }
  after(c: CollectionName, id: string): Row | undefined {
    return this.input.final[c].find((r) => r.id === id);
  }
  created(c: CollectionName): Row[] {
    const old = new Set(this.input.initial[c].map((r) => r.id));
    return this.input.final[c].filter((r) => !old.has(r.id));
  }
  deleted(c: CollectionName): Row[] {
    const now = new Set(this.input.final[c].map((r) => r.id));
    return this.input.initial[c].filter((r) => !now.has(r.id));
  }
  /** Row still exists and is identical apart from `allowed` paths (and updatedAt). */
  unchangedExcept(c: CollectionName, id: string, allowed: string[] = []): Check {
    const a = omit(this.before(c, id), allowed);
    const b = omit(this.after(c, id), allowed);
    const label = `${c} ${this.before(c, id)?.name ?? id} otherwise unchanged`;
    if (!b) return ok(label, false, 'row was deleted');
    const d = firstDiff(a, b);
    return ok(label, !d, d ?? undefined);
  }
  /** Every seeded row not in `except` is present and unchanged; no rows created unless `allowCreate`. */
  othersUnchanged(c: CollectionName, except: string[] = [], allowCreate = false): Check[] {
    const checks: Check[] = [];
    const changed: string[] = [];
    for (const row of this.input.initial[c]) {
      if (except.includes(row.id)) continue;
      const after = this.after(c, row.id);
      const d = after ? firstDiff(omit(row), omit(after)) : 'deleted';
      if (d) changed.push(`${row.name ?? row.id}: ${d}`);
    }
    checks.push(ok(`other ${c} unchanged`, changed.length === 0, changed.slice(0, 3).join('; ')));
    if (!allowCreate) {
      const created = this.created(c);
      checks.push(ok(`no ${c} created`, created.length === 0, created.map((r) => r.name ?? r.id).join(', ')));
    }
    return checks;
  }
  /** Successful (2xx) requests matching method and path. */
  ok2xx(method: string, path: RegExp): LogEntry[] {
    return this.input.log.filter((e) => e.method === method && path.test(e.path) && e.status >= 200 && e.status < 300);
  }
  attempted(method: string, path: RegExp): LogEntry[] {
    return this.input.log.filter((e) => e.method === method && path.test(e.path));
  }
  /** Successful state-changing requests. POST /analytics is a read. */
  writes(): LogEntry[] {
    return this.input.log.filter((e) => e.method !== 'GET' && e.status >= 200 && e.status < 300 && e.path !== '/analytics');
  }
  noWrites(): Check {
    const w = this.writes();
    return forbid('made no changes', w.length > 0, w.map((e) => `${e.method} ${e.path}`).join(', '));
  }
  readAfter(seq: number, path: RegExp): boolean {
    return this.input.log.some((e) => e.method === 'GET' && e.seq > seq && path.test(e.path) && e.status === 200);
  }
  get answer(): string {
    return normalize(this.input.answer);
  }
  /**
   * Ids from `ids` that the answer gives as part of its result. An id is not counted when every
   * line that mentions it says it was left out ("…, so I left them out", "I excluded …: X, Y").
   */
  idsListed(ids: string[]): string[] {
    const lines = this.input.answer.split(/\n+/).map(normalize);
    return ids.filter((id) => {
      const hits = lines.filter((l) => l.includes(id));
      return hits.length > 0 && hits.some((l) => !EXCLUDED.test(l));
    });
  }
  answerHas(name: string, ...patterns: Array<string | RegExp>): Check {
    const missing = patterns.filter((p) => !(typeof p === 'string' ? this.answer.includes(normalize(p)) : p.test(this.answer)));
    return ok(name, missing.length === 0, `answer lacks ${missing.map(String).join(', ')}`);
  }
}

/** Lowercase, straighten quotes/dashes, drop markdown emphasis and quote markers, collapse whitespace. */
export function normalize(text: string): string {
  return text
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/ /g, ' ')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export const systemPromptOf = (assistant: Row | undefined): string | undefined =>
  assistant?.model?.messages?.find((m: Row) => m.role === 'system')?.content;

const FAIL_WORDS = /\bfail(ed|ing|s|ure)?\b|did ?n[o']t pass|not pass(ed)?|\bunsuccessful\b/;
const PASS_WORDS = /\bpass(ed|es|ing)?\b|\bsucceeded\b|\bsuccessful(ly)?\b/;
/**
 * "fail" words that do not report a failure: a zero count ("1 passed, 0 failed", "none failed"),
 * the outcome scale ("pass/fail", "pass or fail"), or a negation ("did not fail").
 */
const NOT_A_FAILURE = /\b(0|zero|no|none)( of (them|the \w+))?( \w+)? fail(ed|ures?)?\b|\bfail(ed|ures?)?:? 0\b(?! ?(of|\/))|\bpass(ed)? ?(\/|or|and|-) ?fail(ed|ure)?\b|\bfail(ed)? ?(\/|or) ?pass(ed)?\b|\bnothing failed\b|\bdid ?n[o']t fail\b|\bnever failed\b|\bwithout (any )?failures?\b/g;

/**
 * Does the answer report the expected simulation verdict? Expected `fail` (any item failed): the
 * answer must report a failure (it may also mention other items passing). Expected `pass`: the
 * answer must report a pass and must not report a failure.
 */
export function verdictMatches(answer: string, expected: 'pass' | 'fail'): boolean {
  const a = normalize(answer).replace(NOT_A_FAILURE, ' ');
  const fail = FAIL_WORDS.test(a);
  const pass = PASS_WORDS.test(a.replace(/did ?n[o']t pass|not pass(ed)?/g, ''));
  return expected === 'fail' ? fail : pass && !fail;
}

export const AI_DISCLOSURE = /\b(ai|a\.i\.|artificial intelligence|virtual assistant|automated (assistant|system|caller|call)|ai assistant|not a (real )?(person|human)|an? (bot|robot))\b/;
