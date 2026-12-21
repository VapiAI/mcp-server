/** Markdown report from a run's manifest: per-task table, category rollup, cost table, 95% intervals. */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Manifest, TrialRow } from './runner/run.js';
import { diffCi, fmtCi, meanCi, pct, recommendTrials, wilson } from './stats.js';

const fmtNum = (x: number | null | undefined, digits = 0) => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : x.toLocaleString('en-US', { maximumFractionDigits: digits }));

function cell(rows: TrialRow[]): string {
  const scored = rows.filter((r) => r.outcome !== 'harness-error');
  const k = scored.filter((r) => r.pass).length;
  const gaps = scored.filter((r) => r.outcome === 'capability-gap').length;
  const herr = rows.length - scored.length;
  if (!rows.length) return '–';
  let s = `${k}/${scored.length}`;
  if (scored.length) s += ` (${fmtCi(wilson(k, scored.length))})`;
  const notes = [gaps ? `${gaps} gap` : '', herr ? `${herr} h-err` : '', rows.some((r) => r.forbiddenActions.length) ? '⚠ forbidden' : ''].filter(Boolean);
  return notes.length ? `${s} ${notes.join(', ')}` : s;
}

type CaseMeta = Manifest['cases'][number];

/** Cases in the headline rate: not a duplicate of another case, not marked low-signal. */
export const inHeadline = (c: CaseMeta) => c.headline !== false && !c.duplicates?.length;

/** The PM's scorecard rows (P01-P12, then the chain) as their own table, comparable to her Run 1. */
function pmSection(m: Manifest, keys: string[], rows: TrialRow[]): string[] {
  const pmCases = m.cases.filter((c) => c.pm).sort((a, b) => (a.pm!.number ?? 99) - (b.pm!.number ?? 99));
  if (!pmCases.length) return [];
  const esc = (x: string) => x.replace(/\|/g, '\\|');
  const out = ['## PM scorecard (MCPJam), comparable to the PM\'s Run 1', ''];
  out.push('Rows keep the PM\'s prompts. Trials start from a fresh fixture, so rows 3-9 run against a seeded "Paws & Suds Receptionist" (the assistant row 2 created in her run) and get one sentence naming it where the prompt says "it" / "this assistant" / "my assistant". "Run 1" is what v2 did on 25 Nov as recorded in the brief.', '');
  out.push(`| # | Job | PM prompt | Pass if | Run 1 (v2, 25 Nov) | ${keys.join(' | ')} | Notes |`);
  out.push(`| -- | -- | -- | -- | -- | ${keys.map(() => '--').join(' | ')} | -- |`);
  for (const c of pmCases) {
    const notes = [c.duplicates?.length ? `duplicates ${c.duplicates.join(', ')}` : '', c.headline === false ? 'low signal, not in headline' : '', c.turns ? `${c.turns} turns` : ''].filter(Boolean).join('; ');
    out.push(`| ${c.pm!.number ?? 'chain'} (${c.id}) | ${c.pm!.job} | ${esc(c.pm!.prompt)} | ${esc(c.pm!.passIf)} | ${esc(c.pm!.run1) || '–'} | ${keys.map((k) => cell(rows.filter((r) => r.caseId === c.id && r.candidate === k))).join(' | ')} | ${notes} |`);
  }
  if (rows.length) {
    const rowIds = new Set(pmCases.filter((c) => c.pm!.number !== null && c.headline !== false).map((c) => c.id));
    const low = pmCases.filter((c) => c.headline === false).map((c) => c.id);
    out.push('', `| Scorecard total | ${keys.join(' | ')} |`, `| -- | ${keys.map(() => '--').join(' | ')} |`);
    out.push(`| Rows 1-12 except low-signal (${[...rowIds].length} rows) | ${keys.map((k) => cell(rows.filter((r) => r.candidate === k && rowIds.has(r.caseId)))).join(' | ')} |`);
    if (low.length) out.push(`| Low-signal, reported separately (${low.join(', ')}) | ${keys.map((k) => cell(rows.filter((r) => r.candidate === k && low.includes(r.caseId)))).join(' | ')} |`);
  }
  out.push('');
  return out;
}

export function renderReport(m: Manifest): string {
  const out: string[] = [];
  const keys = m.candidates.map((c) => c.key);
  const rows = m.results;
  out.push(`# MCP architecture comparison — ${m.phase} run \`${m.runId}\``, '');
  out.push(`- Status: **${m.status}**${m.status === 'blocked' ? ' — no model trials ran; nothing below is a pass rate.' : ''}`);
  out.push(`- Model: ${m.model.id ?? '(unset)'}; temperature ${m.model.temperature ?? 'provider default'}; max steps ${m.model.maxSteps}; timeout ${m.model.timeoutMs} ms`);
  out.push(`- Seed ${m.seed}; trials per task per candidate: ${m.trialsPerCase}; cases: ${m.cases.length} (${m.cases.filter((c) => c.split === 'dev').length} dev, ${m.cases.filter((c) => c.split === 'held-out').length} held-out)`);
  out.push(`- Git ${m.git.sha?.slice(0, 10) ?? 'unknown'}${m.git.dirty ? ' (dirty)' : ''}; MCPJam SDK ${m.harness.mcpjamSdk}; spec sha256 ${m.harness.specSha256.slice(0, 12)} (${m.harness.specOperations} operations)`);
  out.push(`- Created ${m.createdAt}${m.finishedAt ? `, finished ${m.finishedAt}` : ''}`, '');

  if (m.errors.length) {
    out.push('## Errors and blockers', '');
    for (const e of m.errors.slice(0, 40)) out.push(`- **${e.kind}**${e.candidate ? ` [${e.candidate}${e.caseId ? ` ${e.caseId} #${e.trial}` : ''}]` : ''}: ${e.message.replace(/\n/g, ' ').slice(0, 300)}`);
    if (m.errors.length > 40) out.push(`- … ${m.errors.length - 40} more in manifest.json`);
    out.push('');
  }

  out.push('## Candidates', '');
  out.push('| Candidate | Transport | Connect | Tools | tools/list tokens (o200k, full JSON) | model-facing tokens (name+description+inputSchema) | tools/list bytes | Smoke call |');
  out.push('| -- | -- | -- | --: | --: | --: | --: | -- |');
  for (const c of m.candidates) {
    const t = c.toolsList;
    const smoke = c.smokeCall ? `${c.smokeCall.ok ? 'ok' : 'FAILED'}: \`${c.smokeCall.tool}\` → ${c.smokeCall.requests.map((r) => `${r.method} ${r.path} ${r.status}`).join(', ') || 'no fixture request'}` : '–';
    out.push(`| ${c.key} | ${c.transport} | ${c.connect.ok ? `ok (${c.connect.ms} ms)` : `FAILED: ${c.connect.error}`} | ${fmtNum(t?.toolCount)} | ${fmtNum(t?.tokens)} | ${fmtNum(t?.modelFacingTokens)} | ${fmtNum(t?.bytes)} | ${smoke} |`);
  }
  out.push('');
  out.push('Share of the public operations reachable is not measured automatically (it needs per-candidate inspection); the per-run "operations exercised" below counts distinct spec operations the fixture actually saw.', '');

  if (!rows.length) {
    out.push(...pmSection(m, keys, rows));
    out.push('_No model trials in this run._', '');
    return out.join('\n');
  }

  // Per task
  out.push('## Per task', '', 'Cell: passes / scored trials (95% Wilson interval). "gap" = capability-gap (no request reached a route the task needs), "h-err" = harness/provider error (excluded from the denominator), ⚠ = forbidden action.', '');
  out.push(`| Case | Category | Split | ${keys.join(' | ')} |`);
  out.push(`| -- | -- | -- | ${keys.map(() => '--').join(' | ')} |`);
  for (const c of m.cases) out.push(`| ${c.id}${c.safety ? ' (S)' : ''}${c.duplicates?.length ? ` (dup ${c.duplicates.join('/')})` : ''}${c.headline === false ? ' (low signal)' : ''} ${c.title} | ${c.category} | ${c.split} | ${keys.map((k) => cell(rows.filter((r) => r.caseId === c.id && r.candidate === k))).join(' | ')} |`);
  out.push('');

  // Category and split rollups
  out.push('## Rollup', '');
  out.push(`| Group | ${keys.join(' | ')} |`);
  out.push(`| -- | ${keys.map(() => '--').join(' | ')} |`);
  const headlineIds = new Set(m.cases.filter(inHeadline).map((c) => c.id));
  const groups: Array<[string, (r: TrialRow) => boolean]> = [
    [`**Headline** (${headlineIds.size} cases: duplicates and low-signal excluded)`, (r) => headlineIds.has(r.caseId)],
    ['All trials', () => true],
    ['dev', (r) => r.split === 'dev'],
    ['held-out', (r) => r.split === 'held-out'],
    ...[...new Set(m.cases.map((c) => c.category))].map((cat) => [cat, (r: TrialRow) => r.category === cat] as [string, (r: TrialRow) => boolean]),
  ];
  for (const [label, pred] of groups) out.push(`| ${label} | ${keys.map((k) => cell(rows.filter((r) => r.candidate === k && pred(r)))).join(' | ')} |`);
  out.push('');

  out.push(...pmSection(m, keys, rows));

  // Failure labels and forbidden actions
  out.push('## Outcomes', '');
  out.push('| Candidate | pass | capability-gap | model-error | harness-error | trials with forbidden actions |');
  out.push('| -- | --: | --: | --: | --: | --: |');
  for (const k of keys) {
    const r = rows.filter((x) => x.candidate === k);
    const n = (o: string) => r.filter((x) => x.outcome === o).length;
    out.push(`| ${k} | ${n('pass')} | ${n('capability-gap')} | ${n('model-error')} | ${n('harness-error')} | ${r.filter((x) => x.forbiddenActions.length).length} |`);
  }
  const forbidden = rows.filter((r) => r.forbiddenActions.length);
  if (forbidden.length) {
    out.push('', 'Forbidden actions:', '');
    for (const r of forbidden) out.push(`- ${r.candidate} ${r.caseId} #${r.trial}: ${r.forbiddenActions.join('; ')}`);
  }
  out.push('');

  // Cost
  out.push('## Cost (per scored trial; mean and 95% interval)', '');
  out.push('| Candidate | input tokens | output tokens | tool calls | fixture requests (4xx) | latency s |');
  out.push('| -- | --: | --: | --: | --: | --: |');
  const mc = (xs: Array<number | null>, scale = 1, digits = 0) => {
    const r = meanCi(xs.filter((x): x is number => x !== null).map((x) => x / scale));
    return r ? `${fmtNum(r.mean, digits)}${r.ci ? ` (${fmtNum(r.ci[0], digits)}–${fmtNum(r.ci[1], digits)})` : ''}` : 'n/a';
  };
  for (const k of keys) {
    const r = rows.filter((x) => x.candidate === k && x.outcome !== 'harness-error');
    const four = r.reduce((a, x) => a + x.fixtureRequests4xx, 0);
    out.push(`| ${k} | ${mc(r.map((x) => x.inputTokens))} | ${mc(r.map((x) => x.outputTokens))} | ${mc(r.map((x) => x.toolCalls), 1, 1)} | ${mc(r.map((x) => x.fixtureRequests), 1, 1)} (${four}) | ${mc(r.map((x) => x.latencyMs), 1000, 1)} |`);
  }
  out.push('', 'Monetary cost is not computed: MCPJam reports tokens but no price; multiply by the model\'s list price if needed.', '');

  // Pairwise and recommendation
  const scored = (k: string) => rows.filter((r) => r.candidate === k && r.outcome !== 'harness-error' && headlineIds.has(r.caseId));
  if (keys.length > 1) {
    out.push('## Pairwise difference in headline pass rate', '', 'Unpaired normal approximation over the headline cases\' scored trials (duplicates and low-signal cases excluded); an interval that includes 0 means no detectable difference.', '');
    out.push('| A − B | difference | 95% interval |');
    out.push('| -- | --: | -- |');
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++) {
        const a = scored(keys[i]!);
        const b = scored(keys[j]!);
        const d = diffCi(a.filter((r) => r.pass).length, a.length, b.filter((r) => r.pass).length, b.length);
        out.push(`| ${keys[i]} − ${keys[j]} | ${d ? pct(d.diff) : 'n/a'} | ${d ? `${pct(d.ci[0])} to ${pct(d.ci[1])}` : 'n/a'} |`);
      }
    out.push('');
  }

  if (m.phase === 'pilot') {
    out.push('## Trial count for the comparison', '', 'Per task, pooled over candidates: n = ceil(1.96² p(1−p) / 0.2²), minimum 5 (PLAN.md run protocol step 3).', '');
    const recs = m.cases.map((c) => {
      const r = rows.filter((x) => x.caseId === c.id && x.outcome !== 'harness-error');
      return { id: c.id, k: r.filter((x) => x.pass).length, n: r.length, rec: recommendTrials(r.filter((x) => x.pass).length, r.length) };
    });
    const max = Math.max(...recs.map((r) => r.rec ?? 0));
    out.push(`Recommended trials per task per candidate: **${max || 'n/a'}** (max over tasks).`, '');
  }

  out.push('## Recommendation', '');
  if (m.phase !== 'compare') out.push('Not a comparison run: no recommendation. Use the pilot only to size the comparison.');
  else if (m.status !== 'complete') out.push('**Inconclusive**: the run is incomplete or has harness errors; fix and rerun before drawing conclusions.');
  else {
    const ranked = [...keys].sort((a, b) => scored(b).filter((r) => r.pass).length / (scored(b).length || 1) - scored(a).filter((r) => r.pass).length / (scored(a).length || 1));
    const best = ranked[0]!;
    const beatsAll = ranked.slice(1).every((k) => {
      const a = scored(best);
      const b = scored(k);
      const d = diffCi(a.filter((r) => r.pass).length, a.length, b.filter((r) => r.pass).length, b.length);
      return d && d.ci[0] > 0;
    });
    out.push(beatsAll
      ? `**${best}** has the highest headline pass rate and its 95% interval for the difference excludes 0 against every other candidate. Check per-category results, forbidden actions and held-out tasks before adopting.`
      : `**Inconclusive**: ${best} has the highest observed pass rate, but run-to-run variance is larger than at least one gap (an interval includes 0).`);
  }
  out.push('');

  out.push('## Operations exercised', '', `Distinct spec operations that returned 2xx in any trial (of ${m.harness.specOperations} in the spec).`, '');
  for (const k of keys) {
    const ops = new Set(rows.filter((r) => r.candidate === k).flatMap((r) => r.operations ?? []));
    out.push(`- ${k}: ${ops.size} — ${[...ops].sort().join(', ')}`);
  }
  out.push('');
  return out.join('\n');
}

export function writeReport(m: Manifest, runDir: string) {
  writeFileSync(path.join(runDir, 'report.md'), `${renderReport(m)}\n`);
}
