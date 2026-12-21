import { describe, expect, test } from '@jest/globals';
import { createVapiClient } from '../client.js';

// A response that sends its headers and then never finishes its body.
function stalledBody(init?: RequestInit): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('[{"id":'));
      const signal = init?.signal;
      if (signal?.aborted) controller.error(signal.reason);
      else signal?.addEventListener('abort', () => controller.error(signal.reason));
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('createVapiClient', () => {
  test('times out a response whose body stalls after the headers', async () => {
    const vapi = createVapiClient('synthetic-token', {
      baseUrl: 'https://api.vapi.test',
      timeoutInSeconds: 0.2,
      maxRetries: 0,
      fetch: async (_input, init) => stalledBody(init),
    });
    const started = Date.now();
    await expect(vapi.assistants.list()).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test('keeps the caller abort signal', async () => {
    const controller = new AbortController();
    const vapi = createVapiClient('synthetic-token', {
      baseUrl: 'https://api.vapi.test',
      maxRetries: 0,
      fetch: async (_input, init) => stalledBody(init),
    });
    const pending = vapi.assistants.list({}, { abortSignal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow();
  });
});
