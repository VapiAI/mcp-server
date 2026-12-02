import { expect, test } from '@jest/globals';
import { withSafeVapiErrors, safeErrorDetailsFrom } from '../utils/vapi-error-response.js';

test('retains known validation details and discards the raw error body and headers', async () => {
  const fetch = withSafeVapiErrors(async () => Response.json({
    message: [
      'voice.model must be one of the following values: inworld-tts-1, private-value',
      'firstMessageMode must be one of the following values: assistant-speaks-first, private-value',
      'model.messages.998877.content must be a string',
      'name should not be empty',
    ],
  }, {
    status: 422,
    statusText: 'upstream-status-canary',
    headers: { Authorization: 'Bearer private-token', 'retry-after': '2' },
  }));

  const response = await fetch('https://api.example.test');
  expect(response.status).toBe(422);
  expect(response.statusText).toBe('');
  expect(response.headers.get('authorization')).toBeNull();
  expect(response.headers.get('retry-after')).toBe('2');
  expect(await response.json()).toEqual({ message: 'Vapi request failed' });
  expect(safeErrorDetailsFrom(response.headers)?.issues).toEqual([
    { path: 'voice.model', message: 'Must be a supported value.', allowedValues: ['inworld-tts-1'] },
    { path: 'firstMessageMode', message: 'Must be a supported value.', allowedValues: ['assistant-speaks-first'] },
    { path: 'model.messages[].content', message: 'Must be a string.' },
  ]);
});

test.each([
  'must be one of these objects: ',
  'must be one of the following values: private-value; or one of these objects: ',
])('translates public DTO names from a voice union message (%s)', async (prefix) => {
  const fetch = withSafeVapiErrors(async () => Response.json({
    message: 'voice ' + prefix + 'InworldVoice, OpenAIVoice, private-value',
  }, { status: 400 }));

  const response = await fetch('https://api.example.test');
  expect(safeErrorDetailsFrom(response.headers)?.issues).toEqual([
    { path: 'voice.provider', message: 'Must be a supported provider.', allowedValues: ['openai', 'inworld'] },
  ]);
});

test('a known parent path cannot expose submitted keys below it', async () => {
  const fetch = withSafeVapiErrors(async () => Response.json({
    message: [
      'function.parameters.properties.private_schema_key must be an object',
      'model.messages[9].content must be a string',
      'model.messages[9].private_message_key must be a string',
    ],
  }, { status: 400 }));

  const response = await fetch('https://api.example.test');
  expect(safeErrorDetailsFrom(response.headers)?.issues).toEqual([
    { path: 'model.messages[].content', message: 'Must be a string.' },
  ]);
});

test.each([
  ['non-JSON', 'not-json', 'text/plain'],
  ['invalid JSON', '{"message":', 'application/json'],
])('silently discards %s error bodies', async (_kind, body, contentType) => {
  const fetch = withSafeVapiErrors(async () => new Response(body, {
    status: 400, headers: { 'content-type': contentType },
  }));

  const response = await fetch('https://api.example.test');
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ message: 'Vapi request failed' });
  expect(safeErrorDetailsFrom(response.headers)).toEqual({ issues: [], hints: [] });
});

test('cancels oversized error bodies without a content-length header', async () => {
  const encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('{"message":"name must be a string","extra":"'));
      controller.enqueue(encoder.encode('x'.repeat(16 * 1024)));
    },
    cancel() {
      cancelled = true;
    },
  });
  const fetch = withSafeVapiErrors(async () => new Response(body, {
    status: 400, headers: { 'content-type': 'application/problem+json' },
  }));

  const response = await fetch('https://api.example.test');
  expect(cancelled).toBe(true);
  expect(safeErrorDetailsFrom(response.headers)).toEqual({ issues: [], hints: [] });
});
