// Upstream HTTP client and the single error contract.
import { redact, redactText } from './redact.js';

export function isLoopback(urlText: string): boolean {
  let host: string;
  try { host = new URL(urlText).hostname.replace(/^\[|\]$/g, ''); } catch { return false; }
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}

export class ToolError extends Error {
  constructor(public payload: {
    source: 'api' | 'mcp' | 'network' | 'knowledge';
    code: string;
    message: string;
    status?: number;
    operation?: string;
    request?: { method: string; path: string };
    detail?: unknown;
    retryable?: boolean;
    hint?: string;
    [k: string]: unknown;
  }) {
    super(payload.message);
  }
}

export const mcpError = (code: string, message: string, extra: Record<string, unknown> = {}) =>
  new ToolError({ source: 'mcp', code, message, retryable: false, ...extra });

const HINTS: Record<number, string> = {
  400: 'The API rejected the request body or parameters. Read `detail`, fix the named fields (describe_api shows the schema), and retry.',
  401: 'The credentials were rejected.',
  403: 'The credentials lack permission for this operation.',
  404: 'No such resource. Check the id (list the resource with read_vapi to find it).',
  409: 'Conflict with the current state. Read the resource again before retrying.',
  422: 'The API rejected field values. Read `detail`, fix them, and retry.',
  429: 'Rate limited. Wait before retrying.',
};

export class Upstream {
  constructor(private baseUrl: string, private token: string) {}

  async request(method: string, path: string, opts: { query?: Record<string, unknown>; body?: unknown; operation?: string } = {}): Promise<any> {
    const url = new URL(this.baseUrl.replace(/\/$/, '') + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) v.forEach(x => url.searchParams.append(k, String(x)));
      else url.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          accept: 'application/json',
          ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
    } catch (e: any) {
      throw new ToolError({
        source: 'network', code: 'NETWORK_ERROR', message: redactText(String(e?.cause?.message ?? e?.message ?? e)),
        operation: opts.operation, request: { method, path }, retryable: method === 'GET',
        hint: method === 'GET' ? 'Retry the read.' : 'The write may or may not have happened. Read the resource before retrying.',
      });
    }
    const text = await res.text();
    let parsed: any = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* keep text */ }
    if (!res.ok) {
      const msg = typeof parsed === 'object' && parsed
        ? (Array.isArray(parsed.message) ? parsed.message.join('; ') : parsed.message ?? parsed.error ?? res.statusText)
        : String(parsed || res.statusText);
      throw new ToolError({
        source: 'api', code: `HTTP_${res.status}`, status: res.status,
        message: redactText(String(msg)),
        operation: opts.operation, request: { method, path },
        detail: redact(parsed),
        retryable: res.status === 429 || res.status >= 500,
        hint: HINTS[res.status] ?? (res.status >= 500
          ? (method === 'GET' ? 'Server error. Retry the read.' : 'Server error. Read the resource to see whether the write happened before retrying.')
          : undefined),
      });
    }
    return parsed;
  }
}
