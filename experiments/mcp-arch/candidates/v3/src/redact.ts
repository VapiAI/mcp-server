// Credential redaction for everything returned to the model.
export const REDACTED = '[REDACTED]';

// String values under these key names are secrets. Number values (maxTokens) and
// references (credentialId) are not. Bare `key` is a storage key on files, not a secret.
const SECRET_KEY = /(^|[-_])(token|secret|password|passwd|signature|cookie|authorization|auth|credential|api[-_]?key|private[-_]?key|access[-_]?key|secret[-_]?key)$|(Token|Secret|Password|Signature|ApiKey|PrivateKey|AccessKey|SecretKey|Auth)$/;
const NOT_SECRET = /^(credentialIds?|credential[-_]ids?|promptCacheKey|maxTokens|tokenizer)$/i;
const SAFE_HEADERS = new Set(['accept', 'content-type']);
const KNOWN_SECRET = /\b(?:(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+)/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g;

let extraSecrets: string[] = [];
export function registerSecret(value: string | undefined) {
  if (value && value.length >= 6) extraSecrets.push(value);
}

export function isSecretKey(key: string): boolean {
  return !NOT_SECRET.test(key) && SECRET_KEY.test(key);
}

export function redactText(text: string): string {
  let out = text.replace(KNOWN_SECRET, REDACTED).replace(BEARER, `$1 ${REDACTED}`);
  for (const s of extraSecrets) out = out.split(s).join(REDACTED);
  return out;
}

// Inside a `headers` value, every string is a header value unless it is schema metadata.
// Covers both plain maps ({Authorization: "…"}) and the JSON-schema form API-request tools
// use ({type: "object", properties: {"X-Key": {type: "string", value: "…"}}}).
const SCHEMA_META = new Set(['type', 'description', 'format', 'title']);

export function redact(value: any, key = '', header?: { name: string }): any {
  if (typeof value === 'string') {
    if (header && !SCHEMA_META.has(key) && !SAFE_HEADERS.has(header.name.toLowerCase())) return REDACTED;
    if (isSecretKey(key)) return REDACTED;
    return redactText(value);
  }
  if (Array.isArray(value)) return value.map(v => redact(v, '', header));
  if (value && typeof value === 'object') {
    const out: any = {};
    for (const [k, v] of Object.entries(value)) {
      let h = header;
      if (/^headers$/i.test(k)) h = { name: '' };
      else if (header && k !== 'properties' && !SCHEMA_META.has(k) && k !== 'value') h = header.name && !(key === 'properties') ? header : { name: k };
      out[k] = redact(v, k, h);
    }
    return out;
  }
  return value;
}

export function containsRedacted(value: any): boolean {
  if (value === REDACTED) return true;
  if (Array.isArray(value)) return value.some(containsRedacted);
  if (value && typeof value === 'object') return Object.values(value).some(containsRedacted);
  return false;
}
