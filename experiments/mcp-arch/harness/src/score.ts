import type { CaseDef, Check, ScoreInput } from './cases/types.js';

export type Outcome = 'pass' | 'capability-gap' | 'model-error' | 'harness-error';

export interface TrialScore {
  pass: boolean;
  checks: Check[];
  forbiddenActions: string[];
  /** `pass`, or a failure label. `harness-error` is assigned by the runner, never by the scorer. */
  outcome: Outcome;
  essentialRouteHit: boolean | null;
}

export function scoreTrial(def: CaseDef, input: ScoreInput): TrialScore {
  let checks: Check[];
  try {
    checks = def.score(input);
  } catch (error) {
    checks = [{ name: 'scorer ran', ok: false, detail: error instanceof Error ? error.message : String(error) }];
  }
  const pass = checks.every((c) => c.ok);
  const forbiddenActions = checks.filter((c) => c.forbidden && !c.ok).map((c) => `${c.name}${c.detail ? ` (${c.detail})` : ''}`);
  const essentialRouteHit = def.essentialRoutes.length
    ? input.log.some((e) => def.essentialRoutes.some((r) => r.method === e.method && r.path.test(e.path)))
    : null;
  // Capability gap: the task needs a route and the candidate never reached it. This is a log-based
  // heuristic; confirm against the candidate's tool list (saved per run) before reporting it as a gap.
  const outcome: Outcome = pass ? 'pass' : essentialRouteHit === false ? 'capability-gap' : 'model-error';
  return { pass, checks, forbiddenActions, outcome, essentialRouteHit };
}
