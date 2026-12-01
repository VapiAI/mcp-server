import { VapiClient, VapiEnvironment } from '@vapi-ai/server-sdk';

export const createVapiClient = (token: string): VapiClient => {
  if (!token) {
    throw new Error('No Vapi token available');
  }
  return new VapiClient({ token });
};

type Supplier = string | (() => string | Promise<string>) | undefined;

// SDK passthrough requests only resolve relative paths when a base URL or
// environment was configured. Use the resource clients' default otherwise.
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
