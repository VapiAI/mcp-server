import { VapiClient, VapiEnvironment } from '@vapi-ai/server-sdk';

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

type Supplier = string | (() => string | Promise<string>) | undefined;

// vapiClient.fetch resolves relative paths only against an explicitly
// configured base URL, so resolve it the way the SDK's own resource clients
// do: baseUrl, then environment, then the default API host.
export async function resolveBaseUrl(vapiClient: VapiClient): Promise<string> {
  const options = (
    vapiClient as unknown as {
      _options?: { baseUrl?: Supplier; environment?: Supplier };
    }
  )._options;
  const get = async (supplier: Supplier) =>
    typeof supplier === 'function' ? await supplier() : supplier;
  return (
    (await get(options?.baseUrl)) ??
    (await get(options?.environment)) ??
    VapiEnvironment.Default
  );
}
