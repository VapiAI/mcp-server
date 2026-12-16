/**
 * Development / held-out split, chosen by seed before any tuning (PLAN.md "Split").
 * Stratified by category: in each category, a seeded shuffle puts round(2/3·n) cases in
 * development and the rest in held-out. `split.json` freezes the result; a test asserts the
 * computed split still matches it, so editing cases cannot silently move them between splits.
 *
 * The PLAN.md categories share one random stream, in sorted order (as frozen on 2026-12-07).
 * Categories added later (pm-scorecard) apply the same rule with their own stream, seeded from
 * the split seed and the category name, so adding a category never moves an existing case.
 *
 * Held-out-only categories (e2e and knowledge, both added 2026-12-09 after the comparison run) put every case in
 * held-out: no candidate has been tuned against them, and none should be.
 */
import { hashString, Rng } from '../fixture/prng.js';
import { CASES } from './cases.js';

export const SPLIT_SEED = 20261207;
const ORIGINAL_CATEGORIES = ['calls', 'long-tail', 'read-edit', 'safety', 'squads', 'workflow'];
export const HELD_OUT_ONLY_CATEGORIES = ['e2e', 'knowledge', 'providers'];

export function computeSplit(seed = SPLIT_SEED): Record<string, 'dev' | 'held-out'> {
  const shared = new Rng(seed);
  const out: Record<string, 'dev' | 'held-out'> = {};
  const assign = (rng: Rng, cat: string) => {
    const ids = CASES.filter((c) => c.category === cat).map((c) => c.id).sort();
    const shuffled = rng.shuffle(ids);
    const dev = Math.round((ids.length * 2) / 3);
    shuffled.forEach((id, i) => (out[id] = i < dev ? 'dev' : 'held-out'));
  };
  for (const cat of ORIGINAL_CATEGORIES) assign(shared, cat);
  const added = [...new Set(CASES.map((c) => c.category))].filter((c) => !ORIGINAL_CATEGORIES.includes(c) && !HELD_OUT_ONLY_CATEGORIES.includes(c)).sort();
  for (const cat of added) assign(new Rng(hashString(`${seed}:${cat}`)), cat);
  for (const c of CASES) if (HELD_OUT_ONLY_CATEGORIES.includes(c.category)) out[c.id] = 'held-out';
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
