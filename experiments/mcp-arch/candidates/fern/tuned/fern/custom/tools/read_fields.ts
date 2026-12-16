// GENERATED from tuned/custom-src/tools/read_fields.ts by scripts/bundle-custom.mjs - edit the source.
// Read selected fields of one resource, with paging for long text. Pairs with the hooks that trim
// heavy list/get responses: whatever they omit stays reachable here.
import type { CallToolResult, RequestContext, ToolArgs, ToolDefinition } from "@fern-api/mcp-tooling";
// ---- inlined from custom-src/lib/vapi.ts by scripts/bundle-custom.mjs ----
// Shared helpers for the tuned variant's custom tools (bundled by Fern with the tools).

/** Resources with GET/PATCH/(POST) at `<path>` and `<path>/{id}`. */
const RESOURCES: Record<string, string> = {
    assistant: "/assistant",
    squad: "/squad",
    tool: "/tool",
    "phone-number": "/phone-number",
    call: "/call",
    file: "/file",
    "knowledge-base": "/v2/knowledge-base",
    "structured-output": "/structured-output",
    "simulation-personality": "/eval/simulation/personality",
    "simulation-scenario": "/eval/simulation/scenario",
    simulation: "/eval/simulation",
    "simulation-suite": "/eval/simulation/suite",
    campaign: "/v2/campaign",
    "campaign-v1": "/campaign",
    session: "/session",
    insight: "/reporting/insight",
    board: "/reporting/board",
    eval: "/eval",
    scorecard: "/observability/scorecard",
};

/** Fields the API owns; never sent on create or update. */
const SERVER_FIELDS = new Set([
    "id", "orgId", "createdAt", "updatedAt", "latestVersion", "baselineVersion", "modelDeprecations",
    "isServerUrlSecretSet", "systemKey",
]);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function text(value: unknown, isError = false): CallToolResult {
    return {
        ...(isError ? { isError: true } : {}),
        content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
    };
}

function resourceUrl(context: RequestContext, resource: string, id?: string): string {
    const base = RESOURCES[resource];
    if (!base) throw new Error(`Unknown resource "${resource}". Known: ${Object.keys(RESOURCES).join(", ")}`);
    return context.baseUrl.replace(/\/+$/, "") + base + (id === undefined ? "" : "/" + encodeURIComponent(id));
}

async function api(
    context: RequestContext,
    url: string,
    method = "GET",
    body?: unknown,
): Promise<{ ok: boolean; status: number; body: any; raw: string }> {
    const response = await context.fetch(url, {
        method,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const raw = await response.text();
    let parsed: any = raw;
    try { parsed = raw ? JSON.parse(raw) : undefined; } catch { /* keep text */ }
    return { ok: response.ok, status: response.status, body: parsed, raw };
}

function apiError(what: string, r: { status: number; raw: string }): CallToolResult {
    return text(`${what} failed: HTTP ${r.status} ${r.raw.slice(0, 2000)}`, true);
}

// ---- paths: "model.messages[0].content", "model.messages[role=system].content", "members[1].assistantOverrides"
type Segment = { key: string } | { index: number } | { match: [string, string] };

function parsePath(path: string): Segment[] {
    const out: Segment[] = [];
    const re = /([^.[\]]+)|\[(\d+)\]|\[([^=\]]+)=([^\]]*)\]/g;
    let m: RegExpExecArray | null;
    let consumed = 0;
    while ((m = re.exec(path))) {
        if (m[1] !== undefined) out.push({ key: m[1] });
        else if (m[2] !== undefined) out.push({ index: Number(m[2]) });
        else out.push({ match: [m[3]!.trim(), m[4]!.trim().replace(/^["']|["']$/g, "")] });
        consumed += m[0].length;
    }
    const separators = path.replace(/\[[^\]]*\]/g, "").split(".").length - 1;
    if (!out.length || consumed + separators !== path.length) throw new Error(`Cannot parse path "${path}"`);
    return out;
}

const segText = (s: Segment) => ("key" in s ? s.key : "index" in s ? `[${s.index}]` : `[${s.match[0]}=${s.match[1]}]`);

/** Reads the value at a path (undefined when absent). */
function getAt(root: Json | undefined, path: string): Json | undefined {
    let cur: any = root;
    for (const s of parsePath(path)) {
        if (cur === undefined || cur === null) return undefined;
        if ("key" in s) cur = isObj(cur) ? cur[s.key] : undefined;
        else if ("index" in s) cur = Array.isArray(cur) ? cur[s.index] : undefined;
        else cur = Array.isArray(cur) ? cur.find(e => isObj(e) && String(e[s.match[0]]) === s.match[1]) : undefined;
    }
    return cur;
}

/**
 * Returns the parent container and final segment for a path, creating missing objects on the way
 * when `create` is set. A `[key=value]` selector with no match creates `{key: value}` in the array.
 */
function locate(root: Obj, path: string, create: boolean): { parent: any; last: Segment } {
    const segs = parsePath(path);
    let cur: any = root;
    for (let i = 0; i < segs.length - 1; i++) {
        const s = segs[i]!;
        const nextIsIndex = !("key" in segs[i + 1]!);
        let child: any;
        if ("key" in s) {
            if (!isObj(cur)) throw new Error(`"${segs.slice(0, i).map(segText).join(".")}" is not an object`);
            child = cur[s.key];
            if ((child === undefined || child === null) && create) child = cur[s.key] = nextIsIndex ? [] : {};
        } else if ("index" in s) {
            if (!Array.isArray(cur)) throw new Error(`${segText(s)} used on a non-array`);
            child = cur[s.index];
        } else {
            if (!Array.isArray(cur)) throw new Error(`${segText(s)} used on a non-array`);
            child = cur.find(e => isObj(e) && String(e[s.match[0]]) === s.match[1]);
            if (child === undefined && create) { child = { [s.match[0]]: s.match[1] }; cur.unshift(child); }
        }
        if (child === undefined || child === null) throw new Error(`Path "${path}": nothing at ${segs.slice(0, i + 1).map(segText).join(".")}`);
        cur = child;
    }
    return { parent: cur, last: segs[segs.length - 1]! };
}

function readSlot(parent: any, last: Segment): any {
    if ("key" in last) return isObj(parent) ? parent[last.key] : undefined;
    if ("index" in last) return Array.isArray(parent) ? parent[last.index] : undefined;
    return Array.isArray(parent) ? parent.find(e => isObj(e) && String(e[last.match[0]]) === last.match[1]) : undefined;
}

function writeSlot(parent: any, last: Segment, value: any): void {
    if ("key" in last) {
        if (!isObj(parent)) throw new Error(`cannot set "${last.key}" on a non-object`);
        if (value === undefined) delete parent[last.key];
        else parent[last.key] = value;
    } else if ("index" in last) {
        if (!Array.isArray(parent) || last.index > parent.length) throw new Error(`index [${last.index}] out of range`);
        if (value === undefined) parent.splice(last.index, 1);
        else parent[last.index] = value;
    } else {
        if (!Array.isArray(parent)) throw new Error(`${segText(last)} used on a non-array`);
        const i = parent.findIndex(e => isObj(e) && String(e[last.match[0]]) === last.match[1]);
        if (value === undefined) { if (i >= 0) parent.splice(i, 1); }
        else if (i >= 0) parent[i] = value;
        else parent.push(value);
    }
}

/** Short, model-readable preview of a value. */
function preview(v: unknown, max = 160): unknown {
    if (typeof v === "string") return v.length > max ? `${v.slice(0, max)}… (${v.length} chars)` : v;
    if (v === undefined) return "(unset)";
    const s = JSON.stringify(v);
    return s.length > max ? `${s.slice(0, max)}… (${s.length} chars of JSON)` : v;
}
// ---- end inlined ----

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
