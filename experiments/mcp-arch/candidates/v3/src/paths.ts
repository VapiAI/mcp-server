// Field paths: model.messages[0].content, model.messages[role=system].content, [3].artifact
export type Seg = { key: string } | { index: number } | { match: [string, string] };

export function parsePath(path: string): Seg[] {
  const segs: Seg[] = [];
  const re = /([^.[\]]+)|\[([^\]]*)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path))) {
    if (m[1] !== undefined) segs.push({ key: m[1] });
    else {
      const inner = m[2].trim();
      const eq = inner.indexOf('=');
      if (/^-?\d+$/.test(inner)) segs.push({ index: Number(inner) });
      else if (eq > 0) segs.push({ match: [inner.slice(0, eq).trim(), inner.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '')] });
      else segs.push({ key: inner.replace(/^['"]|['"]$/g, '') });
    }
  }
  return segs;
}

export function formatPath(segs: Array<string | number>): string {
  let out = '';
  for (const s of segs) out += typeof s === 'number' ? `[${s}]` : (out ? `.${s}` : s);
  return out;
}

/** Resolve one segment against a container; returns the concrete key/index or undefined. */
export function step(container: any, seg: Seg): string | number | undefined {
  if ('key' in seg) {
    if (Array.isArray(container) && /^\d+$/.test(seg.key)) return Number(seg.key);
    return container && typeof container === 'object' && !Array.isArray(container) ? seg.key : undefined;
  }
  if (!Array.isArray(container)) return undefined;
  if ('index' in seg) {
    const i = seg.index < 0 ? container.length + seg.index : seg.index;
    return i >= 0 && i < container.length ? i : undefined;
  }
  const [k, v] = seg.match;
  const hits = container.map((item, i) => [item, i] as const).filter(([item]) => item && String(item[k]) === v);
  if (hits.length > 1) throw new Error(`Selector [${k}=${v}] matches ${hits.length} items; use an index instead.`);
  return hits[0]?.[1];
}

export function getAt(root: any, path: string): { found: boolean; value: any; concrete: Array<string | number> } {
  let cur = root;
  const concrete: Array<string | number> = [];
  for (const seg of parsePath(path)) {
    const k = step(cur, seg);
    if (k === undefined || cur == null || !(k in Object(cur))) return { found: false, value: undefined, concrete };
    cur = cur[k as any];
    concrete.push(k);
  }
  return { found: true, value: cur, concrete };
}

/** Glob match a dot pattern ("**.model.messages", "members.*.name") against key segments (indexes removed). */
export function globMatch(pattern: string, keys: string[]): boolean {
  const p = pattern.split('.');
  const memo = new Map<string, boolean>();
  const go = (i: number, j: number): boolean => {
    const id = `${i},${j}`;
    if (memo.has(id)) return memo.get(id)!;
    let r: boolean;
    if (i === p.length) r = j === keys.length;
    else if (p[i] === '**') r = go(i + 1, j) || (j < keys.length && go(i, j + 1));
    else r = j < keys.length && (p[i] === '*' || p[i] === keys[j]) && go(i + 1, j + 1);
    memo.set(id, r);
    return r;
  };
  return go(0, 0);
}
