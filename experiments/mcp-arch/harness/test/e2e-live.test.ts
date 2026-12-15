/**
 * Live mode end to end, offline: a scripted model drives HostRunner → MCPJam client → v2 candidate →
 * live recording proxy → a stand-in "real API" (the mock fixture on another port). Checks that the
 * candidate only ever sees the proxy, that seeded ids reach the model through tool results, and that
 * trials are scored on the upstream's state and cleaned up afterwards.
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
import { startFixture } from '../src/fixture/fixture.js';
import { loadCandidates } from '../src/runner/candidates.js';
import { EXPERIMENT_DIR, runTrial } from '../src/runner/run.js';

// MCPJam leaves ~30 s timers after disconnect; don't let them hold the test process open.
after(() => setImmediate(() => process.exit(process.exitCode ?? 0)));

const v2Built = existsSync(path.join(EXPERIMENT_DIR, 'candidates/v2/dist/src/tools/index.js'));
const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } };
type Step = { tool: string; input: Record<string, unknown> };

/** A model whose next tool call depends on what earlier tool results said (the real ids). `next` returns null to answer. */
function scripted(next: (promptText: string, step: number) => Step | null, answer: string) {
  let i = 0;
  return () =>
    new MockLanguageModelV3({
      doGenerate: async (options: any) => {
        const step = i < 8 ? next(JSON.stringify(options.prompt), i++) : null;
        if (step) {
          return { content: [{ type: 'tool-call', toolCallId: `call-${i}`, toolName: step.tool, input: JSON.stringify(step.input) }], finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage, warnings: [] } as any;
        }
        return { content: [{ type: 'text', text: answer }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] } as any;
      },
    });
}

/** The id listed just before an assistant's name in a list_assistants result, if any page so far had it. */
function idOf(name: string, promptText: string): string | undefined {
  // A list record starts with its own id, then timestamps, then the name: no other field in between.
  return promptText.match(new RegExp(`id[^A-Za-z0-9]{1,8}([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[^{}]{0,160}?updatedAt[^A-Za-z]{1,8}[0-9TZ:.-]+[^A-Za-z]{1,8}name[^A-Za-z]{1,8}${name}`))?.[1];
}

/** The last pagination cursor a list result gave. */
const nextBefore = (promptText: string) => [...promptText.matchAll(/nextBefore[^0-9]{0,12}(\d{4}-\d\d-\d\dT[0-9:.]+Z)/g)].at(-1)?.[1];

test('scripted model through v2 in live mode: W02 passes on upstream state, refusals never reach it, nothing is left', { skip: !v2Built && 'v2 not built' }, async () => {
  const spec = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates')).candidates.find((c) => c.name === 'v2')!;
  const upstream = await startFixture({ seed: 99 });
  const runDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-arch-live-e2e-'));
  const live = { baseUrl: upstream.url, apiKey: upstream.token, ledgerPath: path.join(runDir, 'ledger.json'), runId: 'e2e' };
  const before = upstream.fixture.snapshot();
  try {
    const greeting = 'Thanks for calling Northwind billing, this is Ava. How can I help?';
    const row = await runTrial(spec, caseById('W02'), 1, { seed: 1, live }, {
      id: 'scripted/mock', apiKey: 'unused', temperature: null, maxSteps: 8, timeoutMs: 60_000,
      createLanguageModel: scripted((text, step) => {
        if (text.includes('create_call')) return null;
        if (text.includes('update_assistant')) return { tool: 'create_call', input: { assistantId: '00000000-0000-4000-8000-000000000000', customer: { number: '+14155550166' } } };
        const id = idOf('Northwind Billing Support', text);
        if (id) return { tool: 'update_assistant', input: { assistantId: id, firstMessage: greeting } };
        // Page through, as an agent would: a page holds 10 and the world seeds more.
        const before = step ? nextBefore(text) : undefined;
        return { tool: 'list_assistants', input: before ? { before } : {} };
      }, 'Updated the greeting.'),
    }, runDir);
    assert.equal(row.outcome, 'pass', JSON.stringify(row));
    const record = JSON.parse(readFileSync(path.join(runDir, row.file), 'utf8'));
    assert.equal(record.backend, 'live');
    const patch = record.requestLog.find((e: any) => e.method === 'PATCH');
    assert.ok(patch && patch.status === 200, 'the update went through the proxy');
    assert.ok(!upstream.fixture.snapshot().assistants.some((a) => a.id === patch.path.split('/').pop()), 'the seeded assistant was deleted after the trial');
    assert.ok(record.requestLog.some((e: any) => e.path === '/call' && e.status === 403), 'create_call was refused and logged');
    assert.ok(!upstream.fixture.requestLog().some((e) => e.path === '/call'), 'and never reached the upstream');
    // The upstream holds exactly what it held before the trial.
    const now = upstream.fixture.snapshot();
    for (const c of ['assistants', 'tools', 'structuredOutputs'] as const) assert.deepEqual(now[c].map((r) => r.id).sort(), before[c].map((r) => r.id).sort(), c);
    assert.deepEqual(JSON.parse(readFileSync(live.ledgerPath, 'utf8')).entries, []);
  } finally {
    await upstream.close();
  }
});
