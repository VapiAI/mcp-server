/** Layout of knowledge-snapshot/ (written by record.ts, read by mirror.ts). */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const SNAPSHOT_DIR = path.resolve(import.meta.dirname, '../../knowledge-snapshot');

export interface HttpEntry {
  /** Body file, relative to the snapshot directory. */
  file: string;
  status: number;
  contentType: string;
  bytes: number;
  sha256: string;
}

export interface McpCall {
  tool: string;
  arguments: Record<string, unknown>;
  normalizedQuery: string;
  /** JSON file holding the recorded `tools/call` result. */
  file: string;
}

export interface SnapshotManifest {
  recordedAt: string;
  userAgent: string;
  skills: { repo: string; sha: string; files: number };
  /** Key: `GET host/path?query` exactly as the original request. */
  http: Record<string, HttpEntry>;
  /** Exact-key aliases (e.g. `commits/main` → the pinned commit). */
  aliases: Record<string, string>;
  /** Prefix aliases (e.g. raw `.../main/` → `.../<sha>/`). */
  prefixAliases: Record<string, string>;
  /** Key: `host/path` of an MCP endpoint. */
  mcp: Record<string, { initialize: any; toolsList: any; calls: McpCall[] }>;
  failures: Array<{ url: string; status?: number; error?: string }>;
}

/**
 * Normalised form of a search query, used to match a trial's query to a recorded one: lowercase,
 * every run of characters other than letters, digits, `.` and `-` becomes one space, trimmed.
 * "GPT-4.1 retirement?" and "gpt-4.1  Retirement" match; word order still matters.
 */
export function normalizeQuery(q: string): string {
  return q.toLowerCase().replace(/[^\p{L}\p{N}.-]+/gu, ' ').replace(/(^|\s)[.-]+|[.-]+(\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
}

export function loadSnapshot(dir = SNAPSHOT_DIR): SnapshotManifest | null {
  const file = path.join(dir, 'manifest.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}
