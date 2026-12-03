import { VapiClient } from '@vapi-ai/server-sdk';

type ClientOptions = Omit<NonNullable<ConstructorParameters<typeof VapiClient>[0]>, 'token'>;

// An API key, or a function returning a current OAuth access token. The SDK
// calls the function for every request, so the token can refresh mid-session.
export type VapiToken = string | (() => Promise<string>);

/** Build the Vapi client used by local stdio and hosted MCP adapters. */
export const createVapiClient = (token: VapiToken, options: ClientOptions = {}): VapiClient => {
  if (!token) {
    throw new Error('No Vapi token available');
  }
  return new VapiClient({ ...options, token });
};
