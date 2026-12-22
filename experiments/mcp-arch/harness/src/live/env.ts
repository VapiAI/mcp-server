/** Reads live-mode settings from the environment, refusing anything that could send the key somewhere unexpected. */
import type { LiveOptions } from './live.js';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function liveOptionsFromEnv(env: NodeJS.ProcessEnv, ledgerPath: string): Omit<LiveOptions, 'runId'> {
  const apiKey = env.VAPI_LIVE_TOKEN;
  if (!apiKey) throw new Error('--live needs VAPI_LIVE_TOKEN: the private API key of a dedicated Vapi test org (not a production org).');
  const baseUrl = (env.VAPI_LIVE_BASE_URL ?? 'https://api.vapi.ai').replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error(`VAPI_LIVE_BASE_URL is not a URL: ${baseUrl}`);
  }
  // https for real hosts; plain http only to a loopback upstream (tests).
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && LOOPBACK.has(parsed.hostname))) {
    throw new Error(`VAPI_LIVE_BASE_URL must be https (or http on loopback for tests), got ${parsed.origin}`);
  }
  return { baseUrl, apiKey, ledgerPath };
}
