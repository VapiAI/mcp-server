/** Load and validate candidates/<name>/candidate.json (see CANDIDATE_CONTRACT.md). */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface CandidateSpec {
  name: string;
  variant: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  url?: string;
  build?: { command: string; args?: string[] };
  readyTimeoutMs?: number;
  smoke?: { tool: string; arguments?: Record<string, unknown> };
  notes?: string;
  /** Absolute candidate directory. */
  dir: string;
  file: string;
  key: string;
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export function validateSpec(raw: any, where: string): string[] {
  const e: string[] = [];
  const p = (m: string) => e.push(`${where}: ${m}`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [`${where}: entry must be an object`];
  if (typeof raw.name !== 'string' || !SLUG.test(raw.name)) p('name must match [a-z0-9-]+');
  if (typeof raw.variant !== 'string' || !SLUG.test(raw.variant)) p('variant must match [a-z0-9-]+');
  if (raw.transport !== 'stdio' && raw.transport !== 'http') p('transport must be "stdio" or "http"');
  if (raw.transport === 'stdio' && typeof raw.command !== 'string') p('command is required for stdio');
  if (raw.transport === 'http' && typeof raw.url !== 'string') p('url is required for http');
  if (raw.command !== undefined && typeof raw.command !== 'string') p('command must be a string');
  if (raw.args !== undefined && (!Array.isArray(raw.args) || raw.args.some((a: unknown) => typeof a !== 'string'))) p('args must be an array of strings');
  if (raw.env !== undefined && (typeof raw.env !== 'object' || Array.isArray(raw.env) || Object.values(raw.env).some((v) => typeof v !== 'string'))) p('env must map names to strings');
  if (raw.cwd !== undefined && typeof raw.cwd !== 'string') p('cwd must be a string');
  if (raw.build !== undefined && (typeof raw.build !== 'object' || typeof raw.build.command !== 'string')) p('build.command must be a string');
  if (raw.readyTimeoutMs !== undefined && (typeof raw.readyTimeoutMs !== 'number' || raw.readyTimeoutMs <= 0)) p('readyTimeoutMs must be a positive number');
  if (raw.smoke !== undefined && (typeof raw.smoke !== 'object' || typeof raw.smoke.tool !== 'string')) p('smoke.tool must be a string');
  for (const key of ['VAPI_BASE_URL', 'VAPI_TOKEN']) if (raw.env && key in raw.env) p(`env must not set ${key}; the harness sets it`);
  const known = new Set(['name', 'variant', 'transport', 'command', 'args', 'cwd', 'env', 'url', 'build', 'readyTimeoutMs', 'smoke', 'notes']);
  for (const k of Object.keys(raw)) if (!known.has(k)) p(`unknown field "${k}"`);
  return e;
}

export function loadCandidates(candidatesDir: string): { candidates: CandidateSpec[]; errors: string[] } {
  const candidates: CandidateSpec[] = [];
  const errors: string[] = [];
  if (!existsSync(candidatesDir)) return { candidates, errors: [`${candidatesDir} does not exist`] };
  for (const name of readdirSync(candidatesDir).sort()) {
    const dir = path.join(candidatesDir, name);
    if (!statSync(dir).isDirectory()) continue;
    const file = path.join(dir, 'candidate.json');
    if (!existsSync(file)) {
      errors.push(`${name}: no candidate.json (skipped)`);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      errors.push(`${name}/candidate.json: invalid JSON (${(error as Error).message})`);
      continue;
    }
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    entries.forEach((raw, i) => {
      const where = `${name}/candidate.json${Array.isArray(parsed) ? `[${i}]` : ''}`;
      const e = validateSpec(raw, where);
      if (e.length) return errors.push(...e);
      const spec = raw as CandidateSpec;
      candidates.push({ ...spec, args: spec.args ?? [], env: spec.env ?? {}, dir, file, key: `${spec.name}/${spec.variant}` });
    });
  }
  const seen = new Set<string>();
  for (const c of candidates) {
    if (seen.has(c.key)) errors.push(`duplicate candidate ${c.key}`);
    seen.add(c.key);
  }
  return { candidates, errors };
}

/** Match `--candidate` filters: "v2" matches every v2 variant, "fern/plain" one variant. */
export function filterCandidates(all: CandidateSpec[], filters: string[]): CandidateSpec[] {
  if (!filters.length) return all;
  return all.filter((c) => filters.some((f) => f === c.key || f === c.name));
}

export function substitute(value: string, vars: Record<string, string>): string {
  return value.replace(/\$\{([A-Z_]+)\}/g, (m, k) => (k in vars ? vars[k]! : m));
}
