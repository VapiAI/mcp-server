// Duplicate a resource with every setting carried over: GET, drop API-owned fields, apply
// changes, POST. Doing this by hand means echoing a large object back through the model.
import type { CallToolResult, RequestContext, ToolArgs, ToolDefinition } from "@fern-api/mcp-tooling";
import { RESOURCES, SERVER_FIELDS, api, apiError, clone, isObj, resourceUrl, text, type Obj } from "../lib/vapi.js";

const COPYABLE = Object.keys(RESOURCES).filter(r => !["call", "file", "campaign", "campaign-v1", "session"].includes(r));

export const definition: ToolDefinition = {
    name: "copy_resource",
    title: "Duplicate a resource",
    description:
        "Create a copy of an assistant, squad, tool, structured output, simulation item, etc. with all of its settings, " +
        "optionally changing some of them (merge: partial object, deep-merged; null clears). Returns the new id.",
    inputSchema: {
        type: "object",
        properties: {
            resource: { type: "string", enum: COPYABLE },
            id: { type: "string", description: "Id of the resource to copy." },
            name: { type: "string", description: "Name for the copy (default: original name + ' (copy)')." },
            merge: { type: "object", additionalProperties: true },
        },
        required: ["resource", "id"],
        additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

function merge(t: Obj, p: Obj) {
    for (const [k, v] of Object.entries(p)) {
        if (v === null) delete t[k];
        else if (isObj(v) && isObj(t[k])) merge(t[k] as Obj, v);
        else t[k] = clone(v);
    }
}

export const handler = async (args: ToolArgs, context: RequestContext): Promise<CallToolResult> => {
    const resource = String(args.resource);
    if (!COPYABLE.includes(resource)) return text(`copy_resource does not support "${resource}"`, true);
    const src = await api(context, resourceUrl(context, resource, String(args.id)));
    if (!src.ok) return apiError(`Reading ${resource} ${args.id}`, src);
    const body: Obj = {};
    for (const [k, v] of Object.entries(src.body as Obj)) if (!SERVER_FIELDS.has(k)) body[k] = v;
    // Phone numbers / knowledge bases carry server-side status fields.
    for (const k of ["status", "files", "toolId", "knowledgeBaseId"]) delete body[k];
    if (typeof body.name === "string" || args.name) body.name = String(args.name ?? `${body.name} (copy)`).slice(0, 40);
    if (isObj(args.merge)) merge(body, args.merge as Obj);
    const created = await api(context, resourceUrl(context, resource), "POST", body);
    if (!created.ok) return apiError(`Creating copy of ${resource} ${args.id}`, created);
    return text({ resource, copiedFrom: args.id, id: created.body?.id, name: created.body?.name, copiedFields: Object.keys(body) });
};
