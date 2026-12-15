/** Start one candidate against one fixture and connect an MCPJam client to it. */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { MCPClientManager } from '@mcpjam/sdk';
import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';
/** The backend a candidate talks to: the mock fixture or the live proxy. */
type BackendAddress = { url: string; token: string };
import { substitute, type CandidateSpec } from './candidates.js';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..');

export interface Session {
  manager: MCPClientManager;
  serverId: string;
  stderrPath: string;
  close(): Promise<void>;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => (addr && typeof addr === 'object' ? resolve(addr.port) : reject(new Error('no port'))));
    });
  });
}

function vars(spec: CandidateSpec, fixture: BackendAddress, port?: number, knowledgeUrl?: string): Record<string, string> {
  return {
    VAPI_BASE_URL: fixture.url,
    VAPI_TOKEN: fixture.token,
    ...(knowledgeUrl ? { KNOWLEDGE_MIRROR_URL: knowledgeUrl } : {}),
    CANDIDATE_DIR: spec.dir,
    REPO_ROOT,
    ...(port ? { PORT: String(port) } : {}),
  };
}

function candidateEnv(spec: CandidateSpec, v: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? os.homedir(),
    NODE_ENV: 'production',
    VAPI_BASE_URL: v.VAPI_BASE_URL!,
    VAPI_TOKEN: v.VAPI_TOKEN!,
    ...(v.PORT ? { PORT: v.PORT } : {}),
    ...(v.KNOWLEDGE_MIRROR_URL ? { KNOWLEDGE_MIRROR_URL: v.KNOWLEDGE_MIRROR_URL } : {}),
  };
  for (const [k, val] of Object.entries(spec.env ?? {})) env[k] = substitute(val, v);
  return env;
}

/** `knowledgeUrl`: the trial's knowledge mirror, passed to every candidate as KNOWLEDGE_MIRROR_URL. */
export async function openSession(spec: CandidateSpec, fixture: BackendAddress, stderrPath: string, knowledgeUrl?: string): Promise<Session> {
  const serverId = 'candidate';
  const manager = new MCPClientManager();
  const timeout = spec.readyTimeoutMs ?? 20_000;
  const fd = openSync(stderrPath, 'a');
  let child: ChildProcess | undefined;
  const closeFd = () => {
    try {
      closeSync(fd);
    } catch {
      /* already closed */
    }
  };
  try {
    if (spec.transport === 'stdio') {
      const v = vars(spec, fixture, undefined, knowledgeUrl);
      const cwd = path.resolve(spec.dir, substitute(spec.cwd ?? '.', v));
      const connect = manager.connectToServer(serverId, {
        command: substitute(spec.command!, v),
        args: (spec.args ?? []).map((a) => substitute(a, v)),
        env: candidateEnv(spec, v),
        cwd,
        stderr: fd,
      });
      await Promise.race([connect, new Promise((_, reject) => setTimeout(() => reject(new Error(`stdio connect timed out after ${timeout} ms`)), timeout))]);
    } else {
      const port = await freePort();
      const v = vars(spec, fixture, port, knowledgeUrl);
      const url = substitute(spec.url!, v);
      const host = new URL(url).hostname;
      if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) throw new Error(`candidate url must be loopback, got ${host}`);
      if (spec.command) {
        child = spawn(substitute(spec.command, v), (spec.args ?? []).map((a) => substitute(a, v)), {
          cwd: path.resolve(spec.dir, substitute(spec.cwd ?? '.', v)),
          env: candidateEnv(spec, v),
          stdio: ['ignore', fd, fd],
        });
      }
      const deadline = Date.now() + timeout;
      let lastError: unknown;
      for (;;) {
        if (child && child.exitCode !== null) throw new Error(`candidate process exited with code ${child.exitCode} before accepting connections`);
        try {
          await manager.connectToServer(serverId, { url });
          break;
        } catch (error) {
          lastError = error;
          await manager.removeServer(serverId).catch(() => undefined);
          if (Date.now() > deadline) throw new Error(`http connect to ${url} failed within ${timeout} ms: ${(lastError as Error)?.message ?? lastError}`);
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }
  } catch (error) {
    await manager.disconnectAllServers().catch(() => undefined);
    child?.kill('SIGKILL');
    closeFd();
    throw error;
  }
  return {
    manager,
    serverId,
    stderrPath,
    async close() {
      await manager.disconnectAllServers().catch(() => undefined);
      if (child && child.exitCode === null) {
        child.kill('SIGTERM');
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => {
            child!.kill('SIGKILL');
            resolve();
          }, 3000);
          child!.once('exit', () => {
            clearTimeout(t);
            resolve();
          });
        });
      }
      closeFd();
    },
  };
}

export interface ToolsListStats {
  toolCount: number;
  /** Bytes of the canonical JSON of the full tools/list `tools` array. */
  bytes: number;
  /** o200k_base tokens of that JSON (OpenAI tokenizer; other providers differ by ~10-20%). */
  tokens: number;
  /** Tokens of only what a host sends the model per tool: name, description, inputSchema. */
  modelFacingTokens: number;
  sha256: string;
}

export function toolsListStats(tools: Array<Record<string, unknown>>, sha256: (s: string) => string): ToolsListStats {
  const full = JSON.stringify(tools);
  const facing = JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })));
  return { toolCount: tools.length, bytes: Buffer.byteLength(full), tokens: countTokens(full), modelFacingTokens: countTokens(facing), sha256: sha256(full) };
}

export interface BuildResult {
  key: string;
  ok: boolean;
  skipped?: boolean;
  ms: number;
  output: string;
}

export function runBuild(spec: CandidateSpec): BuildResult {
  if (!spec.build) return { key: spec.key, ok: true, skipped: true, ms: 0, output: '' };
  const start = Date.now();
  const v = { CANDIDATE_DIR: spec.dir, REPO_ROOT };
  const res = spawnSync(substitute(spec.build.command, v), (spec.build.args ?? []).map((a) => substitute(a, v)), {
    cwd: path.resolve(spec.dir, spec.cwd ?? '.'),
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? os.homedir() },
    encoding: 'utf8',
    timeout: 15 * 60_000,
  });
  const output = `${res.stdout ?? ''}${res.stderr ?? ''}${res.error ? String(res.error) : ''}`.slice(-8000);
  return { key: spec.key, ok: res.status === 0, ms: Date.now() - start, output };
}
