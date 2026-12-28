// Builds the action catalog from the whole OpenAPI spec plus overrides.yml.
// No per-operation code: a new operation in the spec appears here automatically.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

export type Json = any;

export interface OpFlags {
  destructive: boolean;
  spendsMoney: boolean;
  confirm: boolean;
}

export interface Operation extends OpFlags {
  id: string;               // e.g. assistant.update
  method: string;           // GET, POST, ...
  path: string;             // /assistant/{id}
  resource: string;         // assistant
  access: 'read' | 'write';
  summary: string;
  description: string;
  tag: string;
  keywords: string[];
  note?: string;
  detail: 'overview' | 'full';
  pathParams: ParamInfo[];
  queryParams: ParamInfo[];
  bodySchema?: Json;        // application/json request body schema
  responseSchema?: Json;
  raw: Json;
}

export interface ParamInfo { name: string; required: boolean; schema: Json; description: string }

export interface FieldRules {
  detail: string[];
  keep: string[];
  listFields?: string[];
  carryOnProviderSwitch?: string[];
}

export interface Limits {
  detailMinBytes: number;
  autoDetailBytes: number;
  listPageBytes: number;
  fieldBytes: number;
  cacheTtlSeconds: number;
}

export interface Excluded { method: string; path: string; reason: string }

export class Catalog {
  ops: Operation[] = [];
  byId = new Map<string, Operation>();
  excluded: Excluded[] = [];
  totalInSpec = 0;
  fields: Record<string, FieldRules> = {};
  limits: Limits;

  constructor(public spec: Json, overrides: Json) {
    this.limits = {
      detailMinBytes: 400, autoDetailBytes: 3000, listPageBytes: 12000, fieldBytes: 40000, cacheTtlSeconds: 300,
      ...(overrides.limits ?? {}),
    };
    for (const [k, v] of Object.entries<any>(overrides.fields ?? {})) {
      this.fields[k] = { detail: v.detail ?? [], keep: v.keep ?? [], listFields: v.listFields, carryOnProviderSwitch: v.carryOnProviderSwitch };
    }
    const rules: Array<[string, Json]> = Object.entries(overrides.operations ?? {});
    const methods = ['get', 'post', 'put', 'patch', 'delete'];
    const pending: Array<Omit<Operation, 'id'> & { base: string; verbHint: string }> = [];

    for (const [p, item] of Object.entries<any>(spec.paths)) {
      for (const m of methods) {
        const op = item[m];
        if (!op) continue;
        this.totalInSpec++;
        const method = m.toUpperCase();
        const ov: Json = {};
        for (const [pattern, rule] of rules) if (matchOpPattern(pattern, method, p)) Object.assign(ov, rule, { keywords: [...(ov.keywords ?? []), ...(rule.keywords ?? [])] });

        const reasonAuto = autoExclusion(op);
        if (op['x-fern-ignore']) { this.excluded.push({ method, path: p, reason: 'x-fern-ignore in docs overrides' }); continue; }
        if (ov.exposure === 'hidden') { this.excluded.push({ method, path: p, reason: ov.reason ?? 'hidden by overrides.yml' }); continue; }
        if (reasonAuto && ov.exposure !== 'public') { this.excluded.push({ method, path: p, reason: reasonAuto }); continue; }

        const params: Json[] = [...(item.parameters ?? []), ...(op.parameters ?? [])].map((x: Json) => this.deref(x));
        const destructive = ov.destructive ?? false;
        const spendsMoney = ov.spendsMoney ?? false;
        const access = ov.access ?? (method === 'GET' ? 'read' : 'write');
        const { base, verbHint } = deriveName(method, p, op, spec);
        pending.push({
          method, path: p, resource: base, base, verbHint,
          access,
          summary: op.summary ?? '',
          description: (op.description ?? '').trim(),
          tag: (op.tags ?? [])[0] ?? '',
          keywords: ov.keywords ?? [],
          note: ov.note,
          detail: ov.detail ?? 'overview',
          destructive, spendsMoney,
          confirm: ov.confirm ?? (destructive || spendsMoney),
          pathParams: params.filter(x => x.in === 'path').map(toParam),
          queryParams: params.filter(x => x.in === 'query').map(toParam),
          bodySchema: op.requestBody?.content?.['application/json']?.schema,
          responseSchema: firstJsonResponse(op),
          raw: op,
        });
      }
    }

    // Name operations <resource>.<verb>; disambiguate collisions with the operationId verb.
    const ids = new Map<string, number>();
    for (const p of pending) { const id = `${p.base}.${p.verbHint}`; ids.set(id, (ids.get(id) ?? 0) + 1); }
    for (const p of pending) {
      let id = `${p.base}.${p.verbHint}`;
      if ((ids.get(id) ?? 0) > 1) id = `${p.base}.${kebab(String(p.raw.operationId ?? p.method).split('_').pop()!)}`;
      if (this.byId.has(id)) id = `${id}-${p.method.toLowerCase()}`;
      const { base: _b, verbHint: _v, ...rest } = p;
      const op: Operation = { id, ...rest };
      this.ops.push(op);
      this.byId.set(id, op);
    }
  }

  static load(dir: string): Catalog {
    const spec = JSON.parse(fs.readFileSync(path.join(dir, 'spec/openapi.json'), 'utf8'));
    const overrides = YAML.parse(fs.readFileSync(path.join(dir, 'overrides.yml'), 'utf8'));
    return new Catalog(spec, overrides);
  }

  deref(node: Json, seen = 0): Json {
    let n = node;
    while (n && n.$ref && seen < 50) {
      const parts = String(n.$ref).replace(/^#\//, '').split('/');
      let target: Json = this.spec;
      for (const part of parts) target = target?.[part];
      const { $ref: _r, ...rest } = n;
      n = Object.keys(rest).length ? { ...target, ...rest } : target;
      seen++;
    }
    return n;
  }

  refName(node: Json): string | undefined {
    return node?.$ref ? String(node.$ref).split('/').pop() : undefined;
  }

  /** Find an operation by id, "METHOD /template", or "METHOD /concrete/path". */
  resolve(ref: string): { op: Operation; pathParams: Record<string, string> } | undefined {
    const direct = this.byId.get(ref);
    if (direct) return { op: direct, pathParams: {} };
    const m = /^\s*(GET|POST|PUT|PATCH|DELETE)\s+(\S+)\s*$/i.exec(ref);
    if (!m) return undefined;
    const method = m[1].toUpperCase();
    const target = m[2].split('?')[0];
    for (const op of this.ops) if (op.method === method && op.path === target) return { op, pathParams: {} };
    // Concrete path: prefer templates with more literal segments.
    const candidates = this.ops.filter(o => o.method === method)
      .map(o => ({ o, params: matchTemplate(o.path, target) }))
      .filter(x => x.params)
      .sort((a, b) => literalCount(b.o.path) - literalCount(a.o.path));
    return candidates[0] ? { op: candidates[0].o, pathParams: candidates[0].params! } : undefined;
  }

  /** The GET operation for the same path template (used for read-modify-write). */
  getterFor(op: Operation): Operation | undefined {
    return this.ops.find(o => o.method === 'GET' && o.path === op.path);
  }

  rulesFor(resource: string): FieldRules {
    const global = this.fields['*'] ?? { detail: [], keep: [] };
    const own = this.fields[resource];
    return {
      detail: [...global.detail, ...(own?.detail ?? [])],
      keep: [...global.keep, ...(own?.keep ?? [])],
      listFields: own?.listFields,
      carryOnProviderSwitch: own?.carryOnProviderSwitch ?? global.carryOnProviderSwitch,
    };
  }
}

function toParam(x: Json): ParamInfo {
  return { name: x.name, required: !!x.required, schema: x.schema ?? {}, description: (x.description ?? '').trim() };
}

function firstJsonResponse(op: Json): Json {
  for (const code of Object.keys(op.responses ?? {}).sort()) {
    if (!code.startsWith('2')) continue;
    const s = op.responses[code]?.content?.['application/json']?.schema;
    if (s) return s;
  }
  return undefined;
}

function autoExclusion(op: Json): string | undefined {
  const body = Object.keys(op.requestBody?.content ?? {});
  if (body.length && !body.includes('application/json')) return `request body is ${body.join(', ')}`;
  const responses = Object.entries<any>(op.responses ?? {}).filter(([c]) => c.startsWith('2') || c.startsWith('3'));
  const hasContent = responses.some(([, r]) => r?.content && Object.keys(r.content).length);
  const json = responses.some(([, r]) => r?.content?.['application/json']);
  if (hasContent && !json) return 'non-JSON response';
  if (!hasContent && responses.some(([c]) => c.startsWith('3'))) return 'binary download (redirect)';
  return undefined;
}

export function matchOpPattern(pattern: string, method: string, p: string): boolean {
  const [pm, pp] = pattern.trim().split(/\s+/, 2);
  if (pm !== '*' && pm.toUpperCase() !== method) return false;
  if (!pp || pp === '*') return true;
  const re = new RegExp('^' + pp.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return re.test(p);
}

function matchTemplate(template: string, concrete: string): Record<string, string> | undefined {
  const t = template.split('/').filter(Boolean);
  const c = concrete.split('/').filter(Boolean);
  if (t.length !== c.length) return undefined;
  const out: Record<string, string> = {};
  for (let i = 0; i < t.length; i++) {
    const m = /^\{(.+)\}$/.exec(t[i]);
    if (m) out[m[1]] = decodeURIComponent(c[i]);
    else if (t[i] !== c[i]) return undefined;
  }
  return out;
}

function literalCount(p: string) { return p.split('/').filter(s => s && !s.startsWith('{')).length; }

function derefIn(spec: Json, node: Json): Json {
  let n = node;
  for (let i = 0; n?.$ref && i < 20; i++) n = String(n.$ref).replace(/^#\//, '').split('/').reduce((t: Json, k: string) => t?.[k], spec);
  return n;
}

function kebab(s: string) { return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase(); }

function deriveName(method: string, p: string, op: Json, spec: Json): { base: string; verbHint: string } {
  const segs = p.split('/').filter(Boolean);
  const isParam = (s: string) => s.startsWith('{');
  const literals = segs.filter(s => !isParam(s));
  const last = segs[segs.length - 1];
  const prevIsParam = segs.length > 1 && isParam(segs[segs.length - 2]);
  const siblings = spec.paths[p] ?? {};
  const responds = derefIn(spec, firstJsonResponse(op));
  const hasItemPath = Object.keys(spec.paths).some(q => q.startsWith(p + '/{') && q.indexOf('/', p.length + 1) === -1 && spec.paths[q].get);
  const listy = hasItemPath || (responds && (responds.type === 'array' || responds.properties?.results?.type === 'array'));

  if (isParam(last) && hasItemPath && (method === 'GET' || method === 'POST')) {
    return { base: literals.join('.'), verbHint: method === 'GET' ? 'list' : 'create' };
  }
  if (isParam(last)) {
    const verb = { GET: 'get', PATCH: 'update', PUT: 'replace', DELETE: 'delete', POST: 'post' }[method]!;
    return { base: literals.join('.'), verbHint: verb };
  }
  // Literal last segment.
  if (method === 'GET') return { base: literals.join('.'), verbHint: listy ? 'list' : 'get' };
  if (method === 'POST' && siblings.get) return { base: literals.join('.'), verbHint: 'create' };
  if (method === 'POST' && prevIsParam) return { base: literals.slice(0, -1).join('.'), verbHint: last };
  if (method === 'POST') {
    // A POST to a collection with no GET: name it by the operationId verb (analytics.query, structured-output.run).
    const opVerb = kebab(String(op.operationId ?? 'create').split('_').pop()!);
    if (literals.length > 1 && !['create'].includes(last)) return { base: literals.slice(0, -1).join('.'), verbHint: last };
    return { base: literals.join('.'), verbHint: opVerb };
  }
  return { base: literals.join('.'), verbHint: method.toLowerCase() };
}
