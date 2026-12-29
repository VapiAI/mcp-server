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
  synthetic?: 'delete-one' | 'deny' | 'calls' | 'records';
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

export function selectCaseIds(environment: 'synthetic' | 'staging', split: string, requested?: string) {
  const selected = Object.entries(cases).filter(
    ([, entry]) => entry.environment === environment && entry.split === split,
  );
  if (!selected.length) throw new Error('No cases for this environment and split');
  if (requested === undefined) return selected.map(([, entry]) => entry.id);
  return requested.split(',').map((key) => {
    const match = selected.find(([name, entry]) => name === key || entry.id === key);
    if (!match)
      throw new Error(
        'Unknown case for this environment and split: ' + key + '. Run npm run eval:list for options.',
      );
    return match[1].id;
  });
}
