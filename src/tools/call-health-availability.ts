import { VapiClient } from '@vapi-ai/server-sdk';
import { z } from 'zod';

import { extendedApiRequest } from './extended-api.js';

// Asked before the tools are registered, so it holds up the connection:
// one attempt, with the whole exchange bounded.
const AVAILABILITY_TIMEOUT_MS = 5_000;

const AvailabilitySchema = z.object({ goals: z.boolean(), callHealth: z.boolean() });

export type CallHealthAvailability = { goalWrites: boolean; callHealth: boolean };

const NONE: CallHealthAvailability = { goalWrites: false, callHealth: false };

/**
 * Which goal and Call Health tools the credential's organization may use, from
 * `GET /call-health/availability`. Any failure, including an API that does not
 * have the route yet, answers false for both.
 */
export async function callHealthAvailability(vapiClient: VapiClient): Promise<CallHealthAvailability> {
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
    return parsed.success ? { goalWrites: parsed.data.goals, callHealth: parsed.data.callHealth } : NONE;
  } catch {
    return NONE;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The goal and Call Health options for a connection. `VAPI_MCP_CALL_HEALTH=true`
 * or `false` decides both without a request; any other value asks the API.
 */
export async function resolveCallHealth(
  vapiClient: VapiClient,
  setting: string | undefined
): Promise<CallHealthAvailability> {
  if (setting === 'true') return { goalWrites: true, callHealth: true };
  if (setting === 'false') return NONE;
  return callHealthAvailability(vapiClient);
}
