// Transcript search across calls. A 1:1 list tool returns every call with its full transcript and
// messages (hundreds of KB for a few dozen calls); this returns only matching calls and snippets.
import type { CallToolResult, RequestContext, ToolArgs, ToolDefinition } from "@fern-api/mcp-tooling";
import { api, apiError, text } from "../lib/vapi.js";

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
