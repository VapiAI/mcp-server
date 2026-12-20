import { VapiClient, VapiEnvironment } from '@vapi-ai/server-sdk';

type ClientOptions = Omit<NonNullable<ConstructorParameters<typeof VapiClient>[0]>, 'token'>;

const DEFAULT_TIMEOUT_SECONDS = 60;

// The generated SDK stops its timeout once the response headers arrive, so a
// response whose body stalls after the headers holds the tool call (and the
// MCP request) open indefinitely. Give each attempt the same timeout through
// its fetch signal, which stays active while the body is read.
export function withResponseTimeout(fetchFn: typeof fetch, timeoutMs: number): typeof fetch {
  return (input, init = {}) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return fetchFn(input, { ...init, signal });
  };
}

/** Build the Vapi client used by local stdio and hosted MCP adapters. */
export const createVapiClient = (token: string, options: ClientOptions = {}): VapiClient => {
  if (!token) {
    throw new Error('No Vapi token available');
  }
  const baseFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = (options.timeoutInSeconds ?? DEFAULT_TIMEOUT_SECONDS) * 1000;
  return new VapiClient({ ...options, token, fetch: withResponseTimeout(baseFetch, timeoutMs) });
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
