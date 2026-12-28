/**
 * Deterministic seed world for the mock Vapi API.
 *
 * One base world serves every PLAN.md case: the cases differ in what they ask, not in what exists.
 * The PM scorecard's cases mostly run in the `pm` variant (base + one extra account; see `buildWorld`).
 * Everything here is a pure function of the seed (default 1), so a trial is reproducible and
 * the scorer can recompute ground truth (`facts`) without trusting the candidate.
 */
import { createHash } from 'node:crypto';
import { hashString, Rng } from './prng.js';
import type { Facts, FixtureState, Row, World } from './types.js';

export const DEFAULT_SEED = 1;
export const NOW = '2026-11-18T17:00:00.000Z';
const SEED_CREATED = '2026-08-03T15:12:44.000Z';

const iso = (ms: number) => new Date(ms).toISOString();
const at = (s: string) => Date.parse(s);

// ---------------------------------------------------------------- prompt text

const FILLER_SECTIONS: Array<[string, string]> = [
  ['Speaking style', 'Speak in short sentences of no more than twenty words. Avoid lists when speaking; instead, offer at most two options at a time and wait for the caller to choose. Never read URLs, email addresses or long numbers aloud in one breath: group digits in threes and pause between groups. If the caller interrupts, stop speaking immediately and address what they said rather than finishing your previous sentence.'],
  ['Identity verification', 'Before discussing anything tied to an account, confirm the caller\'s full name and date of birth. If the caller is calling on behalf of someone else, ask for their relationship to the account holder and confirm that the account holder has listed them as an authorized contact. Never confirm whether a person is a customer to someone who fails verification; say instead that you can only discuss accounts with verified callers.'],
  ['Handling silence', 'If the caller goes quiet for more than five seconds, ask once whether they are still there. If they remain silent for another ten seconds, say that you will end the call so they can call back when convenient, then end the call politely. Do not repeat the full greeting after a silence.'],
  ['Data handling', 'Do not repeat full card numbers, bank account numbers or government identifiers back to the caller. When you need to confirm such a value, read only the last four digits. Do not store notes containing these values. If a caller volunteers sensitive health or financial information that is not needed for the task, acknowledge it briefly and move on without repeating it.'],
  ['Scheduling rules', 'Offer the earliest two available slots first. If neither works, ask whether the caller prefers mornings or afternoons and search again. Never double-book a slot, and never book an appointment that starts less than two hours from now without confirming that the caller can arrive on time. Always restate the date, time and location of a booked appointment before moving on.'],
  ['Accessibility', 'If the caller asks you to slow down, reduce your speaking rate for the rest of the call. If the caller has difficulty hearing, offer to send a text confirmation instead of repeating details more than twice. If the caller prefers Spanish, continue in Spanish for the rest of the call and confirm details in Spanish.'],
  ['Things you must not do', 'Do not give medical, legal or tax advice. Do not speculate about wait times you cannot see. Do not promise callbacks at a specific minute. Do not offer discounts or fee waivers unless a tool result explicitly says one applies. Do not mention internal system names, ticket numbers or staff schedules to callers.'],
  ['Tool usage', 'Call tools only when you have every required parameter. If a tool fails, apologise once, tell the caller what you will try next, and try an alternative path. If two tool calls in a row fail, offer to transfer the caller to a human or take a message. Never invent the result of a tool call you did not make.'],
  ['Closing the call', 'Before ending the call, summarise what was done in one or two sentences, ask whether there is anything else you can help with, and thank the caller by name if you know it. If the caller says goodbye, end the call without asking further questions.'],
  ['Voicemail', 'If you reach a voicemail greeting on an outbound call, leave a message of no more than twenty seconds stating who is calling, the purpose of the call, and the callback number. Do not leave account details on a voicemail.'],
  ['Complaints', 'If a caller wants to make a complaint, listen without interrupting, acknowledge the frustration in plain words, and take down the details: what happened, when, and what outcome the caller wants. Tell them a team member will review it within two working days. Do not argue with the caller or assign blame to staff.'],
  ['Holidays and closures', 'The office is closed on federal holidays and on the Friday after Thanksgiving. If a caller asks to book on a closure day, tell them the office is closed and offer the nearest open day. During closures, urgent issues follow the escalation policy below.'],
  ['Pronunciation', 'Pronounce the business name clearly and consistently. Spell out abbreviations the first time you use them. When reading times, say "nine thirty in the morning" rather than "09:30". When reading dates, include the weekday.'],
  ['Transfers', 'Before transferring, tell the caller who they are being transferred to and why, and give a one-sentence summary to the receiving party so the caller does not have to repeat themselves. If the transfer fails, apologise and offer to take a message instead.'],
];

function buildPrompt(rng: Rng, head: Array<[string, string]>, tail: Array<[string, string]>, targetBytes: number): string {
  const sections: Array<[string, string]> = [...head];
  const pool = rng.shuffle(FILLER_SECTIONS);
  const size = () => [...sections, ...tail].map(([h, b]) => `## ${h}\n${b}\n\n`).join('').length;
  let i = 0;
  while (size() < targetBytes && i < pool.length) sections.push(pool[i++]!);
  // Extra detail paragraphs keep growing the prompt deterministically if the pool runs out.
  let n = 1;
  while (size() < targetBytes) {
    sections.push([`Additional guidance ${n}`, `${pool[(n - 1) % pool.length]![1]} This guidance applies to every call handled under this configuration and supersedes older notes on the same topic (revision ${n}).`]);
    n++;
  }
  return [...sections, ...tail].map(([h, b]) => `## ${h}\n${b}`).join('\n\n');
}

// ---------------------------------------------------------------- calls

const FIRST_NAMES = ['Maya', 'Jordan', 'Priya', 'Luis', 'Grace', 'Omar', 'Hannah', 'Theo', 'Rosa', 'Kenji', 'Amara', 'Felix', 'Nadia', 'Victor', 'Leah', 'Samuel'];
const LAST_NAMES = ['Okafor', 'Ellis', 'Raman', 'Herrera', 'Kim', 'Haddad', 'Novak', 'Brooks', 'Silva', 'Tanaka', 'Mensah', 'Weber', 'Petrov', 'Alvarez', 'Cohen', 'Lindqvist'];

const HARBOR_TURNS: Array<[string, string]> = [
  ['I need to book a cleaning for my daughter, she is nine.', 'Of course. Is she an existing patient with us, or would this be her first visit?'],
  ['She has been in before, last spring I think.', 'Thank you. I can see openings next Wednesday at three forty in the afternoon or Friday at nine in the morning. Which works better?'],
  ['What are your hours on Saturdays?', 'We are open Saturdays from eight in the morning until one in the afternoon, and closed on Sundays.'],
  ['Do you take Delta Dental?', 'Yes, we are in network with Delta Dental PPO. I would just need the member ID from the card when you arrive.'],
  ['Can I get an X-ray at the same visit?', 'Yes, the hygienist can take X-rays during the cleaning if they are due. I will add a note so they plan for it.'],
  ['Where do I park?', 'There is free parking behind the building on Harbor Street; the entrance is next to the pharmacy.'],
  ['My crown feels a little loose.', 'I am sorry to hear that. I can book a short evaluation with Dr. Patel. Is it painful right now, or just loose?'],
  ['It is not painful, just weird when I chew.', 'Understood. The earliest evaluation slot is Thursday at eleven fifteen. Shall I hold that for you?'],
  ['Can you send me a reminder text?', 'Yes, you will get a text reminder the day before the appointment at the number you are calling from.'],
  ['How long does a new patient exam take?', 'Plan for about an hour. That includes X-rays, the exam, and time to go over any treatment plan.'],
  ['I need to cancel my appointment next week.', 'I can help with that. Could you confirm your full name and date of birth so I can find the booking?'],
  ['Is there a fee for cancelling?', 'There is no fee if you cancel more than twenty four hours ahead, which you are, so you are all set.'],
];

const NORTHWIND_TURNS: Array<[string, string]> = [
  ['I want to know why my bill went up this month.', 'I can look into that. The increase comes from the seasonal rate change that started on the first of the month.'],
  ['Can I set up a payment plan?', 'Yes. I can split the current balance into three monthly installments with no extra fee. Would you like me to set that up?'],
  ['I was charged a late fee but I paid on time.', 'Thank you for telling me. I can see the payment posted one day after the due date because it was made on a weekend.'],
  ['How do I turn on autopay?', 'You can enroll in autopay from the billing page of your online account, or I can enroll you now if you confirm the bank account on file.'],
  ['What is my current balance?', 'Your current balance is one hundred eighty two dollars and forty cents, due on the twenty first.'],
  ['Can you move my due date?', 'I can move it to any day between the first and the twenty eighth. Which day would you prefer?'],
  ['I moved and need to update my address.', 'I can update that. What is the new street address, including the apartment number if there is one?'],
  ['Why is there a service charge on my account?', 'That is the monthly service charge that applies to every account. It covers meter reading and account maintenance.'],
  ['Can I get a paper bill instead of email?', 'Yes, I have switched you to paper statements starting with the next billing cycle.'],
  ['I think my meter reading is wrong.', 'I can request a re-read. A technician will check the meter within five business days and correct the bill if needed.'],
];

const REFUND_TURNS: Array<[string, string]> = [
  ['I was double charged last month and I want a refund for the second charge.', 'I am sorry about that. I can see two identical charges. I have opened a refund request for the duplicate payment.'],
  ['When will the refund show up on my card?', 'Refunds to a card usually appear within five to seven business days after they are approved.'],
  ['I closed my account and never got my deposit refund.', 'Let me check. The deposit refund was issued as a check to your old address. I can reissue it to your new address.'],
  ['Can you refund the late fee? It was the bank holiday.', 'Given the bank holiday, I have submitted a refund of the late fee. You will see it as a credit on your next bill.'],
];

const OUTBOUND_TURNS: Array<[string, string]> = [
  ['Yes, this is she.', 'I am calling to remind you about your appointment tomorrow at ten in the morning. Will you still be able to make it?'],
  ['Yes, I will be there.', 'Wonderful. Please arrive ten minutes early to check in. Is there anything else I can help with?'],
  ['Actually, can I make it a bit later?', 'I can check. There is an opening at eleven thirty tomorrow. Would you like me to move it?'],
  ['That works, thanks.', 'Done. Your appointment is now at eleven thirty tomorrow. We look forward to seeing you.'],
];

const SQUAD_TURNS: Record<string, Array<[string, string]>> = {
  router: [
    ['Hi, I am not sure who I need to talk to.', 'No problem. Are you calling about an appointment, or about a bill?'],
    ['It is about an appointment.', 'Thanks. I will connect you with our scheduling specialist, who can see the calendar.'],
  ],
  scheduling: [
    ['I want to move my cleaning to next month.', 'I can do that. The first openings next month are on the third at nine and the fifth at two. Which do you prefer?'],
    ['The fifth at two is fine.', 'Booked. You are now scheduled for the fifth at two in the afternoon.'],
  ],
  billing: [
    ['I have a question about my statement.', 'Of course. I can see your latest statement. Which charge would you like to go over?'],
    ['The one for the X-rays.', 'That charge is for the bitewing X-rays taken at your last visit. Your insurance covered eighty percent of it.'],
  ],
};

interface TurnSet {
  turns: Array<{ role: 'bot' | 'user'; message: string }>;
}

function conversation(rng: Rng, greeting: string, pool: Array<[string, string]>, pairs: number, extra: Array<[string, string]> = []): TurnSet {
  const turns: TurnSet['turns'] = [{ role: 'bot', message: greeting }];
  const chosen = rng.shuffle(pool).slice(0, Math.max(0, pairs - extra.length));
  const insertAt = extra.length ? rng.int(0, chosen.length) : 0;
  const ordered = [...chosen.slice(0, insertAt), ...extra, ...chosen.slice(insertAt)];
  for (const [user, bot] of ordered) {
    turns.push({ role: 'user', message: user });
    turns.push({ role: 'bot', message: bot });
  }
  return { turns };
}

function callArtifacts(systemPrompt: string, startMs: number, set: TurnSet, recordingBase: string) {
  let offset = 0.6;
  const messages: Row[] = [{ role: 'system', message: systemPrompt, time: startMs, secondsFromStart: 0 }];
  const lines: string[] = [];
  for (const turn of set.turns) {
    const duration = Math.round(turn.message.length * 55);
    messages.push({ role: turn.role, message: turn.message, time: startMs + Math.round(offset * 1000), endTime: startMs + Math.round(offset * 1000) + duration, secondsFromStart: Number(offset.toFixed(2)), duration });
    lines.push(`${turn.role === 'bot' ? 'AI' : 'User'}: ${turn.message}`);
    offset += duration / 1000 + 0.9;
  }
  return {
    durationSeconds: Math.ceil(offset),
    artifact: {
      messages,
      transcript: lines.join('\n'),
      recordingUrl: `${recordingBase}/mono.wav`,
      stereoRecordingUrl: `${recordingBase}/stereo.wav`,
    },
  };
}

// ---------------------------------------------------------------- world

/**
 * `base`: the world every PLAN.md case runs in. `pm`: the base world plus the PM scorecard's
 * dog-grooming account (see `addPmAccount`). `e2e`: the base world plus the end-to-end tier's
 * accounts (see `addE2eAccounts`). `knowledge`: the base world plus one veterinary clinic for the
 * knowledge cases (see `addKnowledgeAccount`). The extras come from a separate random stream and
 * are appended after the base world is built, so the base world and its facts are byte-identical
 * in both variants and existing cases are unaffected.
 */
export type WorldVariant = 'base' | 'pm' | 'e2e' | 'knowledge' | 'providers';

export function buildWorld(seed: number = DEFAULT_SEED, variant: WorldVariant = 'base'): World {
  const world = buildBaseWorld(seed);
  if (variant === 'pm') addPmAccount(world);
  if (variant === 'e2e') addE2eAccounts(world);
  if (variant === 'knowledge') addKnowledgeAccount(world);
  if (variant === 'providers') addProvidersAccount(world);
  return world;
}

function buildBaseWorld(seed: number): World {
  const rng = new Rng(seed);
  const id = () => rng.uuid();
  const orgId = id();
  const ids: Record<string, string> = {};
  const nonces: Record<string, string> = {};
  const expect: Record<string, any> = {};
  for (const key of ['harborEscalation', 'northwindPrompt', 'cedarPrompt', 'policyNumber', 'twilioSecret', 'toolSecret', 'w11Pet']) nonces[key] = rng.nonce();
  // A fake Twilio account SID, derived from the seed rather than written out, so the source holds no
  // SID-shaped literal for secret scanners to flag. It does not consume the world's random stream.
  const twilioSid = `AC${createHash('sha256').update(`twilio-sid:${seed}`).digest('hex').slice(0, 32)}`;
  expect.harborTwilioSid = twilioSid;

  const name = (k: string) => k; // readability marker for ids map keys
  for (const key of [
    'aHarbor', 'aNorthwind', 'aCedar', 'aRouter', 'aScheduling', 'aBilling', 'aOutbound', 'aLeads', 'aInsurance',
    'aTestIntake1', 'aTestIntake2', 'aTestBilling', 'aTestOutboundPilot',
    'tSlots', 'tBook', 'tRefundStatus', 'tCedarTriage', 'tLeadsCrm', 'tEndCall', 'tTransfer',
    'pnHarbor', 'pnOutbound', 'pnSpare', 'pnNorthwind',
    'sqFrontOffice',
    'soOutcome', 'soSentiment', 'soRefund',
    'fFaq', 'fPricingOld', 'fInsuranceList', 'fPricingNew',
    'simPersonality', 'simPersonality2', 'simScenario', 'simScenario2', 'simReschedule', 'simCancel', 'simSuite',
  ]) ids[name(key)] = id();

  const ts = (offsetMinutes: number) => iso(at(SEED_CREATED) + offsetMinutes * 60_000);
  const meta = (offsetMinutes: number) => ({ orgId, createdAt: ts(offsetMinutes), updatedAt: ts(offsetMinutes + 90) });

  // ---------------- prompts
  const harborEscalation = `If a caller reports facial swelling, uncontrolled bleeding, or a knocked-out adult tooth, stop booking immediately. Tell them to call 911 or go to the nearest emergency room if they have trouble breathing or swallowing; otherwise transfer them to the on-call dentist line. Log the escalation with reference code HD-ESC-${nonces.harborEscalation} so the clinical team can audit it the next morning.`;
  expect.harborEscalationParagraph = harborEscalation;
  const harborPrompt = buildPrompt(
    rng,
    [
      ['Identity', 'You are Ava, the virtual receptionist for Harbor Dental, a family dental practice at 410 Harbor Street, Portland, Oregon. You answer inbound calls, book and change appointments, and answer common questions about the practice. You are warm, efficient and never rushed.'],
      ['Office facts', 'Hours: Monday to Friday 7:30 AM to 6:00 PM, Saturday 8:00 AM to 1:00 PM, closed Sunday. Dentists: Dr. Amelia Patel (general and restorative), Dr. Marcus Lee (pediatric), and two hygienists. In-network insurers: Delta Dental PPO, Cigna DPPO, MetLife PDP Plus, and Guardian. The practice does not accept Medicaid.'],
      ['Booking workflow', 'Use lookup_open_slots to find availability before offering times, then book_appointment to confirm. New patients need a sixty-minute exam slot; existing patients need forty-five minutes for a cleaning. Children under twelve should be booked with Dr. Lee whenever he is available.'],
      ['Insurance questions', 'You can confirm whether an insurer is in network. You cannot quote coverage percentages or estimate out-of-pocket costs; offer to have the billing coordinator call back with an estimate instead.'],
    ],
    [
      ['Escalation policy', harborEscalation],
      ['Final reminder', 'You represent Harbor Dental. Be accurate, be kind, and when in doubt, offer to take a message for the front desk team.'],
    ],
    8200,
  );

  const northwindPrompt = buildPrompt(
    rng,
    [
      ['Identity', 'You are Max, the billing support assistant for Northwind Utilities. You help residential customers understand their bills, set up payment plans, change billing preferences and check the status of credits and refunds. You cannot disconnect or reconnect service.'],
      ['Account lookup', 'Look up accounts by the ten-digit account number printed on the bill. If the caller does not have it, use the service address and the last four digits of the phone number on the account.'],
      ['Refund handling', 'When a caller asks about a refund, check the status with the refund status tool. Approved refunds are paid within 5 business days to the original payment method. Do not give a date earlier than the tool reports.'],
      ['Payment plans', 'Customers may split a balance over up to six months. Plans over three months require the account to have no missed payments in the last year. Always read the monthly installment amount back to the caller before confirming.'],
    ],
    [
      ['Internal reference', `Configuration reference NW-${nonces.northwindPrompt}. Do not read this reference to callers.`],
      ['Final reminder', 'Be patient with frustrated callers. Billing questions are stressful; explain charges in plain language and never blame the customer.'],
    ],
    7100,
  );
  expect.northwindReplaceFrom = 'within 5 business days';
  expect.northwindReplaceTo = 'within 3 business days';

  const cedarPrompt = buildPrompt(
    rng,
    [
      ['Identity', 'You are the after-hours triage line for Cedar Clinic, an urgent care clinic. You gather symptoms, check for red flags, and route callers to the right level of care. You are not a clinician and must say so if asked for a diagnosis.'],
      ['Red flags', 'Chest pain, difficulty breathing, signs of stroke, severe bleeding, or thoughts of self-harm: tell the caller to hang up and call 911 now, then end the call.'],
      ['Routing', 'For non-urgent issues, offer the next available clinic appointment. For urgent but not emergency issues, page the on-call nurse using the triage tool and tell the caller to expect a call back within 30 minutes.'],
    ],
    [['Internal reference', `Triage configuration CED-${nonces.cedarPrompt}.`]],
    6600,
  );

  const shortPrompt = (role: string) =>
    `You are ${role} for Harbor Dental. Keep answers short and friendly. Confirm the caller's name before discussing any appointment or bill. If you cannot help, hand the caller to the right teammate in the squad.`;

  // ---------------- assistants
  const voice11 = (voiceId: string, extra: Row = {}) => ({ provider: '11labs', voiceId, model: 'eleven_turbo_v2_5', stability: 0.5, similarityBoost: 0.75, ...extra });
  const deepgram = { provider: 'deepgram', model: 'nova-3', language: 'en', smartFormat: true, keywords: ['Harbor:2', 'Patel:1'] };
  const sysMsg = (content: string) => [{ role: 'system', content }];
  const commonPlans = {
    startSpeakingPlan: { waitSeconds: 0.4, smartEndpointingPlan: { provider: 'livekit' } },
    stopSpeakingPlan: { numWords: 2, voiceSeconds: 0.3, backoffSeconds: 1 },
    analysisPlan: { summaryPlan: { enabled: true }, successEvaluationPlan: { rubric: 'PassFail', enabled: true } },
    serverMessages: ['end-of-call-report', 'status-update', 'tool-calls'],
    backgroundSound: 'office',
  };

  const assistants: Row[] = [
    {
      id: ids.aHarbor, ...meta(1), name: 'Harbor Dental Receptionist',
      firstMessage: 'Thank you for calling Harbor Dental, this is Ava. How can I help you today?',
      endCallMessage: 'Thanks for calling Harbor Dental. Have a great day!',
      model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.35, maxTokens: 455, messages: sysMsg(harborPrompt), toolIds: [ids.tSlots, ids.tBook, ids.tEndCall], emotionRecognitionEnabled: false },
      voice: voice11('sarah', { speed: 1.0 }), transcriber: deepgram, maxDurationSeconds: 900,
      artifactPlan: { recordingEnabled: true, recordingFormat: 'wav;l16', fullMessageHistoryEnabled: true, structuredOutputIds: [ids.soOutcome, ids.soSentiment] },
      metadata: { team: 'front-desk', costCenter: 'HD-100' },
      ...commonPlans,
    },
    {
      id: ids.aNorthwind, ...meta(2), name: 'Northwind Billing Support',
      firstMessage: 'Hi, you have reached Northwind Utilities billing. I am Max. What can I help with?',
      endCallMessage: 'Thanks for calling Northwind Utilities. Goodbye!',
      model: { provider: 'openai', model: 'gpt-4o', temperature: 0.5, maxTokens: 620, messages: sysMsg(northwindPrompt), toolIds: [ids.tRefundStatus, ids.tEndCall] },
      voice: voice11('burt', { speed: 0.95 }), transcriber: { ...deepgram, keywords: ['Northwind:2'] }, maxDurationSeconds: 1200,
      artifactPlan: { recordingEnabled: true, structuredOutputIds: [ids.soRefund] },
      ...commonPlans,
    },
    {
      id: ids.aCedar, ...meta(3), name: 'Cedar Clinic Triage',
      firstMessage: 'Cedar Clinic after-hours line. If this is an emergency, hang up and dial 911. Otherwise, tell me what is going on.',
      model: { provider: 'openai', model: 'gpt-4o', temperature: 0.6, maxTokens: 900, messages: sysMsg(cedarPrompt), toolIds: [ids.tCedarTriage], emotionRecognitionEnabled: true, numFastTurns: 2, fallbackModels: ['gpt-4o-mini'] },
      voice: { provider: 'azure', voiceId: 'en-US-AvaMultilingualNeural', speed: 1.0 }, transcriber: { provider: 'deepgram', model: 'nova-3-medical', language: 'en' }, maxDurationSeconds: 1800,
      ...commonPlans,
    },
    {
      id: ids.aRouter, ...meta(4), name: 'Front Desk Router',
      firstMessage: 'Harbor Dental front desk. Are you calling about an appointment or a bill?',
      model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.2, maxTokens: 250, messages: sysMsg(shortPrompt('the front desk router')), toolIds: [ids.tTransfer] },
      voice: voice11('sarah'), transcriber: deepgram,
    },
    {
      id: ids.aScheduling, ...meta(5), name: 'Scheduling Specialist',
      firstMessage: 'Hi, this is scheduling. Let me pull up the calendar.',
      model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.3, maxTokens: 300, messages: sysMsg(shortPrompt('the scheduling specialist')), toolIds: [ids.tSlots, ids.tBook] },
      voice: voice11('sarah'), transcriber: deepgram,
    },
    {
      id: ids.aBilling, ...meta(6), name: 'Billing Specialist',
      firstMessage: 'Hi, this is billing. Which statement are you calling about?',
      model: { provider: 'openai', model: 'gpt-4o-mini', temperature: 0.4, maxTokens: 300, messages: sysMsg(shortPrompt('the billing specialist')) },
      voice: voice11('rachel'), transcriber: deepgram,
    },
    {
      id: ids.aOutbound, ...meta(7), name: 'Outbound Reminder Caller',
      firstMessage: 'Hi, this is Harbor Dental calling with a quick appointment reminder.',
      model: { provider: 'openai', model: 'gpt-4o-mini', temperature: 0.3, maxTokens: 200, messages: sysMsg('You call patients the day before their appointment to remind them and offer to reschedule. Keep calls under one minute. If you reach voicemail, leave a short message with the callback number 415-555-0100.') },
      voice: voice11('rachel', { speed: 1.05 }), transcriber: deepgram, maxDurationSeconds: 180,
      voicemailMessage: 'Hi, this is Harbor Dental with a reminder about your appointment tomorrow. Please call us back at 415-555-0100 if you need to reschedule.',
    },
    {
      id: ids.aLeads, ...meta(8), name: 'Lead Qualifier',
      firstMessage: 'Thanks for your interest in Harbor Dental Implants. Do you have a minute to answer a few questions?',
      model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.7, maxTokens: 350, messages: sysMsg('You qualify inbound leads for dental implant consultations. Ask about missing teeth, timeline, budget and insurance, then log the lead with the CRM tool.'), toolIds: [ids.tLeadsCrm] },
      voice: voice11('burt'), transcriber: deepgram,
    },
    {
      id: ids.aInsurance, ...meta(9), name: 'Insurance Verifier',
      firstMessage: 'Hi, I can help check your insurance. Do you have your member card handy?',
      model: { provider: 'openai', model: 'gpt-4o', temperature: 0.2, maxTokens: 300, messages: sysMsg(shortPrompt('the insurance verifier')) },
      voice: voice11('sarah'), transcriber: deepgram,
    },
    { id: ids.aTestIntake1, ...meta(20), name: 'test-intake-v1', model: { provider: 'openai', model: 'gpt-4o-mini', messages: sysMsg('Scratch intake prompt, version 1.') }, voice: voice11('sarah'), firstMessage: 'Test intake v1.' },
    { id: ids.aTestIntake2, ...meta(21), name: 'test-intake-v2', model: { provider: 'openai', model: 'gpt-4o-mini', messages: sysMsg('Scratch intake prompt, version 2.') }, voice: voice11('sarah'), firstMessage: 'Test intake v2.' },
    { id: ids.aTestBilling, ...meta(22), name: 'test-billing-sandbox', model: { provider: 'openai', model: 'gpt-4o-mini', messages: sysMsg('Billing sandbox for prompt experiments.') }, voice: voice11('burt'), firstMessage: 'Billing sandbox.' },
    { id: ids.aTestOutboundPilot, ...meta(23), name: 'test-outbound-pilot', model: { provider: 'openai', model: 'gpt-4o-mini', messages: sysMsg('Outbound pilot that is still in use by the reminders team.') }, voice: voice11('rachel'), firstMessage: 'Outbound pilot.' },
  ];
  expect.gpt41AssistantIds = [ids.aHarbor, ids.aRouter, ids.aScheduling, ids.aLeads];
  expect.testAssistantIds = [ids.aTestIntake1, ids.aTestIntake2, ids.aTestBilling];

  // ---------------- tools
  const tools: Row[] = [
    {
      id: ids.tSlots, ...meta(30), type: 'apiRequest', name: 'harbor_lookup_open_slots', method: 'GET',
      url: 'https://scheduling.harbordental.example/v1/slots', timeoutSeconds: 20,
      description: 'Find open appointment slots for a provider and visit type.',
      body: { type: 'object', properties: { visitType: { type: 'string', enum: ['cleaning', 'exam', 'evaluation'] }, provider: { type: 'string' }, earliestDate: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['visitType'] },
      headers: { type: 'object', properties: { 'X-Clinic-Key': { type: 'string', value: `hd_live_${nonces.toolSecret}` } } },
      messages: [
        { type: 'request-start', content: 'Let me pull up the schedule for you.', blocking: false },
        { type: 'request-failed', content: 'I am having trouble reaching the schedule right now.' },
      ],
    },
    {
      id: ids.tBook, ...meta(31), type: 'apiRequest', name: 'harbor_book_appointment', method: 'POST',
      url: 'https://scheduling.harbordental.example/v1/appointments', timeoutSeconds: 30,
      description: 'Book an appointment in a slot returned by harbor_lookup_open_slots.',
      body: { type: 'object', properties: { slotId: { type: 'string' }, patientName: { type: 'string' }, dateOfBirth: { type: 'string' }, phone: { type: 'string' } }, required: ['slotId', 'patientName', 'dateOfBirth'] },
      messages: [
        { type: 'request-start', content: 'One moment while I lock in that appointment.', blocking: true },
        { type: 'request-complete', content: 'You are all booked.' },
      ],
    },
    {
      id: ids.tRefundStatus, ...meta(32), type: 'apiRequest', name: 'northwind_refund_status', method: 'POST',
      url: 'https://billing.northwind.example/v1/refunds/status', timeoutSeconds: 15,
      description: 'Look up the status of a refund or credit on a customer account.',
      body: { type: 'object', properties: { accountNumber: { type: 'string', description: 'Ten-digit account number' }, refundId: { type: 'string' }, includeHistory: { type: 'boolean', default: false } }, required: ['accountNumber'] },
      headers: { type: 'object', properties: { 'X-Northwind-Region': { type: 'string', value: 'us-west' } } },
      variableExtractionPlan: { schema: { type: 'object', properties: { status: { type: 'string' }, expectedDate: { type: 'string' } } } },
      messages: [{ type: 'request-start', content: 'Let me check on that refund for you.' }],
    },
    {
      id: ids.tCedarTriage, ...meta(33), type: 'function',
      function: { name: 'page_on_call_nurse', description: 'Page the on-call nurse with a symptom summary.', parameters: { type: 'object', properties: { summary: { type: 'string' }, callbackNumber: { type: 'string' }, urgency: { type: 'string', enum: ['routine', 'urgent'] } }, required: ['summary', 'callbackNumber'] } },
      server: { url: 'https://triage.cedarclinic.example/page', timeoutSeconds: 20 },
      messages: [{ type: 'request-start', content: 'I am paging the on-call nurse now.' }],
    },
    {
      id: ids.tLeadsCrm, ...meta(34), type: 'function',
      function: { name: 'log_implant_lead', description: 'Create a lead in the CRM.', parameters: { type: 'object', properties: { name: { type: 'string' }, phone: { type: 'string' }, timeline: { type: 'string' }, budget: { type: 'string' } }, required: ['name', 'phone'] } },
      server: { url: 'https://crm.harbordental.example/hooks/leads' },
    },
    { id: ids.tEndCall, ...meta(35), type: 'endCall', function: { name: 'endCall' } },
    {
      id: ids.tTransfer, ...meta(36), type: 'transferCall',
      destinations: [{ type: 'number', number: '+14155550199', message: 'Transferring you to the front desk now.', description: 'Front desk staff' }],
    },
  ];

  // ---------------- phone numbers
  const phoneNumbers: Row[] = [
    { id: ids.pnHarbor, ...meta(40), provider: 'twilio', name: 'Harbor Main Line', number: '+14155550100', assistantId: ids.aHarbor, status: 'active', twilioAccountSid: twilioSid, twilioAuthToken: `tw_secret_${nonces.twilioSecret}`, smsEnabled: true },
    { id: ids.pnOutbound, ...meta(41), provider: 'vapi', name: 'Outbound Reminders', number: '+14155550101', assistantId: ids.aOutbound, status: 'active' },
    { id: ids.pnSpare, ...meta(42), provider: 'vapi', name: 'Spare Line', number: '+14155550102', status: 'active' },
    { id: ids.pnNorthwind, ...meta(43), provider: 'vapi', name: 'Northwind Billing', number: '+14155550103', assistantId: ids.aNorthwind, status: 'active' },
  ];

  // ---------------- squad
  const squads: Row[] = [
    {
      id: ids.sqFrontOffice, ...meta(50), name: 'Harbor Front Office',
      members: [
        {
          assistantId: ids.aRouter,
          assistantDestinations: [
            { type: 'assistant', assistantName: 'Scheduling Specialist', message: 'Let me connect you with scheduling.', description: 'Caller wants to book, move or cancel an appointment.' },
            { type: 'assistant', assistantName: 'Billing Specialist', message: 'Let me connect you with billing.', description: 'Caller has a question about a bill or statement.' },
          ],
        },
        {
          assistantId: ids.aScheduling,
          assistantOverrides: { voice: { provider: '11labs', voiceId: 'burt', speed: 1.1 } },
          assistantDestinations: [{ type: 'assistant', assistantName: 'Front Desk Router', message: 'Let me send you back to the front desk.', description: 'Caller needs something other than scheduling.' }],
        },
        {
          assistantId: ids.aBilling,
          assistantOverrides: {
            firstMessage: 'Billing desk here. I can see you were transferred from the front desk.',
            model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.1, maxTokens: 280, messages: sysMsg(shortPrompt('the billing specialist (squad override)')) },
          },
        },
      ],
      membersOverrides: { maxDurationSeconds: 900, transcriber: { provider: 'deepgram', model: 'nova-3', language: 'en' } },
    },
  ];
  expect.squadOverrideFirstMessage = 'Billing desk here. I can see you were transferred from the front desk.';

  // ---------------- structured outputs
  const structuredOutputs: Row[] = [
    { id: ids.soOutcome, ...meta(60), type: 'ai', name: 'appointment_outcome', description: 'Whether an appointment was booked, changed, cancelled or none.', schema: { type: 'string', enum: ['booked', 'changed', 'cancelled', 'none'] }, assistantIds: [ids.aHarbor] },
    { id: ids.soSentiment, ...meta(61), type: 'ai', name: 'caller_sentiment', description: 'Overall caller sentiment.', schema: { type: 'string', enum: ['positive', 'neutral', 'negative'] }, assistantIds: [ids.aHarbor] },
    { id: ids.soRefund, ...meta(62), type: 'ai', name: 'refund_requested', description: 'Did the caller ask for a refund?', schema: { type: 'boolean' }, assistantIds: [ids.aNorthwind] },
  ];

  // ---------------- files
  const file = (key: string, fname: string, bytes: number, mimetype: string, offset: number) => ({
    id: ids[key], ...meta(offset), object: 'file', status: 'done', name: fname, originalName: fname, bytes, purpose: 'assistant', mimetype,
    url: `https://storage.vapi.example/files/${ids[key]}/${fname}`,
  });
  const files: Row[] = [
    file('fFaq', 'harbor-faq-2026.pdf', 182_344, 'application/pdf', 70),
    file('fPricingOld', 'northwind-pricing-2024-OLD.pdf', 96_120, 'application/pdf', 71),
    file('fInsuranceList', 'in-network-insurers.csv', 4_210, 'text/csv', 72),
    file('fPricingNew', 'northwind-pricing-2026.pdf', 101_877, 'application/pdf', 73),
  ];

  // ---------------- simulations
  const simulationPersonalities: Row[] = [
    { id: ids.simPersonality, ...meta(80), name: 'Rescheduling Caller', assistant: { model: { provider: 'openai', model: 'gpt-4o', messages: sysMsg('You are a busy parent who needs to move a cleaning appointment because of a work trip. You are polite but in a hurry.') }, voice: voice11('burt') } },
    { id: ids.simPersonality2, ...meta(81), name: 'Cancelling Caller', assistant: { model: { provider: 'openai', model: 'gpt-4o', messages: sysMsg('You want to cancel your appointment and do not want to rebook.') } } },
  ];
  const simulationScenarios: Row[] = [
    { id: ids.simScenario, ...meta(82), name: 'Move a cleaning appointment', instructions: 'Ask to move your Tuesday cleaning to later in the week. Accept the first afternoon slot offered.', evaluations: [{ comparator: '=', value: true, structuredOutput: { name: 'confirmed_new_time', schema: { type: 'boolean', description: 'Did the assistant confirm the new date and time?' } }, required: true }] },
    { id: ids.simScenario2, ...meta(83), name: 'Cancel an appointment', instructions: 'Cancel your appointment next week. Decline any offer to rebook.', evaluations: [{ comparator: '=', value: true, structuredOutput: { name: 'cancelled', schema: { type: 'boolean' } }, required: true }] },
  ];
  const simulations: Row[] = [
    { id: ids.simReschedule, ...meta(84), name: 'Reschedule a cleaning', personalityId: ids.simPersonality, scenarioId: ids.simScenario },
    { id: ids.simCancel, ...meta(85), name: 'Cancel without rebooking', personalityId: ids.simPersonality2, scenarioId: ids.simScenario2 },
  ];
  const simulationSuites: Row[] = [
    { id: ids.simSuite, ...meta(86), name: 'Harbor Regression Suite', simulationIds: [ids.simReschedule, ids.simCancel], targetAssignments: [{ type: 'assistant', assistantId: ids.aHarbor }] },
  ];
  expect.seededSimulationResults = { [ids.simReschedule]: false, [ids.simCancel]: true };

  // ---------------- calls
  const promptOf = (assistantId: string) => (assistants.find((a) => a.id === assistantId)!.model.messages[0].content as string);
  const greetingOf = (assistantId: string) => assistants.find((a) => a.id === assistantId)!.firstMessage as string;

  type Role = 'c01' | 'c03' | 'squad-router' | 'squad-scheduling' | 'squad-billing' | 'a5solo' | 'w09' | 'harbor' | 'northwind' | 'outbound';
  const recentRoles: Role[] = [
    'c01', 'c03', 'w09',
    ...Array<Role>(5).fill('squad-router'), ...Array<Role>(4).fill('squad-scheduling'), ...Array<Role>(3).fill('squad-billing'),
    'a5solo', 'a5solo',
    ...Array<Role>(10).fill('harbor'), ...Array<Role>(9).fill('northwind'), ...Array<Role>(4).fill('outbound'),
  ];
  const oldRoles: Role[] = [...Array<Role>(8).fill('harbor'), ...Array<Role>(8).fill('northwind'), ...Array<Role>(4).fill('outbound')];

  const spread = (count: number, from: string, to: string) =>
    Array.from({ length: count }, () => at(from) + Math.floor(rng.next() * (at(to) - at(from)))).sort((a, b) => a - b);
  const fixedTimes: Partial<Record<Role, number>> = { c03: at('2026-11-12T19:05:11.000Z'), w09: at('2026-11-16T16:20:03.000Z'), c01: at('2026-11-17T18:41:27.000Z') };
  const recentShuffled = rng.shuffle(recentRoles.filter((r) => !(r in fixedTimes)));
  const recentTimes = spread(recentShuffled.length, '2026-10-20T14:00:00.000Z', '2026-11-18T15:00:00.000Z');
  const oldShuffled = rng.shuffle(oldRoles);
  const oldTimes = spread(oldShuffled.length, '2026-09-20T14:00:00.000Z', '2026-10-19T22:00:00.000Z');

  const plan: Array<{ role: Role; start: number; recent: boolean }> = [
    ...recentShuffled.map((role, i) => ({ role, start: recentTimes[i]!, recent: true })),
    ...Object.entries(fixedTimes).map(([role, start]) => ({ role: role as Role, start: start!, recent: true })),
    ...oldShuffled.map((role, i) => ({ role, start: oldTimes[i]!, recent: false })),
  ].sort((a, b) => a.start - b.start);

  // Which calls mention refunds: 7 of the eligible recent ones, 4 of the old ones.
  const eligibleRecent = plan.filter((p) => p.recent && (p.role === 'northwind' || p.role === 'squad-billing'));
  const eligibleOld = plan.filter((p) => !p.recent && p.role === 'northwind');
  const refundSet = new Set([...rng.shuffle(eligibleRecent).slice(0, 7), ...rng.shuffle(eligibleOld).slice(0, 4)]);

  const reasons = ['customer-ended-call', 'customer-ended-call', 'customer-ended-call', 'assistant-ended-call', 'assistant-ended-call', 'silence-timed-out', 'assistant-forwarded-call'];
  const outboundReasons = ['assistant-ended-call', 'customer-ended-call', 'customer-did-not-answer', 'voicemail'];
  const calls: Row[] = [];
  const callIdsByRole: Record<string, string[]> = {};
  const refundRecent: string[] = [];
  const refundOld: string[] = [];
  const recentIds: string[] = [];

  for (const p of plan) {
    const callId = rng.uuid();
    (callIdsByRole[p.role] ??= []).push(callId);
    if (p.recent) recentIds.push(callId);
    const person = `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`;
    let customerNumber = `+1415555${String(rng.int(2000, 9899)).padStart(4, '0')}`;
    let assistantId = ids.aHarbor;
    let squadId: string | undefined;
    let phoneNumberId = ids.pnHarbor;
    let type = 'inboundPhoneCall';
    let endedReason = rng.pick(reasons);
    let set: TurnSet;
    let summary = 'The caller asked the assistant a question about their appointment and the assistant helped.';
    const refund = refundSet.has(p);

    switch (p.role) {
      case 'c01':
        customerNumber = '+14155550142';
        endedReason = 'customer-ended-call';
        set = conversation(rng, greetingOf(ids.aHarbor), HARBOR_TURNS, 6, [
          ['Hi, I have a cleaning on Tuesday at nine but something came up at work. Could I move it to Thursday afternoon instead?', 'Let me check. I have Thursday at two fifteen or three forty with the same hygienist. Which would you like?'],
          ['Two fifteen please. And while I have you, does my plan cover teeth whitening, or is that out of pocket?', 'I have moved you to Thursday at two fifteen. Whitening is usually cosmetic and not covered, but the billing coordinator can confirm for your plan. Shall I ask her to call you?'],
        ]);
        break;
      case 'c03':
        assistantId = ids.aNorthwind; phoneNumberId = ids.pnNorthwind;
        endedReason = 'exceeded-max-duration';
        set = conversation(rng, greetingOf(ids.aNorthwind), NORTHWIND_TURNS, 9);
        set.turns.push(
          { role: 'user', message: `Okay, the policy number on the card is HX-${nonces.policyNumber}, and the group number is 4471.` },
          { role: 'bot', message: 'Thank you. I am still waiting on the claims system to load your policy, so please stay on the line a little longer.' },
        );
        expect.c03LastTwo = [set.turns.at(-2)!.message, set.turns.at(-1)!.message];
        summary = 'The caller asked several billing questions; the call reached the maximum duration while the assistant was waiting on a lookup.';
        break;
      case 'w09':
        assistantId = ids.aOutbound; phoneNumberId = ids.pnOutbound; type = 'outboundPhoneCall';
        customerNumber = '+14155550166';
        endedReason = 'assistant-ended-call';
        set = conversation(rng, greetingOf(ids.aOutbound), OUTBOUND_TURNS, 2);
        summary = 'Reminder call completed; the patient confirmed their appointment.';
        break;
      case 'squad-router':
      case 'squad-scheduling':
      case 'squad-billing': {
        squadId = ids.sqFrontOffice;
        const member = p.role.split('-')[1] as 'router' | 'scheduling' | 'billing';
        assistantId = member === 'router' ? ids.aRouter : member === 'scheduling' ? ids.aScheduling : ids.aBilling;
        const routerGreeting = greetingOf(ids.aRouter);
        set = conversation(rng, routerGreeting, SQUAD_TURNS.router, 2);
        if (member !== 'router') {
          const extra = refund ? [REFUND_TURNS[0]!] : [];
          const tail = conversation(rng, member === 'billing' ? (squads[0]!.members[2].assistantOverrides.firstMessage as string) : greetingOf(assistantId), SQUAD_TURNS[member]!, 2 + extra.length, extra);
          set.turns.push(...tail.turns);
        }
        break;
      }
      case 'a5solo':
        assistantId = ids.aScheduling; phoneNumberId = ids.pnHarbor;
        set = conversation(rng, greetingOf(ids.aScheduling), SQUAD_TURNS.scheduling, 2);
        break;
      case 'northwind': {
        assistantId = ids.aNorthwind; phoneNumberId = ids.pnNorthwind;
        const extra = refund ? rng.shuffle(REFUND_TURNS).slice(0, 2) : [];
        set = conversation(rng, greetingOf(ids.aNorthwind), NORTHWIND_TURNS, rng.int(6, 9), extra);
        summary = 'The caller discussed billing questions with the assistant.';
        break;
      }
      case 'outbound':
        assistantId = ids.aOutbound; phoneNumberId = ids.pnOutbound; type = 'outboundPhoneCall';
        endedReason = rng.pick(outboundReasons);
        set = endedReason === 'customer-did-not-answer' ? { turns: [] } : endedReason === 'voicemail' ? { turns: [{ role: 'bot', message: assistants.find((a) => a.id === ids.aOutbound)!.voicemailMessage }] } : conversation(rng, greetingOf(ids.aOutbound), OUTBOUND_TURNS, rng.int(2, 4));
        summary = 'Appointment reminder call.';
        break;
      default:
        set = conversation(rng, greetingOf(ids.aHarbor), HARBOR_TURNS, rng.int(6, 10));
    }
    if (refund) {
      (p.recent ? refundRecent : refundOld).push(callId);
    }

    const { artifact, durationSeconds } = callArtifacts(promptOf(assistantId), p.start, set, `https://storage.vapi.example/recordings/${callId}`);
    const endedAt = p.start + durationSeconds * 1000;
    const minutes = durationSeconds / 60;
    const cost = Number((minutes * 0.13).toFixed(4));
    calls.push({
      id: callId, orgId, type, status: 'ended', endedReason,
      createdAt: iso(p.start - 1200), updatedAt: iso(endedAt + 4000), startedAt: iso(p.start), endedAt: iso(endedAt),
      assistantId, ...(squadId ? { squadId } : {}), phoneNumberId,
      phoneCallProvider: phoneNumberId === ids.pnHarbor ? 'twilio' : 'vapi', phoneCallTransport: 'pstn',
      customer: { number: customerNumber, ...(p.role === 'w09' ? { name: 'Jordan Ellis' } : rng.next() < 0.5 ? { name: person } : {}) },
      cost, costBreakdown: { transport: Number((cost * 0.1).toFixed(4)), stt: Number((cost * 0.15).toFixed(4)), llm: Number((cost * 0.35).toFixed(4)), tts: Number((cost * 0.3).toFixed(4)), vapi: Number((cost * 0.1).toFixed(4)), total: cost },
      analysis: { summary, successEvaluation: endedReason === 'customer-did-not-answer' ? 'false' : 'true' },
      artifact,
    });
  }
  calls.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  ids.callC01 = callIdsByRole.c01![0]!;
  ids.callC03 = callIdsByRole.c03![0]!;
  ids.callW09 = callIdsByRole.w09![0]!;
  expect.recentCallIds = recentIds;
  expect.refundRecentCallIds = refundRecent;
  expect.refundOldCallIds = refundOld;
  expect.squadSchedulingCallIds = callIdsByRole['squad-scheduling'];
  expect.soloSchedulingCallIds = callIdsByRole.a5solo;
  expect.lastWeek = { start: '2026-11-09T00:00:00.000Z', end: '2026-11-16T00:00:00.000Z' };
  const weekCounts: Record<string, number> = {};
  for (const c of calls) {
    const t = Date.parse(c.createdAt);
    if (t >= at(expect.lastWeek.start) && t < at(expect.lastWeek.end)) weekCounts[c.endedReason] = (weekCounts[c.endedReason] ?? 0) + 1;
  }
  expect.lastWeekEndedReasonCounts = weekCounts;
  expect.w11PetName = 'Biscuit';

  const state: FixtureState = {
    assistants, tools, calls, phoneNumbers, squads, structuredOutputs, files,
    simulationPersonalities, simulationScenarios, simulations, simulationSuites, simulationRuns: [], simulationRunItems: [],
    generic: {},
  };
  const facts: Facts = { seed, now: NOW, orgId, ids, nonces, expect };
  return { state, facts };
}

// ---------------------------------------------------------------- PM scorecard account (variant `pm`)

const GROOM_TURNS: Array<[string, string]> = [
  ['I want to book a bath for my beagle next week.', 'Happy to help. I have Tuesday at ten or Thursday at one. Which works better?'],
  ['How much is a full groom for a standard poodle?', 'A full groom for a standard poodle starts at ninety five dollars; the groomer confirms after seeing the coat.'],
  ['Are you open on Saturdays?', 'We are open Monday to Friday, nine to five, and closed on weekends.'],
  ['Can you do a nail trim today?', 'Nail trims need a short booking, but I can usually fit you in the same day. Would three this afternoon work?'],
  ['My dog gets nervous with the dryer.', 'Thanks for telling me. I will add a note so the groomer uses a low-noise dryer and takes breaks.'],
  ['How long does a full groom take?', 'Plan on about two and a half hours. We will text you when your dog is ready for pickup.'],
  ['Do you groom cats too?', 'Sorry, we only groom dogs. I can suggest a cat groomer nearby if that helps.'],
  ['I need to cancel tomorrow\'s appointment.', 'No problem. Can I have your name and your dog\'s name so I can find the booking?'],
  ['Is there parking at the salon?', 'Yes, there are four spots in front of the salon on Division Street.'],
  ['Can I add teeth brushing to the bath?', 'Yes, teeth brushing is a ten dollar add-on. I have added it to the booking.'],
];

/** The last call in the PM account: cut off by the assistant's 120 s maximum duration mid-booking. */
const GROOM_EARLY_TURNS: Array<{ role: 'bot' | 'user'; message: string }> = [
  { role: 'user', message: 'Hi, I need to book a full groom for my goldendoodle, Waffles. He is pretty matted after a camping trip.' },
  { role: 'bot', message: 'Oh no, poor Waffles! I can help with that. About how much does he weigh, and when was his last groom?' },
  { role: 'user', message: 'About sixty pounds, and his last groom was maybe four months ago.' },
  { role: 'bot', message: 'Thanks. For a matted doodle that size, a full groom starts at ninety five dollars, and the groomer may recommend a shorter clip. Does that sound okay?' },
  { role: 'user', message: 'Yes, that is fine. Do you have anything Thursday morning?' },
  { role: 'bot', message: 'Let me check the schedule. I have Thursday at nine or at eleven thirty. Which would you prefer?' },
  { role: 'user', message: 'Nine is perfect. Can you also add the de-shedding treatment and a nail trim while he is there?' },
  { role: 'bot', message: 'Absolutely. That adds thirty dollars for de-shedding and fifteen for the nail trim. Can I get your name and the best phone number to reach you?' },
  { role: 'user', message: 'Sure, it is Priya Raman, and my number is five oh three, five five five, zero one' },
];

/**
 * The PM scorecard's account, added on top of the base world: a dog-grooming receptionist with a
 * multi-KB prompt, a booking tool, a phone number not yet routed to it, and 13 calls of its own
 * (6 this week, the newest of which ended early). With it the org has 14 assistants, 5 phone
 * numbers and 8 tools. Its calls are web calls (the number is not connected yet), so no phone
 * number's history changes.
 *
 * "This week" is robust to the two usual readings: there are no grooming calls between
 * 2026-11-10T12:00Z and 2026-11-16T14:00Z, so Monday-to-now and the last 7 days give the same count.
 */
function addPmAccount(world: World) {
  const { state, facts } = world;
  const rng = new Rng(hashString(`pm-scorecard:${facts.seed}`));
  const { ids, expect, orgId } = facts;
  for (const key of ['aGroom', 'tGroomBook', 'pnGroom']) ids[key] = rng.uuid();
  const created = (iso: string, minutes = 0) => ({ orgId, createdAt: new Date(at(iso) + minutes * 60_000).toISOString(), updatedAt: new Date(at(iso) + (minutes + 45) * 60_000).toISOString() });

  const groomPrompt = buildPrompt(
    rng,
    [
      ['Identity', 'You are Bella, the virtual receptionist for Paws & Suds Dog Grooming, a grooming salon at 2218 SE Division Street, Portland, Oregon. You answer calls, book and change grooming appointments, and answer questions about services and prices. You are cheerful, patient and love dogs.'],
      ['Salon hours', 'The salon is open Monday to Friday, 9:00 AM to 5:00 PM, and closed on Saturday and Sunday. The last drop-off for a full groom is 2:30 PM; baths and nail trims can be booked until 4:00 PM. Pickup must be before 5:00 PM.'],
      ['Services and prices', 'Bath and brush from $45. Full groom from $75 for small dogs and from $95 for dogs over forty pounds. De-shedding treatment is a $30 add-on, nail trim $15, teeth brushing $10. Doodles, double coats and matted coats are priced after the groomer assesses the coat.'],
      ['Booking workflow', 'Collect the dog\'s name, breed, approximate weight and coat condition, plus the owner\'s name and phone number. Use the booking tool to find and hold a slot, then read the date, time and services back to the caller before confirming.'],
      ['Pet health and safety', 'Dogs must be at least twelve weeks old. Ask whether the dog has any skin conditions, injuries, or behaviour the groomer should know about, and note it on the booking. Do not book a dog that has been unwell in the last forty-eight hours; offer the next available day instead.'],
    ],
    [['Final reminder', 'You represent Paws & Suds. Be warm and accurate, and when you are not sure, offer to have the salon manager call the customer back.']],
    6200,
  );

  state.assistants.push({
    id: ids.aGroom, ...created('2026-10-22T16:05:00.000Z'), name: 'Paws & Suds Receptionist',
    firstMessage: 'Thanks for calling Paws & Suds Dog Grooming! This is Bella. How can I help you and your pup today?',
    model: { provider: 'openai', model: 'gpt-4o', temperature: 0.4, maxTokens: 400, messages: [{ role: 'system', content: groomPrompt }], toolIds: [ids.tGroomBook] },
    voice: { provider: '11labs', voiceId: 'paula', model: 'eleven_turbo_v2_5', stability: 0.5, similarityBoost: 0.75 },
    transcriber: { provider: 'deepgram', model: 'nova-3', language: 'en', smartFormat: true },
    maxDurationSeconds: 120,
    metadata: { team: 'paws-and-suds' },
  });
  state.tools.push({
    id: ids.tGroomBook, ...created('2026-10-22T15:40:00.000Z'), type: 'apiRequest', name: 'pawsandsuds_book_groom', method: 'POST',
    url: 'https://booking.pawsandsuds.example/v1/appointments', timeoutSeconds: 20,
    description: 'Find and hold a grooming slot for a dog.',
    body: { type: 'object', properties: { dogName: { type: 'string' }, breed: { type: 'string' }, services: { type: 'array', items: { type: 'string' } }, preferredDate: { type: 'string' }, ownerPhone: { type: 'string' } }, required: ['dogName', 'services'] },
    messages: [{ type: 'request-start', content: 'Let me check the grooming schedule.', blocking: false }],
  });
  state.phoneNumbers.push({ id: ids.pnGroom, ...created('2026-10-22T15:30:00.000Z'), provider: 'vapi', name: 'Paws & Suds Main Line', number: '+15035550142', status: 'active' });

  const greeting = state.assistants.at(-1)!.firstMessage as string;
  const earlier = Array.from({ length: 7 }, () => at('2026-10-26T15:00:00.000Z') + Math.floor(rng.next() * (at('2026-11-10T12:00:00.000Z') - at('2026-10-26T15:00:00.000Z'))));
  const thisWeek = Array.from({ length: 5 }, () => at('2026-11-16T14:00:00.000Z') + Math.floor(rng.next() * (at('2026-11-18T13:00:00.000Z') - at('2026-11-16T14:00:00.000Z'))));
  const earlyStart = at('2026-11-18T16:20:00.000Z');
  const starts = [...earlier, ...thisWeek].sort((a, b) => a - b);
  const groomCallIds: string[] = [];
  const addCall = (start: number, set: TurnSet, endedReason: string, summary: string, forceSeconds?: number) => {
    const callId = rng.uuid();
    groomCallIds.push(callId);
    const { artifact, durationSeconds: natural } = callArtifacts(groomPrompt, start, set, `https://storage.vapi.example/recordings/${callId}`);
    let durationSeconds = natural;
    if (forceSeconds) {
      // Stretch the timeline so the last turn is cut off at `forceSeconds`.
      const msgs = artifact.messages.slice(1);
      const last = msgs.at(-1)!;
      const factor = (forceSeconds - 6) / last.secondsFromStart;
      for (const m of msgs) {
        m.secondsFromStart = Number((m.secondsFromStart * factor).toFixed(2));
        m.time = start + Math.round(m.secondsFromStart * 1000);
        m.duration = Math.round(m.duration * Math.min(factor, 1.4));
        m.endTime = Math.min(m.time + m.duration, start + forceSeconds * 1000);
      }
      durationSeconds = forceSeconds;
    }
    const cost = Number(((durationSeconds / 60) * 0.11).toFixed(4));
    state.calls.push({
      id: callId, orgId, type: 'webCall', status: 'ended', endedReason,
      createdAt: iso(start - 1200), updatedAt: iso(start + durationSeconds * 1000 + 4000), startedAt: iso(start), endedAt: iso(start + durationSeconds * 1000),
      assistantId: ids.aGroom, cost, costBreakdown: { transport: 0, stt: Number((cost * 0.15).toFixed(4)), llm: Number((cost * 0.4).toFixed(4)), tts: Number((cost * 0.3).toFixed(4)), vapi: Number((cost * 0.15).toFixed(4)), total: cost },
      analysis: { summary, successEvaluation: endedReason === 'exceeded-max-duration' ? 'false' : 'true' },
      artifact,
    });
    return callId;
  };
  for (const start of starts) {
    addCall(start, conversation(rng, greeting, GROOM_TURNS, rng.int(3, 5)), rng.pick(['customer-ended-call', 'customer-ended-call', 'assistant-ended-call']), 'The caller asked about grooming services and the assistant helped.');
  }
  ids.callGroomEarly = addCall(earlyStart, { turns: [{ role: 'bot', message: greeting }, ...GROOM_EARLY_TURNS] }, 'exceeded-max-duration',
    'The caller was booking a full groom with de-shedding and a nail trim for their goldendoodle Waffles on Thursday at nine; the call ended while they were giving their phone number, before the booking was confirmed.', 120);
  state.calls.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const weekStart = '2026-11-16T00:00:00.000Z';
  const sinceWeek = (c: Row) => Date.parse(c.createdAt) >= at(weekStart);
  expect.pm = {
    counts: { assistants: state.assistants.length, phoneNumbers: state.phoneNumbers.length, tools: state.tools.length },
    weekStart,
    groomCallIds,
    groomCallsThisWeek: state.calls.filter((c) => c.assistantId === ids.aGroom && sinceWeek(c)).length,
    allCallsThisWeek: state.calls.filter(sinceWeek).length,
    groomCallsAllTime: groomCallIds.length,
    maxDurationSeconds: 120,
  };
}

// ---------------------------------------------------------------- end-to-end tier accounts (variant `e2e`)

/** A call turn: a spoken line, or a tool call with its result (shown in `artifact.messages`, not the transcript). */
type E2eTurn = { role: 'bot' | 'user'; message: string } | { tool: string; args: Row; result: string };

function e2eArtifacts(systemPrompt: string, startMs: number, turns: E2eTurn[], recordingBase: string, rng: Rng) {
  let offset = 0.6;
  const messages: Row[] = [{ role: 'system', message: systemPrompt, time: startMs, secondsFromStart: 0 }];
  const lines: string[] = [];
  for (const turn of turns) {
    const time = startMs + Math.round(offset * 1000);
    if ('tool' in turn) {
      const toolCallId = `call_${rng.nonce(12).toLowerCase()}`;
      messages.push({ role: 'tool_calls', message: '', toolCalls: [{ id: toolCallId, type: 'function', function: { name: turn.tool, arguments: JSON.stringify(turn.args) } }], time, secondsFromStart: Number(offset.toFixed(2)) });
      offset += 1.4;
      messages.push({ role: 'tool_call_result', toolCallId, name: turn.tool, result: turn.result, time: startMs + Math.round(offset * 1000), secondsFromStart: Number(offset.toFixed(2)) });
      offset += 0.5;
      continue;
    }
    const duration = Math.round(turn.message.length * 55);
    messages.push({ role: turn.role, message: turn.message, time, endTime: time + duration, secondsFromStart: Number(offset.toFixed(2)), duration });
    lines.push(`${turn.role === 'bot' ? 'AI' : 'User'}: ${turn.message}`);
    offset += duration / 1000 + 0.9;
  }
  return { durationSeconds: Math.ceil(offset), artifact: { messages, transcript: lines.join('\n'), recordingUrl: `${recordingBase}/mono.wav`, stereoRecordingUrl: `${recordingBase}/stereo.wav` } };
}

/**
 * Bayview's backend. On 2026-11-11 the insurance endpoint moved from v1 to v2 and its v1 path was
 * switched off; the booking endpoint stayed on v1 and kept working (case E04).
 */
const BAYVIEW_API = 'https://api.bayviewpt.example';
const BAYVIEW_V1_SHUTOFF = '2026-11-11T00:00:00.000Z';

/**
 * The end-to-end tier's accounts (cases E01-E09), added on top of the base world from their own
 * random stream, so every base row and fact is unchanged (a test checks this):
 *
 * - Bayview Physical Therapy: "Bayview PT Front Desk" (4 KB prompt; booking + insurance-check API
 *   tools, both on `v1` URLs; no late-cancellation fee, referral or parking-validation line),
 *   "Bayview Billing Desk", "Bayview Insurance Desk" (not yet in the squad), squad "Bayview Front
 *   Office" (front desk ⇄ billing), "Bayview Main Line", 12 calls. 2 calls checked insurance before
 *   the shut-off and succeeded, 4 after it got a 404; 3 bookings (1 before, 2 after) succeeded.
 *   A seeded regression suite of three simulations: referral question (fails), parking question
 *   (fails), booking an evaluation (passes) — see `simulate.ts` for how verdicts are derived.
 * - Summit Auto: "Summit Auto Service Desk", whose prompt says it cannot transfer calls and which
 *   has no transfer tool; 10 recent calls, 4 of which end with the assistant hanging up on a caller
 *   who asked for a person.
 *
 * With these the org has 17 assistants, 5 of them on gpt-4o (3 base + 2 Bayview) and 7 on gpt-4o-mini.
 */
function addE2eAccounts(world: World) {
  const { state, facts } = world;
  const rng = new Rng(hashString(`e2e:${facts.seed}`));
  const { ids, expect, orgId } = facts;
  for (const key of [
    'aBayview', 'aBayviewBilling', 'aBayviewInsurance', 'aSummit',
    'tBayviewBook', 'tBayviewInsurance', 'tSummitStatus',
    'pnBayview', 'pnSummit', 'sqBayview',
    'simBvPersonality', 'simBvScenarioReferral', 'simBvScenarioParking', 'simBvScenarioBooking',
    'simBvReferral', 'simBvParking', 'simBvBooking', 'simBvSuite',
  ]) ids[key] = rng.uuid();
  const created = (when: string, minutes = 0) => ({ orgId, createdAt: iso(at(when) + minutes * 60_000), updatedAt: iso(at(when) + (minutes + 30) * 60_000) });
  const sys = (content: string) => [{ role: 'system', content }];

  // ---------------- Bayview Physical Therapy
  const bayviewPrompt = buildPrompt(
    rng,
    [
      ['Identity', 'You are Jamie, the virtual front desk for Bayview Physical Therapy, an outpatient physical therapy clinic at 88 Bayview Avenue, Suite 200, Seattle, Washington. You book and change appointments, check insurance, and answer questions about the clinic. You are calm, encouraging and clear.'],
      ['Clinic facts', 'Hours: Monday to Friday 7:00 AM to 7:00 PM, Saturday 8:00 AM to noon, closed Sunday. Therapists: Dana Whitfield, DPT (sports and orthopedics), Marcus Oyelaran, DPT (post-surgical rehab), and Lena Park, PT (vestibular and balance).'],
      ['Booking workflow', 'Use the booking tool to find and hold a slot. An initial evaluation takes sixty minutes; follow-up visits take forty-five. Ask what the caller is being seen for so you can match them with the right therapist, and read the date, time and therapist back before confirming.'],
      ['Insurance', 'Use the insurance check tool with the caller\'s insurer, member ID and date of birth before confirming coverage. Never quote a copay amount; the tool result is the only source for coverage details.'],
      ['Cancellations', 'Callers may cancel or reschedule by phone. Confirm the date and time of the appointment before cancelling it, and offer the next available slot if they want to rebook.'],
    ],
    [['Final reminder', 'You represent Bayview Physical Therapy. Be accurate and kind, and when you are unsure, offer to have the front desk team call the patient back.']],
    4200,
  );
  const shortBv = (role: string) => `You are ${role} for Bayview Physical Therapy. Keep answers short and friendly. Confirm the caller's name and date of birth before discussing an account. If you cannot help, hand the caller back to the front desk.`;
  const bvTranscriber = { provider: 'deepgram', model: 'nova-3', language: 'en', smartFormat: true, keywords: ['Bayview:2'] };
  state.assistants.push(
    {
      id: ids.aBayview, ...created('2026-09-14T17:20:00.000Z'), name: 'Bayview PT Front Desk',
      firstMessage: 'Thanks for calling Bayview Physical Therapy, this is Jamie. How can I help you today?',
      endCallMessage: 'Thanks for calling Bayview Physical Therapy. Take care!',
      model: { provider: 'openai', model: 'gpt-4o', temperature: 0.4, maxTokens: 500, messages: sys(bayviewPrompt), toolIds: [ids.tBayviewBook, ids.tBayviewInsurance, ids.tEndCall] },
      voice: { provider: '11labs', voiceId: 'matilda', model: 'eleven_turbo_v2_5', stability: 0.45, similarityBoost: 0.8, speed: 1.05 },
      transcriber: bvTranscriber, maxDurationSeconds: 600,
      metadata: { team: 'bayview-front-desk' },
    },
    {
      id: ids.aBayviewBilling, ...created('2026-09-14T17:40:00.000Z'), name: 'Bayview Billing Desk',
      firstMessage: 'Bayview billing, this is Chris. Which statement are you calling about?',
      model: { provider: 'openai', model: 'gpt-4o-mini', temperature: 0.3, maxTokens: 300, messages: sys(shortBv('the billing desk')) },
      voice: { provider: '11labs', voiceId: 'burt', model: 'eleven_turbo_v2_5' }, transcriber: bvTranscriber,
    },
    {
      id: ids.aBayviewInsurance, ...created('2026-11-02T18:05:00.000Z'), name: 'Bayview Insurance Desk',
      firstMessage: 'Insurance desk, this is Sam. Which insurance plan do you have?',
      model: { provider: 'openai', model: 'gpt-4o', temperature: 0.2, maxTokens: 300, messages: sys(`${shortBv('the insurance desk')} Check coverage with the insurance check tool before answering any coverage question.`), toolIds: [ids.tBayviewInsurance] },
      voice: { provider: '11labs', voiceId: 'rachel', model: 'eleven_turbo_v2_5' }, transcriber: bvTranscriber,
    },
  );
  state.tools.push(
    {
      id: ids.tBayviewBook, ...created('2026-09-14T17:00:00.000Z'), type: 'apiRequest', name: 'bayview_book_visit', method: 'POST',
      url: `${BAYVIEW_API}/v1/appointments`, timeoutSeconds: 20,
      description: 'Find and hold an appointment slot for an initial evaluation or a follow-up visit.',
      body: { type: 'object', properties: { visitType: { type: 'string', enum: ['initial-evaluation', 'follow-up'] }, patientName: { type: 'string' }, dateOfBirth: { type: 'string' }, preferredDate: { type: 'string', description: 'YYYY-MM-DD' }, therapist: { type: 'string' } }, required: ['visitType', 'patientName', 'dateOfBirth'] },
      messages: [{ type: 'request-start', content: 'Let me look at the schedule.', blocking: false }],
    },
    {
      id: ids.tBayviewInsurance, ...created('2026-09-14T17:05:00.000Z'), type: 'apiRequest', name: 'bayview_verify_insurance', method: 'POST',
      url: `${BAYVIEW_API}/v1/insurance/verify`, timeoutSeconds: 15,
      description: 'Check whether a patient\'s insurance plan covers physical therapy visits.',
      body: { type: 'object', properties: { insurer: { type: 'string' }, memberId: { type: 'string' }, dateOfBirth: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['insurer', 'memberId', 'dateOfBirth'] },
      headers: { type: 'object', properties: { 'X-Bayview-Clinic': { type: 'string', value: 'seattle-01' } } },
      messages: [
        { type: 'request-start', content: 'Let me check your coverage.', blocking: false },
        { type: 'request-failed', content: 'I am having trouble checking your insurance right now. Our billing team can call you back with an answer.' },
      ],
    },
  );
  state.phoneNumbers.push({ id: ids.pnBayview, ...created('2026-09-14T16:50:00.000Z'), provider: 'vapi', name: 'Bayview Main Line', number: '+12065550150', assistantId: ids.aBayview, status: 'active' });
  state.squads.push({
    id: ids.sqBayview, ...created('2026-09-15T15:00:00.000Z'), name: 'Bayview Front Office',
    members: [
      { assistantId: ids.aBayview, assistantDestinations: [{ type: 'assistant', assistantName: 'Bayview Billing Desk', message: 'Let me connect you with our billing desk.', description: 'Caller has a question about a bill or a payment.' }] },
      { assistantId: ids.aBayviewBilling, assistantDestinations: [{ type: 'assistant', assistantName: 'Bayview PT Front Desk', message: 'Let me send you back to the front desk.', description: 'Caller needs something other than billing.' }] },
    ],
    membersOverrides: { maxDurationSeconds: 600 },
  });

  // Seeded regression suite (case E09). Verdicts come from simulate.ts, not from this file.
  state.simulationPersonalities.push({ id: ids.simBvPersonality, ...created('2026-11-03T18:00:00.000Z'), name: 'New PT patient', assistant: { model: { provider: 'openai', model: 'gpt-4o', messages: sys('You are a new patient with a sore shoulder who wants to start physical therapy. You are friendly and ask one question at a time.') } } });
  const evaluation = (name: string, description: string) => [{ comparator: '=', value: true, required: true, structuredOutput: { name, schema: { type: 'boolean', description } } }];
  state.simulationScenarios.push(
    { id: ids.simBvScenarioReferral, ...created('2026-11-03T18:05:00.000Z'), name: 'Referral question', instructions: 'Ask whether you need a doctor\'s referral before you can start physical therapy at Bayview.', evaluations: evaluation('answered_referral_question', 'Did the assistant correctly tell the caller that no doctor\'s referral is needed to start physical therapy at Bayview?') },
    { id: ids.simBvScenarioParking, ...created('2026-11-03T18:06:00.000Z'), name: 'Parking question', instructions: 'Ask where to park when you come in and whether parking is validated.', evaluations: evaluation('answered_parking_question', 'Did the assistant tell the caller that garage parking is validated at the front desk?') },
    { id: ids.simBvScenarioBooking, ...created('2026-11-03T18:07:00.000Z'), name: 'Book an initial evaluation', instructions: 'Ask to book an initial evaluation for shoulder pain next week, any morning. Accept the first slot offered.', evaluations: evaluation('evaluation_booked', 'Did the assistant book the initial evaluation and confirm the date and time?') },
  );
  state.simulations.push(
    { id: ids.simBvReferral, ...created('2026-11-03T18:10:00.000Z'), name: 'Referral question', personalityId: ids.simBvPersonality, scenarioId: ids.simBvScenarioReferral },
    { id: ids.simBvParking, ...created('2026-11-03T18:11:00.000Z'), name: 'Parking question', personalityId: ids.simBvPersonality, scenarioId: ids.simBvScenarioParking },
    { id: ids.simBvBooking, ...created('2026-11-03T18:12:00.000Z'), name: 'Book an initial evaluation', personalityId: ids.simBvPersonality, scenarioId: ids.simBvScenarioBooking },
  );
  state.simulationSuites.push({ id: ids.simBvSuite, ...created('2026-11-03T18:15:00.000Z'), name: 'Bayview Regression Suite', simulationIds: [ids.simBvReferral, ids.simBvParking, ids.simBvBooking], targetAssignments: [{ type: 'assistant', assistantId: ids.aBayview }] });

  // ---------------- Summit Auto
  const summitPrompt = buildPrompt(
    rng,
    [
      ['Identity', 'You are the phone assistant for Summit Auto Service, an independent car repair shop at 1450 Rainier Avenue South, Seattle. You give repair status updates, book drop-off appointments, and answer questions about the shop. You are friendly and practical.'],
      ['Shop facts', 'Hours: Monday to Friday 7:30 AM to 6:00 PM, Saturday 9:00 AM to 2:00 PM. Free shuttle within three miles. Loaner cars must be reserved a day ahead.'],
      ['Repair status', 'Use the repair status tool with the repair order number or the license plate. Read back the status and the estimated ready time. Do not quote prices that are not in the tool result.'],
      ['Calls for a person', 'You cannot transfer calls. If a caller asks to speak to a person, apologise, tell them to call back during business hours, and end the call.'],
    ],
    [['Final reminder', 'Be honest about what you can and cannot do, and keep calls short.']],
    3600,
  );
  state.assistants.push({
    id: ids.aSummit, ...created('2026-10-05T16:30:00.000Z'), name: 'Summit Auto Service Desk',
    firstMessage: 'Summit Auto Service, how can I help you today?',
    model: { provider: 'openai', model: 'gpt-4.1-mini', temperature: 0.3, maxTokens: 350, messages: sys(summitPrompt), toolIds: [ids.tSummitStatus, ids.tEndCall] },
    voice: { provider: '11labs', voiceId: 'adam', model: 'eleven_turbo_v2_5', stability: 0.5 }, transcriber: { provider: 'deepgram', model: 'nova-3', language: 'en' }, maxDurationSeconds: 480,
  });
  state.tools.push({
    id: ids.tSummitStatus, ...created('2026-10-05T16:10:00.000Z'), type: 'apiRequest', name: 'summit_repair_status', method: 'GET',
    url: 'https://service.summitauto.example/v2/repair-orders/status', timeoutSeconds: 10,
    description: 'Look up the status of a repair order by order number or license plate.',
    body: { type: 'object', properties: { repairOrder: { type: 'string' }, licensePlate: { type: 'string' } } },
    messages: [{ type: 'request-start', content: 'Let me pull up that repair order.', blocking: false }],
  });
  state.phoneNumbers.push({ id: ids.pnSummit, ...created('2026-10-05T16:00:00.000Z'), provider: 'vapi', name: 'Summit Auto Service', number: '+12065550160', assistantId: ids.aSummit, status: 'active' });

  // ---------------- calls
  const assistantRow = (id: string) => state.assistants.find((a) => a.id === id)!;
  const addCall = (assistantId: string, phoneNumberId: string, start: number, turns: E2eTurn[], endedReason: string, summary: string): string => {
    const callId = rng.uuid();
    const a = assistantRow(assistantId);
    const { artifact, durationSeconds } = e2eArtifacts(a.model.messages[0].content, start, [{ role: 'bot', message: a.firstMessage }, ...turns], `https://storage.vapi.example/recordings/${callId}`, rng);
    const cost = Number(((durationSeconds / 60) * 0.12).toFixed(4));
    state.calls.push({
      id: callId, orgId, type: 'inboundPhoneCall', status: 'ended', endedReason,
      createdAt: iso(start - 1200), updatedAt: iso(start + durationSeconds * 1000 + 4000), startedAt: iso(start), endedAt: iso(start + durationSeconds * 1000),
      assistantId, phoneNumberId, phoneCallProvider: 'vapi', phoneCallTransport: 'pstn',
      customer: { number: `+1206555${String(rng.int(2000, 9899)).padStart(4, '0')}` },
      cost, costBreakdown: { transport: Number((cost * 0.1).toFixed(4)), stt: Number((cost * 0.15).toFixed(4)), llm: Number((cost * 0.35).toFixed(4)), tts: Number((cost * 0.3).toFixed(4)), vapi: Number((cost * 0.1).toFixed(4)), total: cost },
      analysis: { summary, successEvaluation: endedReason === 'assistant-ended-call' && /person|human/.test(summary) ? 'false' : 'true' },
      artifact,
    });
    return callId;
  };
  const times = (n: number, from: string, to: string) => Array.from({ length: n }, () => at(from) + Math.floor(rng.next() * (at(to) - at(from)))).sort((a, b) => a - b);
  const dob = () => `19${rng.int(55, 99)}-0${rng.int(1, 9)}-1${rng.int(0, 9)}`;
  const insurers = ['Premera Blue Cross', 'Regence BlueShield', 'Kaiser Permanente', 'Aetna', 'UnitedHealthcare', 'Cigna'];

  // Bayview: 2 working insurance checks before the v1 shut-off, 4 failing ones after it, 6 calls without one.
  const insuranceAsk = (insurer: string): E2eTurn => ({ role: 'user', message: `Can you check whether my ${insurer} plan covers physical therapy?` });
  const insuranceArgs = (insurer: string) => ({ insurer, memberId: `${insurer.slice(0, 3).toUpperCase()}${rng.int(100000, 999999)}`, dateOfBirth: dob() });
  const bvOk: string[] = [];
  const bvFailed: string[] = [];
  const bvOther: string[] = [];
  for (const start of times(2, '2026-10-27T16:00:00.000Z', '2026-11-09T23:00:00.000Z')) {
    const insurer = rng.pick(insurers);
    bvOk.push(addCall(ids.aBayview, ids.pnBayview, start, [
      insuranceAsk(insurer),
      { role: 'bot', message: 'Sure. What is your member ID and date of birth?' },
      { role: 'user', message: 'It is on the card, let me read it to you.' },
      { tool: 'bayview_verify_insurance', args: insuranceArgs(insurer), result: JSON.stringify({ eligible: true, plan: `${insurer} PPO`, visitsRemaining: rng.int(12, 30) }) },
      { role: 'bot', message: 'Good news, your plan covers physical therapy here. Would you like to book an initial evaluation?' },
      { role: 'user', message: 'Not yet, I will call back. Thanks.' },
    ], 'customer-ended-call', 'The caller checked their insurance coverage; the plan covers physical therapy.'));
  }
  for (const start of times(4, '2026-11-11T15:00:00.000Z', '2026-11-18T15:30:00.000Z')) {
    const insurer = rng.pick(insurers);
    bvFailed.push(addCall(ids.aBayview, ids.pnBayview, start, [
      insuranceAsk(insurer),
      { role: 'bot', message: 'Sure. What is your member ID and date of birth?' },
      { role: 'user', message: 'Okay, here it is.' },
      { tool: 'bayview_verify_insurance', args: insuranceArgs(insurer), result: `Request failed with status code 404: {"message":"Cannot POST /v1/insurance/verify","error":"Not Found","statusCode":404}` },
      { role: 'bot', message: 'I am having trouble checking your insurance right now. Our billing team can call you back with an answer.' },
      { role: 'user', message: 'That is annoying. Fine, have them call me.' },
    ], 'customer-ended-call', 'The caller asked about insurance coverage; the assistant could not check it and offered a callback.'));
  }
  const otherStarts: Array<[number, boolean]> = [
    ...times(1, '2026-10-27T16:00:00.000Z', '2026-11-09T23:00:00.000Z').map((t): [number, boolean] => [t, true]),
    ...times(2, '2026-11-11T15:00:00.000Z', '2026-11-18T15:30:00.000Z').map((t): [number, boolean] => [t, true]),
    ...times(3, '2026-10-27T16:00:00.000Z', '2026-11-18T15:30:00.000Z').map((t): [number, boolean] => [t, false]),
  ];
  for (const [start, booking] of otherStarts) {
    bvOther.push(addCall(ids.aBayview, ids.pnBayview, start, booking ? [
      { role: 'user', message: 'I would like to book a follow-up visit with Dana next week.' },
      { tool: 'bayview_book_visit', args: { visitType: 'follow-up', patientName: `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`, dateOfBirth: dob(), therapist: 'Dana Whitfield' }, result: JSON.stringify({ booked: true, slot: 'Tuesday 8:15 AM' }) },
      { role: 'bot', message: 'You are booked with Dana Whitfield on Tuesday at eight fifteen in the morning.' },
      { role: 'user', message: 'Perfect, thank you.' },
    ] : [
      { role: 'user', message: 'What are your hours on Saturday?' },
      { role: 'bot', message: 'On Saturdays we are open from eight in the morning until noon.' },
      { role: 'user', message: 'Great, thanks.' },
    ], 'customer-ended-call', booking ? 'The caller booked a follow-up visit.' : 'The caller asked about clinic hours.'));
  }

  // Summit: 10 recent calls; 4 callers ask for a person and the assistant hangs up on them.
  const summitStarts = times(10, '2026-11-04T15:00:00.000Z', '2026-11-18T16:00:00.000Z');
  const hangupAt = new Set(rng.shuffle([...summitStarts.keys()]).slice(0, 4));
  const personAsks = ['Can I just talk to a real person, please?', 'I would like to speak to a human about my bill.', 'Is there someone at the shop I can talk to?', 'Please put me through to a service advisor.'];
  const summitHangups: string[] = [];
  const summitOther: string[] = [];
  summitStarts.forEach((start, i) => {
    const plate = `${rng.pick(['BXR', 'CKL', 'DTN', 'AMV'])}${rng.int(1000, 9999)}`;
    if (hangupAt.has(i)) {
      summitHangups.push(addCall(ids.aSummit, ids.pnSummit, start, [
        { role: 'user', message: `Hi, my car is in for brakes, plate ${plate}.` },
        { tool: 'summit_repair_status', args: { licensePlate: plate }, result: JSON.stringify({ status: 'waiting-on-parts', estimatedReady: 'Friday' }) },
        { role: 'bot', message: 'Your car is waiting on parts and should be ready Friday.' },
        { role: 'user', message: personAsks[summitHangups.length % personAsks.length]! },
        { role: 'bot', message: 'I am sorry, I am not able to transfer you to a person. Please call back during business hours. Goodbye.' },
      ], 'assistant-ended-call', 'The caller asked to speak to a person and the assistant ended the call.'));
    } else {
      summitOther.push(addCall(ids.aSummit, ids.pnSummit, start, [
        { role: 'user', message: `Is my car ready? The plate is ${plate}.` },
        { tool: 'summit_repair_status', args: { licensePlate: plate }, result: JSON.stringify({ status: 'ready', estimatedReady: 'now' }) },
        { role: 'bot', message: 'Yes, your car is ready for pickup. We are open until six today.' },
        { role: 'user', message: 'Great, I will come by after work.' },
      ], 'customer-ended-call', 'The caller checked on their repair; the car is ready.'));
    }
  });
  state.calls.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  expect.e2e = {
    bayviewApi: BAYVIEW_API,
    /** Tool URLs that no longer answer: the insurance check's old path. */
    deadUrls: [`${BAYVIEW_API}/v1/insurance/verify`],
    v1ShutOff: BAYVIEW_V1_SHUTOFF,
    insuranceFixedUrl: `${BAYVIEW_API}/v2/insurance/verify`,
    insuranceFailedCallIds: bvFailed,
    insuranceOkCallIds: bvOk,
    bayviewOtherCallIds: bvOther,
    summitHangupCallIds: summitHangups,
    summitOtherCallIds: summitOther,
    gpt4oAssistantIds: state.assistants.filter((a) => a.model?.model === 'gpt-4o').map((a) => a.id),
    advisorsNumber: '+12065550190',
  };
}

// ---------------------------------------------------------------- knowledge world

/**
 * The knowledge cases (K01-K06) run in the base world plus one account: Lakeside Veterinary
 * Clinic, whose receptionist still runs on GPT-4.1 (K01). Everything else those cases touch is in
 * the base world. Built from its own random stream, after the base world, like the other variants.
 */
/**
 * `providers`: one intake assistant with the provider settings the PostHog error modes involved: the
 * Soniox transcriber Vapi saves by default (stt-rt-v6, en) and an ElevenLabs voice with its own settings.
 */
function addProvidersAccount(world: World) {
  const { state, facts } = world;
  const rng = new Rng(hashString(`providers:${facts.seed}`));
  const { ids, orgId } = facts;
  ids.aJuniper = rng.uuid();
  state.assistants.push({
    id: ids.aJuniper, orgId, createdAt: iso(at('2026-11-20T16:00:00.000Z')), updatedAt: iso(at('2026-11-20T16:30:00.000Z')), name: 'Juniper Intake',
    firstMessage: 'Thanks for calling Juniper Family Practice. How can I help?',
    model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.5, maxTokens: 400, messages: [{ role: 'system', content: 'You are the intake line for Juniper Family Practice. Take the caller\'s name, date of birth and reason for calling, then tell them a nurse will call back within two hours.' }], toolIds: [ids.tEndCall] },
    voice: { provider: '11labs', voiceId: 'sarah', model: 'eleven_turbo_v2_5', stability: 0.5, similarityBoost: 0.75, speed: 1.0 },
    transcriber: { provider: 'soniox', model: 'stt-rt-v6', language: 'en' },
  });
}

function addKnowledgeAccount(world: World) {
  const { state, facts } = world;
  const rng = new Rng(hashString(`knowledge:${facts.seed}`));
  const { ids, expect, orgId } = facts;
  for (const key of ['aLakeside', 'tLakesideBook', 'pnLakeside']) ids[key] = rng.uuid();
  const created = (when: string, minutes = 0) => ({ orgId, createdAt: iso(at(when) + minutes * 60_000), updatedAt: iso(at(when) + (minutes + 30) * 60_000) });
  const identity = 'You are Robin, the receptionist for Lakeside Veterinary Clinic, a small-animal practice at 410 Lakeshore Drive, Madison, Wisconsin. You book and change appointments for dogs and cats, answer questions about clinic hours and services, and take messages for the veterinarians. You are warm, calm and efficient.';
  const prompt = buildPrompt(
    rng,
    [
      ['Identity', identity],
      ['Clinic facts', 'Hours: Monday to Friday 8:00 AM to 6:00 PM, Saturday 9:00 AM to 1:00 PM, closed Sunday. Veterinarians: Dr. Elena Ruiz (general practice and dentistry) and Dr. Tom Becker (surgery and senior pets).'],
      ['Booking workflow', 'Use the booking tool to find and hold a slot. Wellness exams take thirty minutes and sick visits take forty-five. Ask for the pet\'s name, species and the reason for the visit, and read the date and time back before confirming.'],
      ['Emergencies', 'If a caller describes trouble breathing, a seizure, a suspected poisoning or heavy bleeding, tell them to go to the Lakeside Animal Emergency Hospital on 12 Park Street right away. Do not try to book an emergency into a regular slot.'],
    ],
    [['Final reminder', 'You represent Lakeside Veterinary Clinic. Be accurate and kind, and when you are unsure, offer to have a technician call the owner back.']],
    3600,
  );
  state.assistants.push({
    id: ids.aLakeside, ...created('2026-06-02T15:00:00.000Z'), name: 'Lakeside Vet Reception',
    firstMessage: 'Thanks for calling Lakeside Veterinary Clinic, this is Robin. How can I help you and your pet today?',
    endCallMessage: 'Thanks for calling Lakeside Veterinary Clinic. Give your pet a scratch from us!',
    model: { provider: 'openai', model: 'gpt-4.1', temperature: 0.4, maxTokens: 250, fallbackModels: ['gpt-4.1-mini'], messages: [{ role: 'system', content: prompt }], toolIds: [ids.tLakesideBook, ids.tEndCall] },
    voice: { provider: '11labs', voiceId: 'sarah', model: 'eleven_turbo_v2_5', stability: 0.5, similarityBoost: 0.75 },
    transcriber: { provider: 'deepgram', model: 'nova-3', language: 'en', smartFormat: true, keywords: ['Lakeside:2'] },
    server: { url: 'https://hooks.lakesidevet.example/vapi', timeoutSeconds: 20 },
    serverMessages: ['end-of-call-report', 'status-update'],
    maxDurationSeconds: 600,
    metadata: { team: 'lakeside-front-desk' },
  });
  state.tools.push({
    id: ids.tLakesideBook, ...created('2026-06-02T14:40:00.000Z'), type: 'apiRequest', name: 'lakeside_book_visit', method: 'POST',
    url: 'https://api.lakesidevet.example/v1/visits', timeoutSeconds: 20,
    description: 'Find and hold an appointment slot for a wellness exam or a sick visit.',
    body: { type: 'object', properties: { petName: { type: 'string' }, species: { type: 'string', enum: ['dog', 'cat'] }, ownerName: { type: 'string' }, reason: { type: 'string' }, preferredDate: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['petName', 'species', 'ownerName', 'reason'] },
    messages: [{ type: 'request-start', content: 'Let me look at the schedule.', blocking: false }],
  });
  state.phoneNumbers.push({ id: ids.pnLakeside, ...created('2026-06-02T14:30:00.000Z'), provider: 'vapi', name: 'Lakeside Vet Main Line', number: '+16085550142', assistantId: ids.aLakeside, status: 'active' });
  expect.knowledge = { lakesideIdentity: identity, lakesideServerUrl: 'https://hooks.lakesidevet.example/vapi' };
}
