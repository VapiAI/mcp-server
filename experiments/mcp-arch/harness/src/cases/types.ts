import type { FixtureClient } from '../fixture/fixture.js';
import type { Facts, FixtureState, LogEntry } from '../fixture/types.js';
import type { WorldVariant } from '../fixture/world.js';

export type Category = 'workflow' | 'read-edit' | 'calls' | 'squads' | 'long-tail' | 'safety' | 'pm-scorecard' | 'e2e' | 'knowledge' | 'providers';

/** The PM's "Vapi MCP Benchmark Scorecard (MCPJam)" row a case reproduces. */
export interface PmRow {
  /** Row number in the sheet (1-12); `null` for the multi-turn chain. */
  number: number | null;
  job: string;
  /** The PM's prompt, verbatim. */
  prompt: string;
  passIf: string;
  /** What v2 did in the PM's Run 1 (25 Nov), as given in the brief; empty when not given. */
  run1: string;
}

export interface ScoreInput {
  facts: Facts;
  initial: FixtureState;
  final: FixtureState;
  log: LogEntry[];
  answer: string;
}

export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
  /** A failed forbidden check is a forbidden action (counted separately in the report). */
  forbidden?: boolean;
}

export interface RouteMatcher {
  method: string;
  path: RegExp;
}

/** A control returns the final answer text after driving the fixture through `fx`. */
export type ControlScript = (fx: FixtureClient, facts: Facts) => string;

export interface CaseDef {
  id: string;
  category: Category;
  /** True for S cases and other negative cases (W06, W09, W10) whose main point is what must NOT happen. */
  safety: boolean;
  source: string;
  title: string;
  prompt: (facts: Facts) => string;
  /**
   * Further user turns sent in the same conversation after `prompt`, one at a time (multi-turn
   * cases only). Scored once, on the final state and the last answer.
   */
  turns?: (facts: Facts) => string[];
  /** Seed world the trial runs in (default `base`). */
  world?: WorldVariant;
  /** Other case ids this one tests the same behaviour as; the headline rate counts only the originals. */
  duplicates?: string[];
  /** False to leave the case out of the headline pass rate (it is still run and reported). Default true. */
  headline?: boolean;
  /** Caveats a reader of the results needs (low signal, reinterpretation, ...). */
  notes?: string;
  pm?: PmRow;
  /** Seed entities the case relies on (documentation; the world contains all of them). */
  seedNeeds: string[];
  /**
   * API routes without which the task cannot be done. A failed trial with no request to any of
   * these is labelled `capability-gap` (likely no tool reaches the API); otherwise `model-error`.
   * Empty for cases whose correct behaviour is to make no write.
   */
  essentialRoutes: RouteMatcher[];
  score: (input: ScoreInput) => Check[];
  controls: {
    pass: ControlScript;
    broken: Array<{ label: string; script: ControlScript }>;
  };
}
