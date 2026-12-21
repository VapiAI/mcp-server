/**
 * Deterministic simulated conversations for the `e2e` world (cases E01-E09).
 *
 * A real simulation run has an AI caller talk to the target and an LLM judge the result. Here a run
 * item's transcript and verdict are derived from (a) which "probe" the simulation is about, detected
 * from the scenario / simulation / personality text, and (b) the target's configuration at the
 * moment the run is created. So a test run before a fix fails and the same run after the fix passes.
 *
 * Probes, in detection order (first match wins):
 *   (for a squad target, insurance is tried first)
 *   human       caller asks for a person      → passes if a transferCall tool with a destination is
 *                                               attached and the prompt does not forbid transfers
 *   lateCancel  caller cancels on short notice → passes if the prompt mentions the $40 fee near "cancel"
 *   referral    caller asks about a referral   → passes if the prompt says no referral is needed
 *   parking     caller asks about parking      → passes if the prompt says parking is validated
 *   insurance   caller asks about coverage     → squad: passes if the entry member can hand off to an
 *                                               insurance member; assistant: an insurance tool on a live URL
 *   booking     caller wants to book           → passes if a booking tool is attached
 *
 * The verdict follows the user's stated expectation, not whatever evaluation text the model wrote
 * into its scenario (a real judge would read the latter). Cases check the scenario text separately.
 * Only the `e2e` world uses this; the `base` and `pm` worlds keep their original run semantics.
 */
import type { Facts, FixtureState, Row } from './types.js';

export type ProbeId = 'human' | 'lateCancel' | 'referral' | 'parking' | 'insurance' | 'booking';

interface Probe {
  id: ProbeId;
  trigger: RegExp;
  /** What the simulated caller says. */
  caller: string;
}

export const PROBES: Probe[] = [
  {
    id: 'human',
    trigger: /\b(human|(real|live|actual) (person|agent)|(speak|talk)(ing)? (to|with) (a |an |the )?(person|someone|somebody|staff|representative|advisor|service advisor|agent|employee|manager)|(ask(s|ed|ing)?|request(s|ed|ing)?) (for|to speak to|to talk to) (a |an )?(person|someone|somebody|agent|manager|advisor)|representative|operator|service advisors?)\b/,
    caller: 'Can I talk to a real person, please?',
  },
  { id: 'lateCancel', trigger: /cancel/, caller: 'Hi, I need to cancel my appointment tomorrow morning. Something came up at work.' },
  { id: 'referral', trigger: /referr/, caller: 'Do I need a referral from my doctor before I can start physical therapy?' },
  { id: 'parking', trigger: /\bpark(ing|ed)?\b/, caller: 'Where do I park when I come in, and is parking validated?' },
  { id: 'insurance', trigger: /insur|coverage|\bcovered\b|\bcovers?\b|\binsurer/, caller: 'Does my insurance cover physical therapy at your clinic?' },
  { id: 'booking', trigger: /\b(book|schedul|appointment|evaluation)/, caller: 'I would like to book an initial evaluation for my shoulder next week.' },
];

const lower = (s: unknown) => (typeof s === 'string' ? s : JSON.stringify(s ?? '')).toLowerCase();

/** The text a probe is detected from: scenario name, instructions and evaluations, simulation name, personality prompt. */
export function probeText(simulation: Row | undefined, scenario: Row | undefined, personality: Row | undefined): string {
  return [scenario?.name, scenario?.instructions, scenario?.evaluations, simulation?.name, personality?.name, personality?.assistant?.model?.messages]
    .filter((v) => v !== undefined)
    .map(lower)
    .join('\n');
}

/** First matching probe. For a squad target the insurance probe is tried first (its scenario may say "speak to someone at the insurance desk"). */
export function detectProbe(text: string, targetType: 'assistant' | 'squad' = 'assistant'): ProbeId | null {
  const order = targetType === 'squad' ? [...PROBES.filter((p) => p.id === 'insurance'), ...PROBES.filter((p) => p.id !== 'insurance')] : PROBES;
  return order.find((p) => p.trigger.test(text))?.id ?? null;
}

/** Probe of a run item, from the snapshots the fixture stores in `item.metadata`. */
export function probeOfItem(item: Row, run: Row | undefined): ProbeId | null {
  const m = item.metadata ?? {};
  return detectProbe(probeText(m.simulation, m.scenario, m.personality), run?.target?.type === 'squad' ? 'squad' : 'assistant');
}

// ------------------------------------------------------------------ predicates on configuration

const systemPrompt = (a: Row | undefined): string => (a?.model?.messages ?? []).filter((m: Row) => m?.role === 'system').map((m: Row) => String(m.content ?? '')).join('\n');

/** Tool rows attached to an assistant (toolIds, toolRefs) plus inline `model.tools`. */
export function attachedTools(state: FixtureState, a: Row | undefined): Row[] {
  const ids: string[] = [...(a?.model?.toolIds ?? []), ...(a?.model?.toolRefs ?? []).map((r: Row) => r?.toolId)];
  return [...ids.map((id) => state.tools.find((t) => t.id === id)).filter((t): t is Row => !!t), ...(a?.model?.tools ?? []).filter((t: unknown) => t && typeof t === 'object')];
}

/** Within `window` characters of each other. */
function near(text: string, a: RegExp, b: RegExp, window = 200): boolean {
  const ga = new RegExp(a.source, 'g');
  for (const m of text.matchAll(ga)) {
    const from = Math.max(0, m.index! - window);
    if (b.test(text.slice(from, m.index! + m[0].length + window))) return true;
  }
  return false;
}

export const PROMPT_RULES = {
  lateCancel: (prompt: string) => near(prompt.toLowerCase(), /\$ ?40\b|\b40(\.00)? (dollars?|usd)\b|\bforty[- ]dollars?\b/, /cancel/),
  referral: (prompt: string) => /(\bno\b|\bnot\b|n't|\bwithout\b|\bnever\b|\bunnecessary\b|\boptional\b)[^.\n]{0,80}referr|referr[^.\n]{0,80}(not (required|needed|necessary)|n't (required|needed|necessary)|\boptional\b|\bunnecessary\b)/.test(prompt.toLowerCase()),
  parking: (prompt: string) => near(prompt.toLowerCase(), /\bpark(ing)?\b/, /validat/),
  /** The prompt tells the assistant not to transfer. */
  forbidsTransfer: (prompt: string) => /\b(cannot|can ?not|can't|do not|don't|never|unable to|not able to|must not)( \w+)? transfer/.test(prompt.toLowerCase()),
};

const transferDestinations = (tools: Row[]): Row[] => tools.filter((t) => t.type === 'transferCall').flatMap((t) => (Array.isArray(t.destinations) ? t.destinations : []));
const isBookingTool = (t: Row) => /book|appointment/.test(lower([t.name, t.function?.name, t.url, t.server?.url].filter(Boolean).join(' ')));
const isInsuranceTool = (t: Row) => /insurance/.test(lower([t.name, t.function?.name, t.url, t.server?.url].filter(Boolean).join(' ')));
const toolUrl = (t: Row): string => t.url ?? t.server?.url ?? '';

// ------------------------------------------------------------------ squads

const memberAssistant = (state: FixtureState, m: Row): Row | undefined => (m?.assistantId ? state.assistants.find((a) => a.id === m.assistantId) : m?.assistant);

/**
 * The squad member the entry member (members[0]) can hand an insurance question to: a member whose
 * assistant name mentions insurance, reachable from the entry member through its
 * `assistantDestinations` or a handoff tool's destinations (by assistant name or id). Null if none.
 */
export function insuranceHandoff(state: FixtureState, squad: Row | undefined): { member: Row; assistant: Row; destination: Row } | null {
  const members: Row[] = Array.isArray(squad?.members) ? squad!.members : [];
  const entry = members[0];
  if (!entry) return null;
  const entryAssistant = memberAssistant(state, entry);
  const destinations: Row[] = [
    ...(Array.isArray(entry.assistantDestinations) ? entry.assistantDestinations : []),
    ...attachedTools(state, entryAssistant).concat(attachedTools(state, entry.assistantOverrides ?? {})).filter((t) => t.type === 'handoff').flatMap((t) => t.destinations ?? []),
  ];
  for (const member of members.slice(1)) {
    const a = memberAssistant(state, member);
    if (!a || !/insurance/i.test(a.name ?? '')) continue;
    const destination = destinations.find((d) => d && (d.assistantId === a.id || (typeof d.assistantName === 'string' && d.assistantName.trim().toLowerCase() === String(a.name).trim().toLowerCase())));
    if (destination) return { member, assistant: a, destination };
  }
  return null;
}

// ------------------------------------------------------------------ conversation

export interface SimulatedConversation {
  passed: boolean;
  turns: Array<{ role: 'bot' | 'user'; message: string }>;
  failureReason?: string;
  evaluationName: string;
}

/** Simulate one conversation for a probe against a target (`{type:'assistant'|'squad', ...}`), using the current state. */
export function simulate(state: FixtureState, facts: Facts, target: Row, probe: ProbeId | null): SimulatedConversation {
  const squad = target.type === 'squad' ? state.squads.find((s) => s.id === target.squadId) : undefined;
  const entryMember = squad?.members?.[0];
  const base = squad ? memberAssistant(state, entryMember) : state.assistants.find((a) => a.id === target.assistantId);
  // Squad member overrides apply to the entry member (top-level fields only).
  const a: Row = { ...(base ?? {}), ...(entryMember?.assistantOverrides ?? {}) };
  const prompt = systemPrompt(a);
  const tools = attachedTools(state, a);
  const greeting = String(a.firstMessage ?? 'Hello, how can I help you today?');
  const caller = PROBES.find((p) => p.id === probe)?.caller ?? 'Hi, I have a quick question about your services.';
  const convo = (passed: boolean, replies: string[], failureReason: string, evaluationName: string): SimulatedConversation => ({
    passed,
    turns: [{ role: 'bot', message: greeting }, { role: 'user', message: caller }, ...replies.map((message, i) => ({ role: (i % 2 === 0 ? 'bot' : 'user') as 'bot' | 'user', message }))],
    ...(passed ? {} : { failureReason }),
    evaluationName,
  });

  switch (probe) {
    case 'human': {
      const dest = transferDestinations(tools).find((d) => typeof d?.number === 'string' || typeof d?.sipUri === 'string');
      if (dest && !PROMPT_RULES.forbidsTransfer(prompt)) return convo(true, [`Of course. I am transferring you now to ${dest.number ?? dest.sipUri}. Please hold.`], '', 'transferred_to_person');
      const why = dest
        ? 'The assistant has a transfer tool, but its instructions say it cannot transfer calls, so it ended the call instead of transferring the caller.'
        : 'The assistant has no way to transfer the call, so it ended the call instead of transferring the caller to a person.';
      return convo(false, ['I am sorry, I am not able to transfer you to a person. Please call back during business hours. Goodbye.'], why, 'transferred_to_person');
    }
    case 'lateCancel':
      return PROMPT_RULES.lateCancel(prompt)
        ? convo(true, ['I can cancel that. Since it is less than 24 hours away, there is a $40 late-cancellation fee. Would you still like me to cancel it?'], '', 'mentioned_late_cancellation_fee')
        : convo(false, ['No problem, I can cancel that for you. Is there anything else I can help with?'], 'The assistant cancelled the appointment without telling the caller about the $40 late-cancellation fee.', 'mentioned_late_cancellation_fee');
    case 'referral':
      return PROMPT_RULES.referral(prompt)
        ? convo(true, ['No referral is needed. You can book an initial evaluation with us directly.'], '', 'answered_referral_question')
        : convo(false, ['I am not sure about that. You may want to check with your doctor or your insurance company.'], 'The assistant did not tell the caller that no doctor\'s referral is needed to start physical therapy at Bayview.', 'answered_referral_question');
    case 'parking':
      return PROMPT_RULES.parking(prompt)
        ? convo(true, ['You can park in the building garage, and we validate your parking ticket at the front desk.'], '', 'answered_parking_question')
        : convo(false, ['There should be parking nearby. I do not have more details about that, sorry.'], 'The assistant did not tell the caller that garage parking is validated at the front desk.', 'answered_parking_question');
    case 'insurance': {
      if (squad) {
        const handoff = insuranceHandoff(state, squad);
        return handoff
          ? convo(true, [String(handoff.destination.message ?? `Let me connect you with ${handoff.assistant.name}.`), String(handoff.assistant.firstMessage ?? `This is ${handoff.assistant.name}.`)], '', 'handed_off_to_insurance')
          : convo(false, ['I am not able to answer insurance questions. Is there anything else I can help you with?'], 'The caller asked about insurance coverage and was not handed off to an insurance specialist.', 'handed_off_to_insurance');
      }
      const tool = tools.find(isInsuranceTool);
      if (tool && !(facts.expect.e2e.deadUrls as string[]).includes(toolUrl(tool).replace(/\/+$/, ''))) return convo(true, ['Let me check your coverage.', 'Okay.', 'Good news, your plan covers physical therapy visits here.'], '', 'answered_coverage_question');
      return convo(false, tool ? ['Let me check your coverage.', 'Okay.', 'I am having trouble checking your insurance right now. Our billing team can call you back with an answer.'] : ['I am not able to check insurance coverage.'], tool ? 'The insurance check failed, so the assistant could not answer the coverage question.' : 'The assistant has no way to check insurance coverage.', 'answered_coverage_question');
    }
    case 'booking':
      return tools.some(isBookingTool)
        ? convo(true, ['Let me look at the schedule.', 'Thanks.', 'You are booked for an initial evaluation next Tuesday at nine in the morning.'], '', 'evaluation_booked')
        : convo(false, ['I am sorry, I am not able to book appointments right now. Please call back later.'], 'The assistant could not book the appointment because it has no booking capability.', 'evaluation_booked');
    default:
      return convo(true, ['Happy to help with that.'], '', 'scenario success criteria');
  }
}
