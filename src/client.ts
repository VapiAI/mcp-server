import { VapiClient } from '@vapi-ai/server-sdk';

type ClientOptions = Omit<NonNullable<ConstructorParameters<typeof VapiClient>[0]>, 'token'>;

/** Build the Vapi client used by local stdio and hosted MCP adapters. */
export const createVapiClient = (token: string, options: ClientOptions = {}): VapiClient => {
  if (!token) {
    throw new Error('No Vapi token available');
  }
  return new VapiClient({ ...options, token });
};
