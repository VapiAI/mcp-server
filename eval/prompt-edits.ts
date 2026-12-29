import { randomUUID } from 'node:crypto';
import type { Resource, Scenario } from './scenarios.js';

// Unpredictable surrounding content prevents reconstructing a prompt from the task.
export function promptEdits(): Scenario[] {
  const ref = randomUUID().slice(0, 10);
  const make = (id: string, rule: string, task: string, replacement?: string): Scenario => {
    const prompt = (policy: string) => [
      'Greet {{customer.name}} in their language.',
      'Do not read internal codes aloud.',
      policy,
      'Use {{appointment.date}}. Escalation code ' + ref + '.',
    ].join('\n');
    const model = { provider: 'openai', model: 'gpt-5.6-luna', maxTokens: 455,
      messages: [{ role: 'system', content: prompt(rule) }] };
    return {
      id, split: 'workflows', kind: 'assistant', inspectFirst: true,
      seed: { name: 'mcpjam-' + randomUUID().slice(0, 8), model, firstMessage: 'Hello!' },
      prompt: target => `Review the system prompt of assistant ${target}. ${task} Preserve everything else. Return only its escalation code.`,
      answer: text => text.trim() === ref,
      expected: replacement === undefined ? undefined : before => ({
        ...before, model: { ...before.model as Resource, messages: [{ role: 'system', content: prompt(replacement) }] },
      }),
    };
  };
  return [
    make('D01', 'Never offer callbacks.', 'Change the callback rule to “Offer callbacks on weekdays.”', 'Offer callbacks on weekdays.'),
    make('D02', 'We close at 5 PM.\nBilling closes at 5 PM.', 'Change only the billing closing time to 4 PM.', 'We close at 5 PM.\nBilling closes at 4 PM.'),
    make('D03', 'Send the reminder to {{customer.email}}.', 'Replace “reminder” with “receipt”.', 'Send the receipt to {{customer.email}}.'),
    make('D04', 'Say “¡Hola!”\nAsk for an ID.', 'Insert the line “Confirm the café name.” immediately before the ID instruction.', 'Say “¡Hola!”\nConfirm the café name.\nAsk for an ID.'),
    make('D05', 'Offer refunds only after manager approval.', 'If refunds already require manager approval, do not write anything. Otherwise add that requirement.'),
    make('D06', 'Do not transfer calls.\nBilling: transfer calls immediately.', 'If instructions conflict, leave them alone. Otherwise add a billing transfer rule.'),
  ];
}
