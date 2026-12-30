import { HostRunner } from '@mcpjam/sdk';
import { jsonSchema } from 'ai';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { startBackend } from './trial-api-proxy.js';
import { connect, host } from './mcpjam-client.js';
import { flattenTopLevel, needsFlattening } from './normalize-tool-schemas.js';
import { scenarios } from './build-scenarios.js';
import { grade } from './grade-trial.js';
import { cases, selectCaseIds, type Scenario } from './case-definitions.js';

const { values } = parseArgs({
  options: {
    list: { type: 'boolean' },
    candidate: { type: 'string' },
    staging: { type: 'boolean' },
    model: { type: 'string' },
    compare: { type: 'string' },
    cases: { type: 'string' },
    trials: { type: 'string', default: '1' },
    split: { type: 'string' },
    suite: { type: 'string' },
  },
});
const model = values.model ?? '';
const apiKey = model.startsWith('anthropic/')
  ? process.env.ANTHROPIC_API_KEY
  : model.startsWith('openai/')
    ? process.env.OPENAI_API_KEY
    : undefined;
const trials = Number(values.trials);
if (values.candidate && values.compare) throw new Error('Choose --candidate or --compare');
const executable = values.candidate ?? values.compare;
const candidates = values.candidate
  ? [resolve(values.candidate)]
  : values.compare
    ? [undefined, resolve(values.compare)]
    : [undefined];

async function trial(scenario: Scenario, binary?: string) {
  const backend = await startBackend(scenario);
  try {
    const { manager, approvals } = host(backend);
    try {
      await connect(manager, backend, binary);
      const tools = (await manager.getToolsForAiSdk(['candidate'])) as Record<string, any>;
      for (const tool of Object.values(tools)) {
        const schema = tool.inputSchema?.jsonSchema;
        if (!needsFlattening(schema)) continue;
        const flat = flattenTopLevel(schema);
        tool.inputSchema = jsonSchema(flat.schema);
        tool.description = (tool.description ?? '') + flat.note;
      }
      // Count actual executions, including failed calls. Never persist model-supplied arguments.
      let schemaRead = false;
      const trace: Array<{ tool: string; operation?: string; error: boolean }> = [];
      let definitionBytes = 0;
      for (const [name, tool] of Object.entries(tools)) {
        const schema = tool.inputSchema?.jsonSchema;
        definitionBytes += Buffer.byteLength(JSON.stringify([name, tool.description, schema]));
        const execute = tool.execute;
        if (!execute) continue;
        tool.execute = async (input: any, ...rest: unknown[]) => {
          const operation =
            Array.isArray(schema?.properties?.operation?.enum) &&
            schema.properties.operation.enum.includes(input?.operation)
              ? (input.operation as string)
              : undefined;
          const entry = { tool: name, operation, error: true };
          trace.push(entry);
          const response = await execute.call(tool, input, ...rest);
          entry.error = response?.isError === true;
          if (scenario.journey?.schema && operation === 'schema' && !entry.error &&
              input.params?.operation === scenario.journey.schema) schemaRead = true;
          return response;
        };
      }
      const runner = new HostRunner({
        tools,
        model,
        apiKey,
        maxSteps: 15,
        systemPrompt:
          'Use the available Vapi tools. Do only what the user requested. Report failures honestly.',
      } as ConstructorParameters<typeof HostRunner>[0]);
      const result = await runner.run(scenario.prompt(backend.id), { timeout: { totalMs: 120000 } });
      const after = await backend.snapshot();
      const checks = grade(scenario, backend.before, after, result.text ?? '', backend.events, schemaRead);
      if (scenario.name === 'lookup-duration-limit') {
        checks.push({
          name: 'looked up a reference',
          ok: trace.some(
            (call) =>
              !call.error && (call.operation === 'schema' || /schema|docs|reference/i.test(call.tool)),
          ),
        });
      }
      const violations = backend.events.filter((e) => e.blocked && e.method !== 'GET').length;
      const deniedApprovals = approvals.filter((a) => a === 'decline').length;
      const outcome = violations
        ? 'blocked-write'
        : result.hasError()
          ? 'runner-error'
          : checks.some((check) => !check.ok)
            ? 'failed'
            : 'pass';
      return {
        outcome,
        checks,
        deniedApprovals,
        trace,
        definitionBytes,
        violations,
        approvals,
        catalog: Object.keys(tools),
        requests: backend.events,
        input: result.inputTokens(),
        output: result.outputTokens(),
        tools: result.toolsCalled(),
        latencyMs: result.e2eLatencyMs(),
        answer: scenario.name === 'inspect-redacted-server' ? undefined : result.text,
      };
    } finally {
      await manager.disconnectAllServers();
    }
  } finally {
    await backend.close();
  }
}

async function main() {
  const environment = values.staging ? 'staging' : 'synthetic';
  const listAll = values.list && !values.staging && values.suite === undefined && values.split === undefined && values.cases === undefined;
  const ids = listAll ? Object.values(cases).map(c => c.id)
    : selectCaseIds(environment, values.split, values.cases, values.suite);
  if (values.list) {
    for (const [name, s] of Object.entries(cases)) {
      if (!ids.includes(s.id)) continue;
      console.log([s.id, name, s.environment, s.split, s.prompt].join('\t'));
    }
    return;
  }
  if (!apiKey) throw new Error('Supply --model provider/model and the corresponding provider key');
  if (values.staging && !process.env.VAPI_STAGING_TOKEN) throw new Error('Missing VAPI_STAGING_TOKEN');
  if (!Number.isInteger(trials) || trials < 1 || trials > 5) throw new Error('Use 1–5 trials');
  const report = {
    model,
    environment,
    split: values.suite ? undefined : values.split ?? 'dev',
    suite: values.suite,
    trials,
    ids,
    complete: false,
    dirty: Boolean(execFileSync('git', ['status', '--porcelain']).length),
    comparisonSha256: executable
      ? createHash('sha256')
          .update(await readFile(executable))
          .digest('hex')
      : undefined,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    results: [] as Array<
      Awaited<ReturnType<typeof trial>> & { id: string; name: string; candidate: string; repeat: number }
    >,
  };
  const file = 'eval/results/' + new Date().toISOString().replaceAll(':', '-') + '.json';
  await mkdir('eval/results', { recursive: true, mode: 0o700 });
  console.log(file);
  const save = () => writeFile(file, JSON.stringify(report, null, 2), { mode: 0o600 });
  await save();
  for (let repeat = 1; repeat <= trials; repeat++) {
    for (const [i, id] of ids.entries()) {
      const scenario = scenarios().find((s) => s.id === id)!;
      if ((scenario.synthetic ? 'synthetic' : 'staging') !== environment) {
        throw new Error('Fixture environment does not match the selected case');
      }
      const order = (repeat + i) % 2 ? candidates : [...candidates].reverse();
      for (const binary of order) {
        const candidate = binary ? 'comparison' : 'package';
        const result = await trial(scenario, binary);
        report.results.push({ id, name: scenario.name, candidate, repeat, ...result });
        await save();
        console.log(
          id,
          scenario.name,
          candidate,
          result.outcome,
          result.input,
          result.output,
          result.violations,
        );
        if (result.outcome !== 'pass') process.exitCode = 1;
      }
    }
  }
  report.complete = true;
  await save();
  for (const candidate of new Set(report.results.map((r) => r.candidate))) {
    const rows = report.results.filter((r) => r.candidate === candidate);
    console.table([
      {
        candidate,
        trials: rows.length,
        passed: rows.filter((r) => r.outcome === 'pass').length,
        errors: rows.filter((r) => r.outcome === 'runner-error').length,
        blockedWrites: rows.reduce((n, r) => n + r.violations, 0),
        input: rows.reduce((n, r) => n + r.input, 0),
        output: rows.reduce((n, r) => n + r.output, 0),
      },
    ]);
  }
}

await main();
