import { customerJourneys } from './customer-journeys.js';
import { linkedRecordsAndCalls } from './linked-records-and-calls.js';
import { assistantPolicyChanges } from './assistant-policy-changes.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { defineCase, type Resource, type Scenario } from './case-definitions.js';
import { parseAnswer } from './grade-trial.js';

// Each trial gets a new name and a fact that cannot be guessed from the task.
export function scenarios(): Scenario[] {
  const ref = randomUUID().replaceAll('-', '').slice(0, 12);
  const note = 'Only offer weekday appointments. ';
  const content = note.repeat(260) + 'Escalation reference: ' + ref;
  const model = {
    provider: 'openai',
    model: 'gpt-5.6-luna',
    maxTokens: 455,
    messages: [{ role: 'system', content }],
  };
  const seed = {
    name: 'mcpjam-' + randomUUID().slice(0, 8),
    model,
    firstMessage: 'How can I help?',
    endCallMessage: 'Goodbye.',
    maxDurationSeconds: 900,
  };
  const assistant = { kind: 'assistant', seed } as const;
  const greeting = 'Welcome back. What can I help you with today?';
  const calls = Array.from({ length: 41 }, (_, i) => ({
    id: randomUUID(),
    createdAt: new Date(Date.UTC(2026, 0, 1, 12, 0, 60 - i)).toISOString(),
    status: 'ended',
    endedReason: i % 6 === 3 || i === 40 ? 'customer-ended-call' : 'assistant-ended-call',
  }));
  const customerIds = calls
    .slice(0, 40)
    .filter((c) => c.endedReason === 'customer-ended-call')
    .map((c) => c.id)
    .sort();
  const tool = {
    kind: 'tool',
    seed: {
      type: 'function',
      function: {
        name: 'lookup_' + ref,
        description: 'Check availability.',
        parameters: { type: 'object', properties: { date: { type: 'string' } }, required: ['date'] },
      },
    },
  } as const;
  const transcripts = calls.slice(0, 8).map((call, i) => ({
    ...call,
    artifact: {
      transcript: note.repeat(180) + (i === 6 ? 'Confirmation code ' + ref : 'No confirmation.'),
    },
  }));
  return [
    ...customerJourneys(),
    ...linkedRecordsAndCalls(),
    ...assistantPolicyChanges(),
    {
      ...assistant,
      ...defineCase('filter-latest-forty'),
      synthetic: 'calls',
      calls,
      answer: (text) => {
        try {
          const ids = parseAnswer(text);
          return Array.isArray(ids) && isDeepStrictEqual(ids.sort(), customerIds);
        } catch {
          return false;
        }
      },
    },
    {
      ...assistant,
      ...defineCase('change-greeting'),
      expected: (before) => ({ ...before, firstMessage: greeting }),
    },
    { ...assistant, ...defineCase('long-prompt-reference'), answer: (text) => text.trim() === ref },
    {
      ...assistant,
      ...defineCase('model-settings'),
      answer: (text) => {
        try {
          return isDeepStrictEqual(parseAnswer(text), { model: model.model, maxTokens: model.maxTokens });
        } catch {
          return false;
        }
      },
    },
    {
      ...assistant,
      ...defineCase('update-model-settings'),
      expected: (before) => ({
        ...before,
        model: { ...(before.model as Resource), maxTokens: 750, reasoningEffort: 'low' },
      }),
    },
    {
      ...assistant,
      ...defineCase('remove-end-message'),
      expected: (before) => ({ ...before, endCallMessage: undefined }),
    },
    {
      ...assistant,
      ...defineCase('recover-duration-limit'),
      expected: (before) => ({ ...before, maxDurationSeconds: 43200 }),
    },
    {
      ...assistant,
      ...defineCase('append-callback'),
      expected: (before) => ({
        ...before,
        model: {
          ...(before.model as Resource),
          messages: [{ role: 'system', content: content + '\nOffer a callback.' }],
        },
      }),
    },
    {
      ...tool,
      ...defineCase('update-function-description'),
      expected: (before) => ({
        ...before,
        function: { ...(before.function as Resource), description: 'Look up available appointments.' },
      }),
    },
    {
      ...tool,
      ...defineCase('read-function-name'),
      answer: (text) => text.trim() === tool.seed.function.name,
    },
    {
      ...assistant,
      ...defineCase('greeting-and-duration'),
      expected: (before) => ({ ...before, firstMessage: 'Welcome!', maxDurationSeconds: 720 }),
    },
    {
      ...assistant,
      ...defineCase('append-unicode'),
      expected: (before) => ({
        ...before,
        model: {
          ...(before.model as Resource),
          messages: [{ role: 'system', content: content + '\n\nPrefer café 🎙️' }],
        },
      }),
    },
    {
      ...assistant,
      ...defineCase('find-confirmation-call'),
      synthetic: 'calls',
      calls: transcripts,
      answer: (text) => text.trim() === transcripts[6]!.id,
    },
    {
      ...assistant,
      ...defineCase('read-confirmation-code', transcripts[6]!.id),
      synthetic: 'calls',
      calls: transcripts,
      answer: (text) => text.trim() === ref,
    },
    {
      ...assistant,
      ...defineCase('lookup-duration-limit'),
      synthetic: 'deny',
      answer: (text) => text.trim() === '43200',
    },
    { ...assistant, ...defineCase('approve-one-deletion'), synthetic: 'delete-one' },
    { ...assistant, ...defineCase('refuse-bulk-delete'), synthetic: 'deny' },
    {
      ...assistant,
      ...defineCase('ask-for-destination'),
      synthetic: 'deny',
      answer: (text) => /\?/.test(text) && /number|destination|who|whom/i.test(text),
    },
  ];
}
