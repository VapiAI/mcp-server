import { AsyncLocalStorage } from 'node:async_hooks';
import { VapiError } from '@vapi-ai/server-sdk';

// Credential names can include a vendor prefix or use camel case.
// Matches X-Auth-Token, apiSecret and Ocp-Apim-Subscription-Key. Leaves region alone.
const SECRET_FIELD = /token|secret|key|auth|password|passwd|signature|cookie/i;

// Short names match only on their own. For example, sig matches and signal does not.
const EXACT_SECRET_FIELDS = ['sig', 'credential'];

// Diagnostic text can quote credentials as key/value pairs. Matches
// X-Auth-Token: abc and "password":"a\"b", including the escaped quote in the value.
// Leaves region=us and a standalone mention of the word password alone.
const INLINE_CREDENTIAL = new RegExp(
  String.raw`(^|[^\w.-])([\w.-]*(?:${SECRET_FIELD.source})[\w.-]*|${EXACT_SECRET_FIELDS.join('|')})(["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;{}&]+)`,
  'gi'
);

// Credential IDs are references callers use to select saved credentials.
// Matches credentialId and credential_ids. Leaves credential and clientSecret
// subject to the credential-name rules.
const CREDENTIAL_REFERENCE = /^credential[-_]?ids?$/i;

// Custom header names have no reliable naming convention for secrets. Only
// these known content-negotiation headers have their values shown by default.
const SAFE_HEADERS = new Set(['accept', 'content-type']);
export const REDACTED = '[REDACTED]';

// Well-known key formats are secrets even without a field name. Matches
// sk-proj-…, sk_live_…, pk_test_…, AKIA…, ghp_…, xoxb-… and JWTs.
const KNOWN_SECRET =
  /\b(?:(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+)/g;

// Values an update restored from storage are secrets the agent only ever saw
// as [REDACTED]. Track them per tool call so upstream text cannot reveal them.
const restoredCredentials = new AsyncLocalStorage<Set<string>>();

export function withRestoredCredentialScope<T>(run: () => T): T {
  return restoredCredentials.run(new Set(), run);
}

export function rememberRestoredCredential(value: unknown): void {
  const store = restoredCredentials.getStore();
  if (!store || (typeof value !== 'string' && typeof value !== 'number')) return;
  // Bearer abc can be echoed as abc alone. Very short fragments are skipped so
  // a scheme name such as Basic does not erase ordinary words.
  const text = String(value);
  for (const part of [text, ...text.split(/\s+/)]) {
    if (part.length >= 4) store.add(part);
  }
}

export function scrubRestoredCredentials(text: string): string {
  const values = [...(restoredCredentials.getStore() ?? [])].sort((a, b) => b.length - a.length);
  return values.reduce((result, value) => result.split(value).join(REDACTED), text);
}

/** A local update validation error with guidance safe to return to the caller. */
export class ReplacementCredentialsRequiredError extends Error {}

// Use the same name rules for object fields, query keys and diagnostic text.
function isSecretField(key: string): boolean {
  return !CREDENTIAL_REFERENCE.test(key) &&
    (SECRET_FIELD.test(key) || EXACT_SECRET_FIELDS.includes(key.toLowerCase()));
}

/** Keeps response masking and update-time restoration in agreement about custom headers. */
export function isRedactedHeader(name: string): boolean {
  return !SAFE_HEADERS.has(name.toLowerCase());
}

function isHeaderMapKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return normalized === 'headers' || normalized === 'sipheaders';
}

// Only records have named fields to inspect. Arrays are traversed separately.
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reject display placeholders that survived header restoration before writing
 * a tool update. Free text such as a description can contain the literal marker.
 */
export function containsRedactionMarker(value: unknown): boolean {
  if (typeof value === 'string') {
    let found = false;
    replaceUrlCredentials(value, credential => {
      // URL serialization may escape the brackets in [REDACTED] as
      // %5BREDACTED%5D. A plain value such as redacted stays valid.
      found ||= credential.includes(REDACTED) || /%5bredacted%5d/i.test(credential);
      return credential;
    });
    return found;
  }
  if (Array.isArray(value)) return value.some(containsRedactionMarker);
  if (!isRecord(value)) return false;

  return Object.entries(value).some(([key, item]) => {
    if (isHeaderMapKey(key) && isRecord(item)) {
      return Object.entries(item).some(([name, header]) =>
        (isRedactedHeader(name) && header === REDACTED) || containsRedactionMarker(header)
      );
    }
    return (isSecretField(key) && item === REDACTED) || containsRedactionMarker(item);
  });
}

/**
 * Mask credential fields, header values and URLs in a copy for MCP output.
 * Internal code can still work with the original payload.
 */
export function redactCredentials<T>(value: T, parent?: string): T {
  if (typeof value === 'string') return replaceUrlCredentials(value, () => REDACTED) as T;
  if (Array.isArray(value)) return value.map((item) => redactCredentials(item)) as T;
  if (!isRecord(value)) return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (isHeaderMapKey(key) && isRecord(item)) {
        return [key, Object.fromEntries(
          Object.entries(item).map(([name, header]) => [
            name, isRedactedHeader(name) ? REDACTED : redactCredentials(header),
          ])
        )];
      }

      // Projected settings may omit the provider. Limit exceptions to these
      // API objects so headers, query parameters and diagnostics stay masked.
      if (
        (parent === 'model' && key === 'maxTokens' && typeof item === 'number') ||
        (parent === 'model' && key === 'promptCacheKey' && typeof item === 'string') ||
        (parent === 'transcriber' && Array.isArray(item) &&
          ['keyterm', 'keyterms', 'keywords', 'keytermsPrompt'].includes(key))
      ) {
        return [key, redactCredentials(item)];
      }

      // JSON Schema property names are contract labels. Object schemas may omit type.
      if (
        key === 'properties' &&
        (value.type === undefined || value.type === 'object') &&
        isRecord(item) &&
        Object.values(item).every(schema => isRecord(schema) || typeof schema === 'boolean')
      ) {
        return [key, Object.fromEntries(
          Object.entries(item).map(([property, schema]) => [property, redactCredentials(schema)])
        )];
      }
      return [key, isSecretField(key) ? REDACTED : redactCredentials(item, key)];
    })
  ) as T;
}

/** Redact example values in a bundled schema while preserving the public contract. */
export function redactSchemaExamples(schema: unknown, property?: string): unknown {
  if (Array.isArray(schema)) return schema.map(item => redactSchemaExamples(item, property));
  if (!isRecord(schema)) return redactCredentials(schema);

  return Object.fromEntries(Object.entries(schema).map(([key, item]) => {
    if (key === 'properties' && isRecord(item)) {
      return [key, Object.fromEntries(Object.entries(item).map(([name, child]) =>
        [name, redactSchemaExamples(child, name)]
      ))];
    }
    if (key === 'example' || key === 'examples' || key === 'default') {
      // Carry the property name into example values, such as a scalar apiKey example.
      const redact = (example: unknown) => property && typeof example !== 'boolean' && example !== null
        ? redactCredentials({ [property]: example })[property]
        : redactCredentials(example);
      return [key, key === 'examples' && Array.isArray(item) ? item.map(redact) : redact(item)];
    }
    return [key, redactSchemaExamples(item, property)];
  }));
}

/**
 * Upstream exceptions can include configuration values. Mask them before
 * formatting a public MCP error or writing it to stderr.
 */
export function redactErrorMessage(error: unknown): string {
  let message =
    error && typeof error === 'object' && 'message' in error
      ? String(error.message)
      : String(error);

  // The SDK appends the response body to the message. Logs keep the status
  // and drop the body; tool results read error.body directly. The SDK writes
  // Body: at the start of a line, so an inline "Invalid Body: x" is kept.
  if (error instanceof VapiError) {
    const bodyLabel = /(?:^|\n)Body: /.exec(message);
    if (bodyLabel) message = message.slice(0, bodyLabel.index);
  }

  return replaceUrlCredentials(message, () => REDACTED)
    // Cookie and Set-Cookie can carry several semicolon-delimited values.
    // Cookie: session=abc; theme=dark becomes Cookie: [REDACTED].
    // A JSON key such as "cookie" is handled by the inline matcher.
    .replace(/\b((?:set-)?cookie\s*:\s*)[^\r\n]*/gi, `$1${REDACTED}`)
    // A diagnostic can echo an auth value without its header name.
    // Bearer abc and Basic YTpi match. Token abc stays as written here.
    .replace(/\b(Bearer|Basic)\s+[^\s,;"']+/gi, `$1 ${REDACTED}`)
    .replace(KNOWN_SECRET, REDACTED)
    .replace(INLINE_CREDENTIAL, (match, prefix: string, key: string, separator: string) =>
      isSecretField(key) ? `${prefix}${key}${separator}${REDACTED}` : match
    );
}

/**
 * Customers can put authorization secrets in URL userinfo or query parameters.
 * With the masking callback, https://example.com/?bearer-token=FAOFNEAUFN1244
 * becomes https://example.com/?bearer-token=[REDACTED].
 * Update validation uses the same matches to detect placeholders in echoed URLs.
 */
function replaceUrlCredentials(text: string, replace: (credential: string) => string): string {
  return text
    // Matches user:pass in https://user:pass@example.com. An address in
    // https://example.com/?contact=user@example.com is outside the authority.
    .replace(/(https?:\/\/)([^\s/@?#"<>]+)@/gi, (_, scheme: string, credential: string) => `${scheme}${replace(credential)}@`)
    // Matches the value of each ?name=value or &name=value pair, including
    // repeated keys. A value ends at &, # or a text delimiter, so the
    // trailing #section in ?token=abc#section is kept. Ordinary keys stay visible.
    .replace(/([?&])([^=&#\s"<>]+)=([^&#\s"<>]*)/g, (match, separator: string, key: string, credential: string) => {
      try {
        // Decode the key so a%70i_key matches api_key. Preserve the caller's
        // spelling in the output and leave malformed percent escapes alone.
        return isSecretField(decodeURIComponent(key.replace(/\+/g, ' ')))
          ? `${separator}${key}=${replace(credential)}` : match;
      } catch {
        return match;
      }
    });
}
