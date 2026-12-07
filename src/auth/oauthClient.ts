import { discoverAuthorizationServerMetadata } from '@modelcontextprotocol/sdk/client/auth.js';
import { InvalidGrantError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { OAuthSettings } from './config.js';
import { AuthError, signInExpired } from './errors.js';

export async function oauthClientOptions(settings: OAuthSettings, fetchImpl: typeof fetch) {
  const fetchFn: typeof fetch = (url, init) => fetchImpl(url, {
    ...init, signal: AbortSignal.timeout(10_000),
  });
  const metadata = await discoverAuthorizationServerMetadata(settings.issuer, { fetchFn })
    .catch(() => { throw new AuthError('Could not load the Vapi sign-in server configuration.'); });
  if (!metadata || metadata.issuer !== settings.issuer) {
    throw new AuthError('The Vapi sign-in server returned invalid metadata.');
  }
  return { metadata, fetchFn, clientInformation: { client_id: settings.clientId }, resource: settings.audience };
}

// SDK errors can include upstream response bodies. Expose only recovery guidance.
export function tokenError(error: unknown, refresh = false): never {
  if (refresh && error instanceof InvalidGrantError) throw signInExpired();
  throw new AuthError('Vapi could not complete the sign-in token request.');
}

export function decodeJwtClaims(token: string): Record<string, unknown> {
  const payload = token.split('.')[1];
  if (!payload) {
    return {};
  }
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims && typeof claims === 'object' ? claims : {};
  } catch {
    return {};
  }
}

export function expiresAtFor(accessToken: string, expiresIn: unknown, now: number): number {
  if (typeof expiresIn === 'number' && expiresIn > 0) {
    return now + expiresIn * 1000;
  }
  const exp = decodeJwtClaims(accessToken).exp;
  if (typeof exp === 'number') {
    return exp * 1000;
  }
  return now + 5 * 60_000;
}
