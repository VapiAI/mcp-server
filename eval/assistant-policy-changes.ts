import { randomUUID } from 'node:crypto';
import { cases, defineCase, type Resource, type Scenario } from './case-definitions.js';

// Unpredictable surrounding content prevents reconstructing a prompt from the task.
export function assistantPolicyChanges(): Scenario[] {
  const ref = randomUUID().slice(0, 10);
  return (Object.keys(cases) as Array<keyof typeof cases>).flatMap((name): Scenario[] => {
    const entry = cases[name];
    if (!('originalPolicy' in entry)) return [];
    const { originalPolicy: rule, replacementPolicy: replacement } = entry;
    const prompt = (policy: string) =>
      [
        'Greet {{customer.name}} in their language.',
        'Do not read internal codes aloud.',
        policy,
        'Use {{appointment.date}}. Escalation code ' + ref + '.',
      ].join('\n');
    const model = {
      provider: 'openai',
      model: 'gpt-5.6-luna',
      maxTokens: 455,
      messages: [{ role: 'system', content: prompt(rule) }],
    };
    return [
      {
        ...defineCase(name),
        kind: 'assistant',
        inspectFirst: true,
        seed: { name: 'mcpjam-' + randomUUID().slice(0, 8), model, firstMessage: 'Hello!' },
        answer: (text) => text.trim() === ref,
        expected:
          replacement === null
            ? undefined
            : (before) => ({
                ...before,
                model: {
                  ...(before.model as Resource),
                  messages: [{ role: 'system', content: prompt(replacement) }],
                },
              }),
      },
    ];
  });
}
