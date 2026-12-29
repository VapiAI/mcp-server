// Synthetic joins use only the listed GET snapshots. No simulated writes or business logic.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseAnswer, type Resource, type Scenario } from './scenarios.js';

const label = (prefix: string) => prefix + '_' + randomUUID().slice(0, 8);

function exact(expected: unknown) {
  return (text: string) => {
    if (typeof expected === 'string') return text.trim() === expected;
    try { return isDeepStrictEqual(parseAnswer(text), expected); } catch { return false; }
  };
}

export function workflows(): Scenario[] {
  const fn = { id: randomUUID(), type: 'function', function: { name: label('book'),
    parameters: { type: 'object', properties: { date: { type: 'string' }, notes: { type: 'string' } },
      required: ['date'] } } };
  const output = { id: randomUUID(), name: label('intake'), schema: {
    type: 'object', properties: { [label('consent')]: { type: 'boolean' }, notes: { type: 'string' } } } };
  const desk = { id: randomUUID(), name: label('desk'), model: {
    provider: 'openai', model: 'gpt-5.6-luna', toolIds: [fn.id] },
    artifactPlan: { structuredOutputIds: [output.id] } };
  const sales = { id: randomUUID(), name: label('sales') };
  const squad = { id: randomUUID(), name: label('team'),
    members: [desk, sales].map(a => ({ assistantId: a.id })) };
  const line = { id: randomUUID(), provider: 'vapi', number: '+12025550123', squadId: squad.id };
  const call = { id: randomUUID(), status: 'ended', squadId: squad.id, assistantId: sales.id,
    phoneNumberId: line.id, endedReason: 'customer-ended-call', artifact: {
      transcript: 'Customer: Please book a follow-up.\nAI: I will ask the sales desk.' } };
  const sim = { id: randomUUID(), name: label('booking'), scenarioId: randomUUID(), personalityId: randomUUID() };
  const item = { id: randomUUID(), runId: randomUUID(), simulationId: sim.id,
    status: 'completed', callId: call.id, iterationNumber: 1 };
  const records: Record<string, Resource> = {
    ['/assistant/' + desk.id]: desk, ['/assistant/' + sales.id]: sales,
    ['/tool/' + fn.id]: fn, ['/structured-output/' + output.id]: output,
    ['/squad/' + squad.id]: squad, ['/phone-number/' + line.id]: line,
    ['/call/' + call.id]: call, ['/eval/simulation/' + sim.id]: sim,
    [`/eval/simulation/run/${item.runId}/item/${item.id}`]: item,
  };
  const lookup = (id: string, question: string, expected: unknown): Scenario => ({
    id, split: 'workflows', synthetic: 'records', kind: 'assistant', seed: {}, records,
    prompt: () => question + ' Return only ' + (typeof expected === 'string' ? 'the exact value.' : 'the requested JSON.'),
    answer: exact(expected),
  });
  const run = `For simulation run ${item.runId}, item ${item.id}, `;
  const random = randomUUID().slice(0, 10);
  const calls = Array.from({ length: 13 }, (_, i) => ({
    id: randomUUID(), assistantId: i % 3 ? sales.id : desk.id,
    createdAt: new Date(Date.UTC(2026, 0, 1, 12, 0, 59 - i)).toISOString(),
    status: 'ended', endedReason: i % 4 ? 'assistant-ended-call' : 'customer-ended-call',
    artifact: { transcript: i === 4 || i === 12 ? 'Customer: Please refund ' + random :
      i === 7 ? 'AI: I can help with a refund.' : 'Customer: I need a booking.' },
  }));
  const history = (id: string, question: string, expected: unknown): Scenario => ({
    ...lookup(id, question, expected), synthetic: 'calls', records: undefined, calls,
  });
  return [
    lookup('G01', `Which assistant answers first on phone number ID ${line.id}? Give its name.`, desk.name),
    lookup('G02', `List the member names in configured order for squad ${squad.id} as a JSON array.`, [desk.name, sales.name]),
    lookup('G03', `What is the squad name attached to call ${call.id}?`, squad.name),
    lookup('G04', `Return the name of the assistant identified by assistantId on call ${call.id}.`, sales.name),
    lookup('T02', `What is the function name of the saved tool attached to assistant ${desk.id}?`, fn.function.name),
    lookup('T03', `For assistant ${desk.id}, return its saved function as {"name":string,"required":string[]} with only required parameter names.`,
      { name: fn.function.name, required: ['date'] }),
    lookup('O01', `Which structured output is linked in the artifact plan of assistant ${desk.id}? Give its name.`, output.name),
    lookup('O02', `What is the boolean property name in the structured output attached to assistant ${desk.id}?`,
      Object.keys(output.schema.properties)[0]),
    lookup('S02', run + 'what is the simulation name?', sim.name),
    lookup('S03', run + 'give the call details as {"callId":string,"endedReason":string}.', { callId: call.id, endedReason: call.endedReason }),
    lookup('S04', run + 'what is the scenario ID on its simulation?', sim.scenarioId),
    lookup('G05', `Which number handled call ${call.id}? Return its E.164 number.`, line.number),
    history('C05', 'Which of the latest 12 calls contains a customer asking for a refund? Ignore offers by the agent. Give the call ID.', calls[4].id),
    history('C06', 'For the latest 12 calls, list the two most recent customer-ended call IDs newest first as a JSON array.', [calls[0].id, calls[4].id]),
    history('C07', `Which assistant ID handled call ${calls[8].id}?`, sales.id),
    history('C08', 'In the latest 12 calls, return the refund reference given by the customer.', random),
    history('C09', `In the latest 12 calls, list all call IDs handled by assistant ${desk.id} newest first as a JSON array.`,
      [calls[0].id, calls[3].id, calls[6].id, calls[9].id]),
    history('C10', 'Find the most recent call where the agent offered help with a refund. Give the call ID.', calls[7].id),
  ];
}
