import type { AuthInfo, CallToolResult } from "@fern-api/mcp-tooling";

/**
 * Tuned-variant hooks.
 * - beforeRequest: refuse any upstream request whose origin is not the configured BASE_URL (the
 *   harness's loopback fixture). Belt and braces next to `egress: allowlist`.
 * - transformResult: trim heavy fields from list results (transcripts, message logs, long prompts)
 *   and long fields from single records, saying what was cut and how to read it (read_fields).
 */

const env = (globalThis as any).process?.env ?? {};

export async function beforeRequest(request: Request, _auth?: AuthInfo): Promise<Request> {
    const base = env.BASE_URL;
    if (base && new URL(request.url).origin !== new URL(base).origin) {
        throw new Error(`Blocked request to ${new URL(request.url).origin}: only ${new URL(base).origin} is allowed.`);
    }
    return request;
}

export async function afterResponse(_request: Request, response: Response): Promise<Response> {
    return response;
}

export async function onError(_request: Request, _error: unknown): Promise<void> {}

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Message logs duplicate the transcript and are the bulk of a call record. */
const CALL_LOGS = ["messages", "artifact.messages", "artifact.messagesOpenAIFormatted", "artifact.nodes", "monitor", "transport", "costs", "artifact.performanceMetrics"];
const LIST_TEXT = ["transcript", "artifact.transcript", "summary", "analysis.summary"];

function drop(o: Obj, path: string, cut: string[]) {
    const parts = path.split(".");
    let cur: any = o;
    for (const p of parts.slice(0, -1)) { cur = cur?.[p]; if (!isObj(cur)) return; }
    const last = parts[parts.length - 1]!;
    if (cur[last] === undefined) return;
    cut.push(`${path} (${JSON.stringify(cur[last]).length} chars)`);
    delete cur[last];
}

function shorten(o: Obj, path: string, max: number, cut: string[]) {
    const parts = path.split(".");
    let cur: any = o;
    for (const p of parts.slice(0, -1)) { cur = cur?.[p]; if (!isObj(cur)) return; }
    const last = parts[parts.length - 1]!;
    const v = cur[last];
    if (typeof v === "string" && v.length > max) {
        cur[last] = `${v.slice(0, max)}… [${v.length} chars]`;
        cut.push(`${path} (${v.length} chars)`);
    }
}

/** Calls (not tools: a tool's `messages` are its spoken lines and must stay). */
function isCall(o: Obj) {
    return "endedReason" in o || "transcript" in o || isObj(o.artifact) ||
        /^(inboundPhoneCall|outboundPhoneCall|webCall|vapi\.websocketCall)$/.test(String(o.type ?? ""));
}

function trimRecord(item: Obj, cut: string[]) {
    if (isCall(item)) for (const p of CALL_LOGS) drop(item, p, cut);
    for (const p of LIST_TEXT) shorten(item, p, 300, cut);
    // Assistants (and squad members): long prompts.
    const msgs = item.model?.messages;
    if (Array.isArray(msgs)) msgs.forEach((m: Obj, i: number) => {
        if (isObj(m) && typeof m.content === "string" && m.content.length > 300) {
            cut.push(`model.messages[${i}].content (${m.content.length} chars)`);
            m.content = `${m.content.slice(0, 300)}… [${m.content.length} chars]`;
        }
    });
}

function summarize(cuts: Map<string, number>, what: string): string {
    const list = [...cuts.entries()].map(([k, n]) => (n > 1 ? `${k} x${n}` : k)).join("; ");
    return `[${what} trimmed to keep this response small: ${list}. Read omitted fields of one record with read_fields(resource, id, fields), or fetch one record with the get action; search transcripts across calls with search_calls.]`;
}

export async function transformResult(_toolName: string, result: CallToolResult, response?: { body: unknown }): Promise<CallToolResult> {
    if (result.isError || !response) return result;
    const body = response.body;
    const cuts = new Map<string, number>();
    const count = (c: string[]) => c.forEach(x => { const k = x.replace(/\[\d+\]/g, "[]").replace(/ \(\d+ chars\)/, ""); cuts.set(k, (cuts.get(k) ?? 0) + 1); });
    let trimmed: unknown;

    const items = Array.isArray(body) ? body : isObj(body) && Array.isArray(body.results) ? body.results : undefined;
    if (items && items.some(isObj)) {
        const copy = JSON.parse(JSON.stringify(body));
        const arr: Obj[] = Array.isArray(copy) ? copy : copy.results;
        for (const it of arr) if (isObj(it)) { const c: string[] = []; trimRecord(it, c); count(c); }
        trimmed = copy;
    } else if (isObj(body) && (isCall(body) || Array.isArray(body.model?.messages))) {
        const copy = JSON.parse(JSON.stringify(body));
        const c: string[] = [];
        trimRecord(copy, c);
        count(c);
        trimmed = copy;
    }
    if (trimmed === undefined || cuts.size === 0) return result;

    const note = summarize(cuts, Array.isArray(items) ? "List items" : "Record fields");
    const out: CallToolResult = { ...result, content: [{ type: "text", text: JSON.stringify(trimmed, null, 2) }, { type: "text", text: note }] };
    if (result.structuredContent !== undefined) {
        out.structuredContent = Array.isArray(trimmed) ? { items: trimmed } : (trimmed as Obj);
    }
    return out;
}
