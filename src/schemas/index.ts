import { z } from 'zod';
import { withTargetId } from './target-id.js';
import { ToolCreateSchema, ToolUpdateSchema } from './tool-openapi.js';
import { CreateAssistantNameSchema, UpdateAssistantNameSchema, VoiceInputSchema, TranscriberInputSchema, LLMInputSchema, apiField } from './assistant-openapi.js';

export const EmptyInputSchema = z.object({});

export const ListInputSchema = z.strictObject({
  // Keep discovery compact while validating the full ISO timestamp at runtime.
  before: z.string().meta({ format: 'date-time' }).pipe(z.iso.datetime({ offset: true })).optional().describe(
    'Use pagination.nextBefore to continue.'
  ),
  // Legacy: clients with cached tool definitions still send the PostHog
  // telemetry fields removed in AX-32. Accept and ignore them. `deprecated`
  // keeps them out of tools/list, and the SDK list calls ignore unknown keys.
  context: z.unknown().optional().meta({ deprecated: true }),
  llm_model: z.unknown().optional().meta({ deprecated: true }),
});

// Only options shared by the deployed GET /call contract and server SDK v3.
// Keep one API row available for pagination lookahead (API maximum: 1000).
export const CALL_LIST_LIMIT_MAX = 100;
const CallListTimestamp = z.string().meta({ format: 'date-time' }).pipe(z.iso.datetime({ offset: true })).optional();
export const ListCallsInputSchema = ListInputSchema.extend({
  id: z.uuid().optional().describe('Filter by call ID.'),
  assistantId: z.uuidv4().optional().describe('Filter by assistant ID.'),
  phoneNumberId: z.uuidv4().optional().describe('Filter by phone number ID.'),
  limit: z.number().int().min(1).max(CALL_LIST_LIMIT_MAX).optional().describe('Maximum calls per page (1–100; default 10).'),
  createdAtGt: CallListTimestamp.describe('Created after this ISO timestamp (exclusive).'),
  createdAtLt: CallListTimestamp.describe('Created before this ISO timestamp (exclusive); combined with before using the earlier bound.'),
  createdAtGe: CallListTimestamp.describe('Created at or after this ISO timestamp.'),
  createdAtLe: CallListTimestamp.describe('Created at or before this ISO timestamp.'),
  updatedAtGt: CallListTimestamp.describe('Updated after this ISO timestamp (exclusive).'),
  updatedAtLt: CallListTimestamp.describe('Updated before this ISO timestamp (exclusive).'),
  updatedAtGe: CallListTimestamp.describe('Updated at or after this ISO timestamp.'),
  updatedAtLe: CallListTimestamp.describe('Updated at or before this ISO timestamp.'),
});

// ===== Model Provider and Models =====

export const ModelProvider = {
  OpenAI: 'openai',
  Anthropic: 'anthropic',
  GoogleAI: 'google',
} as const;

export const OpenAIModels = {
  GPT41: 'gpt-4.1',
  GPT4o: 'gpt-4o',
  GPT4oMini: 'gpt-4o-mini',
} as const;

export const AnthropicModels = {
  Claude3Sonnet: 'claude-3-7-sonnet-20250219',
  Claude3Haiku: 'claude-3-5-haiku-20241022',
} as const;

export const GoogleModels = {
  GeminiPro: 'gemini-1.5-pro',
  GeminiFlash: 'gemini-1.5-flash',
  Gemini2Flash: 'gemini-2.0-flash',
  Gemini2Pro: 'gemini-2.0-pro',
} as const;

export type ModelProviderType =
  (typeof ModelProvider)[keyof typeof ModelProvider];
export type OpenAIModelType = (typeof OpenAIModels)[keyof typeof OpenAIModels];
export type AnthropicModelType =
  (typeof AnthropicModels)[keyof typeof AnthropicModels];
export type GoogleModelType = (typeof GoogleModels)[keyof typeof GoogleModels];

const LLMSchema = z.union([
  LLMInputSchema,
  z.string().transform((value, ctx) => {
    try { return JSON.parse(value); }
    catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid JSON. Provide an LLM object or a valid JSON object string.' });
      return z.NEVER;
    }
  }).pipe(LLMInputSchema),
]);

export const DEFAULT_LLM = {
  provider: ModelProvider.OpenAI,
  model: OpenAIModels.GPT41,
};

export type VoiceProviderType = z.infer<typeof VoiceInputSchema>['provider'];

export const DEFAULT_VOICE = {
  provider: 'vapi' as VoiceProviderType,
  voiceId: 'Elliot',
};

// Soniox uses the API's current default model when no model is supplied.
export const DEFAULT_TRANSCRIBER = {
  provider: 'soniox',
};

export const ElevenLabsVoiceIds = {
  Talia: 'talia',
  // ElevenLabs retires this voice on 2026-12-31. Saved assistants still use the name.
  Sarah: 'sarah',
  Phillip: 'phillip',
  Steve: 'steve',
  Joseph: 'joseph',
  Myra: 'myra',
} as const;

// ===== Common Schemas =====

export const BaseResponseSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// ===== Assistant Schemas =====

export const CreateAssistantInputSchema = z.object({
  name: CreateAssistantNameSchema.describe('Name of the assistant'),
  instructions: apiField<string>('instructions', { nullable: false })
    .optional()
    .default('You are a helpful assistant.')
    .describe('Instructions for the assistant'),
  llm: LLMSchema
    .default(DEFAULT_LLM)
    .describe('LLM configuration'),
  toolIds: apiField<string[]>('toolIds')
    .optional()
    .describe('IDs of tools to use with this assistant'),
  transcriber: TranscriberInputSchema
    .default(DEFAULT_TRANSCRIBER)
    .describe('Transcription configuration'),
  voice: VoiceInputSchema
    .default(DEFAULT_VOICE)
    .describe('Voice configuration'),
  firstMessage: apiField<string>('firstMessage')
    .optional()
    .default('Hello, how can I help you today?')
    .describe('First message to say to the user'),
  firstMessageMode: apiField<'assistant-speaks-first' | 'assistant-waits-for-user' | 'assistant-speaks-first-with-model-generated-message'>('firstMessageMode')
    .optional()
    // Keep the advertised default without applying it to omitted input (Zod 3 behavior).
    .meta({ default: 'assistant-speaks-first' })
    .describe('This determines who speaks first, either assistant or user'),
});

export const AssistantOutputSchema = BaseResponseSchema.extend({
  name: z.string(),
  llm: z.object({
    provider: z.string(),
    model: z.string(),
  }),
  voice: z.object({
    provider: z.string(),
    voiceId: z.string(),
    model: z.string().optional(),
  }),
  transcriber: z.object({
    provider: z.string(),
    model: z.string().optional(),
  }),
  toolIds: z.array(z.string()).optional(),
});

const detailFields = z.array(z.string().min(1).max(256)).max(20).optional();

export const GetAssistantInputSchema = withTargetId(z.object({
  fields: detailFields.describe('API field paths or * for all.'),
}), 'assistantId', apiField<string>('assistantId').describe('ID of the assistant to get'));

export const UpdateAssistantInputSchema = withTargetId(z.object({
  name: UpdateAssistantNameSchema.optional().describe('New name for the assistant'),
  instructions: apiField<string>('instructions', { nullable: false })
    .optional()
    .describe('New instructions for the assistant'),
  llm: LLMSchema
    .optional()
    .describe('A provider or model change replaces LLM settings. Instructions, messages, and attached tools carry over. Sparse updates keep other settings on the same provider and model.'),
  toolIds: apiField<string[]>('toolIds')
    .optional()
    .describe('New IDs of tools to use with this assistant'),
  transcriber: TranscriberInputSchema
    .optional()
    .describe('Changing provider or model replaces transcription settings. Sparse edits on the same provider and model keep omitted settings. Check support for language, numerals, and keyterms.'),
  voice: VoiceInputSchema
    .optional()
    .describe('Changing provider, model, or voice ID replaces voice settings. Sparse edits preserve omitted settings when all three stay the same. Check language and pronunciation support.'),
  firstMessage: apiField<string>('firstMessage')
    .optional()
    .describe('First message to say to the user'),
  firstMessageMode: apiField<'assistant-speaks-first' | 'assistant-waits-for-user' | 'assistant-speaks-first-with-model-generated-message'>('firstMessageMode')
    .optional()
    .describe('This determines who speaks first, either assistant or user'),
}), 'assistantId', apiField<string>('assistantId').describe('ID of the assistant to update'));

// ===== Call Schemas =====

export const CallInputSchema = z.object({
  assistantId: apiField<string>('callAssistantId')
    .optional()
    .describe('ID of the assistant to use for the call'),
  phoneNumberId: apiField<string>('callPhoneNumberId')
    .optional()
    .describe('ID of the phone number to use for the call'),
  customer: z
    .object({
      number: apiField<string>('customerNumber').describe('Customer phone number'),
    })
    .optional()
    .describe('Customer information'),
  scheduledAt: apiField<string>('scheduledAt')
    .optional()
    .describe(
      'ISO datetime string for when the call should be scheduled (e.g. "2025-03-25T22:39:27.771Z")'
    ),
  assistantOverrides: z
    .object({
      variableValues: apiField<Record<string, unknown>>('variableValues')
        .optional()
        .describe(
          'Key-value pairs for dynamic variables to use in the assistant\'s prompts (e.g. {"name": "Joe", "age": "24"})'
        ),
    })
    .optional()
    .describe('Overrides for the assistant configuration'),
});

// Message schema for call transcript messages
const CallMessageSchema = z.object({
  role: z.string(),
  message: z.string().optional(),
  time: z.number().optional(),
  secondsFromStart: z.number().optional(),
  content: z.string().optional(),
}).passthrough();

// Cost breakdown schema
const CostBreakdownSchema = z.object({
  stt: z.number().optional(),
  llm: z.number().optional(),
  tts: z.number().optional(),
  vapi: z.number().optional(),
  total: z.number().optional(),
}).passthrough();

export const CallOutputSchema = BaseResponseSchema.extend({
  status: z.string(),
  endedReason: z.string().optional(),
  assistantId: z.string().optional(),
  phoneNumberId: z.string().optional(),
  customer: z
    .object({
      number: z.string().optional(),
    })
    .passthrough()
    .optional(),
  scheduledAt: z.string().optional(),
  // Full transcript fields
  messages: z.array(CallMessageSchema).optional(),
  transcript: z.string().optional(),
  // Recording URLs
  recordingUrl: z.string().optional(),
  stereoRecordingUrl: z.string().optional(),
  // Cost information
  cost: z.number().optional(),
  costBreakdown: CostBreakdownSchema.optional(),
  // Analysis and artifact data
  analysis: z.any().optional(),
  artifact: z.any().optional(),
  // Additional call metadata
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  type: z.string().optional(),
  // Allow any additional fields from the API
}).passthrough();

export const GetCallInputSchema = withTargetId(z.object({
  fields: detailFields.describe('API field paths or * for all.'),
}), 'callId', apiField<string>('callId').describe('ID of the call to get'));

// ===== Phone Number Schemas =====

export const CreatePhoneNumberInputSchema = z.strictObject({
  numberDesiredAreaCode: z.string()
    .regex(/^(?:[0-9]{3}|any)$/, 'Enter a three-digit US area code or "any".')
    .optional()
    .describe('Three-digit US area code. Omit or use "any" when the user has no area-code preference.'),
  assistantId: apiField<string>('assistantId').describe('ID of the saved assistant that should answer inbound calls'),
});

export const GetPhoneNumberInputSchema = withTargetId(z.object({
  fields: detailFields.describe('API field paths or * for all.'),
}), 'phoneNumberId', apiField<string>('phoneNumberId').describe('ID of the phone number to get'));

export const UpdatePhoneNumberInputSchema = withTargetId(z.strictObject({
  assistantId: apiField<string>('assistantId').describe('ID of the saved assistant that should answer inbound calls'),
}), 'phoneNumberId', apiField<string>('phoneNumberId').describe('ID of the existing phone number'));

export const PhoneNumberOutputSchema = BaseResponseSchema.extend({
  name: z.string().optional(),
  phoneNumber: z.string().optional(),
  status: z.string().optional(),
  assistantId: z.string().optional(),
  squadId: z.string().optional(),
  workflowId: z.string().optional(),
  capabilities: z
    .object({
      sms: z.boolean().optional(),
      voice: z.boolean().optional(),
    })
    .optional(),
});

// ===== Tool Schemas =====

export const GetToolInputSchema = withTargetId(z.object({
  fields: detailFields.describe('API field paths or * for all.'),
}), 'toolId', apiField<string>('toolId').describe('ID of the tool to get'));

export const CreateToolInputSchema = ToolCreateSchema;
export const UpdateToolInputSchema: typeof ToolUpdateSchema = ToolUpdateSchema;

const ServerSchema = z.object({ url: z.string(), headers: z.record(z.string(), z.string()).optional() });

export const ToolOutputSchema = BaseResponseSchema.extend({
  type: z
    .string()
    .describe('Type of the tool (dtmf, function, mcp, query, etc.)'),
  name: z.string().describe('Name of the tool'),
  description: z.string().describe('Description of the tool'),
  parameters: z.record(z.string(), z.any()).describe('Parameters of the tool'),
  server: ServerSchema.describe('Server of the tool'),
});

// ===== API Schema Lookup =====

export const GetApiSchemaInputSchema = z.object({
  tool: z.enum(['create_tool', 'update_tool']).optional().describe('Discover bundled accepted tool types, or look up a named bundled schema and its examples'),
  name: z
    .string()
    .optional()
    .describe(
      'Exact schema name to return, e.g. "CreateTransferCallToolDTO" or "TransferPlan"'
    ),
  search: z
    .string()
    .optional()
    .describe(
      'Case-insensitive text to find schema names, e.g. "transfer". Used when name is not given.'
    ),
});

export * from './simulation.js';
