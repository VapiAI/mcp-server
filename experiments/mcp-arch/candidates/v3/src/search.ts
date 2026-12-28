// search_api: rank catalog operations by intent (IDF-weighted token match plus verb intent).
import type { Catalog, Operation } from './catalog.js';

const STOP = new Set('a an the of to for on in by my our me i it is are be with and or that this these those from at as all any do does can how what which who please want need without into its their them one'.split(' '));

const stem = (w: string) => w
  .replace(/ies$/, 'y')
  .replace(/(ss)$/, '$1')
  .replace(/([^s])s$/, '$1')
  .replace(/ing$/, '');

export const tokenize = (s: string) => s
  .replace(/([a-z])([A-Z])/g, '$1 $2')
  .toLowerCase()
  .split(/[^a-z0-9]+/)
  .filter(w => w && !STOP.has(w))
  .map(stem);

const VERBS: Record<string, string[]> = {
  list: ['list', 'all', 'find', 'search', 'browse', 'recent', 'last', 'which', 'history'],
  get: ['get', 'read', 'show', 'view', 'detail', 'inspect', 'what', 'describe', 'check', 'status', 'quote', 'why'],
  create: ['create', 'new', 'make', 'build', 'set up', 'setup', 'register', 'place', 'start', 'buy', 'provision', 'duplicate', 'copy', 'clone'],
  update: ['update', 'change', 'edit', 'modify', 'set', 'rename', 'switch', 'attach', 'detach', 'append', 'replace', 'move', 'clear', 'fix', 'add', 'remove from'],
  delete: ['delete', 'destroy', 'drop'],
};

interface Doc { op: Operation; strong: Set<string>; weak: Set<string>; phrases: string[] }

export class Searcher {
  private docs: Doc[];
  private idf = new Map<string, number>();
  constructor(cat: Catalog) {
    this.docs = cat.ops.map(op => ({
      op,
      strong: new Set([...tokenize(op.id), ...tokenize(op.path), ...tokenize(op.summary), ...tokenize(op.tag)]),
      weak: new Set([...tokenize(op.description.slice(0, 400)), ...op.keywords.flatMap(tokenize)]),
      phrases: op.keywords.map(k => k.toLowerCase()),
    }));
    const df = new Map<string, number>();
    for (const d of this.docs) for (const t of new Set([...d.strong, ...d.weak])) df.set(t, (df.get(t) ?? 0) + 1);
    const n = this.docs.length;
    for (const [t, c] of df) this.idf.set(t, Math.log(1 + n / c));
  }

  search(query: string, limit = 8) {
    const q = query.toLowerCase();
    // Verb words steer by intent below; as plain terms they would match prose in descriptions.
    const verbWords = new Set(Object.values(VERBS).flat().filter(w => !w.includes(' ')).map(stem));
    const allTerms = [...new Set(tokenize(query))];
    const nonVerb = allTerms.filter(t => !verbWords.has(t));
    const terms = nonVerb.length ? nonVerb : allTerms;
    const verbIntent = Object.entries(VERBS).filter(([, ws]) => ws.some(w => new RegExp(`\\b${w}\\b`).test(q))).map(([v]) => v);
    const maxIdf = Math.log(1 + this.docs.length);
    const scored = this.docs
      .map(d => {
        let score = 0;
        for (const t of terms) {
          const w = this.idf.get(t) ?? maxIdf;
          if (d.strong.has(t)) score += 2 * w;
          else if (d.weak.has(t)) score += 1.1 * w;
          else if (t.length > 3 && [...d.strong].some(s => s.length > 3 && (s.startsWith(t) || t.startsWith(s)))) score += 0.8 * w;
        }
        for (const p of d.phrases) if (p.includes(' ') && q.includes(p)) score += 2;
        const verb = d.op.id.split('.').pop()!;
        if (verbIntent.includes(verb)) score += 1.5;
        if (d.op.path.startsWith('/v2/')) score -= 0.2;
        score -= d.op.path.split('/').length * 0.05; // primary resources first on ties
        return { d, score };
      })
      .filter(x => x.score > 1)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    return scored.map(({ d }) => d.op);
  }
}
