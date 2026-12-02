import { readVapiErrorDetails, type VapiErrorDetails } from './vapi-validation.js';

const MAX_ERROR_BODY_BYTES = 16 * 1024;
const SAFE_ERROR_MESSAGE = 'Vapi request failed';

// The Vapi SDK retains the same Headers instance on rawResponse. Associate
// diagnostics with that response so parallel calls cannot mix them up and
// SDK logs can only see the generic body.
const safeErrorDetails = new WeakMap<object, VapiErrorDetails>();

export function safeErrorDetailsFrom(headers: unknown): VapiErrorDetails | undefined {
  return headers && typeof headers === 'object' ? safeErrorDetails.get(headers) : undefined;
}

function readHeader(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const candidate = headers as { get?: (key: string) => string | null } & Record<string, unknown>;
  const value = typeof candidate.get === 'function'
    ? candidate.get(name)
    : candidate[name] ?? candidate[name.toLowerCase()];
  return typeof value === 'string' ? value : undefined;
}

export function requestIdFrom(headers: unknown): string | undefined {
  for (const name of ['x-request-id', 'request-id', 'cf-ray']) {
    const value = readHeader(headers, name);
    // Correlation IDs are useful only when they cannot smuggle arbitrary text
    // or customer data into the result.
    if (value && value.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(value)) return value;
  }
  return undefined;
}

export function retryAfterFrom(headers: unknown): number | undefined {
  const value = readHeader(headers, 'retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds) && seconds >= 0
    ? seconds * 1000
    : Date.parse(value) - Date.now();
  if (!Number.isFinite(delay) || delay < 0) return undefined;
  return Math.min(Math.round(delay), 86_400_000);
}

function safeErrorHeaders(upstream: Headers): Headers {
  const headers = new Headers({ 'content-type': 'application/json' });
  const retryAfter = upstream.get('retry-after');
  if (retryAfter && (/^\d{1,10}(?:\.\d{1,3})?$/.test(retryAfter) ||
      /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(retryAfter))) {
    headers.set('retry-after', retryAfter);
  }
  const reset = upstream.get('x-ratelimit-reset');
  if (reset && /^\d{1,12}$/.test(reset)) headers.set('x-ratelimit-reset', reset);
  const requestId = requestIdFrom(upstream);
  if (requestId) headers.set('x-request-id', requestId);
  return headers;
}

async function readErrorBody(response: Response): Promise<unknown> {
  if (!response.body) return undefined;
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (response.status < 400 || response.status >= 500 ||
      (contentType !== 'application/json' && !contentType?.endsWith('+json'))) {
    await response.body.cancel().catch(() => undefined);
    return undefined;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_ERROR_BODY_BYTES) return undefined;
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return undefined;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Keep raw upstream errors out of the SDK, local logs, and hosted logs. */
export function withSafeVapiErrors(fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    let response: Response;
    try {
      response = await fetcher(input, init);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new Error(SAFE_ERROR_MESSAGE);
    }
    if (response.ok) return response;
    if (response.status < 200) throw new Error(SAFE_ERROR_MESSAGE);

    const diagnostics = readVapiErrorDetails(response.status, await readErrorBody(response));
    const safeResponse = new Response(
      response.status === 304 ? null : JSON.stringify({ message: SAFE_ERROR_MESSAGE }),
      { status: response.status, headers: safeErrorHeaders(response.headers) }
    );
    safeErrorDetails.set(safeResponse.headers, diagnostics);
    return safeResponse;
  };
}
