#!/usr/bin/env node
// Candidate launcher shared by the Fern variants. Not Fern output: it only maps the harness
// contract onto the generated server's own configuration and starts it over stdio.
//
//   node launch.mjs <variant>      e.g. node launch.mjs plain
//
// - Refuses to start unless VAPI_BASE_URL is an http(s) URL on a loopback host.
// - Maps VAPI_BASE_URL -> BASE_URL and VAPI_TOKEN -> BEARER, the two variables the generated
//   server reads (project/src/runtime.ts: configuredBaseUrl(), credentialEnvironment). Without
//   BASE_URL the generated server falls back to the spec's server, https://api.vapi.ai, so the
//   launcher never lets it start without one.
// - Wraps globalThis.fetch so any request to a non-loopback origin fails before it leaves the
//   process (defence in depth; the generated runtime and custom tools both call global fetch).
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const die = msg => { process.stderr.write(`[fern-candidate] ${msg}\n`); process.exit(1); };

const variant = process.argv[2];
if (!variant || !/^[a-z0-9-]+$/.test(variant)) die('usage: node launch.mjs <variant>');
const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(here, variant, 'generated', 'project', 'dist', 'index.js');
if (!fs.existsSync(entry)) die(`${entry} is missing; run "sh build.sh ${variant}" first`);

const raw = process.env.VAPI_BASE_URL;
if (!raw) die('VAPI_BASE_URL is not set; refusing to start (would default to https://api.vapi.ai)');
let base;
try { base = new URL(raw); } catch { die(`VAPI_BASE_URL is not a URL: ${raw}`); }
if (!['http:', 'https:'].includes(base.protocol) || !LOOPBACK.has(base.hostname)) {
  die(`VAPI_BASE_URL must point at a loopback host (127.0.0.1, localhost, ::1); got ${base.host}`);
}
if (!process.env.VAPI_TOKEN) die('VAPI_TOKEN is not set');

process.env.BASE_URL = raw.replace(/\/+$/, '');
process.env.BEARER = process.env.VAPI_TOKEN;

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!LOOPBACK.has(url.hostname)) {
    return Promise.reject(new Error(`[fern-candidate] blocked outbound request to ${url.origin}`));
  }
  return realFetch(input, init);
};

await import(pathToFileURL(entry).href);
