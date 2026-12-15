// GENERATED from tuned/custom-src/tools/copy_resource.ts by scripts/bundle-custom.mjs - edit the source.
// Duplicate a resource with every setting carried over: GET, drop API-owned fields, apply
// changes, POST. Doing this by hand means echoing a large object back through the model.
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
