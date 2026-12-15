// Read selected fields of one resource, with paging for long text. Pairs with the hooks that trim
// heavy list/get responses: whatever they omit stays reachable here.
import type { CallToolResult, RequestContext, ToolArgs, ToolDefinition } from "@fern-api/mcp-tooling";
import { RESOURCES, api, apiError, getAt, resourceUrl, text } from "../lib/vapi.js";

export const definition: ToolDefinition = {
    name: "read_fields",
    title: "Read fields of one resource",
    description:
        "Read specific fields of one resource by path, untrimmed, e.g. resource 'call', fields ['messages', 'artifact.transcript'] " +
        "or resource 'assistant', fields ['model.messages[role=system].content', 'model.temperature']. " +
        "Long text is paged: pass offset to continue. Omit fields to list the record's top-level fields and their sizes.",
    inputSchema: {
        type: "object",
        properties: {
            resource: { type: "string", enum: Object.keys(RESOURCES) },
            id: { type: "string" },
            fields: { type: "array", items: { type: "string" }, description: "Paths: dots, [n] indexes, [key=value] selectors." },
            offset: { type: "integer", minimum: 0, description: "Character offset into each field's serialized value (default 0)." },
            maxChars: { type: "integer", minimum: 500, maximum: 200000, description: "Characters per field (default 30000)." },
        },
        required: ["resource", "id"],
        additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

export const handler = async (args: ToolArgs, context: RequestContext): Promise<CallToolResult> => {
    let url: string;
    try { url = resourceUrl(context, String(args.resource), String(args.id)); } catch (e) { return text((e as Error).message, true); }
    const r = await api(context, url);
    if (!r.ok) return apiError(`Reading ${args.resource} ${args.id}`, r);
    const fields = (args.fields as string[] | undefined) ?? [];
    if (!fields.length) {
        const sizes = Object.fromEntries(Object.entries(r.body ?? {}).map(([k, v]) => [k, JSON.stringify(v)?.length ?? 0]));
        return text({ resource: args.resource, id: args.id, fieldSizesInChars: sizes });
    }
    const offset = Number(args.offset ?? 0);
    const max = Number(args.maxChars ?? 30000);
    const out: Record<string, unknown> = {};
    for (const f of fields) {
        let v: unknown;
        try { v = getAt(r.body, f); } catch (e) { out[f] = { error: (e as Error).message }; continue; }
        if (v === undefined) { out[f] = { absent: true }; continue; }
        const s = typeof v === "string" ? v : JSON.stringify(v, null, 1);
        if (s.length <= max && offset === 0) { out[f] = v; continue; }
        const part = s.slice(offset, offset + max);
        out[f] = { totalChars: s.length, offset, returnedChars: part.length, nextOffset: offset + part.length < s.length ? offset + part.length : null, text: part };
    }
    return text(out);
};
