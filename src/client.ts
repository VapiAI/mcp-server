import { VapiClient } from '@vapi-ai/server-sdk';

type ClientOptions = Omit<NonNullable<ConstructorParameters<typeof VapiClient>[0]>, 'token'>;

export type VapiToken = string | (() => Promise<string>);

// Raised locally before a Vapi request is sent. Its message is safe to show.
export class VapiSignInError extends Error {}

/** Build the Vapi client used by local stdio and hosted MCP adapters. */
export const createVapiClient = (token: VapiToken, options: ClientOptions = {}): VapiClient => {
  if (!token) {
    throw new Error('No Vapi token available');
  }
  return new VapiClient({ ...options, token });
};
