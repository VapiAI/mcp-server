import { Vapi } from '@vapi-ai/server-sdk';
import { z } from 'zod';
import {
  CreateAssistantInputSchema,
  CallInputSchema,
  AssistantOutputSchema,
  CallOutputSchema,
  PhoneNumberOutputSchema,
  ToolOutputSchema,
  UpdateAssistantInputSchema,
  CreateToolInputSchema,
  UpdateToolInputSchema,
} from '../schemas/index.js';
import {
  isRedactedHeader,
  REDACTED,
  rememberRestoredCredential,
  ReplacementCredentialsRequiredError,
} from '../utils/credential-redaction.js';

// ===== Assistant Transformers =====

export function transformAssistantInput(
  input: z.infer<typeof CreateAssistantInputSchema>
): Vapi.CreateAssistantDto {
  const assistantDto: any = {
    name: input.name,
  };

  assistantDto.model = {
    provider: input.llm.provider as any,
    model: input.llm.model,
  };

  if (input.toolIds && input.toolIds.length > 0) {
    assistantDto.model.toolIds = input.toolIds;
  }

  if (input.instructions) {
    assistantDto.model.messages = [
      {
        role: 'system',
        content: input.instructions,
      },
    ];
  }

  assistantDto.transcriber = { ...input.transcriber };

  assistantDto.voice = {
    provider: input.voice.provider as any,
    voiceId: input.voice.voiceId,
    ...(input.voice.model ? { model: input.voice.model } : {}),
  };

  if (input.firstMessage) {
    assistantDto.firstMessage = input.firstMessage;
  }

  if (input.firstMessageMode) {
    assistantDto.firstMessageMode = input.firstMessageMode;
  }

  return assistantDto as Vapi.CreateAssistantDto;
}

export function transformUpdateAssistantInput(
  input: z.infer<typeof UpdateAssistantInputSchema>,
  existing?: Vapi.Assistant
): Vapi.UpdateAssistantDto {
  const updateDto: any = {};

  if (input.name) {
    updateDto.name = input.name;
  }

  const hasToolIds = !!input.toolIds && input.toolIds.length > 0;
  if (input.llm || hasToolIds || input.instructions) {
    // The API replaces the model object. Prompts and attached tools belong to
    // the assistant even though the API stores them under model.
    const existingModel: any = existing?.model ?? {};
    const model: any = input.llm && changesProviderOrModel(existingModel, input.llm)
      ? {
          ...(existingModel.messages && { messages: existingModel.messages }),
          ...(existingModel.toolIds && { toolIds: existingModel.toolIds }),
          ...(existingModel.tools && { tools: existingModel.tools }),
          ...(existingModel.toolRefs && { toolRefs: existingModel.toolRefs }),
        }
      : { ...existingModel };

    if (input.llm) {
      model.provider = input.llm.provider as any;
      if (input.llm.model !== undefined) {
        model.model = input.llm.model;
      }
    }

    if (hasToolIds) {
      model.toolIds = input.toolIds;
    }

    if (input.instructions) {
      const otherMessages = (model.messages ?? []).filter(
        (message: any) => message.role !== 'system'
      );
      model.messages = [
        {
          role: 'system',
          content: input.instructions,
        },
        ...otherMessages,
      ];
    }

    updateDto.model = model;
  }

  if (input.transcriber) {
    // PATCH replaces the whole transcriber. Preserve omitted settings for edits
    // that keep the current provider and model.
    const stored = existing?.transcriber;
    updateDto.transcriber = stored && !changesProviderOrModel(stored, input.transcriber)
      ? { ...stored, ...input.transcriber }
      : input.transcriber;
  }

  if (input.voice) {
    const stored = existing?.voice;
    updateDto.voice = stored && !changesProviderOrModel(stored, input.voice) &&
      getAssistantVoiceId(stored) === input.voice.voiceId
      ? { ...stored, ...input.voice }
      : input.voice;
  }

  if (input.firstMessage) {
    updateDto.firstMessage = input.firstMessage;
  }

  if (input.firstMessageMode) {
    updateDto.firstMessageMode = input.firstMessageMode;
  }

  return updateDto as Vapi.UpdateAssistantDto;
}

function changesProviderOrModel(
  stored: { provider?: string; model?: string },
  input: { provider: string; model?: string }
): boolean {
  return input.provider !== stored.provider ||
    (input.model !== undefined && input.model !== stored.model);
}

export function transformAssistantOutput(
  assistant: Vapi.Assistant
): z.infer<typeof AssistantOutputSchema> {
  const voiceModel = getAssistantVoiceModel(assistant.voice);
  const transcriberModel = getAssistantTranscriberModel(assistant.transcriber);
  return {
    id: assistant.id,
    createdAt: assistant.createdAt,
    updatedAt: assistant.updatedAt,
    name: assistant.name || 'Vapi Assistant',
    llm: {
      provider: assistant.model?.provider || 'openai',
      model: assistant.model?.model || 'gpt-4o-mini',
    },
    voice: {
      provider: assistant.voice?.provider || '11labs',
      voiceId: getAssistantVoiceId(assistant.voice),
      ...(voiceModel ? { model: voiceModel } : {}),
    },
    transcriber: {
      provider: assistant.transcriber?.provider || 'deepgram',
      ...(transcriberModel ? { model: transcriberModel } : {}),
    },
    toolIds: assistant.model?.toolIds || [],
  };
}

function getAssistantVoiceId(voice?: Vapi.AssistantVoice): string {
  if (!voice) return '';

  const voiceAny = voice as any;
  return voiceAny.voiceId || voiceAny.voice || '';
}

function getAssistantVoiceModel(voice?: Vapi.AssistantVoice): string {
  if (!voice) return '';

  const voiceAny = voice as any;
  return voiceAny.model || '';
}

function getAssistantTranscriberModel(
  transcriber?: Vapi.AssistantTranscriber
): string {
  if (!transcriber) return '';

  const transcriberAny = transcriber as any;
  return transcriberAny.model || transcriberAny.transcriber || '';
}

// ===== Call Transformers =====

export function transformCallInput(
  input: z.infer<typeof CallInputSchema>
): Vapi.CreateCallDto {
  return {
    ...(input.assistantId ? { assistantId: input.assistantId } : {}),
    ...(input.phoneNumberId ? { phoneNumberId: input.phoneNumberId } : {}),
    ...(input.customer
      ? {
          customer: {
            number: input.customer.number,
          },
        }
      : {}),
    ...(input.scheduledAt
      ? {
          schedulePlan: {
            earliestAt: input.scheduledAt,
          },
        }
      : {}),
    ...(input.assistantOverrides
      ? {
          assistantOverrides: input.assistantOverrides,
        }
      : {}),
  };
}

export function transformCallOutput(
  call: Vapi.Call
): z.infer<typeof CallOutputSchema> {
  return {
    id: call.id,
    createdAt: call.createdAt,
    updatedAt: call.updatedAt,
    status: call.status || '',
    endedReason: call.endedReason,
    assistantId: call.assistantId,
    phoneNumberId: call.phoneNumberId,
    customer: call.customer
      ? {
          number: call.customer.number || '',
        }
      : undefined,
    scheduledAt: call.schedulePlan?.earliestAt,
  };
}

// ===== Phone Number Transformers =====

export function transformPhoneNumberOutput(
  phoneNumber: Vapi.GetPhoneNumbersResponse
): z.infer<typeof PhoneNumberOutputSchema> {
  return {
    id: phoneNumber.id,
    name: phoneNumber.name,
    createdAt: phoneNumber.createdAt,
    updatedAt: phoneNumber.updatedAt,
    phoneNumber: phoneNumber.number,
    status: phoneNumber.status,
    assistantId: phoneNumber.assistantId ?? undefined,
    squadId: phoneNumber.squadId ?? undefined,
    workflowId: phoneNumber.workflowId ?? undefined,
  };
}

// ===== Tool Transformers =====

export function transformToolInput(
  input: z.infer<typeof CreateToolInputSchema>
): any {
  let toolDto: any = {
    type: input.type,
  };

  // Add function definition if name and description are provided
  if (input.name || input.description) {
    toolDto.function = {
      ...(input.name && { name: input.name }),
      ...(input.description && { description: input.description }),
    };
  }

  // Handle different tool types using the new nested structure
  switch (input.type) {
    case 'sms':
      if (input.sms?.metadata) {
        toolDto.metadata = input.sms.metadata;
      }
      break;

    case 'transferCall':
      if (input.transferCall?.destinations) {
        toolDto.destinations = input.transferCall.destinations;
      }
      break;

    case 'function':
      if (input.function?.parameters && input.function?.server) {
        // For function tools, add parameters to the existing function object
        if (toolDto.function) {
          toolDto.function.parameters = input.function.parameters;
        } else {
          toolDto.function = {
            parameters: input.function.parameters,
          };
        }
        
        toolDto.server = {
          url: input.function.server.url,
          ...(input.function.server.headers && { headers: input.function.server.headers }),
        };
      }
      break;

    case 'apiRequest':
      if (input.apiRequest?.url) {
        toolDto.url = input.apiRequest.url;
        toolDto.method = input.apiRequest.method || 'POST';
        
        if (input.apiRequest.headers) toolDto.headers = input.apiRequest.headers;
        if (input.apiRequest.body) toolDto.body = input.apiRequest.body;
        if (input.apiRequest.backoffPlan) toolDto.backoffPlan = input.apiRequest.backoffPlan;
        if (input.apiRequest.timeoutSeconds) toolDto.timeoutSeconds = input.apiRequest.timeoutSeconds;
      }
      break;

    default:
      throw new Error(`Unsupported tool type: ${(input as any).type}`);
  }

  if (input.additionalFields) {
    Object.assign(toolDto, input.additionalFields);
  }

  return toolDto;
}

function urlOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * A PATCH that includes server.headers replaces the entire header map.
 * get_tool displays credential values as [REDACTED], so restore the stored
 * value when an edit omits the header or echoes the placeholder. Explicit
 * replacements win, and reusing a stored value requires the same URL origin.
 */
function preserveRedactedHeaders(
  submitted: Record<string, unknown> | null | undefined,
  stored: Record<string, unknown> | undefined,
  submittedUrl?: string,
  storedUrl?: string
): Record<string, unknown> | undefined {
  const headers = new Map(Object.entries(submitted ?? {}).map(([name, value]) => [
    name.toLowerCase(), { name, value },
  ]));
  const storedOrigin = storedUrl && urlOrigin(storedUrl);
  const sameDestination = submittedUrl === storedUrl ||
    (!!storedOrigin && storedOrigin !== 'null' && !!submittedUrl && urlOrigin(submittedUrl) === storedOrigin);

  for (const [name, value] of Object.entries(stored ?? {})) {
    if (!isRedactedHeader(name)) continue;
    const normalized = name.toLowerCase();
    const replacement = headers.get(normalized);
    if (replacement && replacement.value !== REDACTED) continue;

    if (!sameDestination) {
      throw new ReplacementCredentialsRequiredError('Supply replacement credentials for stored headers when changing the URL origin.');
    }
    if (value === REDACTED) {
      throw new ReplacementCredentialsRequiredError('A stored header value is redacted. Supply replacement credentials for that header.');
    }
    rememberRestoredCredential(value);
    headers.set(normalized, { name: replacement?.name ?? name, value });
  }

  if (submitted === undefined) return undefined;
  return Object.fromEntries([...headers.values()].map(({ name, value }) => [name, value]));
}

export function transformUpdateToolInput(
  input: z.infer<typeof UpdateToolInputSchema>,
  existing?: Vapi.GetToolsResponse
): any {
  let updateDto: any = {};
  // PATCH replaces `function` and `server` as a whole, so start from the
  // tool's current values. Sending only the changed fields drops
  // `function.name` and the API rejects the update.
  const existingFunction: any =
    existing && 'function' in existing ? existing.function : undefined;
  const existingServer: any =
    existing && 'server' in existing ? existing.server : undefined;

  // Add function definition if name and description are provided
  if (input.name || input.description) {
    updateDto.function = {
      ...existingFunction,
      ...(input.name && { name: input.name }),
      ...(input.description && { description: input.description }),
    };
  }

  // Handle SMS tool configuration
  if (input.sms?.metadata) {
    updateDto.metadata = input.sms.metadata;
  }

  // Handle Transfer call tool configuration
  if (input.transferCall?.destinations) {
    updateDto.destinations = input.transferCall.destinations;
  }

  // Handle Function tool configuration
  if (input.function?.parameters && input.function?.server) {
    // For function tools, add parameters to the existing function object
    if (updateDto.function) {
      updateDto.function.parameters = input.function.parameters;
    } else {
      updateDto.function = {
        ...existingFunction,
        parameters: input.function.parameters,
      };
    }

    updateDto.server = {
      ...existingServer,
      url: input.function.server.url,
      ...(input.function.server.headers && { headers: input.function.server.headers }),
    };
  }

  // Handle API Request tool configuration
  if (input.apiRequest) {
    if (input.apiRequest.url) updateDto.url = input.apiRequest.url;
    if (input.apiRequest.method) updateDto.method = input.apiRequest.method;
    if (input.apiRequest.headers) updateDto.headers = input.apiRequest.headers;
    if (input.apiRequest.body) updateDto.body = input.apiRequest.body;
    if (input.apiRequest.backoffPlan) updateDto.backoffPlan = input.apiRequest.backoffPlan;
    if (input.apiRequest.timeoutSeconds) updateDto.timeoutSeconds = input.apiRequest.timeoutSeconds;
  }

  if (input.additionalFields) {
    Object.assign(updateDto, input.additionalFields);
  }

  if (updateDto.server && typeof updateDto.server === 'object') {
    const submittedServer = Object.hasOwn(input.additionalFields ?? {}, 'server')
      ? input.additionalFields?.server
      : input.function?.server;
    const headers = preserveRedactedHeaders(
      submittedServer?.headers, existingServer?.headers, updateDto.server.url, existingServer?.url
    );
    const updatedHeaders = headers ?? existingServer?.headers;
    if (updatedHeaders !== undefined) {
      updateDto.server = { ...updateDto.server, headers: updatedHeaders };
    }
  }

  return updateDto;
}

export function transformToolOutput(
  tool: Vapi.GetToolsResponse
): z.infer<typeof ToolOutputSchema> {
  // Not every tool type in SDK 3.x has `function` or `server`.
  const toolFunction = 'function' in tool ? tool.function : undefined;
  const toolServer = 'server' in tool ? tool.server : undefined;
  return {
    id: tool.id,
    createdAt: tool.createdAt,
    updatedAt: tool.updatedAt,
    type: tool.type || '',
    name: toolFunction?.name || '',
    description: toolFunction?.description || '',
    parameters: toolFunction?.parameters || {},
    server: {
      url: toolServer?.url || '',
      headers: toolServer?.headers as Record<string, string> || {},
    }
  };
}
