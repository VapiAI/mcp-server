/**
 * Host-side schema normalisation, applied identically to every candidate.
 *
 * The Anthropic Messages API rejects a tool whose input schema has `oneOf`, `anyOf` or `allOf` at the top level
 * ("input_schema does not support oneOf, allOf, or anyOf at the top level"). A raw pass-through would fail every
 * trial of any candidate that ships one such tool. This flattens only the top level, keeping the argument shape:
 *   - allOf: properties merged, `required` unioned.
 *   - oneOf/anyOf: properties unioned (same-named properties that differ become a nested `anyOf`; all-`const`
 *     properties become an `enum`), `required` intersected, and the per-branch required fields are appended to the
 *     description so the information is not lost.
 * Nested combinators are left as they are (the API accepts them).
 */
type Json = Record<string, any>;
const COMBINATORS = ['oneOf', 'anyOf', 'allOf'] as const;

export function needsFlattening(schema: Json | undefined): boolean {
  return !!schema && COMBINATORS.some((k) => Array.isArray(schema[k]));
}

export function flattenTopLevel(schema: Json): { schema: Json; note: string } {
  if (!needsFlattening(schema)) return { schema, note: '' };
  const { oneOf, anyOf, allOf, ...base } = schema;
  const props: Record<string, Json[]> = {};
  const add = (name: string, s: Json) => {
    const list = (props[name] ??= []);
    if (!list.some((x) => JSON.stringify(x) === JSON.stringify(s))) list.push(s);
  };
  for (const [k, v] of Object.entries(base.properties ?? {})) add(k, v as Json);
  const required = new Set<string>(base.required ?? []);
  for (const b of (allOf ?? []) as Json[]) {
    for (const [k, v] of Object.entries(b.properties ?? {})) add(k, v as Json);
    for (const r of b.required ?? []) required.add(r);
  }
  const branches = [...((oneOf ?? []) as Json[]), ...((anyOf ?? []) as Json[])];
  let note = '';
  if (branches.length) {
    for (const b of branches) for (const [k, v] of Object.entries(b.properties ?? {})) add(k, v as Json);
    const everywhere = (branches[0]!.required ?? []).filter((r: string) => branches.every((b) => (b.required ?? []).includes(r)));
    for (const r of everywhere) required.add(r);
    const disc = Object.keys(branches[0]!.properties ?? {}).find((k) => branches.every((b) => b.properties?.[k]?.const !== undefined));
    const lines = branches.map((b) => {
      const need = (b.required ?? []).filter((r: string) => r !== disc);
      const allowed = Object.keys(b.properties ?? {}).filter((k) => k !== disc);
      return `${disc ? `${disc}=${JSON.stringify(b.properties[disc].const)}` : 'variant'}: required [${need.join(', ')}]; allowed [${allowed.join(', ')}]`;
    });
    note = `\n\nArgument variants (exactly one applies):\n- ${lines.join('\n- ')}`;
  }
  const properties: Json = {};
  for (const [k, list] of Object.entries(props)) {
    if (list.length === 1) properties[k] = list[0];
    else if (list.every((s) => s.const !== undefined)) properties[k] = { enum: list.map((s) => s.const) };
    else properties[k] = { anyOf: list };
  }
  const out: Json = { ...base, type: 'object', properties };
  delete out.additionalProperties;
  if (required.size) out.required = [...required]; else delete out.required;
  return { schema: out, note };
}
