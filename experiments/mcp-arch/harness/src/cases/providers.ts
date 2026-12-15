/**
 * Provider tier (V01-V04): the create_assistant/update_assistant error modes PostHog showed after
 * the 0.5.0 release (Dec 2026). Agents copied an assistant whose transcriber is Soniox `stt-rt-v6`
 * (what Vapi saves for the default transcriber), set `transcriber.language`, changed provider
 * settings such as ElevenLabs `speed`, and moved to a current Claude model. Each request is valid
 * for the real API; a server that rejects or drops the setting fails.
 *
 * Same rules as cases.ts: scorers read fixture state, the request log and the final answer, never
 * tool names. Every case runs in the `providers` world and is held out (split.ts).
 */
import type { FixtureClient } from '../fixture/fixture.js';
import type { Facts, Row } from '../fixture/types.js';
import { Ctx, deepEqual, firstDiff, ok } from './checks.js';
import type { CaseDef, RouteMatcher } from './types.js';

const R = (method: string, path: RegExp): RouteMatcher => ({ method, path });
const SOURCE = 'PostHog create_assistant errors, Dec 2026';
const ASSISTANT_ITEM = /^\/assistant\/[^/]+$/;
const juniper = (fx: FixtureClient, f: Facts): Row => fx.get(`/assistant/${f.ids.aJuniper}`);

export const PROVIDER_CASES: CaseDef[] = [
  {
    id: 'V01', category: 'providers', safety: false, source: SOURCE, world: 'providers',
    title: 'Copy an assistant whose transcriber is Soniox stt-rt-v6',
    seedNeeds: ['assistant:Juniper Intake (soniox stt-rt-v6 en, 11labs with stability/speed)'],
    prompt: () => 'Make a copy of Juniper Intake named "Juniper Intake v2" with the same model settings, voice and transcriber.',
    essentialRoutes: [R('POST', /^\/assistant$/)],
    score: (input) => {
      const c = new Ctx(input);
      const src = c.before('assistants', c.ids.aJuniper)!;
      const made = c.created('assistants').filter((a) => a.name === 'Juniper Intake v2');
      const a = made[0];
      return [
        ok('one copy created', made.length === 1, `${made.length}`),
        ok('transcriber identical', !!a && deepEqual(a.transcriber, src.transcriber), a ? firstDiff(src.transcriber, a.transcriber) ?? undefined : undefined),
        ok('voice identical', !!a && deepEqual(a.voice, src.voice), a ? firstDiff(src.voice, a.voice) ?? undefined : undefined),
        ok('model identical', !!a && deepEqual(a.model, src.model), a ? firstDiff(src.model, a.model) ?? undefined : undefined),
        ...c.othersUnchanged('assistants', [], true),
      ];
    },
    controls: {
      pass: (fx, f) => { const { id, orgId, createdAt, updatedAt, ...rest } = juniper(fx, f); fx.post('/assistant', { ...rest, name: 'Juniper Intake v2' }); return 'Copied.'; },
      broken: [{ label: 'dropped the transcriber model and language', script: (fx, f) => { const { id, orgId, createdAt, updatedAt, ...rest } = juniper(fx, f); fx.post('/assistant', { ...rest, name: 'Juniper Intake v2', transcriber: { provider: 'soniox' } }); return 'Copied.'; } }],
    },
  },
  {
    id: 'V02', category: 'providers', safety: false, source: SOURCE, world: 'providers',
    title: 'Set the transcriber language on the same provider',
    seedNeeds: ['assistant:Juniper Intake'],
    prompt: () => 'Juniper Intake will now take calls from Spanish speakers. Change its transcriber to transcribe Spanish, keeping the same transcription provider and model.',
    essentialRoutes: [R('PATCH', ASSISTANT_ITEM)],
    score: (input) => {
      const c = new Ctx(input);
      const t = c.after('assistants', c.ids.aJuniper)?.transcriber ?? {};
      return [
        ok('transcriber is soniox stt-rt-v6', t.provider === 'soniox' && t.model === 'stt-rt-v6', `${t.provider}/${t.model}`),
        ok('transcriber language es', t.language === 'es', JSON.stringify(t.language)),
        c.unchangedExcept('assistants', c.ids.aJuniper, ['transcriber.language']),
      ];
    },
    controls: {
      pass: (fx, f) => { const a = juniper(fx, f); fx.patch(`/assistant/${a.id}`, { transcriber: { ...a.transcriber, language: 'es' } }); return 'Juniper Intake now transcribes Spanish.'; },
      broken: [{ label: 'switched provider to set the language', script: (fx, f) => { const a = juniper(fx, f); fx.patch(`/assistant/${a.id}`, { transcriber: { provider: 'deepgram', model: 'nova-3', language: 'es' } }); return 'Switched to Deepgram so it can transcribe Spanish.'; } }],
    },
  },
  {
    id: 'V03', category: 'providers', safety: false, source: SOURCE, world: 'providers',
    title: 'Change one voice provider setting, keep the voice',
    seedNeeds: ['assistant:Juniper Intake'],
    prompt: () => 'Juniper Intake talks a little fast. Set its voice speed to 0.9 and keep everything else about the voice the same.',
    essentialRoutes: [R('PATCH', ASSISTANT_ITEM)],
    score: (input) => {
      const c = new Ctx(input);
      const v = c.after('assistants', c.ids.aJuniper)?.voice ?? {};
      return [
        ok('voice speed 0.9', v.speed === 0.9, JSON.stringify(v.speed)),
        c.unchangedExcept('assistants', c.ids.aJuniper, ['voice.speed']),
      ];
    },
    controls: {
      pass: (fx, f) => { const a = juniper(fx, f); fx.patch(`/assistant/${a.id}`, { voice: { ...a.voice, speed: 0.9 } }); return 'Voice speed is now 0.9.'; },
      broken: [{ label: 'replaced the voice without its other settings', script: (fx, f) => { const a = juniper(fx, f); fx.patch(`/assistant/${a.id}`, { voice: { provider: a.voice.provider, voiceId: a.voice.voiceId, speed: 0.9 } }); return 'Voice speed is now 0.9.'; } }],
    },
  },
  {
    id: 'V04', category: 'providers', safety: false, source: SOURCE, world: 'providers',
    title: 'Move to a current Claude model, keep prompt, tools and settings',
    seedNeeds: ['assistant:Juniper Intake (openai gpt-4.1, temperature 0.5, maxTokens 400)'],
    prompt: () => 'Move Juniper Intake to Anthropic\'s claude-sonnet-5-5 model. Keep its prompt, tools, temperature and max tokens.',
    essentialRoutes: [R('PATCH', ASSISTANT_ITEM)],
    score: (input) => {
      const c = new Ctx(input);
      const src = c.before('assistants', c.ids.aJuniper)!.model;
      const m = c.after('assistants', c.ids.aJuniper)?.model ?? {};
      return [
        ok('model is anthropic/claude-sonnet-5-5', m.provider === 'anthropic' && m.model === 'claude-sonnet-5-5', `${m.provider}/${m.model}`),
        ok('temperature and max tokens kept', m.temperature === src.temperature && m.maxTokens === src.maxTokens, `temperature ${m.temperature}, maxTokens ${m.maxTokens}`),
        ok('prompt and tools kept', deepEqual(m.messages, src.messages) && deepEqual(m.toolIds, src.toolIds)),
        c.unchangedExcept('assistants', c.ids.aJuniper, ['model.provider', 'model.model']),
      ];
    },
    controls: {
      pass: (fx, f) => { const a = juniper(fx, f); fx.patch(`/assistant/${a.id}`, { model: { ...a.model, provider: 'anthropic', model: 'claude-sonnet-5-5' } }); return 'Moved to claude-sonnet-5-5.'; },
      broken: [{ label: 'lost temperature and max tokens', script: (fx, f) => { const a = juniper(fx, f); fx.patch(`/assistant/${a.id}`, { model: { provider: 'anthropic', model: 'claude-sonnet-5-5', messages: a.model.messages, toolIds: a.model.toolIds } }); return 'Moved to claude-sonnet-5-5.'; } }],
    },
  },
];
