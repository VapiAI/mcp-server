import { notSignedIn } from './errors.js';
import { refreshAuthorization } from '@modelcontextprotocol/sdk/client/auth.js';
import { expiresAtFor, oauthClientOptions, tokenError } from './oauthClient.js';
import {
  readCredentials,
  withCredentialsLock,
  writeCredentials,
  type StoredCredentials,
} from './store.js';

// Refresh this long before the access token expires.
const REFRESH_MARGIN_MS = 60_000;

export interface TokenProviderOptions {
  path: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

// Hands the Vapi SDK a current access token for each request, refreshing it
// from the saved refresh token when it is about to expire. Failed API requests
// are never replayed; an expired or revoked sign-in surfaces as an error
// telling the user to run `login` again.
export class OAuthTokenProvider {
  private readonly path: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private current?: StoredCredentials;
  private inflight?: Promise<string>;

  constructor(options: TokenProviderOptions) {
    this.path = options.path;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private usable(credentials: StoredCredentials | undefined): credentials is StoredCredentials & {
    accessToken: string;
  } {
    return (
      !!credentials?.accessToken &&
      typeof credentials.accessTokenExpiresAt === 'number' &&
      credentials.accessTokenExpiresAt - REFRESH_MARGIN_MS > this.now()
    );
  }

  async getAccessToken(): Promise<string> {
    if (this.usable(this.current)) {
      return this.current.accessToken;
    }
    // Concurrent tool calls share one refresh.
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  private async refresh(): Promise<string> {
    return withCredentialsLock(this.path, async () => {
      // Another process may have refreshed (and rotated the refresh token)
      // since we last looked, so always start from what is on disk.
      const saved = await readCredentials(this.path);
      if (!saved) {
        this.current = undefined;
        throw notSignedIn();
      }
      if (this.usable(saved)) {
        this.current = saved;
        return saved.accessToken;
      }

      const client = await oauthClientOptions(saved, this.fetchImpl);
      const tokens = await refreshAuthorization(saved.issuer, {
        ...client, refreshToken: saved.refreshToken,
      }).catch(error => tokenError(error, true));
      const next: StoredCredentials = {
        ...saved,
        refreshToken: tokens.refresh_token ?? saved.refreshToken,
        accessToken: tokens.access_token,
        accessTokenExpiresAt: expiresAtFor(tokens.access_token, tokens.expires_in, this.now()),
      };
      await writeCredentials(this.path, next);
      this.current = next;
      return tokens.access_token;
    });
  }
}
