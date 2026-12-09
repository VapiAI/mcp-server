import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  discoverAuthorizationServerMetadata,
  exchangeAuthorization,
  refreshAuthorization,
  startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js';
import { InvalidGrantError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';

import { VapiSignInError } from './client.js';

const LOOPBACK = '127.0.0.1';
const CALLBACK_PATH = '/callback';
const fetchOAuth: typeof fetch = (url, init) =>
  fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });

function origin(value: string, name: string): string {
  try {
    const url = new URL(value);
    const loopback = [LOOPBACK, 'localhost', '[::1]'].includes(url.hostname);
    if (url.origin === value.replace(/\/$/, '') &&
        (url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) {
      return url.origin;
    }
  } catch {
    // Report the variable name without echoing its value.
  }
  throw new VapiSignInError(name + ' must be an HTTPS origin or an HTTP loopback origin.');
}

export function localApiBaseUrl(env = process.env): string | undefined {
  const value = env.VAPI_BASE_URL?.trim();
  return value ? origin(value, 'VAPI_BASE_URL') : undefined;
}

async function oauthOptions(env: NodeJS.ProcessEnv) {
  const configuredIssuer = env.VAPI_OAUTH_ISSUER?.trim();
  const clientId = env.VAPI_OAUTH_CLIENT_ID?.trim();
  const audience = env.VAPI_OAUTH_AUDIENCE?.trim();
  if (!configuredIssuer || !clientId || !audience) {
    throw new VapiSignInError(
      'Configure VAPI_OAUTH_ISSUER, VAPI_OAUTH_CLIENT_ID and VAPI_OAUTH_AUDIENCE to sign in, or supply VAPI_TOKEN.'
    );
  }
  const issuer = origin(configuredIssuer, 'VAPI_OAUTH_ISSUER');
  try {
    const resource = new URL(audience);
    origin(resource.origin, 'VAPI_OAUTH_AUDIENCE');
    if (resource.username || resource.password || resource.hash) {
      throw new Error();
    }
    const metadata = await discoverAuthorizationServerMetadata(issuer, { fetchFn: fetchOAuth });
    if (!metadata || metadata.issuer !== issuer ||
        ![metadata.authorization_endpoint, metadata.token_endpoint].every(endpoint => {
          const url = new URL(endpoint);
          return url.origin === issuer && !url.username && !url.password && !url.hash;
        })) {
      throw new Error();
    }
    // The pinned SDK's metadata type predates this optional RFC 9207 flag.
    const requireResponseIssuer =
      (metadata as { authorization_response_iss_parameter_supported?: unknown })
        .authorization_response_iss_parameter_supported === true;
    return {
      issuer, metadata, clientInformation: { client_id: clientId },
      resource: audience, requireResponseIssuer, fetchFn: fetchOAuth,
    };
  } catch {
    throw new VapiSignInError('Could not verify the Vapi OAuth configuration. Check the issuer and API audience, then retry.');
  }
}

function openBrowser(url: string): void {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // The tool result includes a browser link.
  child.unref();
}

async function startSignIn(
  options: Awaited<ReturnType<typeof oauthOptions>>,
  open: (url: string) => void,
) {
  const server = createServer();
  server.listen(0, LOOPBACK);
  await once(server, 'listening');
  server.unref();

  const redirectUri = 'http://' + LOOPBACK + ':' + (server.address() as AddressInfo).port + CALLBACK_PATH;
  const state = randomUUID();
  try {
    const { authorizationUrl, codeVerifier } = await startAuthorization(options.issuer, {
      ...options, redirectUrl: redirectUri, scope: 'openid offline_access', state,
    });
    const code = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new VapiSignInError('Vapi sign-in timed out. Retry the tool to start again.')), 5 * 60_000);
      timer.unref();
      let handled = false;
      server.on('request', (request, response) => {
        const [path, query] = (request.url ?? '').split('?', 2);
        if (request.method !== 'GET' || path !== CALLBACK_PATH || handled) {
          response.writeHead(404).end();
          return;
        }
        const params = new URLSearchParams(query);
        const callbackIssuer = params.get('iss');
        if (params.get('state') !== state || (callbackIssuer !== null && callbackIssuer !== options.issuer) ||
            (options.requireResponseIssuer && callbackIssuer === null)) {
          response.writeHead(400).end('This response does not match the Vapi sign-in in progress.');
          return;
        }
        handled = true;
        clearTimeout(timer);
        const authorizationCode = params.get('code');
        if (params.has('error') || !authorizationCode) {
          response.writeHead(400).end('Vapi sign-in did not complete. Return to your MCP client and retry.');
          reject(new VapiSignInError('Vapi sign-in did not complete. Retry the tool to start again.'));
          return;
        }
        response.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
          .end('Vapi sign-in response received. Return to your MCP client and retry the tool.');
        resolve(authorizationCode);
      });
    }).finally(() => server.close());

    const tokens = code.then(authorizationCode => exchangeAuthorization(options.issuer, {
      ...options, redirectUri, authorizationCode, codeVerifier,
    }));
    const url = authorizationUrl.href;
    try {
      open(url);
    } catch {
      // The tool still returns a link when the browser cannot be opened.
    }
    return { url, tokens };
  } catch (error) {
    server.close();
    throw error;
  }
}

// The stdio process owns the session. Sign-in runs independently of the
// tool call so a timed-out or abandoned call cannot run a write after login.
export function localOAuthToken(env = process.env, open = openBrowser): () => Promise<string> {
  let session: { accessToken: string; refreshToken: string; refreshAt: number } | undefined;
  let signIn: Promise<string> | undefined;
  let signInError: VapiSignInError | undefined;
  let refreshing: Promise<string> | undefined;

  function remember(tokens: OAuthTokens, refreshToken = tokens.refresh_token): string {
    const lifetime = tokens.expires_in;
    if (!refreshToken || typeof lifetime !== 'number' || !Number.isFinite(lifetime) || lifetime <= 0) {
      throw new VapiSignInError('Vapi sign-in requires an expiring token and refresh access. Check the connector configuration.');
    }
    session = {
      accessToken: tokens.access_token,
      refreshToken,
      refreshAt: Date.now() + lifetime * 1000 - Math.min(60_000, lifetime * 100),
    };
    return session.accessToken;
  }

  async function promptSignIn(): Promise<never> {
    signIn ??= oauthOptions(env).then(options => startSignIn(options, open)).then(({ url, tokens }) => {
      void tokens.then(result => remember(result)).catch(error => {
        signInError = error instanceof VapiSignInError ? error
          : new VapiSignInError('Could not finish Vapi sign-in. Retry the tool to start again.');
      }).finally(() => { signIn = undefined; });
      return url;
    }).catch(error => {
      signIn = undefined;
      throw error instanceof VapiSignInError ? error
        : new VapiSignInError('Could not start Vapi sign-in. Check the connector configuration and retry.');
    });
    const url = await signIn;
    throw new VapiSignInError('Finish Vapi sign-in in your browser, then retry this tool. If the browser did not open, visit ' + url);
  }

  return async () => {
    if (signInError) {
      const error = signInError;
      signInError = undefined;
      throw error;
    }
    if (!session) return promptSignIn();
    if (session.refreshAt > Date.now()) return session.accessToken;

    const { refreshToken } = session;
    refreshing ??= oauthOptions(env).then(options => refreshAuthorization(options.issuer, {
      ...options, refreshToken,
    })).then(tokens => remember(tokens, tokens.refresh_token ?? refreshToken)).catch(error => {
      if (error instanceof InvalidGrantError) {
        session = undefined;
        return promptSignIn();
      }
      throw new VapiSignInError('Could not refresh Vapi sign-in. Retry this tool.');
    }).finally(() => { refreshing = undefined; });
    return refreshing;
  };
}
