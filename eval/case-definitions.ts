import type { Journey } from './customer-journeys.js';
import cases from './cases.json' with { type: 'json' };

export { cases };
export type CaseName = keyof typeof cases;
export type Resource = Record<string, unknown>;
export type Scenario = {
  name: CaseName;
  id: string;
  split: string;
  kind: 'assistant' | 'tool';
  seed: Resource;
  prompt: (id: string) => string;
  expected?: (before: Resource) => Resource;
  answer?: (text: string) => boolean;
  synthetic?: 'delete-one' | 'deny' | 'calls' | 'records' | 'journey';
  journey?: Journey;
  records?: Record<string, Resource>;
  inspectFirst?: boolean;
  requiredReads?: string[];
  calls?: Resource[];
};

// Staging IDs are assigned on creation. Synthetic lookups can supply a linked record instead.
export function defineCase(name: CaseName, targetId?: string, runId?: string) {
  const { id, split, prompt } = cases[name];
  return {
    name,
    id,
    split,
    prompt: (seedId: string) =>
      prompt.replace('{targetId}', targetId ?? seedId).replace('{runId}', runId ?? '{runId}'),
  };
}

// Suite selection is separate from the original splits so historical commands
// (in particular --split extended) keep selecting exactly the same cases.
const smoke = new Set(['C02', 'C04', 'G06', 'S01', 'P12', 'B02', 'V04', 'X01', 'A01', 'A04', 'F04', 'K02']);

export function selectCaseIds(
  environment: 'synthetic' | 'staging', split?: string, requested?: string, suite?: string,
) {
  if (suite !== undefined && split !== undefined) throw new Error('Choose --suite or --split');
  if (suite !== undefined && !['smoke', 'core', 'extended'].includes(suite)) {
    throw new Error('Choose --suite smoke, core or extended');
  }
  const selected = Object.entries(cases).filter(
    ([, entry]) => {
      if (entry.environment !== environment) return false;
      if (suite === 'smoke') return smoke.has(entry.id);
      if (suite === 'core') return entry.split !== 'diagnostic' && entry.split !== 'journeys';
      if (suite === 'extended') return entry.split === 'journeys';
      return entry.split === (split ?? 'dev');
    },
  );
  if (!selected.length) throw new Error('No cases for this environment and selection');
  if (requested === undefined) return selected.map(([, entry]) => entry.id);
  return requested.split(',').map((key) => {
    const match = selected.find(([name, entry]) => name === key || entry.id === key);
    if (!match)
      throw new Error(
        'Unknown case for this environment and selection: ' + key + '. Run npm run eval:list for options.',
      );
    return match[1].id;
  });
}
