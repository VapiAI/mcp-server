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

type ApiField = (typeof assistantSchema.fields)[string];

const providerSchemas = new Map([
  ['voice', assistantSchema.voice],
  ['model', assistantSchema.llm],
  ['transcriber', assistantSchema.transcriber],
]);

function publicValues(field: ApiField | undefined): string[] {
  return [...(field?.enum ?? []), ...(field?.oneOf ?? []).flatMap(publicValues)]
    .filter((value): value is string => typeof value === 'string');
}

// The API can embed caller-supplied map keys in error paths. Recognize only
// complete public paths. A declared parent never makes its children safe.
const publicPaths = new Set([
  ...providerSchemas.keys(),
  'name',
  'firstMessage',
  'firstMessageMode',
  'model.messages',
  'model.messages[].role',
  'model.messages[].content',
  'model.toolIds',
  'assistantId',
  'phoneNumberId',
  'customer.number',
  'schedulePlan.earliestAt',
  'type',
  'function.name',
  'function.description',
  'function.parameters',
  'server.url',
  'server.timeoutSeconds',
  'method',
  'url',
]);
const publicChoices = new Map([
  ['firstMessageMode', publicValues(assistantSchema.fields.firstMessageMode)],
  ['type', publicValues(assistantSchema.fields.toolType)],
  ['method', publicValues(assistantSchema.fields.apiMethod)],
]);

for (const [group, variants] of providerSchemas) {
  for (const { properties } of variants) {
    for (const [key, field] of Object.entries(properties)) {
      const path = group + '.' + key;
      publicPaths.add(path);
      const values = publicValues(field);
      if (values.length) publicChoices.set(path, (publicChoices.get(path) ?? []).concat(values));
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

function issue(path: string, message: string, values: string[] = []): ValidationIssue {
  const allowedValues = [...new Set(values)].slice(0, MAX_ALLOWED_VALUES);
  return { path, message, ...(allowedValues.length ? { allowedValues } : {}) };
}

function listedValues(text: string): string[] {
  return text.split(',').map((value) => value.trim());
}

const enumPrefix = 'must be one of the following values: ';
const unionPrefix = 'must be one of these objects: ';
const unionSeparator = '; or one of these objects: ';

function validationIssue(message: string): ValidationIssue | undefined {
  // Upstream voice lookup errors include the rejected ID. Only the static path
  // and published choices for that provider belong in the result.
  const voice = /^Voice (.+?) not found for provider ([a-z0-9-]+)(?:\. Hot tip, you may need to update your voice's language\. Available voices: (.+))?$/.exec(message);
  if (voice) {
    const [, rejectedValue, providerName, choices = ''] = voice;
    const provider = assistantSchema.voice.find(
      ({ properties }) => publicValues(properties.provider).includes(providerName)
    );
    if (!provider) return undefined;
    const allowed = publicValues(provider.properties.voiceId);
    return issue('voice.voiceId', 'Voice ID was rejected.',
      listedValues(choices).filter((value) => value !== rejectedValue && allowed.includes(value)));
  }

  const fieldError = /^([\w.\[\]-]+) (.+)$/.exec(message);
  if (!fieldError) return undefined;
  const path = fieldError[1].replace(/\.\d+(?=\.|$)|\[\d+\]/g, '[]');
  if (!publicPaths.has(path)) return undefined;

  const rule = fieldError[2];
  const variants = providerSchemas.get(path);
  const isEnum = rule.startsWith(enumPrefix);
  const dtoNames = rule.startsWith(unionPrefix)
    ? rule.slice(unionPrefix.length)
    : isEnum ? rule.split(unionSeparator)[1] : undefined;
  if (variants && dtoNames) {
    const names = listedValues(dtoNames);
    const providers = variants.filter(({ name }) => names.includes(name))
      .flatMap(({ properties }) => publicValues(properties.provider));
    return issue(path + '.provider', 'Must be a supported provider.', providers);
  }
  if (isEnum && rule.length > enumPrefix.length) {
    const allowed = publicChoices.get(path) ?? [];
    const choices = listedValues(rule.slice(enumPrefix.length)).filter((value) => allowed.includes(value));
    return issue(path, 'Must be a supported value.', choices);
  }

  const safeRule = validationRules.get(rule.replace(/\.$/, '').toLowerCase());
  return safeRule ? issue(path, safeRule) : undefined;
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
