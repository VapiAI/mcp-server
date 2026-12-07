import { redactCredentials } from '../utils/credential-redaction.js';

type DetailOptions = { fields?: string[]; offset?: number; limit?: number };
type Page = { path: string; offset: number; returned: number; total: number; nextOffset: number | null };
const MAX_RESPONSE_CHARS = 16_000;
const HISTORY_PATHS = ['transcript', 'messages', 'artifact.transcript', 'artifact.messages', 'artifact.messagesOpenAIFormatted'] as const;

// Dot paths cover API fields; JSON Pointer also permits user-defined keys containing dots or slashes.
function segments(path: string): string[] {
  return path.startsWith('/')
    ? path.slice(1).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    : path.split('.');
}
function getPath(source: unknown, parts: string[]): unknown {
  let current = source;
  for (const part of parts) {
    if (!current || typeof current !== 'object' || Array.isArray(current) || !Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}
function setPath(target: Record<string, unknown>, parts: string[], value: unknown): void {
  let current = target;
  for (const part of parts.slice(0, -1)) {
    const child = Object.hasOwn(current, part) ? current[part] : undefined;
    if (!child || typeof child !== 'object' || Array.isArray(child)) {
      Object.defineProperty(current, part, { value: {}, enumerable: true, configurable: true, writable: true });
    }
    current = current[part] as Record<string, unknown>;
  }
  Object.defineProperty(current, parts[parts.length - 1], { value, enumerable: true, configurable: true, writable: true });
}

/** Select complete API fields; only call transcript and message history are paged. */
export function selectResourceDetails(
  source: Record<string, unknown>,
  baseFields: string[],
  options: DetailOptions = {},
  callHistory = false,
): Record<string, unknown> {
  // Selection must happen after shared redaction, including for selected nested paths.
  const safeSource = redactCredentials(source);
  const output: Record<string, unknown> = {};
  const missing: string[] = [];
  const pages: Page[] = [];
  const omitted: Array<{ path: string; reason: string; recovery: string }> = [];
  for (const field of baseFields) {
    const value = getPath(safeSource, segments(field));
    if (value !== undefined) setPath(output, segments(field), structuredClone(value));
  }
  const allFields = options.fields?.includes('*') ?? false;
  const requested = allFields ? Object.keys(safeSource) : [...new Set(options.fields ?? [])];
  for (const path of requested) {
    const parts = allFields ? [path] : segments(path);
    const value = getPath(safeSource, parts);
    if (value === undefined) { missing.push(path); continue; }
    setPath(output, parts, structuredClone(value));
  }

  if (callHistory) {
    for (const path of HISTORY_PATHS) {
      const parts = segments(path);
      const value = getPath(output, parts);
      const offset = options.offset ?? 0;
      if (path.endsWith('transcript') && typeof value === 'string') {
        const start = Math.min(offset, value.length);
        let end = Math.min(value.length, start + Math.min(options.limit ?? 4_000, 8_000));
        // Leave room for JSON escaping, the compact fields and continuation metadata.
        while (end > start && JSON.stringify(value.slice(start, end)).length > 10_000) end--;
        setPath(output, parts, value.slice(start, end));
        if (offset > 0 || end < value.length) pages.push({ path, offset: start, returned: end - start, total: value.length, nextOffset: end < value.length ? end : null });
      } else if (path !== 'transcript' && path !== 'artifact.transcript' && Array.isArray(value)) {
        const start = Math.min(offset, value.length);
        const selected: unknown[] = [];
        setPath(output, parts, selected);
        const available = Math.max(0, MAX_RESPONSE_CHARS - JSON.stringify(output).length - 700);
        const count = Math.min(options.limit ?? 20, 50);
        for (let i = start; i < Math.min(value.length, start + count); i++) {
          if (JSON.stringify([...selected, value[i]]).length > available) {
            if (!selected.length) omitted.push({ path, reason: 'message-too-large', recovery: `Message at index ${i} cannot fit whole in this response. Request only this message history; if it still cannot fit, use offset ${i + 1} to continue after it, retrieve the call transcript, or use the Vapi API.` });
            break;
          }
          selected.push(value[i]);
        }
        setPath(output, parts, selected);
        if (!omitted.some(item => item.path === path) && (offset > 0 || start + selected.length < value.length)) {
          pages.push({ path, offset: start, returned: selected.length, total: value.length, nextOffset: start + selected.length < value.length ? start + selected.length : null });
        }
      }
    }
  }
  if (missing.length || pages.length || omitted.length) output._mcp = {
    ...(missing.length ? { unavailableFields: missing } : {}),
    ...(pages.length ? { pages } : {}),
    ...(omitted.length ? { omittedFields: omitted } : {}),
  };
  if (JSON.stringify(output).length > MAX_RESPONSE_CHARS) {
    const recovery = callHistory
      ? 'Request fewer or narrower fields. For call history, request only transcript or messages and use a smaller page limit.'
      : 'Request fewer or narrower fields. If one field alone is too large, retrieve it using the Vapi API.';
    return { _mcp: { reason: 'response-too-large', recovery } };
  }
  return output;
}
