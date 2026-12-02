import { VapiClient } from '@vapi-ai/server-sdk';
import { withSafeVapiErrors } from './utils/vapi-error-response.js';

type ClientOptions = Omit<NonNullable<ConstructorParameters<typeof VapiClient>[0]>, 'token'>;

/** Build the Vapi client used by local stdio and hosted MCP adapters. */
export const createVapiClient = (token: string, options: ClientOptions = {}): VapiClient => {
  if (!token) {
    throw new Error('No Vapi token available');
  }
  const fetcher = options.fetch ?? ((input, init) => fetch(input, init));
  return new VapiClient({ ...options, token, fetch: withSafeVapiErrors(fetcher) });
};
