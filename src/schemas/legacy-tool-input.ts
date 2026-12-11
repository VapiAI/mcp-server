import { z } from 'zod';
import { deprecateParameter, DEPRECATED_PREFIX } from '../tools/versioning.js';
import { apiField, apiObjectField, functionRequiresName, requiredToolConfigurations } from './assistant-openapi.js';

const headers = apiField<Record<string, string>>('serverHeaders').pipe(z.record(z.string(), z.string()));
const url = (field: 'serverUrl' | 'apiUrl') => apiField<string>(field).pipe(z.string().url());

// The public 0.4.0 input, kept separate from the API DTO accepted by current clients.
export const legacyToolFields = z.strictObject({
  name: deprecateParameter(apiField<string>('functionName').optional(), { replacement: 'function.name' }),
  description: deprecateParameter(apiField<string>('functionDescription').optional(), { replacement: 'function.description' }),
  sms: deprecateParameter(z.object({
    metadata: deprecateParameter(z.object({ from: z.string() }), { replacement: 'metadata' }),
  }).optional(), { replacement: 'metadata' }),
  transferCall: deprecateParameter(z.object({
    destinations: deprecateParameter(
      z.array(apiField<Record<string, unknown>>('transferDestination', { additionalProperties: true })),
      { replacement: 'destinations' },
    ),
  }).optional(), { replacement: 'destinations' }),
  function: z.object({
    parameters: apiObjectField('functionParameters'),
    server: deprecateParameter(z.object({ url: url('serverUrl'), headers: headers.optional() }), { replacement: 'server' }),
  }).optional(),
  apiRequest: deprecateParameter(z.object({
    url: url('apiUrl'),
    method: apiField<string>('apiMethod').default('POST'),
    headers: headers.optional(),
    body: apiObjectField('apiBody').optional(),
    backoffPlan: z.object({
      type: apiField<string>('backoffType').default('fixed'),
      maxRetries: apiField<number>('backoffMaxRetries').default(3),
      baseDelaySeconds: apiField<number>('backoffDelay').default(1),
    }).optional(),
    timeoutSeconds: apiField<number>('apiTimeout').default(20),
  }).optional(), { replacement: 'top-level API fields' }),
  additionalFields: deprecateParameter(z.record(z.string(), z.unknown()).optional(), { replacement: 'top-level API fields' }),
});

export const legacyCreateToolInput = legacyToolFields.extend({
  type: apiField<'sms' | 'transferCall' | 'function' | 'apiRequest'>('toolType'),
}).superRefine((input, ctx) => {
  if (requiredToolConfigurations.includes(input.type) && !input[input.type]) {
    ctx.addIssue({ code: 'custom', path: [input.type], message: 'This configuration is required for the selected tool type.' });
  }
  if (functionRequiresName && input.type === 'function' && (input.function || input.description) && !input.name) {
    ctx.addIssue({ code: 'custom', path: ['name'], message: 'A function name is required when providing a function definition.' });
  }
});

const legacyWrappers = ['sms', 'transferCall', 'apiRequest', 'additionalFields'] as const;
const legacyFunctionFields = ['name', 'description'] as const;

export function usesLegacyToolShape(input: Record<string, unknown>): boolean {
  return legacyWrappers.some(field => Object.hasOwn(input, field)) ||
    (typeof input.function === 'object' && input.function !== null && Object.hasOwn(input.function, 'server')) ||
    (input.type === 'function' && legacyFunctionFields.some(field => Object.hasOwn(input, field)));
}

export const legacyToolShape = {
  anyOf: [
    ...legacyWrappers.map(field => ({ required: [field] })),
    { required: ['function'], properties: { function: { type: 'object' as const, required: ['server'] } } },
    ...legacyFunctionFields.map(field => ({ required: ['type', field], properties: { type: { const: 'function' } } })),
  ],
};

export const legacyToolDescription = `${DEPRECATED_PREFIX} use direct API fields instead.`;

export function normalizeLegacyToolFields(input: z.output<typeof legacyToolFields>): Record<string, unknown> {
  const { name, description, function: definition, sms, transferCall, apiRequest, additionalFields } = input;
  return {
    ...(name || description || definition ? {
      function: {
        ...(name && { name }),
        ...(description && { description }),
        ...(definition && { parameters: definition.parameters }),
      },
    } : {}),
    ...(definition && { server: definition.server }),
    ...(sms && { metadata: sms.metadata }),
    ...(transferCall && { destinations: transferCall.destinations }),
    ...apiRequest,
    ...additionalFields,
  };
}
