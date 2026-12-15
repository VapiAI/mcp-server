// Vapi docs and public skills for read_vapi's knowledge modes (ported from v2 PR #84).
// Requests go only to a loopback mirror (KNOWLEDGE_MIRROR_URL) that serves the original
// public URLs under a host prefix: <mirror>/docs.vapi.ai/..., <mirror>/api.github.com/...,
// <mirror>/raw.githubusercontent.com/... Without a mirror, nothing is fetched.
import YAML from 'yaml';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { isLoopback } from './http.js';

export const DOCS_MCP_URL = 'https://docs.vapi.ai/_mcp/server';
const DOCS_ORIGIN = 'https://docs.vapi.ai';
const REPOSITORY = 'https://github.com/VapiAI/skills';
const SKILLS_API = 'https://api.github.com/repos/VapiAI/skills';
const SKILLS_RAW = 'https://raw.githubusercontent.com/VapiAI/skills';
export const PAGE_CHARS = 8_000;
export const MAX_ANSWER_CHARS = 16_000;
const SKILLS_CACHE_MS = 5 * 60_000;
const TEXT_FILE = /\.(md|txt|json|ya?ml|py|[cm]?js|ts|sh|rst|toml)$/i;
export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const KNOWLEDGE_MODES = ['search_docs', 'keyword_search', 'fetch_page', 'ask_docs', 'search_skills', 'load_skill'] as const;
export type KnowledgeMode = typeof KNOWLEDGE_MODES[number];

export function isDocsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === DOCS_ORIGIN && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Rewrite a public URL to the mirror: https://host/p?q -> <mirror>/host/p?q. */
export function mirrored(mirror: string, publicUrl: string): string {
  const u = new URL(publicUrl);
  return `${mirror.replace(/\/+$/, '')}/${u.host}${u.pathname}${u.search}`;
}

/** fetch that only reaches loopback and never follows redirects. */
export const loopbackFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!isLoopback(url)) throw new Error('Refusing a non-loopback knowledge request.');
  return fetch(input, { ...init, redirect: 'error' });
};

// ---------- docs (Fern docs MCP server) ----------

export type DocsRequest =
  | { name: 'searchDocs'; arguments: { query: string; topK: number } }
  | { name: 'keywordSearch'; arguments: { query: string; topK: number; additionalQueries?: string[]; includeExcerpts?: boolean } }
  | { name: 'fetchPage'; arguments: { path: string } }
  | { name: 'askDocs'; arguments: { query: string } };

// A separate connection per request, as in v2: no shared failed session. No Vapi credentials are sent.
export async function callDocs(mirror: string, request: DocsRequest): Promise<any> {
  const client = new Client({ name: 'vapi-v3-prototype', version: '0.0.1' });
  const transport = new StreamableHTTPClientTransport(new URL(mirrored(mirror, DOCS_MCP_URL)), { fetch: loopbackFetch });
  const options = { signal: AbortSignal.timeout(30_000), timeout: 30_000 };
  try {
    await client.connect(transport, options);
    return await client.callTool(request, undefined, options);
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** Bound an ask_docs answer, keeping trailing footnote citations (PR #84). */
export function boundDocsAnswer(text: string): string {
  if (text.length <= MAX_ANSWER_CHARS) return text;
  const footnoteDefinitions = /^\[\^[^\]\r\n]+\]:[^\r\n]+/gm;
  const footnotes = text.match(footnoteDefinitions)?.join('\n') ?? '';
  const footer = footnotes && footnotes.length + 2 < MAX_ANSWER_CHARS ? `\n\n${footnotes}` : '';
  const body = text.replace(footnoteDefinitions, '');
  const excerpt = footer ? body : body.replace(/\[\^[^\]\r\n]+\]/g, '');
  return excerpt.slice(0, MAX_ANSWER_CHARS - footer.length).trimEnd() + footer;
}

export const docsSourceUrls = (text: string) =>
  [...new Set((text.match(/https:\/\/docs\.vapi\.ai\/[^\s<>"')\]]+/g) ?? []).filter(isDocsUrl))];

/** End of an 8,000-character page chunk that does not split a surrogate pair. */
export function pageEnd(text: string, offset: number, chars: number): number {
  const end = offset + chars;
  return /[\uD800-\uDBFF]/.test(text[end - 1] ?? '') ? end - 1 : end;
}

// ---------- public skills (github.com/VapiAI/skills) ----------

const commitSchema = z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) });
const treeSchema = z.object({
  truncated: z.literal(false),
  tree: z.array(z.object({ path: z.string(), type: z.string(), mode: z.string() })),
});

type Skill = { name: string; description: string; content: string };
type Snapshot = { revision: string; files: Set<string>; names: string[]; contents: Map<string, Promise<string>> };

/** An unknown skill or file: the caller reports no_evidence, not a failure. */
export class SkillLookupMiss extends Error {}

export class PublicSkills {
  private cached?: { expiresAt: number; promise: Promise<Snapshot> };

  constructor(private readonly mirror: string) {}

  private async read(publicUrl: string, maxBytes = 512_000): Promise<string> {
    const response = await loopbackFetch(mirrored(this.mirror, publicUrl), {
      signal: AbortSignal.timeout(15_000),
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'vapi-mcp-server' },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Public skills request failed (HTTP ${response.status}).`);
    }
    if (!response.body) throw new Error('Public skills returned an empty response.');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new Error('Public skills response exceeds the supported size.');
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  private snapshot(): Promise<Snapshot> {
    if (this.cached && this.cached.expiresAt > Date.now()) return this.cached.promise;
    const promise = (async () => {
      // Pin file reads to one commit so SKILL.md and its references agree.
      const { sha } = commitSchema.parse(JSON.parse(await this.read(`${SKILLS_API}/commits/main`)));
      const tree = treeSchema.parse(JSON.parse(await this.read(`${SKILLS_API}/git/trees/${sha}?recursive=1`, 2_000_000)));
      const files = new Set(tree.tree.filter(e => e.type === 'blob' && ['100644', '100755'].includes(e.mode)).map(e => e.path));
      const names = [...files].filter(p => /^[a-z0-9]+(?:-[a-z0-9]+)*\/SKILL\.md$/.test(p)).map(p => p.split('/')[0]).sort();
      if (!names.length) throw new Error('No public Vapi skills were found.');
      return { revision: sha, files, names, contents: new Map<string, Promise<string>>() };
    })();
    this.cached = { expiresAt: Date.now() + SKILLS_CACHE_MS, promise };
    void promise.catch(() => { if (this.cached?.promise === promise) this.cached = undefined; });
    return promise;
  }

  private content(snapshot: Snapshot, path: string): Promise<string> {
    const cached = snapshot.contents.get(path);
    if (cached) return cached;
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const promise = this.read(`${SKILLS_RAW}/${snapshot.revision}/${encodedPath}`);
    if (snapshot.contents.size >= 100) snapshot.contents.delete(snapshot.contents.keys().next().value!);
    snapshot.contents.set(path, promise);
    void promise.catch(() => snapshot.contents.delete(path));
    return promise;
  }

  private async skill(snapshot: Snapshot, name: string): Promise<Skill> {
    const content = await this.content(snapshot, `${name}/SKILL.md`);
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
    if (!frontmatter) throw new Error(`Invalid frontmatter for public skill ${name}.`);
    const metadata = z.object({ name: z.literal(name), description: z.string().min(1) }).parse(YAML.parse(frontmatter[1]));
    return { name, description: metadata.description, content };
  }

  async search(query: string, limit: number) {
    const snapshot = await this.snapshot();
    const skills: Skill[] = [];
    for (let i = 0; i < snapshot.names.length; i += 4) {
      skills.push(...await Promise.all(snapshot.names.slice(i, i + 4).map(name => this.skill(snapshot, name))));
    }
    const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
    const matches = skills.map(skill => ({
      skill,
      score: terms.reduce((score, term) => score +
        (skill.name.includes(term) ? 5 : 0) +
        (skill.description.toLowerCase().includes(term) ? 3 : 0) +
        (skill.content.toLowerCase().includes(term) ? 1 : 0), 0),
    })).filter(({ score }) => !terms.length || score > 0)
      .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
    return {
      repository: REPOSITORY, revision: snapshot.revision, total: matches.length,
      skills: matches.slice(0, limit).map(({ skill }) => ({
        name: skill.name, description: skill.description,
        sourceUrl: `${REPOSITORY}/blob/${snapshot.revision}/${skill.name}/SKILL.md`,
      })),
    };
  }

  async load(name: string, path: string) {
    const snapshot = await this.snapshot();
    if (!snapshot.names.includes(name)) throw new SkillLookupMiss('Unknown public skill. Use read_vapi with mode search_skills to find the exact name.');
    const files = [...snapshot.files].filter(f => f.startsWith(`${name}/`) && TEXT_FILE.test(f)).map(f => f.slice(name.length + 1)).sort();
    // Exact tree membership bounds reads to this skill and excludes traversal and binary assets.
    if (!files.includes(path)) throw new SkillLookupMiss('Unknown skill file. Load SKILL.md to see the available files.');
    return {
      name, path, revision: snapshot.revision,
      sourceUrl: `${REPOSITORY}/blob/${snapshot.revision}/${name}/${path}`,
      content: await this.content(snapshot, `${name}/${path}`), files,
    };
  }
}
