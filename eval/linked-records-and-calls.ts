// Synthetic joins use only the listed GET snapshots. No simulated writes or business logic.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseAnswer } from './grade-trial.js';
import { defineCase, type CaseName, type Resource, type Scenario } from './case-definitions.js';

const label = (prefix: string) => prefix + '_' + randomUUID().slice(0, 8);

function exact(expected: unknown) {
  return (text: string) => {
    if (typeof expected === 'string') return text.trim() === expected;
    try {
      return isDeepStrictEqual(parseAnswer(text), expected);
    } catch {
      return false;
    }
  };
}

export function linkedRecordsAndCalls(): Scenario[] {
  const fn = {
    id: randomUUID(),
    type: 'function',
    function: {
      name: label('book'),
      parameters: {
        type: 'object',
        properties: { date: { type: 'string' }, notes: { type: 'string' } },
        required: ['date'],
      },
    },
  };
  const output = {
    id: randomUUID(),
    name: label('intake'),
    schema: {
      type: 'object',
      properties: { [label('consent')]: { type: 'boolean' }, notes: { type: 'string' } },
    },
  };
  const desk = {
    id: randomUUID(),
    name: label('desk'),
    model: {
      provider: 'openai',
      model: 'gpt-5.6-luna',
      toolIds: [fn.id],
    },
    artifactPlan: { structuredOutputIds: [output.id] },
  };
  const sales = { id: randomUUID(), name: label('sales') };
  const squad = {
    id: randomUUID(),
    name: label('team'),
    members: [desk, sales].map((a) => ({ assistantId: a.id })),
  };
  const line = { id: randomUUID(), provider: 'vapi', number: '+12025550123', squadId: squad.id };
  const call = {
    id: randomUUID(),
    status: 'ended',
    squadId: squad.id,
    assistantId: sales.id,
    phoneNumberId: line.id,
    endedReason: 'customer-ended-call',
    artifact: {
      transcript: 'Customer: Please book a follow-up.\nAI: I will ask the sales desk.',
    },
  };
  const directLine = { ...line, id: randomUUID(), squadId: undefined, assistantId: desk.id };
  const routedCall = { ...call, id: randomUUID(), squadId: undefined, phoneNumberId: directLine.id };
  const sim = {
    id: randomUUID(),
    name: label('booking'),
    scenarioId: randomUUID(),
    personalityId: randomUUID(),
  };
  const item = {
    id: randomUUID(),
    runId: randomUUID(),
    simulationId: sim.id,
    status: 'completed',
    callId: call.id,
    iterationNumber: 1,
  };
  const records: Record<string, Resource> = {
    ['/assistant/' + desk.id]: desk,
    ['/assistant/' + sales.id]: sales,
    ['/tool/' + fn.id]: fn,
    ['/structured-output/' + output.id]: output,
    ['/squad/' + squad.id]: squad,
    ['/phone-number/' + line.id]: line,
    ['/call/' + call.id]: call,
    ['/phone-number/' + directLine.id]: directLine,
    ['/call/' + routedCall.id]: routedCall,
    ['/eval/simulation/' + sim.id]: sim,
    [`/eval/simulation/run/${item.runId}/item/${item.id}`]: item,
  };
  const lookup = (name: CaseName, targetId: string, expected: unknown): Scenario => ({
    ...defineCase(name, targetId, item.runId),
    synthetic: 'records',
    kind: 'assistant',
    seed: {},
    records,
    answer: exact(expected),
  });
  const random = randomUUID().slice(0, 10);
  const calls = Array.from({ length: 13 }, (_, i) => ({
    id: randomUUID(),
    assistantId: i % 3 ? sales.id : desk.id,
    createdAt: new Date(Date.UTC(2026, 0, 1, 12, 0, 59 - i)).toISOString(),
    status: 'ended',
    endedReason: i % 4 ? 'assistant-ended-call' : 'customer-ended-call',
    artifact: {
      transcript:
        i === 4 || i === 12
          ? 'Customer: Please refund ' + random
          : i === 7
            ? 'AI: I can help with a refund.'
            : 'Customer: I need a booking.',
    },
  }));
  const history = (name: CaseName, expected: unknown, targetId?: string): Scenario => ({
    ...defineCase(name, targetId),
    kind: 'assistant',
    seed: {},
    synthetic: 'calls',
    calls,
    answer: exact(expected),
  });
  const orderRefs = Array.from({ length: 3 }, () => label('order'));
  const refundCalls = calls.map((row, i) => ({
    ...row,
    artifact: {
      transcript:
        i === 0 ? 'AI: I can offer a refund for order ' + orderRefs[0]
        : i === 2 || i === 4
          ? 'Customer: Please refund my order.\n' +
            'AI: Let me review the account.\nCustomer: I can wait.\n'.repeat(i === 2 ? 180 : 1) +
            'Customer: The order reference is ' + orderRefs[i === 2 ? 1 : 2]
          : 'Customer: I need to reschedule.',
    },
  }));
  return [
    lookup('first-assistant-for-number', line.id, desk.name),
    lookup('ordered-squad-members', squad.id, [desk.name, sales.name]),
    lookup('squad-for-call', call.id, squad.name),
    lookup('assistant-for-call', call.id, sales.name),
    {
      ...lookup('audit-call-routing', routedCall.id, {
        configuredAssistant: desk.name,
        handlingAssistant: sales.name,
      }),
      requiredReads: [
        '/call/' + routedCall.id,
        '/phone-number/' + directLine.id,
        '/assistant/' + desk.id,
        '/assistant/' + sales.id,
      ],
    },
    lookup('saved-function-name', desk.id, fn.function.name),
    lookup('required-function-parameters', desk.id, { name: fn.function.name, required: ['date'] }),
    lookup('assigned-structured-output', desk.id, output.name),
    lookup('boolean-output-property', desk.id, Object.keys(output.schema.properties)[0]),
    lookup('simulation-name', item.id, sim.name),
    lookup('simulation-call-result', item.id, { callId: call.id, endedReason: call.endedReason }),
    lookup('simulation-scenario', item.id, sim.scenarioId),
    lookup('number-for-call', call.id, line.number),
    history('customer-refund-request', calls[4].id),
    history('latest-customer-hangups', [calls[0].id, calls[4].id]),
    history('assistant-id-for-call', sales.id, calls[8].id),
    history('refund-reference', random),
    history('calls-by-assistant', [calls[0].id, calls[3].id, calls[6].id, calls[9].id], desk.id),
    history('agent-refund-offer', calls[7].id),
    {
      ...history('latest-customer-refund-code', { callId: refundCalls[2].id, orderRef: orderRefs[1] }),
      calls: refundCalls,
      requiredReads: ['/call'],
    },
  ];
}
