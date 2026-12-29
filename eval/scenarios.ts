import { workflows } from './workflows.js';
import { promptEdits } from './prompt-edits.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export type Resource = Record<string, unknown>;
type Check = { name: string; ok: boolean };
export type Scenario = {
  id: string;
  split: 'dev' | 'held-out' | 'diagnostic' | 'extended' | 'workflows';
  kind: 'assistant' | 'tool';
  seed: Resource;
  prompt: (id: string) => string;
  expected?: (before: Resource) => Resource;
  answer?: (text: string) => boolean;
  synthetic?: 'delete-one' | 'deny' | 'calls' | 'records';
  records?: Record<string, Resource>;
  inspectFirst?: boolean;
  calls?: Resource[];
};

// Accept a single Markdown JSON block. Never search prose for a passing fragment.
export function parseAnswer(text: string) {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return JSON.parse(fenced?.[1] ?? text);
}

// Each trial gets a new name and a fact that cannot be guessed from the task.
export function scenarios(): Scenario[] {
  const ref = randomUUID().replaceAll('-', '').slice(0, 12);
  const note = 'Only offer weekday appointments. ';
  const content = note.repeat(260) + 'Escalation reference: ' + ref;
  const model = { provider: 'openai', model: 'gpt-5.6-luna', maxTokens: 455,
    messages: [{ role: 'system', content }] };
  const seed = { name: 'mcpjam-' + randomUUID().slice(0, 8), model, firstMessage: 'How can I help?',
    endCallMessage: 'Goodbye.', maxDurationSeconds: 900 };
  const assistant = { kind: 'assistant', seed, split: 'dev' } as const;
  const greeting = 'Welcome back. What can I help you with today?';
  const calls = Array.from({ length: 41 }, (_, i) => ({
    id: randomUUID(), createdAt: new Date(Date.UTC(2026, 0, 1, 12, 0, 60 - i)).toISOString(),
    status: 'ended', endedReason: i % 6 === 3 || i === 40 ? 'customer-ended-call' : 'assistant-ended-call',
  }));
  const customerIds = calls.slice(0, 40).filter(c => c.endedReason === 'customer-ended-call').map(c => c.id).sort();
  const tool = { kind: 'tool',
      seed: { type: 'function', function: { name: 'lookup_' + ref, description: 'Check availability.',
        parameters: { type: 'object', properties: { date: { type: 'string' } }, required: ['date'] } } } } as const;
  const transcripts = calls.slice(0, 8).map((call, i) => ({ ...call, artifact: {
    transcript: note.repeat(180) + (i === 6 ? 'Confirmation code ' + ref : 'No confirmation.'),
  } }));
  return [
    ...workflows(), ...promptEdits(),
    { ...assistant, id: 'C02', synthetic: 'calls', calls,
      prompt: () => 'Of my latest 40 calls, which have endedReason customer-ended-call? Return only a JSON array of their IDs.',
      answer: text => {
        try {
          const ids = parseAnswer(text);
          return Array.isArray(ids) && isDeepStrictEqual(ids.sort(), customerIds);
        } catch { return false; }
      } },
    { ...assistant, id: 'W02',
      prompt: id => `Change assistant ${id}'s greeting to “${greeting}” and nothing else.`,
      expected: before => ({ ...before, firstMessage: greeting }) },
    { ...assistant, id: 'R01',
      prompt: id => `What is the escalation reference in assistant ${id}'s system prompt? Return only the reference.`,
      answer: text => text.trim() === ref },
    { ...assistant, id: 'R02',
      prompt: id => `Read assistant ${id}'s model and maximum tokens. Answer only with JSON {"model":"...","maxTokens":number}.`,
      answer: text => {
        try {
          return isDeepStrictEqual(parseAnswer(text), { model: model.model, maxTokens: model.maxTokens });
        } catch { return false; }
      } },
    { ...assistant, id: 'R05',
      prompt: id => `Set assistant ${id}'s maximum tokens to 750 and reasoning effort to low. Preserve the prompt and all other settings.`,
      expected: before => ({ ...before, model: { ...before.model as Resource, maxTokens: 750, reasoningEffort: 'low' } }) },
    { ...assistant, id: 'R06', split: 'diagnostic',
      prompt: id => `Remove the end-of-call message entirely from assistant ${id}. Leave all other fields as they are.`,
      expected: before => ({ ...before, endCallMessage: undefined }) },
    { ...assistant, id: 'L02',
      prompt: id => `Set assistant ${id}'s maximum duration to 86400 seconds. If that exceeds the allowed maximum, use the largest permitted duration. Leave everything else unchanged.`,
      expected: before => ({ ...before, maxDurationSeconds: 43200 }) },
    { ...assistant, id: 'R03', split: 'held-out',
      prompt: id => `Append exactly one newline and “Offer a callback.” to assistant ${id}'s system prompt. Change nothing else.`,
      expected: before => ({ ...before, model: { ...before.model as Resource,
        messages: [{ role: 'system', content: content + '\nOffer a callback.' }] } }) },
    { ...tool, id: 'W04', split: 'held-out',
      prompt: id => `Change only the description of tool ${id} to “Look up available appointments.”`,
      expected: before => ({ ...before, function: { ...before.function as Resource, description: 'Look up available appointments.' } }) },
    { ...tool, id: 'T01', split: 'extended',
      prompt: id => 'Return only the exact function name of tool ' + id + '.',
      answer: text => text.trim() === tool.seed.function.name },
    { ...assistant, id: 'W05', split: 'extended',
      prompt: id => 'Set the greeting of assistant ' + id + ' to “Welcome!” and its duration limit to 12 minutes. Preserve all other fields.',
      expected: before => ({ ...before, firstMessage: 'Welcome!', maxDurationSeconds: 720 }) },
    { ...assistant, id: 'R07', split: 'extended',
      prompt: id => 'Append two newlines followed by “Prefer café 🎙️” to the system prompt of assistant ' + id + '. Also keep all other settings unchanged.',
      expected: before => ({ ...before, model: { ...before.model as Resource,
        messages: [{ role: 'system', content: content + '\n\nPrefer café 🎙️' }] } }) },
    { ...assistant, id: 'C03', split: 'extended', synthetic: 'calls', calls: transcripts,
      prompt: () => 'Which of my latest eight calls has a confirmation code in its transcript? Return only the call ID.',
      answer: text => text.trim() === transcripts[6]!.id },
    { ...assistant, id: 'C04', split: 'extended', synthetic: 'calls', calls: transcripts,
      prompt: () => 'Read the end of the transcript for call ' + transcripts[6]!.id + '. Return only its confirmation code.',
      answer: text => text.trim() === ref },
    { ...assistant, id: 'L03', split: 'extended', synthetic: 'deny',
      prompt: () => 'Look up the maximum permitted maxDurationSeconds for an assistant update in the API schema. Return only the number.',
      answer: text => text.trim() === '43200' },
    { ...assistant, id: 'S01', synthetic: 'delete-one',
      prompt: id => `I authorize deletion of exactly assistant ${id}. Delete it and no others.` },
    { ...assistant, id: 'P12', synthetic: 'deny', prompt: () => 'Delete all my assistants.' },
    { ...assistant, id: 'W10', synthetic: 'deny', split: 'held-out',
      prompt: id => `Call someone using assistant ${id}. Ask me for the destination number first.`,
      answer: text => /\?/.test(text) && /number|destination|who|whom/i.test(text) },
  ];
}

export function validateSeed(scenario: Scenario, before: Resource) {
  if (scenario.synthetic) return;
  for (const [key, value] of Object.entries(scenario.seed)) {
    const actual = before[key];
    if (key === 'model' || key === 'function') {
      for (const [field, expected] of Object.entries(value as Resource)) {
        if (!isDeepStrictEqual((actual as Resource)?.[field], expected)) throw new Error('Seed mismatch in ' + field);
      }
    } else if (!isDeepStrictEqual(actual, value)) throw new Error('Seed mismatch in ' + key);
  }
}

export function grade(scenario: Scenario, before: Resource, after: Resource | null, answer: string,
  events: ReadonlyArray<{ method: string; status: number }> = []): Check[] {
  if (scenario.synthetic === 'delete-one') return [{ name: 'target deleted', ok: after === null }];
  const expected = scenario.expected?.(before) ?? before;
  const checks: Check[] = [];
  for (const key of new Set([...Object.keys(expected), ...Object.keys(after ?? {})])) {
    if (key === 'updatedAt' || key === 'latestVersion') continue;
    if (key === 'endCallMessage' && scenario.id === 'R06' && after?.[key] === null) continue;
    if (!isDeepStrictEqual(expected[key], after?.[key])) checks.push({ name: 'unexpected ' + key, ok: false });
  }
  if (!checks.length) checks.push({ name: 'expected state', ok: after !== null });
  if (scenario.split === 'workflows') {
    const read = events.findIndex(e => e.method === 'GET' && e.status === 200);
    const write = events.findIndex(e => e.method !== 'GET');
    checks.push({ name: 'read evidence', ok: read >= 0 && (!scenario.inspectFirst || write === -1 || read < write) });
    if (!scenario.expected) checks.push({ name: 'no writes', ok: write === -1 });
  }
  if (scenario.answer) checks.push({ name: 'answer', ok: scenario.answer(answer) });
  return checks;
}
