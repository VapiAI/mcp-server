import { redactCredentials } from '../utils/credential-redaction.js';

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

/** Return requested API fields in their original nesting, after credential redaction. */
export function selectResourceDetails(source: object, fields: string[]): Record<string, unknown> {
  // Redact before selecting so a request for a nested field keeps its original context.
  const safeSource = redactCredentials(source) as Record<string, unknown>;
  if (fields.includes('*')) return safeSource;

  const output: Record<string, unknown> = {};
  const unavailableFields: string[] = [];
  for (const path of new Set(fields)) {
    const parts = segments(path);
    const value = getPath(safeSource, parts);
    if (value === undefined) {
      unavailableFields.push(path);
    } else {
      setPath(output, parts, structuredClone(value));
    }
  }
  if (unavailableFields.length) output._mcp = { unavailableFields };
  return output;
}
