// GENERATED from tuned/custom-src/tools/search_calls.ts by scripts/bundle-custom.mjs - edit the source.
// Transcript search across calls. A 1:1 list tool returns every call with its full transcript and
// messages (hundreds of KB for a few dozen calls); this returns only matching calls and snippets.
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
    name: "search_calls",
    title: "Search call transcripts",
    description:
        "Find calls whose transcript or summary contains any of the given terms (case-insensitive) and return, per matching call, " +
        "id, time, assistant, customer number, endedReason, summary and short snippets around each match. " +
        "Filters mirror the calls list: assistantId, phoneNumberId, createdAtGt/Lt (ISO), limit (calls scanned, default 100). " +
        "With no terms it returns the compact list of calls (no transcripts).",
    inputSchema: {
        type: "object",
        properties: {
            terms: { type: "array", items: { type: "string" }, description: "Words or phrases; a call matches if any term appears." },
            assistantId: { type: "string" },
            phoneNumberId: { type: "string" },
            customerNumber: { type: "string", description: "Only calls with this customer phone number." },
            createdAtGt: { type: "string" },
            createdAtLt: { type: "string" },
            limit: { type: "integer", minimum: 1, maximum: 1000 },
            snippetChars: { type: "integer", minimum: 20, maximum: 1000, description: "Context around each match (default 120)." },
        },
        additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

function transcriptOf(c: any): string {
    return c?.artifact?.transcript ?? c?.transcript ?? "";
}

export const handler = async (args: ToolArgs, context: RequestContext): Promise<CallToolResult> => {
    const q = new URLSearchParams();
    for (const k of ["assistantId", "phoneNumberId", "createdAtGt", "createdAtLt"]) if (args[k]) q.set(k, String(args[k]));
    q.set("limit", String(args.limit ?? 100));
    const r = await api(context, `${context.baseUrl.replace(/\/+$/, "")}/call?${q}`);
    if (!r.ok) return apiError("Listing calls", r);
    const calls: any[] = Array.isArray(r.body) ? r.body : (r.body?.results ?? []);
    const terms = ((args.terms as string[] | undefined) ?? []).map(t => t.toLowerCase()).filter(Boolean);
    const width = Number(args.snippetChars ?? 120);
    const out = [];
    for (const c of calls) {
        if (args.customerNumber && c?.customer?.number !== args.customerNumber) continue;
        const summary = c?.analysis?.summary ?? c?.summary;
        const base = {
            id: c.id, createdAt: c.createdAt, status: c.status, endedReason: c.endedReason, assistantId: c.assistantId,
            squadId: c.squadId, customerNumber: c?.customer?.number, ...(summary ? { summary } : {}),
        };
        if (!terms.length) { out.push(base); continue; }
        const hay = transcriptOf(c);
        const lower = hay.toLowerCase();
        const snippets: string[] = [];
        for (const t of terms) {
            let i = lower.indexOf(t);
            while (i >= 0 && snippets.length < 5) {
                snippets.push(hay.slice(Math.max(0, i - width), i + t.length + width).replace(/\s+/g, " "));
                i = lower.indexOf(t, i + t.length + width);
            }
        }
        const inSummary = typeof summary === "string" && terms.some(t => summary.toLowerCase().includes(t));
        if (snippets.length || inSummary) out.push({ ...base, matches: snippets });
    }
    return text({ scanned: calls.length, matched: out.length, calls: out });
};
