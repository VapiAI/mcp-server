import { mkdir, writeFile } from 'node:fs/promises';
import { source, spec } from './openapi-source.mjs';

const schemas = spec.components.schemas;
const fields = {};
for (const field of ['voice', 'transcriber', 'llm']) {
  const keys = field === 'voice' ? ['provider', 'voiceId', 'model'] : ['provider', 'model'];
  const apiField = field === 'llm' ? 'model' : field;
  fields[field] = schemas.CreateAssistantDTO.properties[apiField].oneOf.map(({ $ref }) => {
    const name = $ref.split('/').at(-1);
    const schema = schemas[name];
    const providerKeys = field === 'transcriber' && name === 'DeepgramTranscriber'
      ? [...keys, 'language', 'numerals', 'keyterm']
      : keys;
    return {
      name,
      // Keep the original required list, including fields outside the MCP
      // surface, so projection cannot accidentally relax a provider contract.
      required: schema.required,
      properties: Object.fromEntries(providerKeys.filter(key => schema.properties[key]).map(key => [key, schema.properties[key]])),
    };
  });
}
const property = (schema, key) => {
  const result = schemas[schema]?.properties?.[key];
  if (!result) throw new Error(`Missing published field: ${schema}.${key}`);
  return result;
};
const apiFields = {
  firstMessage: property('CreateAssistantDTO', 'firstMessage'),
  firstMessageMode: property('CreateAssistantDTO', 'firstMessageMode'),
  toolIds: property('OpenAIModel', 'toolIds'),
  instructions: property('OpenAIMessage', 'content'),
  callAssistantId: property('CreateCallDTO', 'assistantId'),
  callPhoneNumberId: property('CreateCallDTO', 'phoneNumberId'),
  customerNumber: property('CreateCustomerDTO', 'number'),
  scheduledAt: property('SchedulePlan', 'earliestAt'),
  variableValues: property('AssistantOverrides', 'variableValues'),
  functionName: property('OpenAIFunction', 'name'),
  functionDescription: property('OpenAIFunction', 'description'),
  functionParameters: property('OpenAIFunction', 'parameters'),
  serverUrl: property('Server', 'url'),
  serverHeaders: property('Server', 'headers'),
  apiUrl: property('CreateApiRequestToolDTO', 'url'),
  apiMethod: property('CreateApiRequestToolDTO', 'method'),
  apiBody: property('CreateApiRequestToolDTO', 'body'),
  apiTimeout: property('CreateApiRequestToolDTO', 'timeoutSeconds'),
  backoffType: property('BackoffPlan', 'type'),
  backoffMaxRetries: property('BackoffPlan', 'maxRetries'),
  backoffDelay: property('BackoffPlan', 'baseDelaySeconds'),
};
const transferProperties = ['type', 'number', 'extension', 'callerId', 'description'];
apiFields.transferDestination = {
  type: 'object', required: schemas.TransferDestinationNumber.required,
  properties: Object.fromEntries(transferProperties.map(key => [key, property('TransferDestinationNumber', key)])),
};
apiFields.toolType = { oneOf: ['CreateSmsToolDTO', 'CreateTransferCallToolDTO', 'CreateFunctionToolDTO', 'CreateApiRequestToolDTO']
  .map(name => property(name, 'type')) };
for (const [key, path] of Object.entries({ assistantId: '/assistant/{id}', callId: '/call/{id}', phoneNumberId: '/phone-number/{id}', toolId: '/tool/{id}' })) {
  apiFields[key] = spec.paths[path].get.parameters.find(parameter => parameter.in === 'path' && parameter.name === 'id').schema;
}
const definitions = {};
function closeReferences(value) {
  if (Array.isArray(value)) return value.forEach(closeReferences);
  if (!value || typeof value !== 'object') return;
  if (typeof value.$ref === 'string') {
    const prefix = '#/components/schemas/';
    if (!value.$ref.startsWith(prefix)) throw new Error(`Unsupported reference: ${value.$ref}`);
    const name = value.$ref.slice(prefix.length);
    if (!schemas[name]) throw new Error(`Missing reference: ${name}`);
    if (!definitions[name]) { definitions[name] = schemas[name]; closeReferences(schemas[name]); }
  }
  Object.values(value).forEach(closeReferences);
}
closeReferences(apiFields);
const snapshot = {
  source,
  name: {
    create: schemas.CreateAssistantDTO.properties.name,
    update: schemas.UpdateAssistantDTO.properties.name,
  },
  ...fields,
  fields: apiFields,
  definitions,
  requiredToolConfigurations: ['CreateSmsToolDTO', 'CreateTransferCallToolDTO', 'CreateFunctionToolDTO', 'CreateApiRequestToolDTO']
    .filter(name => (schemas[name].required ?? []).some(key => key !== 'type'))
    .map(name => schemas[name].properties.type.enum[0]),
  functionRequiresName: schemas.OpenAIFunction.required.includes('name'),
};
const output = new URL('../src/schemas/generated/', import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL('assistant-openapi.json', output), `${JSON.stringify(snapshot, null, 2)}\n`);
console.log('Saved compact input contracts for all current MCP tool surfaces');

// Simulation inputs share the source and normalization strategy above, but keep
// their full DTO closure separate from the compact existing-tool projection.
const simulationSchemas = Object.fromEntries([
  'CreatePersonalityDTO', 'CreateScenarioDTO', 'CreateSimulationDTO',
  'CreateSimulationSuiteDTO', 'CreateSimulationRunDTO',
].map(name => {
  if (!schemas[name]) throw new Error(`Missing simulation DTO: ${name}`);
  return [name, schemas[name]];
}));
const simulationParameters = {};
for (const [name, path, location, parameter, method] of [
  ['limit', '/eval/simulation', 'query', 'limit', 'get'],
  ['scenarioName', '/eval/simulation/scenario', 'query', 'name', 'get'],
  ['runStatus', '/eval/simulation/run', 'query', 'status', 'get'],
  ['targetId', '/eval/simulation/run', 'query', 'targetId', 'get'],
  ['runId', '/eval/simulation/run/{id}', 'path', 'id', 'get'],
  ['itemRunId', '/eval/simulation/run/{id}/item/{itemId}', 'path', 'id', 'get'],
  ['itemId', '/eval/simulation/run/{id}/item/{itemId}', 'path', 'itemId', 'get'],
  ['idempotencyKey', '/eval/simulation/run', 'header', 'Idempotency-Key', 'post'],
]) {
  const entry = spec.paths[path]?.[method]?.parameters?.find(p => p.in === location && p.name === parameter);
  if (!entry?.schema) throw new Error(`Missing simulation parameter: ${path} ${parameter}`);
  simulationParameters[name] = entry.schema;
}
// A single paging adapter is shared by all five simulation list tools. Fail a
// refresh if the API stops publishing the same limit contract for them.
for (const path of ['/eval/simulation/personality', '/eval/simulation/scenario', '/eval/simulation/suite', '/eval/simulation/run']) {
  const limit = spec.paths[path].get.parameters.find(p => p.in === 'query' && p.name === 'limit').schema;
  if (JSON.stringify(limit) !== JSON.stringify(simulationParameters.limit)) throw new Error(`Simulation limit contract differs: ${path}`);
}
// Start a fresh closure; avoid bundling unrelated existing-tool definitions.
for (const key of Object.keys(definitions)) delete definitions[key];
closeReferences(simulationSchemas);
closeReferences(simulationParameters);
await writeFile(new URL('simulation-openapi.json', output), `${JSON.stringify({
  source: snapshot.source, schemas: simulationSchemas, parameters: simulationParameters, definitions,
}, null, 2)}\n`);
console.log('Saved full simulation input contracts');
