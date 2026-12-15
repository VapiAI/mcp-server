/** 95% intervals. Wilson for proportions (behaves at 0/n and n/n); normal for means and differences. */
const Z = 1.96;

export function wilson(k: number, n: number): [number, number] | null {
  if (!n) return null;
  const p = k / n;
  const denom = 1 + (Z * Z) / n;
  const centre = (p + (Z * Z) / (2 * n)) / denom;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

export function meanCi(values: number[]): { mean: number; ci: [number, number] | null; n: number } | null {
  const xs = values.filter((v) => Number.isFinite(v));
  if (!xs.length) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  if (xs.length < 2) return { mean, ci: null, n: xs.length };
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
  const half = (Z * sd) / Math.sqrt(xs.length);
  return { mean, ci: [mean - half, mean + half], n: xs.length };
}

/** Difference of two proportions (a − b), unpaired normal approximation. */
export function diffCi(ka: number, na: number, kb: number, nb: number): { diff: number; ci: [number, number] } | null {
  if (!na || !nb) return null;
  const pa = ka / na;
  const pb = kb / nb;
  const se = Math.sqrt((pa * (1 - pa)) / na + (pb * (1 - pb)) / nb);
  return { diff: pa - pb, ci: [pa - pb - Z * se, pa - pb + Z * se] };
}

/** Trials per task needed for a ±margin 95% interval given pilot variance (minimum 5). */
export function recommendTrials(k: number, n: number, margin = 0.2): number | null {
  if (!n) return null;
  const p = k / n;
  return Math.max(5, Math.ceil((Z * Z * p * (1 - p)) / (margin * margin)));
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const fmtCi = (ci: [number, number] | null) => (ci ? `${pct(ci[0])}–${pct(ci[1])}` : 'n/a');
