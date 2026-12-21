// Schema helpers: trimmed, progressive outlines for describe_api, and lookups for merges.
import type { Catalog, Json } from './catalog.js';

const short = (s: string | undefined, n = 110) => {
  if (!s) return '';
  const flat = s.replace(/\s+/g, ' ').trim();
  const first = flat.split(/(?<=\.)\s/)[0];
  const t = first.length < 40 && flat.length > first.length ? flat : first;
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

export class SchemaTools {
  constructor(private cat: Catalog) {}

  variants(s: Json): Json[] | undefined {
    const n = this.cat.deref(s);
    const list = n?.oneOf ?? n?.anyOf;
    return list ? list.map((x: Json) => ({ ...this.cat.deref(x), __title: x.title ?? this.cat.refName(x) })) : undefined;
  }

  /** Discriminator for a union: a property whose enum/const differs per variant. */
  discriminator(vs: Json[]): { key: string; values: Array<{ value: string; title: string }> } | undefined {
    for (const key of ['provider', 'type', 'role']) {
      const values = vs.map(v => {
        const p = this.cat.deref(v.properties?.[key] ?? {});
        const val = p.const ?? (p.enum?.length === 1 ? p.enum[0] : p.enum?.join('|'));
        return val ? { value: String(val), title: v.__title ?? '' } : undefined;
      });
      if (values.every(Boolean)) return { key, values: values as any };
    }
    return undefined;
  }

  pickVariant(s: Json, key: string, value: string): Json | undefined {
    const vs = this.variants(s);
    if (!vs) return undefined;
    return vs.find(v => {
      const p = this.cat.deref(v.properties?.[key] ?? {});
      return p.const === value || (p.enum ?? []).includes(value);
    });
  }

  properties(s: Json): Record<string, Json> {
    const n = this.cat.deref(s);
    if (!n) return {};
    let props: Record<string, Json> = { ...(n.properties ?? {}) };
    for (const part of n.allOf ?? []) props = { ...props, ...this.properties(part) };
    return props;
  }

  /** Schema at a key path, stepping through arrays; for unions, the first variant that has the key. */
  at(s: Json, keys: string[]): Json | undefined {
    let cur = this.cat.deref(s);
    for (const k of keys) {
      if (!cur) return undefined;
      while (cur && (cur.type === 'array' || cur.items)) cur = this.cat.deref(cur.items);
      const vs = this.variants(cur);
      if (vs) {
        const hit = vs.find(v => this.properties(v)[k]);
        cur = hit ? this.cat.deref(this.properties(hit)[k]) : undefined;
      } else cur = this.cat.deref(this.properties(cur)[k]);
    }
    while (cur && (cur.type === 'array' || cur.items) && cur.items) cur = this.cat.deref(cur.items);
    return cur;
  }

  /** Top-level property names a request body schema accepts (union of variants). */
  topLevelProps(s: Json): Set<string> {
    const vs = this.variants(s);
    const out = new Set<string>();
    for (const v of vs ?? [s]) for (const k of Object.keys(this.properties(v))) out.add(k);
    return out;
  }

  typeLabel(s: Json): string {
    const n = this.cat.deref(s);
    if (!n) return 'any';
    const vs = this.variants(n);
    if (vs) {
      const d = this.discriminator(vs);
      return d ? `oneOf(${vs.length}) by ${d.key}` : `oneOf(${vs.map(v => v.__title || v.type || '?').slice(0, 6).join('|')}${vs.length > 6 ? '|…' : ''})`;
    }
    if (n.enum) {
      const e = n.enum.map(String);
      return e.length <= 8 ? e.map((x: string) => JSON.stringify(x)).join('|') : `enum(${e.length}): ${e.slice(0, 6).map((x: string) => JSON.stringify(x)).join('|')}|…`;
    }
    if (n.type === 'array' || n.items) return `${this.typeLabel(n.items)}[]`;
    if (n.properties || n.allOf) return 'object';
    return n.type ?? (n.additionalProperties ? 'object' : 'any');
  }

  /** Compact outline: { field: "type* — description" } nested to `depth`. `*` marks required. */
  outline(s: Json, depth: number, budget = { left: 9000 }): Json {
    const n = this.cat.deref(s);
    if (!n) return 'any';
    const vs = this.variants(n);
    if (vs) {
      const d = this.discriminator(vs);
      const res: Json = { oneOf: d ? `${vs.length} variants, choose by "${d.key}"` : `${vs.length} variants` };
      if (d) res[d.key] = d.values.map(v => v.value);
      else res.variants = vs.map(v => v.__title);
      // Fields shared by every variant are worth showing once.
      const common = Object.keys(this.properties(vs[0])).filter(k => vs.every(v => this.properties(v)[k]));
      if (common.length) res.commonFields = common;
      res.expand = 'describe_api with field=<this path> and variant=<value> for one variant';
      return res;
    }
    const target = n.type === 'array' || n.items ? this.cat.deref(n.items) : n;
    const props = this.properties(target);
    if (!Object.keys(props).length) return this.typeLabel(n);
    const req = new Set<string>(target.required ?? []);
    const out: Json = {};
    for (const [k, p] of Object.entries(props)) {
      const pd = this.cat.deref(p);
      if (pd?.readOnly) continue;
      const label = `${this.typeLabel(pd)}${req.has(k) ? '*' : ''}${pd?.default !== undefined ? ` =${JSON.stringify(pd.default)}` : ''}${pd?.deprecated ? ' (deprecated)' : ''} — ${short(pd?.description)}`;
      budget.left -= label.length + k.length;
      if (budget.left < 0) { out['…'] = 'truncated; use field= to expand a sub-object'; break; }
      const inner = pd && (pd.type === 'array' || pd.items) ? this.cat.deref(pd.items) : pd;
      const expandable = inner && (Object.keys(this.properties(inner)).length || this.variants(inner));
      out[k] = depth > 1 && expandable ? { _: label, ...this.asObj(this.outline(pd, depth - 1, budget)) } : label;
    }
    return n.type === 'array' ? { '[]': out } : out;
  }

  private asObj(v: Json) { return typeof v === 'object' ? v : { type: v }; }
}

export { short };
