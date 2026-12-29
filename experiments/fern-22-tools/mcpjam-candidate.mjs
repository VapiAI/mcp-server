#!/usr/bin/env node
// Adapter for the MCPJam runner's local trial proxy. No generated code is modified.
const url = new URL(process.env.VAPI_BASE_URL);
if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
    url.href !== url.origin + '/' || !process.env.VAPI_TOKEN) {
  throw new Error('Expected a loopback trial proxy and a disposable token');
}
process.env.BASE_URL = url.origin;
process.env.BEARER = process.env.VAPI_TOKEN;
const send = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const target = new URL(input instanceof Request ? input.url : input);
  if (target.origin !== url.origin) throw new Error('Request outside the trial proxy');
  return send(input, { ...init, redirect: 'error' });
};
await import('./generated/project/dist/index.js');
