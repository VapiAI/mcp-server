import { validateToolUpdate, toolCreateInputContract, toolUpdateInputContract, usedLegacyToolShape } from '../schemas/tool-openapi.js';
import { appendText, DEPRECATED_PREFIX } from './versioning.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { registerValidatedTool, validationErrorResponse } from './validation.js';
import { creates, readOnly, updates } from './annotations.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VapiClient, Vapi } from '@vapi-ai/server-sdk';
import { z } from 'zod';

import { ListInputSchema, GetToolInputSchema, CreateToolInputSchema, UpdateToolInputSchema } from '../schemas/index.js';
import { transformToolInput, transformUpdateToolInput, transformToolOutput } from '../transformers/index.js';
import { containsRedactionMarker, ReplacementCredentialsRequiredError } from '../utils/credential-redaction.js';
import { createSuccessResponse, createToolHandler, prepareWrite } from './utils.js';
import { createV1ListHandler } from './list.js';
import { selectResourceDetails } from './resource-details.js';

// The 0.4.0 write shape is no longer advertised, so its results say how to move.
function withLegacyShapeNotice<Data extends object>(
  name: 'create_tool' | 'update_tool',
  handler: (data: Data) => Promise<CallToolResult>
): (data: Data) => Promise<CallToolResult> {
  const notice = `${DEPRECATED_PREFIX} this ${name} call used the 0.4.0 payload shape. ` +
    'Pass API fields directly instead of in apiRequest, sms, transferCall or additionalFields, and put a function tool\'s name and description in function. ' +
    `See read_vapi({"mode":"search_api_schema","tool":"${name}"}).`;
  return async data => {
    const result = await handler(data);
    return usedLegacyToolShape(data) ? appendText(result, notice) : result;
  };
}

export const registerToolTools = (
  server: McpServer,
  vapiClient: VapiClient
) => {
  registerValidatedTool(
    server,
    'list_tools',
    {
      description: 'Lists up to 10 Vapi tools',
      inputSchema: ListInputSchema,
      annotations: readOnly('List Tools'),
    },
    createV1ListHandler(request => vapiClient.tools.list(request), transformToolOutput)
  );

  registerValidatedTool(
    server,
    'get_tool',
    {
      description: 'Tool summary. Request omitted settings via fields, e.g. destinations or messages.',
      inputSchema: GetToolInputSchema,
      annotations: readOnly('Get Tool'),
    },
    createToolHandler(async (data) => {
      const tool = await vapiClient.tools.get({ id: data.id });
      return data.fields?.length
        ? selectResourceDetails(tool, data.fields)
        : transformToolOutput(tool);
    })
  );

  registerValidatedTool(
    server,
    'create_tool',
    {
      description:
        'Creates a reusable capability a Vapi voice assistant can invoke during a conversation to act on external systems or change the state of a call. ' +
        'Pass API fields directly, without MCP wrappers or additionalFields. For optional detailed documentation and worked examples, use read_vapi({"mode":"search_api_schema","tool":"create_tool"}) and request a returned schema name. Attach the returned tool ID to an assistant with create_assistant or update_assistant. ' +
        'For optional guidance on choosing a tool type, configuring it, and attaching it safely, load the public create-tool skill with read_vapi({"mode":"load_skill","name":"create-tool"}).',
      inputSchema: CreateToolInputSchema,
      advertisedInputSchema: toolCreateInputContract,
      annotations: creates('Create Tool'),
    },
    withLegacyShapeNotice('create_tool', createToolHandler(async (data) => {
      const createToolDto = transformToolInput(data);
      const tool = await vapiClient.tools.create(createToolDto);
      return transformToolOutput(tool);
    }))
  );

  registerValidatedTool(
    server,
    'update_tool',
    {
      description:
        'Changes an existing reusable Vapi tool to configure actions on external systems or changes to call state. ' +
        'Inspect the tool with get_tool when preparing an edit. Pass id plus API update fields directly. Type, if given, must match the existing tool. Optional detailed documentation is available with read_vapi({"mode":"search_api_schema","tool":"update_tool"}). ' +
        'For optional guidance on safe configuration updates and assistant attachment management, load the public create-tool skill with read_vapi({"mode":"load_skill","name":"create-tool"}).',
      inputSchema: UpdateToolInputSchema,
      advertisedInputSchema: toolUpdateInputContract,
      annotations: updates('Update Tool'),
    },
    withLegacyShapeNotice('update_tool', async (data) => {
      const { type, body } = await prepareWrite(async () => {
        const existingTool = await vapiClient.tools.get({ id: data.id });
        const body = transformUpdateToolInput(data, existingTool);
        if (containsRedactionMarker(body)) {
          throw new ReplacementCredentialsRequiredError(
            'Redacted display values cannot be used in an update. Supply replacement credentials for those values.'
          );
        }
        return { type: existingTool.type, body };
      });

      let updateToolDto: Record<string, unknown>;
      try {
        updateToolDto = validateToolUpdate(type, body);
      } catch (error) {
        if (error instanceof z.ZodError) return validationErrorResponse('update_tool', error, body);
        throw error;
      }

      const tool = await vapiClient.tools.update({
        id: data.id,
        body: updateToolDto as unknown as Vapi.UpdateToolsRequestBody,
      });
      return createSuccessResponse(transformToolOutput(tool));
    })
  );
};
