import { VapiClient } from '@vapi-ai/server-sdk';
import { z } from 'zod';

import { extendedApiRequest } from './extended-api.js';

// Asked before the tools are registered, so it holds up the connection:
// one attempt, with the whole exchange bounded.
const AVAILABILITY_TIMEOUT_MS = 5_000;

const AvailabilitySchema = z.object({ goals: z.boolean() });

/**
 * Whether the credential's organization may use goals, from `GET /call-health/availability`.
 * Any failure, including an API that does not have the route yet, answers false.
 */
export async function callHealthAvailable(vapiClient: VapiClient): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AVAILABILITY_TIMEOUT_MS);
  try {
    const body = await extendedApiRequest<unknown>(vapiClient, {
      method: 'GET',
      path: '/call-health/availability',
      maxRetries: 0,
      abortSignal: controller.signal,
    });
    const parsed = AvailabilitySchema.safeParse(body);
    return parsed.success && parsed.data.goals;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The `callHealth` option for a connection. `VAPI_MCP_CALL_HEALTH=true` or `false` decides
 * without a request; any other value asks the API.
 */
export async function resolveCallHealth(vapiClient: VapiClient, setting: string | undefined): Promise<boolean> {
  if (setting === 'true') return true;
  if (setting === 'false') return false;
  return callHealthAvailable(vapiClient);
}
