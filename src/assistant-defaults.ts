import { VapiClient, VapiError } from '@vapi-ai/server-sdk';
import { z } from 'zod';
import { resolveBaseUrl } from './client.js';

// The API owns these settings. Check the response shape without restricting
// provider/model values to the MCP package's shipped input-schema snapshot.
const providerConfig = z.looseObject({
  provider: z.string().min(1),
  model: z.string().optional(),
  version: z.string().optional(),
});
const assistantDefaultsSchema = z.object({
  model: providerConfig,
  voice: providerConfig.extend({ voiceId: z.string().min(1) }),
  transcriber: providerConfig,
  preset: z.string().min(1),
});

export type AssistantDefaults = z.infer<typeof assistantDefaultsSchema>;

export async function getAssistantDefaults(vapiClient: VapiClient): Promise<AssistantDefaults> {
  const baseUrl = await resolveBaseUrl(vapiClient);
  const response = await vapiClient.fetch(`${baseUrl.replace(/\/+$/, '')}/assistant/create-defaults`);
  if (!response.ok) {
    throw new VapiError({
      message: 'Could not load Vapi assistant defaults.',
      statusCode: response.status,
      rawResponse: response,
    });
  }
  return assistantDefaultsSchema.parse(await response.json());
}
