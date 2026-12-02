import { assistantSchemaSnapshot as assistantSchema } from '../schemas/assistant-openapi.js';

const MAX_MESSAGES = 10;
const MAX_MESSAGE_LENGTH = 2048;
const MAX_ISSUES = 3;
const MAX_ALLOWED_VALUES = 25;

export const VALIDATION_DETAILS_PREFIX = '\nVapi validation details:\n';

export function omitValidationDetails(message: string): string {
  return message.split(VALIDATION_DETAILS_PREFIX, 1)[0];
}

export interface ValidationIssue {
  path: string;
  message: string;
  allowedValues?: string[];
}

interface PublicField {
  enum?: readonly unknown[];
  oneOf?: readonly PublicField[];
}

interface PublicVariant {
  name: string;
  properties: Readonly<Record<string, PublicField | undefined>>;
}

const voiceVariants: readonly PublicVariant[] = assistantSchema.voice;
const schemas: Record<string, readonly PublicVariant[]> = {
  voice: voiceVariants,
  model: assistantSchema.llm,
  transcriber: assistantSchema.transcriber,
};

function publicValues(field: PublicField | undefined): string[] {
  return [...(field?.enum ?? []), ...(field?.oneOf ?? []).flatMap(publicValues)]
    .filter((value): value is string => typeof value === 'string');
}

// Field paths come from the public API contract. Unknown property names can
// contain submitted data, including keys inside user-controlled maps.
const publicFields = new Map<string, Set<string>>([
  ['name', new Set()],
  ['firstMessage', new Set()],
  ['firstMessageMode', new Set(publicValues(assistantSchema.fields.firstMessageMode))],
  ['model.messages', new Set()],
  ['model.messages[].role', new Set()],
  ['model.messages[].content', new Set()],
  ['model.toolIds', new Set()],
  ['assistantId', new Set()],
  ['phoneNumberId', new Set()],
  ['customer.number', new Set()],
  ['schedulePlan.earliestAt', new Set()],
  ['type', new Set(publicValues(assistantSchema.fields.toolType))],
  ['function.name', new Set()],
  ['function.description', new Set()],
  ['function.parameters', new Set()],
  ['server.url', new Set()],
  ['server.timeoutSeconds', new Set()],
  ['method', new Set(publicValues(assistantSchema.fields.apiMethod))],
  ['url', new Set()],
]);

for (const [group, variants] of Object.entries(schemas)) {
  publicFields.set(group, new Set());
  for (const { properties } of variants) {
    for (const [name, field] of Object.entries(properties)) {
      const path = `${group}.${name}`;
      const values = publicFields.get(path) ?? new Set<string>();
      for (const value of publicValues(field)) values.add(value);
      publicFields.set(path, values);
    }
  }
}

const validationRules = new Map([
  ['must be a string', 'Must be a string.'],
  ['must be a boolean value', 'Must be a boolean.'],
  ['must be a number conforming to the specified constraints', 'Must be a number.'],
  ['must be an integer number', 'Must be an integer.'],
  ['must be an array', 'Must be an array.'],
  ['must be an object', 'Must be an object.'],
  ['must be a uuid', 'Must be a UUID.'],
  ['must be a url address', 'Must be a URL.'],
  ['must be a valid iso 8601 date string', 'Must be an ISO 8601 date.'],
  ['should not be empty', 'Is required.'],
]);

function matchingValues(hint: string, allowed: ReadonlySet<string>): string[] {
  return [...new Set(hint.split(',').map((value) => value.trim()))]
    .filter((value) => allowed.has(value))
    .slice(0, MAX_ALLOWED_VALUES);
}

function validationIssue(message: string): ValidationIssue | undefined {
  // Some voice providers return a lookup message that includes the submitted
  // voice ID. Keep only the field and the provider's documented choices.
  const voice = /^Voice (.+?) not found for provider ([a-z0-9-]+)(?:\. Hot tip, you may need to update your voice's language\. Available voices: (.+))?$/.exec(message);
  if (voice) {
    const [, rejectedValue, providerName, choices] = voice;
    const provider = voiceVariants.find(
      (variant) => publicValues(variant.properties.provider).includes(providerName)
    );
    if (!provider) return undefined;
    const allowed = new Set(publicValues(provider.properties.voiceId));
    allowed.delete(rejectedValue);
    const allowedValues = matchingValues(choices ?? '', allowed);
    return {
      path: 'voice.voiceId',
      message: 'Voice ID was rejected.',
      ...(allowedValues.length ? { allowedValues } : {}),
    };
  }

  const fieldError = /^([\w.\[\]-]+) (.+)$/.exec(message);
  if (!fieldError) return undefined;
  const path = fieldError[1].replace(/\.\d+(?=\.|$)|\[\d+\]/g, '[]');
  const allowed = publicFields.get(path);
  if (!allowed) return undefined;

  const rule = fieldError[2];
  const union = /^(?:must be one of the following values: [^;]+; or one of these objects: |must be one of these objects: )(.+)$/.exec(rule);
  if (union && Object.hasOwn(schemas, path)) {
    // Translate the listed DTO names to their documented provider choices.
    const names = new Set(union[1].split(',').map((name) => name.trim()));
    const allowedValues = schemas[path]
      .filter(({ name }) => names.has(name))
      .flatMap(({ properties }) => publicValues(properties.provider))
      .slice(0, MAX_ALLOWED_VALUES);
    return {
      path: path + '.provider',
      message: 'Must be a supported provider.',
      ...(allowedValues.length ? { allowedValues } : {}),
    };
  }
  const choices = /^must be one of the following values: (.+)$/.exec(rule);
  if (choices) {
    const allowedValues = matchingValues(choices[1], allowed);
    return {
      path,
      message: 'Must be a supported value.',
      ...(allowedValues.length ? { allowedValues } : {}),
    };
  }

  const safeRule = validationRules.get(rule.replace(/\.$/, '').toLowerCase());
  return safeRule ? { path, message: safeRule } : undefined;
}

export function isValidationStatus(status: unknown): status is 400 | 422 {
  return status === 400 || status === 422;
}

export interface VapiErrorDetails {
  hints: string[];
  issues: ValidationIssue[];
}

// Translate recognized diagnostics to fixed text. Upstream messages can
// contain arbitrary submitted values, including credentials without a prefix.
const clientErrorHints: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:assistant\.)?voice\.voiceId (?:must be one of|is invalid)\b/i, 'Check the voiceId supported by the selected voice provider.'],
  [/^(?:assistant\.)?voice\.provider (?:must be one of|is invalid)\b/i, 'Check the supported voice providers.'],
  [/^(?:assistant\.)?model\.model (?:must be one of|is invalid)\b/i, 'Check the model supported by the selected model provider.'],
  [/^(?:assistant\.)?transcriber\.model (?:must be one of|is invalid)\b/i, 'Check the model supported by the selected transcriber provider.'],
  [/^phone ?number\b[^\r\n]*\bnot found\b/i, 'The phone number was not found. Check the phoneNumberId and connected account.'],
  [/^(?:assistant\b[^\r\n]*\bnot found\b|invalid assistant (?:id|reference)\b)/i, 'Check that the assistant reference exists in the connected account.'],
  [/^tool\b[^\r\n]*\bnot found\b/i, 'Check that the referenced tool exists in the connected account.'],
  [/^(?:missing (?:provider )?credentials?\b|(?:provider )?credentials? (?:not found|missing)\b)/i, 'Check that the required provider credential is configured in Vapi.'],
];

export function readVapiErrorDetails(status: unknown, body: unknown): VapiErrorDetails {
  const hints = new Set<string>();
  const issues = new Map<string, ValidationIssue>();
  if (typeof status === 'number' && status >= 400 && status < 500 && body && typeof body === 'object') {
    const { message } = body as { message?: unknown };
    const messages: unknown[] = Array.isArray(message) ? message : [message];
    const validationStatus = isValidationStatus(status);
    for (const entry of messages.slice(0, MAX_MESSAGES)) {
      if (typeof entry !== 'string' || entry.length > MAX_MESSAGE_LENGTH) continue;
      const text = entry.trim();
      const hint = clientErrorHints.find(([pattern]) => pattern.test(text))?.[1];
      if (hint) hints.add(hint);
      const issue = validationStatus ? validationIssue(text) : undefined;
      if (issue && !issues.has(issue.path)) issues.set(issue.path, issue);
    }
  }
  return { hints: [...hints].slice(0, MAX_ISSUES), issues: [...issues.values()].slice(0, MAX_ISSUES) };
}
