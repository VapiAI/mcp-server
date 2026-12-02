import { VapiClient, VapiError } from '@vapi-ai/server-sdk';

import { resolveBaseUrl } from './api-schema.js';

export type QueryValue = string | number | boolean | readonly string[] | undefined;

export type ExtendedApiRequest = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  // Path below the API host, such as `/call-health/issue/<id>`. Callers
  // encode path segments; query values are encoded here.
  path: string;
  query?: Record<string, QueryValue>;
  body?: unknown;
  headers?: Record<string, string>;
  // Writes pass 0: a retried write whose first attempt committed can
  // surface as a spurious conflict, and the caller cannot tell them apart.
  maxRetries?: number;
  // Aborts the request and the body read; the SDK timeout stops at the headers.
  abortSignal?: AbortSignal;
};

async function bodyOf(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// Calls routes the server SDK does not generate (the API's extended routes,
// which are absent from the public OpenAPI spec). vapiClient.fetch keeps the
// SDK's auth and retries but returns non-2xx responses instead of throwing,
// so throw the same VapiError the generated clients do. The shared tool error
// boundary then reports the status and outcome exactly as for SDK calls.
export async function extendedApiRequest<T>(
  vapiClient: VapiClient,
  request: ExtendedApiRequest
): Promise<T> {
  const url = new URL(`${(await resolveBaseUrl(vapiClient)).replace(/\/+$/, '')}${request.path}`);
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(item));
  }
  const response = await vapiClient.fetch(
    url.toString(),
    {
      method: request.method,
      ...(request.body === undefined
        ? {}
        : { body: JSON.stringify(request.body), headers: { 'content-type': 'application/json' } }),
    },
    {
      ...(request.headers ? { headers: request.headers } : {}),
      ...(request.maxRetries === undefined ? {} : { maxRetries: request.maxRetries }),
      ...(request.abortSignal ? { abortSignal: request.abortSignal } : {}),
    }
  );
  const body = await bodyOf(response);
  if (!response.ok) {
    throw new VapiError({
      message: `Vapi returned HTTP ${response.status}`,
      statusCode: response.status,
      body,
      rawResponse: {
        headers: response.headers,
        redirected: response.redirected,
        status: response.status,
        statusText: response.statusText,
        type: response.type,
        url: response.url,
      },
    });
  }
  return body as T;
}
