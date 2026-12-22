#!/usr/bin/env node
/**
 * Usage (from experiments/mcp-arch/harness):
 *   tsx src/cli.ts validate
 *   tsx src/cli.ts build   [--candidate v2 ...]
 *   tsx src/cli.ts smoke   [--candidate v2 ...] [--call <tool> --args '<json>'] [--no-build]
 *   tsx src/cli.ts pilot   [--candidate ...] [--cases W01,R03] [--split dev|held-out|all] [--trials 2]
 *   tsx src/cli.ts compare --trials N [--candidate ...] [--cases ...] [--split ...]
 *   (pilot/compare) --live   run LIVE_CASES against the real API: VAPI_LIVE_TOKEN (test org key), VAPI_LIVE_BASE_URL (default https://api.vapi.ai)
 *   tsx src/cli.ts report  <results/run-id>
 *   tsx src/cli.ts fixture [--seed 1] [--world base|pm|e2e|knowledge]   # start a fixture and print URL/token, for poking by hand
 */
import path from 'node:path';
import { startFixture } from './fixture/fixture.js';
import { DEFAULT_SEED } from './fixture/world.js';
import { writeReport } from './report.js';
import { filterCandidates, loadCandidates } from './runner/candidates.js';
import { EXPERIMENT_DIR, loadManifest, RESULTS_DIR, run, type RunOptions } from './runner/run.js';
import { runBuild } from './runner/session.js';
import { liveOptionsFromEnv } from './live/env.js';

const argv = process.argv.slice(2);
const command = argv[0];
const flags = new Map<string, string[]>();
const positional: string[] = [];
for (let i = 1; i < argv.length; i++) {
  const a = argv[i]!;
  if (a.startsWith('--')) {
    const next = argv[i + 1];
    const value = next !== undefined && !next.startsWith('--') ? (i++, next) : 'true';
    flags.set(a.slice(2), [...(flags.get(a.slice(2)) ?? []), value]);
  } else positional.push(a);
}
const flag = (k: string) => flags.get(k)?.at(-1);
const list = (k: string) => (flags.get(k) ?? []).flatMap((v) => v.split(',')).map((s) => s.trim()).filter(Boolean);

async function main() {
  switch (command) {
    case 'validate': {
      const { candidates, errors } = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates'));
      for (const c of candidates) console.log(`ok   ${c.key} (${c.transport}) ${path.relative(process.cwd(), c.file)}`);
      for (const e of errors) console.log(`warn ${e}`);
      process.exitCode = errors.some((e) => !e.includes('(skipped)')) ? 1 : 0;
      return;
    }
    case 'build': {
      const { candidates } = loadCandidates(path.join(EXPERIMENT_DIR, 'candidates'));
      for (const spec of filterCandidates(candidates, list('candidate'))) {
        const r = runBuild(spec);
        console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${spec.key} ${r.skipped ? '(no build step)' : `${r.ms} ms`}`);
        if (!r.ok) console.log(r.output);
      }
      return;
    }
    case 'smoke':
    case 'pilot':
    case 'compare': {
      const trials = Number(flag('trials') ?? (command === 'pilot' ? 2 : command === 'compare' ? NaN : 0));
      if (command === 'compare' && (!Number.isInteger(trials) || trials < 2)) throw new Error('compare needs --trials N (N ≥ 2; the plan says at least 5)');
      const call = flag('call');
      const opts: RunOptions = {
        phase: command,
        trials,
        candidates: list('candidate'),
        cases: list('cases'),
        split: (flag('split') ?? 'all') as RunOptions['split'],
        seed: Number(flag('seed') ?? DEFAULT_SEED),
        build: flag('no-build') !== 'true',
        ...(call ? { smokeCall: { tool: call, arguments: JSON.parse(flag('args') ?? '{}') } } : {}),
        ...(flag('run-id') ? { runId: flag('run-id') } : {}),
        ...(flag('live') === 'true' ? { live: liveOptionsFromEnv(process.env, path.join(RESULTS_DIR, 'live-ledger.json')) } : {}),
      };
      if (opts.live && command === 'smoke') throw new Error('--live applies to pilot and compare; smoke always uses the mock');
      const { manifest, runDir } = await run(opts);
      console.log(JSON.stringify({
        runId: manifest.runId, status: manifest.status, output: path.relative(process.cwd(), runDir),
        candidates: manifest.candidates.map((c) => ({ key: c.key, connect: c.connect.ok, tools: c.toolsList?.toolCount, toolsListTokens: c.toolsList?.tokens, modelFacingTokens: c.toolsList?.modelFacingTokens, toolsListBytes: c.toolsList?.bytes, smokeCall: c.smokeCall })),
        trials: manifest.results.length,
        errors: manifest.errors,
      }, null, 2));
      if (!['complete', 'smoke-ok'].includes(manifest.status)) process.exitCode = 2;
      return;
    }
    case 'report': {
      const dir = path.resolve(positional[0] ?? '');
      const m = loadManifest(dir.startsWith(RESULTS_DIR) || positional[0]?.includes('/') ? dir : path.join(RESULTS_DIR, positional[0] ?? ''));
      writeReport(m, path.join(RESULTS_DIR, m.runId));
      console.log(path.join(RESULTS_DIR, m.runId, 'report.md'));
      return;
    }
    case 'fixture': {
      const f = await startFixture({ seed: Number(flag('seed') ?? DEFAULT_SEED), world: (['pm', 'e2e', 'knowledge', 'providers'] as const).find((w) => w === flag('world')) ?? 'base' });
      console.log(JSON.stringify({ VAPI_BASE_URL: f.url, VAPI_TOKEN: f.token, controlHeader: { 'x-fixture-control': f.controlToken }, control: [`${f.url}/__fixture/state`, `${f.url}/__fixture/log`, `${f.url}/__fixture/facts`] }, null, 2));
      console.error('fixture running; Ctrl-C to stop');
      process.on('SIGINT', () => f.close().then(() => process.exit(0)));
      return;
    }
    default:
      console.error('commands: validate | build | smoke | pilot | compare | report | fixture (see src/cli.ts header)');
      process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exitCode = 1;
  })
  .finally(() => {
    // The MCPJam client leaves ~30 s timers behind after disconnect (no processes or sockets);
    // exit explicitly once every session and fixture is closed. `fixture` keeps running.
    if (command !== 'fixture') process.exit();
  });
