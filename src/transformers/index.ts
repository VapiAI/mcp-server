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
import { legacyToolReplacements } from '../schemas/tool-openapi.js';
import type { AssistantSkillInput } from '../schemas/skill.js';
import {
  isRedactedHeader,
  REDACTED,
  rememberRestoredCredential,
  ReplacementCredentialsRequiredError,
} from '../utils/credential-redaction.js';

// ===== Assistant Transformers =====

export function transformAssistantInput(
  input: z.infer<typeof CreateAssistantInputSchema> & AssistantSkillInput
): Vapi.CreateAssistantDto {
  const assistantDto: any = {
    name: input.name,
  };

  assistantDto.model = { ...input.llm };

  if (input.toolIds && input.toolIds.length > 0) {
    assistantDto.model.toolIds = input.toolIds;
  }

  // The API stores skills under model, as it does tools. The server SDK
  // predates these fields, so they are set on the untyped DTO.
  if (input.skillIds && input.skillIds.length > 0) {
    assistantDto.model.skillIds = input.skillIds;
  }

  if (input.skillRefs && input.skillRefs.length > 0) {
    assistantDto.model.skillRefs = input.skillRefs;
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

  assistantDto.voice = { ...input.voice };

  if (input.firstMessage) {
    assistantDto.firstMessage = input.firstMessage;
  }

  if (input.firstMessageMode) {
    assistantDto.firstMessageMode = input.firstMessageMode;
  }

  return assistantDto as Vapi.CreateAssistantDto;
}

export function transformUpdateAssistantInput(
  input: z.infer<typeof UpdateAssistantInputSchema> & AssistantSkillInput,
  existing?: Vapi.Assistant
): Vapi.UpdateAssistantDto {
  const updateDto: any = {};

  if (input.name) {
    updateDto.name = input.name;
  }

  const hasToolIds = !!input.toolIds && input.toolIds.length > 0;
  // An empty skill list is a change: it detaches every skill.
  const hasSkills = input.skillIds !== undefined || input.skillRefs !== undefined;
  if (input.llm || hasToolIds || hasSkills || input.instructions) {
    // The API replaces the model object. Prompts, knowledge, tools and skills
    // belong to the assistant even though the API stores them under model.
    const existingModel: any = existing?.model ?? {};
    const model: any = input.llm && changesProviderOrModel(existingModel, input.llm)
      ? {
          ...(existingModel.messages && { messages: existingModel.messages }),
          ...(existingModel.toolIds && { toolIds: existingModel.toolIds }),
          ...(existingModel.tools && { tools: existingModel.tools }),
          ...(existingModel.knowledgeBase && { knowledgeBase: existingModel.knowledgeBase }),
          ...(existingModel.toolRefs && { toolRefs: existingModel.toolRefs }),
          ...(existingModel.skillIds && { skillIds: existingModel.skillIds }),
          ...(existingModel.skillRefs && { skillRefs: existingModel.skillRefs }),
        }
      : { ...existingModel };

    if (input.llm) {
      Object.assign(model, input.llm);
      if (
        model.provider === 'custom-llm' && model.headers && Object.keys(model.headers).length &&
        input.llm.headers === undefined && !sameServerDestination(model.url, existingModel.url)
      ) {
        throw new ReplacementCredentialsRequiredError(
          'When changing the custom LLM origin, supply new llm.headers or set llm.headers to {} to clear them.'
        );
      }
    }

    if (hasToolIds) {
      model.toolIds = input.toolIds;
    }

    if (input.skillIds !== undefined) {
      model.skillIds = input.skillIds;
    }

    if (input.skillRefs !== undefined) {
      model.skillRefs = input.skillRefs;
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
      (input.voice.voiceId === undefined || getAssistantVoiceId(stored) === input.voice.voiceId)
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
  const voiceId = getAssistantVoiceId(assistant.voice);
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
      voiceId: voiceId ?? '',
      ...(voiceModel ? { model: voiceModel } : {}),
    },
    transcriber: {
      provider: assistant.transcriber?.provider || 'deepgram',
      ...(transcriberModel ? { model: transcriberModel } : {}),
    },
    toolIds: assistant.model?.toolIds || [],
    // Present only when the assistant has skills. The server SDK predates them.
    ...skillsOf(assistant.model as { skillIds?: string[] | null; skillRefs?: Array<{ skillId: string; version: string }> | null } | undefined),
  };
}

function skillsOf(model?: { skillIds?: string[] | null; skillRefs?: Array<{ skillId: string; version: string }> | null }) {
  return {
    ...(model?.skillIds?.length ? { skillIds: model.skillIds } : {}),
    ...(model?.skillRefs?.length ? { skillRefs: model.skillRefs.map(({ skillId, version }) => ({ skillId, version })) } : {}),
  };
}

function getAssistantVoiceId(voice?: Vapi.AssistantVoice): string | undefined {
  if (!voice) return undefined;

  const voiceAny = voice as any;
  return voiceAny.voiceId || voiceAny.voice || undefined;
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

export function transformToolInput(input: z.infer<typeof CreateToolInputSchema>): any {
  return input;
}

function urlOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

function sameServerDestination(submittedUrl?: string, storedUrl?: string): boolean {
  if (submittedUrl === storedUrl) return true;
  const storedOrigin = storedUrl && urlOrigin(storedUrl);
  return !!storedOrigin && storedOrigin !== 'null' && !!submittedUrl && urlOrigin(submittedUrl) === storedOrigin;
}

/**
 * A PATCH that includes server.headers replaces the entire header map.
 * get_tool displays credential values as [REDACTED], so restore the stored
 * value when an edit omits the header or echoes the placeholder. Explicit
 * replacements win, and reusing a stored value requires the same URL origin.
 */
function preserveRedactedHeaders(
  submitted: Record<string, unknown> | undefined,
  stored: Record<string, unknown> | undefined,
  sameDestination: boolean
): Record<string, unknown> | undefined {
  const headers = new Map(Object.entries(submitted ?? {}).map(([name, value]) => [
    name.toLowerCase(), { name, value },
  ]));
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
): Record<string, unknown> {
  const { id, [legacyToolReplacements]: replacements, ...body } = input;
  // For untyped legacy function edits, the saved type disambiguates name and
  // description from their top-level API meanings on other tool types.
  if (existing?.type === 'function' && (typeof body.name === 'string' || typeof body.description === 'string')) {
    const { name, description } = body;
    body.function = {
      ...(typeof name === 'string' && { name }),
      ...(typeof description === 'string' && { description }),
      ...body.function as object,
    };
    delete body.name;
    delete body.description;
  }
  // PATCH replaces these objects. Preserve existing configuration for sparse edits.
  for (const key of ['function', 'server'] as const) {
    const submitted = body[key];
    if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) continue;
    const stored = replacements?.has(key) ? undefined : existing?.[key as keyof Vapi.GetToolsResponse];
    body[key] = { ...stored as object, ...submitted };
  }

  const submittedServer = input.server;
  if (submittedServer && typeof submittedServer === 'object' && !Array.isArray(submittedServer)) {
    const { headers, credentialId } = submittedServer as { headers?: unknown; credentialId?: unknown };
    const server = body.server as { url?: string; headers?: Record<string, unknown>; credentialId?: unknown };
    const stored = existing && 'server' in existing ? existing.server : undefined;
    const sameDestination = sameServerDestination(server.url, stored?.url);
    const replacementId = typeof credentialId === 'string' ? credentialId.trim().toLowerCase() : '';
    if (credentialId === REDACTED || (stored?.credentialId && !sameDestination && credentialId !== null &&
      (!replacementId || replacementId === stored.credentialId.trim().toLowerCase()))) {
      throw new ReplacementCredentialsRequiredError(
        'Supply a different server.credentialId when changing the URL origin, or set server.credentialId to null to remove it.'
      );
    }
    // The API replaces the server object, and its credentialId field must be a string if present.
    if (credentialId === null) delete server.credentialId;
    if (credentialId === undefined && stored?.credentialId !== undefined) server.credentialId = stored.credentialId;

    if (headers === undefined || (headers && typeof headers === 'object' && !Array.isArray(headers))) {
      const preserved = preserveRedactedHeaders(
        headers as Record<string, unknown> | undefined, stored?.headers, sameDestination
      );
      if (preserved !== undefined) server.headers = preserved;
    }
  }
  return body;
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
