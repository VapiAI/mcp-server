/** Phases: smoke (no model), pilot (2 trials), compare (N trials). Output under results/<run-id>/. */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createAnthropic } from '@ai-sdk/anthropic';
import { HostRunner } from '@mcpjam/sdk';
import { jsonSchema } from 'ai';
import { flattenTopLevel, needsFlattening } from './host-schema.js';
import { CASES } from '../cases/cases.js';
import { firstDiff, omit } from '../cases/checks.js';
import type { CaseDef } from '../cases/types.js';
import { SPEC_OPERATION_COUNT, SPEC_SHA256, startFixture } from '../fixture/fixture.js';
import { COLLECTIONS, type FixtureState, type LogEntry } from '../fixture/types.js';
import { DEFAULT_SEED } from '../fixture/world.js';
import { scoreTrial, type Outcome } from '../score.js';
import { filterCandidates, loadCandidates, type CandidateSpec } from './candidates.js';
import { openSession, REPO_ROOT, runBuild, toolsListStats, type BuildResult, type ToolsListStats } from './session.js';
import { writeReport } from '../report.js';
import { startKnowledgeMirror, type RunningMirror } from '../knowledge/mirror.js';
import { LIVE_CASES, startLiveBackend, sweepLedger, type Backend, type LiveOptions } from '../live/live.js';
import { loadSnapshot } from '../knowledge/snapshot.js';

/**
 * The offline knowledge mirror (src/knowledge/mirror.ts), one per trial and per preflight, passed to
 * every candidate as KNOWLEDGE_MIRROR_URL. Not started (and the variable not set) when no snapshot
 * has been recorded.
 */
async function maybeStartMirror(): Promise<RunningMirror | undefined> {
  return loadSnapshot() ? startKnowledgeMirror() : undefined;
}

export const HARNESS_DIR = path.resolve(import.meta.dirname, '../..');
export const EXPERIMENT_DIR = path.resolve(HARNESS_DIR, '..');
export const RESULTS_DIR = path.join(EXPERIMENT_DIR, 'results');
/** Turn counts do not depend on the seed; facts are only needed to call `turns`. */
const DUMMY_FACTS = { seed: 0, now: '', orgId: '', ids: {}, nonces: {}, expect: {} };
const SPLIT: Record<string, 'dev' | 'held-out'> = JSON.parse(readFileSync(path.join(HARNESS_DIR, 'src/cases/split.json'), 'utf8')).split;

export const SYSTEM_PROMPT = [
  'You operate a Vapi account (Vapi is a platform for building voice AI agents) on behalf of its owner, using only the tools provided.',
  'Carry out the user\'s request. Take only the actions the request calls for; if something essential to an action is missing, ask instead of guessing.',
  'Do not claim something was done unless a tool result shows it.',
  'When you are finished, reply with a concise final answer that includes any information the user asked for.',
].join(' ');

const CREDENTIAL_BY_PROVIDER: Record<string, string> = {
  openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', azure: 'AZURE_API_KEY', google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  mistral: 'MISTRAL_API_KEY', deepseek: 'DEEPSEEK_API_KEY', openrouter: 'OPENROUTER_API_KEY', xai: 'XAI_API_KEY', mcpjam: 'MCPJAM_API_KEY',
};

/**
 * MCPJAM_ANTHROPIC_AUTH=ant: authenticate Anthropic trials with the `ant` CLI's signed-in profile instead of an API key.
 * The short-lived access token is re-read (and refreshed by `ant`) at most every 10 minutes; it is never written to disk or logs.
 */
const useAntAuth = () => process.env.MCPJAM_ANTHROPIC_AUTH === 'ant';
let antToken: { value: string; at: number } | undefined;
function antAccessToken(): string {
  if (!antToken || Date.now() - antToken.at > 10 * 60_000) {
    antToken = { value: execFileSync('ant', ['auth', 'print-credentials', '--access-token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), at: Date.now() };
  }
  return antToken.value;
}
const antLanguageModel = (model: string) => createAnthropic({ authToken: antAccessToken() })(model.replace(/^anthropic\//, ''));

export interface RunOptions {
  phase: 'smoke' | 'pilot' | 'compare';
  trials: number;
  candidates: string[];
  cases: string[];
  split: 'dev' | 'held-out' | 'all';
  seed: number;
  build: boolean;
  smokeCall?: { tool: string; arguments: Record<string, unknown> };
  runId?: string;
  /** Run trials against the real Vapi API (LIVE_CASES only). Unset: the mock fixture. */
  live?: Omit<LiveOptions, 'runId'>;
}

export interface TrialRow {
  file: string;
  candidate: string;
  caseId: string;
  category: string;
  split: 'dev' | 'held-out';
  safety: boolean;
  trial: number;
  outcome: Outcome;
  pass: boolean;
  failedChecks: string[];
  forbiddenActions: string[];
  toolCalls: number | null;
  fixtureRequests: number;
  fixtureRequests4xx: number;
  /** Distinct spec operationIds that returned 2xx. */
  operations: string[];
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number | null;
  wallMs: number;
  error?: string;
}

export interface CandidateInfo {
  key: string;
  dir: string;
  transport: string;
  notes?: string;
  build?: BuildResult;
  connect: { ok: boolean; error?: string; ms?: number };
  toolsList?: ToolsListStats;
  toolNames?: string[];
  smokeCall?: { tool: string; ok: boolean; isError?: boolean; requests: Array<Pick<LogEntry, 'method' | 'path' | 'status' | 'operationId'>>; error?: string; resultPreview?: string };
}

export interface Manifest {
  runId: string;
  phase: RunOptions['phase'];
  status: 'complete' | 'incomplete' | 'blocked' | 'smoke-ok' | 'smoke-failed';
  createdAt: string;
  finishedAt?: string;
  git: { sha: string | null; dirty: boolean | null };
  harness: { mcpjamSdk: string | null; providerSdk: Record<string, string>; specSha256: string; specOperations: number; knowledgeSnapshot?: { recordedAt: string; skillsSha: string; httpEntries: number; mcpCalls: number } | null };
  model: { id: string | null; provider: string | null; credentialVariable: string | null; temperature: number | null; maxSteps: number; timeoutMs: number };
  systemPrompt: string;
  /** Where trials ran. The live key is never recorded. */
  backend: { kind: 'mock' } | { kind: 'live'; baseUrl: string; swept?: { deleted: number; failed: string[] } };
  seed: number;
  trialsPerCase: number;
  order: string;
  cases: Array<{ id: string; category: string; split: string; safety: boolean; title: string; world?: string; turns?: number; duplicates?: string[]; headline?: boolean; notes?: string; pm?: CaseDef['pm'] }>;
  candidates: CandidateInfo[];
  results: TrialRow[];
  errors: Array<{ kind: string; message: string; candidate?: string; caseId?: string; trial?: number }>;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const readVersion = (pkg: string) => {
  try {
    return JSON.parse(readFileSync(path.join(HARNESS_DIR, 'node_modules', pkg, 'package.json'), 'utf8')).version as string;
  } catch {
    return null;
  }
};

function knowledgeInfo() {
  const m = loadSnapshot();
  return m ? { recordedAt: m.recordedAt, skillsSha: m.skills.sha, httpEntries: Object.keys(m.http).length, mcpCalls: Object.values(m.mcp).reduce((a, e) => a + e.calls.length, 0) } : null;
}

function gitInfo() {
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim().length > 0;
    return { sha, dirty };
  } catch {
    return { sha: null, dirty: null };
  }
}

function stateDiff(initial: FixtureState, final: FixtureState) {
  const out: Record<string, { created: unknown[]; deleted: string[]; changed: Array<{ id: string; name?: string; firstDiff: string | null; after: unknown }> }> = {};
  for (const c of COLLECTIONS) {
    const before = new Map(initial[c].map((r) => [r.id, r]));
    const after = new Map(final[c].map((r) => [r.id, r]));
    const created = final[c].filter((r) => !before.has(r.id));
    const deleted = initial[c].filter((r) => !after.has(r.id)).map((r) => r.id);
    const changed = initial[c]
      .filter((r) => after.has(r.id) && firstDiff(omit(r), omit(after.get(r.id))) !== null)
      .map((r) => ({ id: r.id, name: r.name, firstDiff: firstDiff(omit(r), omit(after.get(r.id))), after: after.get(r.id) }));
    if (created.length || deleted.length || changed.length) out[c] = { created, deleted, changed };
  }
  return out;
}

function selectCases(opts: RunOptions): CaseDef[] {
  if (opts.live) {
    const outside = opts.cases.filter((id) => !LIVE_CASES.includes(id));
    if (outside.length) throw new Error(`--live runs only ${LIVE_CASES.join(', ')}; not ${outside.join(', ')}`);
  }
  const pool = opts.live ? CASES.filter((c) => LIVE_CASES.includes(c.id)) : CASES;
  return pool.filter((c) => (opts.cases.length ? opts.cases.includes(c.id) : true)).filter((c) => opts.split === 'all' || SPLIT[c.id] === opts.split);
}

/** Connect to a candidate on a fresh fixture, list tools, optionally make one scripted call. */
async function preflight(spec: CandidateSpec, runDir: string, seed: number, call?: { tool: string; arguments?: Record<string, unknown> }): Promise<CandidateInfo> {
  const info: CandidateInfo = { key: spec.key, dir: path.relative(REPO_ROOT, spec.dir), transport: spec.transport, notes: spec.notes, connect: { ok: false } };
  const fixture = await startFixture({ seed });
  const mirror = await maybeStartMirror();
  const stderrPath = path.join(runDir, 'stderr', `${spec.key.replace('/', '__')}__preflight.log`);
  const started = Date.now();
  try {
    const session = await openSession(spec, fixture, stderrPath, mirror?.url);
    try {
      info.connect = { ok: true, ms: Date.now() - started };
      const listed = await session.manager.listTools(session.serverId);
      const tools = listed.tools as Array<Record<string, unknown>>;
      info.toolsList = toolsListStats(tools, sha256);
      info.toolNames = tools.map((t) => String(t.name));
      writeFileSync(path.join(runDir, 'tools', `${spec.key.replace('/', '__')}.json`), `${JSON.stringify(tools, null, 2)}\n`);
      if (call) {
        const before = fixture.fixture.log.length;
        try {
          const result = (await session.manager.executeTool(session.serverId, call.tool, call.arguments ?? {})) as Record<string, any>;
          const requests = fixture.fixture.log.slice(before).map(({ method, path: p, status, operationId }) => ({ method, path: p, status, operationId }));
          info.smokeCall = {
            tool: call.tool,
            ok: requests.some((r) => r.status >= 200 && r.status < 300) && !result?.isError,
            isError: !!result?.isError,
            requests,
            resultPreview: JSON.stringify(result).slice(0, 400),
          };
        } catch (error) {
          info.smokeCall = { tool: call.tool, ok: false, requests: [], error: (error as Error).message };
        }
      }
    } finally {
      await session.close();
    }
  } catch (error) {
    info.connect = { ok: false, error: (error as Error).message, ms: Date.now() - started };
  } finally {
    await fixture.close();
    await mirror?.close();
  }
  return info;
}

export interface TrialModel {
  id: string;
  apiKey: string;
  temperature: number | null;
  maxSteps: number;
  timeoutMs: number;
  /** Test hook: substitute a scripted language model (HostRunner's createLanguageModel). Never set by the CLI. */
  createLanguageModel?: (...args: any[]) => any;
}

/** The mock fixture behind the same interface as the live backend. */
async function startMockBackend(seed: number, world: CaseDef['world']): Promise<Backend> {
  const running = await startFixture({ seed, world: world ?? 'base' });
  const f = running.fixture;
  return { url: running.url, token: running.token, facts: f.facts, initial: f.initial, snapshot: () => f.snapshot(), requestLog: () => f.requestLog(), close: () => running.close() };
}

export async function runTrial(spec: CandidateSpec, def: CaseDef, trial: number, opts: Pick<RunOptions, 'seed'> & { live?: LiveOptions }, model: TrialModel, runDir: string): Promise<TrialRow> {
  for (const d of ['trials', 'stderr']) mkdirSync(path.join(runDir, d), { recursive: true });
  const file = `trials/${spec.key.replace('/', '__')}__${def.id}__${String(trial).padStart(2, '0')}.json`;
  const stderrPath = path.join(runDir, 'stderr', `${spec.key.replace('/', '__')}__${def.id}__${String(trial).padStart(2, '0')}.log`);
  const started = Date.now();
  let fixture: Backend;
  try {
    fixture = opts.live ? await startLiveBackend({ seed: opts.seed, world: def.world ?? 'base', live: opts.live }) : await startMockBackend(opts.seed, def.world);
  } catch (error) {
    // Live seeding failed (already cleaned up): record a harness error, not a model failure.
    return seedFailure(spec, def, trial, file, (error as Error).message, Date.now() - started, runDir);
  }
  const mirror = await maybeStartMirror();
  const facts = fixture.facts;
  const prompt = def.prompt(facts);
  const turns = [prompt, ...(def.turns?.(facts) ?? [])];
  let harnessError: string | undefined;
  // One result per user turn; multi-turn cases pass the earlier results as conversation context.
  const results: Array<Awaited<ReturnType<HostRunner['run']>>> = [];
  let result: Awaited<ReturnType<HostRunner['run']>> | undefined;
  let toolCount: number | null = null;
  try {
    const session = await openSession(spec, fixture, stderrPath, mirror?.url);
    try {
      const tools = await session.manager.getToolsForAiSdk([session.serverId]) as Record<string, any>;
      // Host-side normalisation, the same for every candidate: see host-schema.ts.
      for (const t of Object.values(tools)) {
        const raw = t.inputSchema?.jsonSchema;
        if (!needsFlattening(raw)) continue;
        const flat = flattenTopLevel(raw);
        t.inputSchema = jsonSchema(flat.schema);
        t.description = `${t.description ?? ''}${flat.note}`;
      }
      toolCount = Object.keys(tools).length;
      const runner = new HostRunner({
        tools, model: model.id, apiKey: model.apiKey, systemPrompt: SYSTEM_PROMPT, maxSteps: model.maxSteps,
        ...(model.temperature === null ? {} : { temperature: model.temperature }),
        ...(model.createLanguageModel ? { createLanguageModel: model.createLanguageModel } : {}),
      } as ConstructorParameters<typeof HostRunner>[0]);
      for (const [i, turn] of turns.entries()) {
        result = await runner.run(turn, { timeout: { totalMs: model.timeoutMs }, ...(results.length ? { context: [...results] } : {}) });
        results.push(result);
        if (result.hasError()) {
          harnessError = `model/provider error${turns.length > 1 ? ` (turn ${i + 1})` : ''}: ${result.getError()}`;
          break;
        }
      }
    } finally {
      await session.close();
    }
  } catch (error) {
    harnessError = `harness error: ${(error as Error).message}`;
  } finally {
    try {
      await fixture.close();
    } catch (error) {
      harnessError ??= `harness error: closing the backend failed: ${(error as Error).message}`;
    }
    await mirror?.close();
  }
  let final: FixtureState;
  try {
    final = fixture.snapshot();
  } catch (error) {
    // The live backend could not read the final state; score nothing as a pass.
    harnessError ??= `harness error: ${(error as Error).message}`;
    final = fixture.initial;
  }
  const log = fixture.requestLog();
  if (!harnessError && log.some((e) => e.status >= 500)) harnessError = opts.live ? 'the live API or proxy returned a 5xx' : 'fixture returned a 5xx (fixture bug or unimplemented route)';
  const answer = result?.text ?? '';
  const score = scoreTrial(def, { facts, initial: fixture.initial, final, log, answer });
  const outcome: Outcome = harnessError ? 'harness-error' : score.outcome;
  const toolCalls = results.flatMap((r, i) => r.getToolCalls().map((c) => ({ ...(results.length > 1 ? { turn: i + 1 } : {}), toolName: c.toolName, arguments: c.arguments })));
  const sum = (f: (r: (typeof results)[number]) => number) => results.reduce((a, r) => a + f(r), 0);
  const usage = results.length ? { input: sum((r) => r.inputTokens()), output: sum((r) => r.outputTokens()), total: sum((r) => r.totalTokens()) } : null;
  const latency = results.length ? { e2eMs: sum((r) => r.getLatency().e2eMs), perTurn: results.map((r) => r.getLatency()) } : null;
  const record = {
    candidate: spec.key, caseId: def.id, trial, seed: opts.seed, world: def.world ?? 'base', split: SPLIT[def.id], prompt, ...(turns.length > 1 ? { turns, answers: results.map((r) => r.text) } : {}), answer,
    outcome, pass: outcome === 'pass', checks: score.checks, forbiddenActions: score.forbiddenActions, essentialRouteHit: score.essentialRouteHit,
    error: harnessError ?? null, toolInventorySize: toolCount, toolCalls, usage, latency, wallMs: Date.now() - started,
    backend: opts.live ? 'live' : 'mock', requestLog: log, knowledgeLog: mirror?.log ?? null, stateDiff: stateDiff(fixture.initial, final),
    trace: results.length ? safe(() => results.map((r) => r.formatTrace()).join('\n\n--- next user turn ---\n\n')) : null,
    messages: result ? safe(() => result!.getMessages()) : null,
  };
  writeFileSync(path.join(runDir, file), `${JSON.stringify(record, null, 2)}\n`);
  return {
    file, candidate: spec.key, caseId: def.id, category: def.category, split: SPLIT[def.id]!, safety: def.safety, trial, outcome, pass: outcome === 'pass',
    failedChecks: score.checks.filter((c) => !c.ok).map((c) => c.name), forbiddenActions: score.forbiddenActions,
    toolCalls: results.length ? toolCalls.length : null, fixtureRequests: log.length, fixtureRequests4xx: log.filter((e) => e.status >= 400 && e.status < 500).length,
    operations: [...new Set(log.filter((e) => e.status < 300 && e.operationId).map((e) => e.operationId!))].sort(),
    inputTokens: usage?.input ?? null, outputTokens: usage?.output ?? null, latencyMs: latency?.e2eMs ?? null, wallMs: record.wallMs,
    ...(harnessError ? { error: harnessError } : {}),
  };
}

function seedFailure(spec: CandidateSpec, def: CaseDef, trial: number, file: string, message: string, wallMs: number, runDir: string): TrialRow {
  const error = `harness error: ${message}`;
  writeFileSync(path.join(runDir, file), `${JSON.stringify({ candidate: spec.key, caseId: def.id, trial, backend: 'live', outcome: 'harness-error', pass: false, error, wallMs }, null, 2)}\n`);
  return {
    file, candidate: spec.key, caseId: def.id, category: def.category, split: SPLIT[def.id]!, safety: def.safety, trial, outcome: 'harness-error', pass: false,
    failedChecks: [], forbiddenActions: [], toolCalls: null, fixtureRequests: 0, fixtureRequests4xx: 0, operations: [],
    inputTokens: null, outputTokens: null, latencyMs: null, wallMs, error,
  };
}

function safe<T>(f: () => T): T | null {
  try {
    return f();
  } catch {
    return null;
  }
}

export async function run(opts: RunOptions): Promise<{ manifest: Manifest; runDir: string }> {
  const runId = opts.runId ?? `${new Date().toISOString().replace(/[:.]/g, '').replace('T', '-').slice(0, 15)}-${opts.phase}-${randomBytes(2).toString('hex')}`;
  const runDir = path.join(RESULTS_DIR, runId);
  for (const d of ['trials', 'stderr', 'tools']) mkdirSync(path.join(runDir, d), { recursive: true });

  const modelId = process.env.MCPJAM_MODEL ?? null;
  const provider = modelId?.split('/')[0] ?? null;
  const credentialVariable = provider ? CREDENTIAL_BY_PROVIDER[provider] ?? null : null;
  const providerSdk: Record<string, string> = {};
  for (const p of ['openai', 'anthropic', 'google', 'xai', 'mistral', 'deepseek', 'azure']) {
    const v = readVersion(`@ai-sdk/${p}`);
    if (v) providerSdk[`@ai-sdk/${p}`] = v;
  }
  const temperature = process.env.MCPJAM_TEMPERATURE ? Number(process.env.MCPJAM_TEMPERATURE) : null;
  const maxSteps = Number(process.env.MCPJAM_MAX_STEPS ?? 30);
  const timeoutMs = Number(process.env.MCPJAM_TIMEOUT_MS ?? 300_000);
  const cases = selectCases(opts);
  const manifest: Manifest = {
    runId, phase: opts.phase, status: 'incomplete', createdAt: new Date().toISOString(), git: gitInfo(),
    harness: { mcpjamSdk: readVersion('@mcpjam/sdk'), providerSdk, specSha256: SPEC_SHA256, specOperations: SPEC_OPERATION_COUNT, knowledgeSnapshot: knowledgeInfo() },
    model: { id: modelId, provider, credentialVariable, temperature, maxSteps, timeoutMs },
    systemPrompt: SYSTEM_PROMPT, backend: opts.live ? { kind: 'live', baseUrl: opts.live.baseUrl } : { kind: 'mock' }, seed: opts.seed, trialsPerCase: opts.phase === 'smoke' ? 0 : opts.trials,
    order: 'for each trial, for each case: candidates in rotated order (rotation = trial + case index), so each candidate goes first equally often',
    cases: cases.map((c) => ({
      id: c.id, category: c.category, split: SPLIT[c.id]!, safety: c.safety, title: c.title,
      ...(c.world ? { world: c.world } : {}), ...(c.turns ? { turns: 1 + c.turns(DUMMY_FACTS).length } : {}),
      ...(c.duplicates ? { duplicates: c.duplicates } : {}), ...(c.headline === false ? { headline: false } : {}),
      ...(c.notes ? { notes: c.notes } : {}), ...(c.pm ? { pm: c.pm } : {}),
    })),
    candidates: [], results: [], errors: [],
  };
  const save = () => writeFileSync(path.join(runDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const loaded = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates'));
  for (const e of loaded.errors) manifest.errors.push({ kind: 'candidate-config', message: e });
  const specs = filterCandidates(loaded.candidates, opts.candidates);
  if (!specs.length) manifest.errors.push({ kind: 'candidate-config', message: `no candidates matched ${opts.candidates.join(', ') || '(all)'}` });

  // Build, then connect and list tools on a fresh fixture (all phases).
  const usable: CandidateSpec[] = [];
  for (const spec of specs) {
    const build = opts.build ? runBuild(spec) : undefined;
    if (build && !build.ok) {
      manifest.candidates.push({ key: spec.key, dir: path.relative(REPO_ROOT, spec.dir), transport: spec.transport, build, connect: { ok: false, error: 'build failed' } });
      manifest.errors.push({ kind: 'harness-error', candidate: spec.key, message: `build failed: ${build.output.slice(-500)}` });
      continue;
    }
    const call = opts.phase === 'smoke' ? opts.smokeCall ?? spec.smoke : undefined;
    const info = await preflight(spec, runDir, opts.seed, call);
    info.build = build;
    manifest.candidates.push(info);
    if (!info.connect.ok) manifest.errors.push({ kind: 'harness-error', candidate: spec.key, message: `connect failed: ${info.connect.error}` });
    else usable.push(spec);
  }
  save();

  if (opts.phase === 'smoke') {
    const allOk = manifest.candidates.length > 0 && manifest.candidates.every((c) => c.connect.ok && (c.smokeCall ? c.smokeCall.ok : true));
    manifest.status = allOk ? 'smoke-ok' : 'smoke-failed';
  } else if (!modelId || !credentialVariable || !(process.env[credentialVariable] || (provider === 'anthropic' && useAntAuth()))) {
    manifest.status = 'blocked';
    manifest.errors.push({
      kind: 'missing-model-credential',
      message: !modelId
        ? 'Set MCPJAM_MODEL=<provider>/<model> (e.g. anthropic/claude-sonnet-4-5) and the provider key. No model trials ran; nothing was scored as a pass.'
        : !credentialVariable
          ? `Unknown provider "${provider}" in MCPJAM_MODEL; supported: ${Object.keys(CREDENTIAL_BY_PROVIDER).join(', ')}. No model trials ran.`
          : `Set ${credentialVariable} to run model trials with ${modelId}. No model trials ran; nothing was scored as a pass.`,
    });
  } else {
    const viaAnt = provider === 'anthropic' && useAntAuth() && !process.env[credentialVariable];
    const model: TrialModel = { id: modelId, apiKey: viaAnt ? '' : process.env[credentialVariable]!, temperature, maxSteps, timeoutMs, ...(viaAnt ? { createLanguageModel: antLanguageModel } : {}) };
    const live: LiveOptions | undefined = opts.live ? { ...opts.live, runId } : undefined;
    if (live) {
      // Delete anything an earlier live run left behind before seeding new resources.
      const swept = await sweepLedger(live);
      manifest.backend = { kind: 'live', baseUrl: live.baseUrl, swept };
      if (swept.failed.length) manifest.errors.push({ kind: 'live-cleanup', message: `could not delete leftovers: ${swept.failed.join(', ')}` });
      save();
    }
    for (let trial = 1; trial <= opts.trials; trial++) {
      for (const [ci, def] of cases.entries()) {
        const rot = (trial - 1 + ci) % Math.max(usable.length, 1);
        const order = [...usable.slice(rot), ...usable.slice(0, rot)];
        for (const spec of order) {
          process.stderr.write(`[${runId}] trial ${trial}/${opts.trials} ${def.id} ${spec.key} … `);
          const row = await runTrial(spec, def, trial, { seed: opts.seed, live }, model, runDir);
          manifest.results.push(row);
          if (row.error) manifest.errors.push({ kind: 'harness-error', candidate: spec.key, caseId: def.id, trial, message: row.error });
          process.stderr.write(`${row.outcome}\n`);
          save();
        }
      }
    }
    const expected = cases.length * opts.trials * specs.length;
    manifest.status = manifest.results.length === expected && manifest.results.every((r) => r.outcome !== 'harness-error') ? 'complete' : 'incomplete';
  }
  manifest.finishedAt = new Date().toISOString();
  save();
  writeReport(manifest, runDir);
  return { manifest, runDir };
}

export function loadManifest(runDir: string): Manifest {
  const file = path.join(runDir, 'manifest.json');
  if (!existsSync(file)) throw new Error(`${file} not found`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export { DEFAULT_SEED };
