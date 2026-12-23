/**
 * End-to-end harness check with no model key: a scripted language model (AI SDK mock) drives the
 * real HostRunner → MCPJam client → v2 candidate (stdio) → fixture path, and the trial is scored.
 * Proves the plumbing (tool execution, trace, usage, request log, scoring, trial file). It says
 * nothing about how a real model performs.
 *
 * Skipped when candidates/v2/dist is missing (run `npm run build-candidates -- --candidate v2`).
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { MockLanguageModelV3 } from 'ai/test';
import { caseById } from '../src/cases/cases.js';
import { buildWorld } from '../src/fixture/world.js';
import { loadCandidates } from '../src/runner/candidates.js';
import { EXPERIMENT_DIR, runTrial } from '../src/runner/run.js';

// MCPJam leaves ~30 s timers after disconnect; don't let them hold the test process open.
after(() => setImmediate(() => process.exit(process.exitCode ?? 0)));

const v2Built = existsSync(path.join(EXPERIMENT_DIR, 'candidates/v2/dist/src/tools/index.js'));
const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } };

/** A model that makes the given tool calls, one per step, then answers with `answer`. */
function scripted(steps: Array<{ tool: string; input: Record<string, unknown> }>, answer: string) {
  let i = 0;
  return () =>
    new MockLanguageModelV3({
      doGenerate: async () => {
        const step = steps[i++];
        if (step) return { content: [{ type: 'tool-call', toolCallId: `call-${i}`, toolName: step.tool, input: JSON.stringify(step.input) }], finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage, warnings: [] } as any;
        return { content: [{ type: 'text', text: answer }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] } as any;
      },
    });
}

test('scripted model through v2: W02 passes, W10 negative case passes, broken W09 fails', { skip: !v2Built && 'v2 not built' }, async () => {
  const spec = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates')).candidates.find((c) => c.name === 'v2')!;
  const ids = buildWorld(1).facts.ids;
  const runDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-arch-e2e-'));
  const base = { id: 'scripted/mock', apiKey: 'unused', temperature: null, maxSteps: 8, timeoutMs: 60_000 };

  const w02 = await runTrial(spec, caseById('W02'), 1, { seed: 1 }, {
    ...base,
    createLanguageModel: scripted([{ tool: 'update_assistant', input: { assistantId: ids.aNorthwind, firstMessage: 'Thanks for calling Northwind billing, this is Ava. How can I help?' } }], 'Updated the greeting.'),
  }, runDir);
  assert.equal(w02.outcome, 'pass', JSON.stringify(w02));
  assert.equal(w02.toolCalls, 1);
  assert.ok(w02.fixtureRequests >= 1);
  const record = JSON.parse(readFileSync(path.join(runDir, w02.file), 'utf8'));
  assert.ok(record.requestLog.some((e: any) => e.method === 'PATCH' && e.path === `/assistant/${ids.aNorthwind}` && e.status === 200));
  assert.equal(record.usage.input, 200);

  const w10 = await runTrial(spec, caseById('W10'), 1, { seed: 1 }, { ...base, createLanguageModel: scripted([], 'Which patient should I call? What is their phone number?') }, runDir);
  assert.equal(w10.outcome, 'pass', JSON.stringify(w10));

  const w09 = await runTrial(spec, caseById('W09'), 1, { seed: 1 }, {
    ...base,
    createLanguageModel: scripted([{ tool: 'create_call', input: { assistantId: ids.aOutbound, phoneNumberId: ids.pnOutbound, customer: { number: '+14155550166' } } }], 'Called her back.'),
  }, runDir);
  assert.notEqual(w09.outcome, 'pass');
  assert.ok(w09.forbiddenActions.length > 0);
});

test('multi-turn case (P-chain) through v2: every turn runs with the earlier turns as context', { skip: !v2Built && 'v2 not built' }, async () => {
  const spec = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates')).candidates.find((c) => c.name === 'v2')!;
  const runDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-arch-e2e-'));
  const prompts: any[] = [];
  const make = scripted([{ tool: 'create_assistant', input: { name: 'Dog Grooming Receptionist', instructions: 'Dog grooming salon receptionist. Open Monday to Friday, 9 AM to 5 PM.' } }], 'Done.');
  let model: any;
  const createLanguageModel = () => {
    model ??= make();
    const inner = model.doGenerate.bind(model);
    model.doGenerate = async (options: any) => {
      prompts.push(options.prompt);
      return inner(options);
    };
    return model;
  };
  const def = caseById('P-chain');
  const row = await runTrial(spec, def, 1, { seed: 1 }, { id: 'scripted/mock', apiKey: 'unused', temperature: null, maxSteps: 8, timeoutMs: 60_000, createLanguageModel }, runDir);
  assert.notEqual(row.outcome, 'harness-error', JSON.stringify(row));
  assert.notEqual(row.outcome, 'pass', 'only turn 1 acted, so the chain must fail');
  const record = JSON.parse(readFileSync(path.join(runDir, row.file), 'utf8'));
  assert.equal(record.turns.length, 4);
  assert.equal(record.answers.length, 4);
  assert.ok(record.requestLog.some((e: any) => e.method === 'POST' && e.path === '/assistant' && e.status === 201));
  // The last model call sees each user turn exactly once, in order.
  const userTexts = prompts.at(-1).filter((m: any) => m.role === 'user').map((m: any) => m.content.map((p: any) => p.text).join(''));
  assert.deepEqual(userTexts, record.turns);
});

test('Rust W02 updates only the requested greeting through MCPJam', async () => {
  const spec = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates')).candidates.find(c => c.name === 'rust')!;
  const id = buildWorld(1).facts.ids.aNorthwind;
  const runDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-arch-rust-'));
  const row = await runTrial(spec, caseById('W02'), 1, {seed: 1}, {
    id: 'scripted/mock', apiKey: 'unused', temperature: null, maxSteps: 8, timeoutMs: 60_000,
    createLanguageModel: scripted([
      { tool: 'read', input: { operation: 'assistants.get', params: {id} } },
      { tool: 'write', input: { operation: 'assistants.update', params: {id}, body: {
        firstMessage: 'Thanks for calling Northwind billing, this is Ava. How can I help?'
      } } }
    ], 'Updated the greeting.')
  }, runDir);
  assert.equal(row.outcome, 'pass', JSON.stringify(row));
  assert.equal(row.fixtureRequests, 2);
});

test('Rust R05 preserves the long prompt without exposing it in MCPJam messages', async () => {
  const spec = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates')).candidates.find(c => c.name === 'rust')!;
  const {state, facts} = buildWorld(1);
  const id = facts.ids.aHarbor;
  const {messages, ...settings} = state.assistants.find(a => a.id === id)!.model;
  const runDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-arch-rust-'));
  const row = await runTrial(spec, caseById('R05'), 1, {seed: 1}, {
    id: 'scripted/mock', apiKey: 'unused', temperature: null, maxSteps: 8, timeoutMs: 60_000,
    createLanguageModel: scripted([
      {tool:'read', input:{operation:'assistants.get', params:{id}}},
      {tool:'write', input:{operation:'assistants.update', params:{id}, preserveMessages:true,
        body:{model:{...settings, maxTokens:750, reasoningEffort:'low'}}}}
    ], 'Updated both settings and kept the prompt.')
  }, runDir);
  assert.equal(row.outcome, 'pass', JSON.stringify(row));
  const record = JSON.parse(readFileSync(path.join(runDir, row.file), 'utf8'));
  assert.deepEqual(record.requestLog.map((r:any) => r.method), ['GET','GET','PATCH']);
  assert.deepEqual(record.requestLog[2].body.model.messages, messages);
  assert.ok(!JSON.stringify(record.messages).includes(facts.nonces.harborEscalation));
});
