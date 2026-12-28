import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, jest, test } from '@jest/globals';

import { createVapiClient } from '../client.js';
import { localApiBaseUrl, localOAuthToken } from '../local-oauth.js';
import { withToolErrorHandling } from '../tools/utils.js';

test('refreshes an expired access token and signs in again if the refresh token expires', async () => {
  const browserUrls: URL[] = [];
  const grants: string[] = [];
  const apiTokens: (string | undefined)[] = [];
  const resource = 'https://vapi-api.example.test';
  let issuer = '';
  const server = createServer(async (request, response) => {
    const json = (body: unknown) => response.writeHead(200, {
      'Content-Type': 'application/json',
    }).end(JSON.stringify(body));
    switch (request.url?.split('?')[0]) {
      case '/.well-known/oauth-authorization-server':
        return json({
          issuer,
          authorization_endpoint: issuer + '/authorize',
          token_endpoint: issuer + '/token',
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
          authorization_response_iss_parameter_supported: true,
        });
      case '/token': {
        let requestBody = '';
        for await (const chunk of request) requestBody += chunk;
        const fields = new URLSearchParams(requestBody);
        const grant = fields.get('grant_type');
        grants.push(grant ?? '');
        const validClient = fields.get('client_id') === 'public-client' &&
          fields.get('resource') === resource && !fields.has('client_secret');
        if (!validClient) return response.writeHead(400).end();
        if (grant === 'refresh_token' && fields.get('refresh_token') === 'rotated-refresh') {
          return response.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            error: 'invalid_grant',
            error_description: 'Refresh token expired',
          }));
        }
        const authorization = browserUrls.at(-1);
        const code = browserUrls.length === 1 ? 'example-code' : 'new-login-code';
        const validGrant = grant === 'authorization_code'
          ? fields.get('code') === code &&
            fields.get('redirect_uri') === authorization?.searchParams.get('redirect_uri') &&
            createHash('sha256').update(fields.get('code_verifier') ?? '').digest('base64url') ===
              authorization?.searchParams.get('code_challenge')
          : grant === 'refresh_token' && fields.get('refresh_token') === 'original-refresh';
        if (!validGrant) return response.writeHead(400).end();
        const accessToken = grant === 'refresh_token' ? 'refreshed-test-token'
          : code === 'example-code' ? 'initial-test-token' : 'new-login-token';
        return json({
          access_token: accessToken,
          refresh_token: grant === 'refresh_token' ? 'rotated-refresh' : 'original-refresh',
          token_type: 'Bearer',
          expires_in: 3600,
        });
      }
      case '/assistant':
        apiTokens.push(request.headers.authorization);
        return json([]);
      default:
        return response.writeHead(404).end();
    }
  }).listen(0, '127.0.0.1');
  const startedAt = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(startedAt);
  try {
    await once(server, 'listening');
    issuer = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const env = {
      VAPI_OAUTH_ISSUER: issuer,
      VAPI_OAUTH_CLIENT_ID: 'public-client',
      VAPI_OAUTH_AUDIENCE: resource,
      VAPI_BASE_URL: issuer,
    };
    const token = localOAuthToken(env, url => browserUrls.push(new URL(url)));
    const api = createVapiClient(token, { baseUrl: localApiBaseUrl(env) });
    const pretendWrite = withToolErrorHandling(async () => {
      await api.assistants.list({ limit: 1 });
      return { content: [] };
    }, { write: true });
    const blocked = await Promise.all([pretendWrite(), pretendWrite()]);
    expect(browserUrls).toHaveLength(1);
    expect(apiTokens).toEqual([]);
    expect(blocked).toEqual([blocked[0], blocked[0]]);
    expect(blocked[0]).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'VAPI_SIGN_IN_REQUIRED', outcome: 'failed' } },
    });
    expect(blocked[0].content[0]).toMatchObject({
      type: 'text', text: expect.stringContaining(browserUrls[0].href),
    });
    const { searchParams } = browserUrls[0];
    expect(searchParams.get('code_challenge_method')).toBe('S256');
    expect(searchParams.get('scope')).toBe('openid offline_access');
    expect(searchParams.get('resource')).toBe(resource);
    const redirect = new URL(searchParams.get('redirect_uri')!);
    redirect.searchParams.set('code', 'example-code');
    redirect.searchParams.set('state', 'wrong-state');
    redirect.searchParams.set('iss', issuer);
    expect((await fetch(redirect)).status).toBe(400);
    redirect.searchParams.set('state', searchParams.get('state')!);
    redirect.searchParams.delete('iss');
    expect((await fetch(redirect)).status).toBe(400);
    redirect.searchParams.set('iss', 'https://wrong.example.test');
    expect((await fetch(redirect)).status).toBe(400);
    expect(grants).toEqual([]);
    redirect.searchParams.set('iss', issuer);
    expect((await fetch(redirect)).status).toBe(200);

    async function retryAfterCallback() {
      let result = await pretendWrite();
      for (let attempt = 0; result.isError && attempt < 20; attempt++) {
        await sleep(20);
        result = await pretendWrite();
      }
      expect(result.isError).toBeUndefined();
    }

    await retryAfterCallback();
    expect(apiTokens).toEqual(['Bearer initial-test-token']);
    clock.mockReturnValue(startedAt + 3_600_000);
    await Promise.all([api.assistants.list({ limit: 1 }), api.assistants.list({ limit: 1 })]);
    expect(browserUrls).toHaveLength(1);
    expect(grants).toEqual(['authorization_code', 'refresh_token']);
    expect(apiTokens).toEqual([
      'Bearer initial-test-token', 'Bearer refreshed-test-token', 'Bearer refreshed-test-token',
    ]);

    clock.mockReturnValue(startedAt + 7_200_000);
    const needsNewLogin = await Promise.all([pretendWrite(), pretendWrite()]);
    expect(browserUrls).toHaveLength(2);
    expect(grants).toEqual(['authorization_code', 'refresh_token', 'refresh_token']);
    expect(apiTokens).toHaveLength(3);
    expect(needsNewLogin[0]).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining(browserUrls[1].href) }],
      structuredContent: { error: { code: 'VAPI_SIGN_IN_REQUIRED', outcome: 'failed' } },
    });
    expect(needsNewLogin[1]).toEqual(needsNewLogin[0]);

    const secondSignIn = browserUrls[1].searchParams;
    expect(secondSignIn.get('state')).not.toBe(searchParams.get('state'));
    expect(secondSignIn.get('code_challenge')).not.toBe(searchParams.get('code_challenge'));
    const nextRedirect = new URL(secondSignIn.get('redirect_uri')!);
    nextRedirect.searchParams.set('code', 'new-login-code');
    nextRedirect.searchParams.set('state', secondSignIn.get('state')!);
    nextRedirect.searchParams.set('iss', issuer);
    expect((await fetch(nextRedirect)).status).toBe(200);
    await retryAfterCallback();
    expect(apiTokens).toHaveLength(4);
    expect(apiTokens.at(-1)).toBe('Bearer new-login-token');
    expect(grants).toEqual(['authorization_code', 'refresh_token', 'refresh_token', 'authorization_code']);
  } finally {
    clock.mockRestore();
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }
}, 10_000);
