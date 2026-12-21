// GENERATED from tuned/custom-src/tools/update_resource.ts by scripts/bundle-custom.mjs - edit the source.
// Merge-safe update for any Vapi resource. Vapi's PATCH replaces every top-level field it
// receives (sending model: {messages} drops model.temperature, model.toolIds, ...), so this
// tool reads the resource, applies the change to a copy, and PATCHes only the top-level fields
// whose value actually changed, each sent complete.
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

const OPS = ["set", "unset", "append", "prepend", "replace_text", "add_items", "remove_items"] as const;

export const definition: ToolDefinition = {
    name: "update_resource",
    title: "Update a resource without losing other settings",
    description:
        "Change an existing assistant, squad, tool, phone number, structured output, simulation item, campaign, etc. " +
        "Reads the current resource, applies your change, and sends only the top-level fields that changed (complete), " +
        "so nested settings you did not mention are kept. " +
        "merge: partial object merged recursively (objects merge, arrays/strings replace, null clears the field). " +
        "edits: ordered path operations, e.g. {op:'append', path:'model.messages[role=system].content', value:'New line'}, " +
        "{op:'replace_text', path:'model.messages[role=system].content', find:'old', value:'new'}, " +
        "{op:'add_items', path:'model.toolIds', value:['id']}, {op:'set', path:'members[1].assistantOverrides.model.model', value:'gpt-4o'}, " +
        "{op:'unset', path:'endCallMessage'}. Paths use dots, [n] indexes and [key=value] element selectors. " +
        "replace: top-level fields to overwrite as given. dryRun: show what would be sent. " +
        "Switching model/voice/transcriber provider replaces that object (model keeps messages and tools) and reports dropped settings.",
    inputSchema: {
        type: "object",
        properties: {
            resource: { type: "string", enum: Object.keys(RESOURCES), description: "Resource type." },
            id: { type: "string", description: "Resource id." },
            merge: { type: "object", additionalProperties: true, description: "Partial resource to deep-merge. null clears a field." },
            edits: {
                type: "array",
                description: "Path operations applied in order after merge.",
                items: {
                    type: "object",
                    properties: {
                        op: { type: "string", enum: [...OPS] },
                        path: { type: "string", description: "e.g. model.temperature, model.messages[role=system].content, members[0].assistantOverrides.model.model" },
                        value: { description: "set: new value. append/prepend: text to add. replace_text: replacement. add_items/remove_items: array of items." },
                        find: { type: "string", description: "replace_text: exact text to find (must occur)." },
                        all: { type: "boolean", description: "replace_text: replace every occurrence (default: exactly one must exist)." },
                        separator: { type: "string", description: "append/prepend: inserted between existing text and value when both are non-empty. Default newline." },
                    },
                    required: ["op", "path"],
                    additionalProperties: false,
                },
            },
            replace: { type: "object", additionalProperties: true, description: "Top-level fields to send exactly as given (wholesale)." },
            dryRun: { type: "boolean", description: "Do not write; return the PATCH body that would be sent." },
        },
        required: ["resource", "id"],
        additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

/** Settings that survive a provider switch of `model` (the assistant's prompt and tools). */
const MODEL_CARRY = ["messages", "toolIds", "tools", "toolRefs", "knowledgeBaseId"];
const PROVIDER_OBJECTS = new Set(["model", "voice", "transcriber"]);

function deepMerge(target: Obj, patch: Obj, path: string, notes: string[]): void {
    for (const [k, v] of Object.entries(patch)) {
        const p = path ? `${path}.${k}` : k;
        const cur = target[k];
        if (v === null) { delete target[k]; continue; }
        if (isObj(v) && isObj(cur)) {
            if (PROVIDER_OBJECTS.has(k) && typeof v.provider === "string" && v.provider !== cur.provider) {
                const carry = k === "model" ? MODEL_CARRY : [];
                const next: Obj = {};
                for (const c of carry) if (cur[c] !== undefined) next[c] = clone(cur[c]);
                const dropped = Object.keys(cur).filter(x => !(x in next) && !(x in v) && x !== "provider");
                if (dropped.length) notes.push(`${p}: provider changed ${cur.provider} -> ${v.provider}; dropped provider-specific settings ${dropped.join(", ")}`);
                target[k] = next;
                deepMerge(next, v, p, notes);
                continue;
            }
            deepMerge(cur, v, p, notes);
        } else {
            target[k] = clone(v) as Json;
        }
    }
}

function applyEdit(doc: Obj, e: any, notes: string[]): void {
    const op = e.op as (typeof OPS)[number];
    if (!OPS.includes(op)) throw new Error(`unknown op "${e.op}"`);
    const create = op === "set" || op === "append" || op === "prepend" || op === "add_items";
    const { parent, last } = locate(doc, e.path, create);
    const cur = readSlot(parent, last);
    switch (op) {
        case "set": writeSlot(parent, last, clone(e.value)); break;
        case "unset": writeSlot(parent, last, undefined); break;
        case "append":
        case "prepend": {
            if (typeof e.value !== "string") throw new Error(`${op} on ${e.path}: value must be a string`);
            if (cur !== undefined && typeof cur !== "string") throw new Error(`${op} on ${e.path}: current value is not text`);
            const base = (cur as string | undefined) ?? "";
            const sep = base && e.value ? (e.separator ?? "\n") : "";
            const joined = op === "append"
                ? (base.endsWith(sep) ? base + e.value : base + sep + e.value)
                : (base.startsWith(sep) ? e.value + base : e.value + sep + base);
            writeSlot(parent, last, joined);
            break;
        }
        case "replace_text": {
            if (typeof cur !== "string") throw new Error(`replace_text on ${e.path}: current value is not text`);
            if (typeof e.find !== "string" || !e.find) throw new Error(`replace_text on ${e.path}: "find" is required`);
            const count = cur.split(e.find).length - 1;
            if (count === 0) throw new Error(`replace_text on ${e.path}: "${preview(e.find, 80)}" not found (nothing was written)`);
            if (count > 1 && !e.all) throw new Error(`replace_text on ${e.path}: "${preview(e.find, 80)}" occurs ${count} times; pass all:true or a longer find (nothing was written)`);
            writeSlot(parent, last, cur.split(e.find).join(String(e.value ?? "")));
            notes.push(`${e.path}: replaced ${count} occurrence(s)`);
            break;
        }
        case "add_items":
        case "remove_items": {
            const items: unknown[] = Array.isArray(e.value) ? e.value : [e.value];
            const list: unknown[] = Array.isArray(cur) ? clone(cur) : cur === undefined ? [] : (() => { throw new Error(`${op} on ${e.path}: current value is not a list`); })();
            if (op === "add_items") { for (const it of items) if (!list.some(x => same(x, it))) list.push(clone(it)); }
            else {
                const before = list.length;
                const kept = list.filter(x => !items.some(it => same(x, it)));
                if (kept.length === before) notes.push(`${e.path}: none of the items to remove were present`);
                list.length = 0; list.push(...kept);
            }
            writeSlot(parent, last, list);
            break;
        }
    }
}

/** Leaf-level differences for the summary (bounded). */
function diff(a: unknown, b: unknown, path: string, out: { path: string; before: unknown; after: unknown }[]): void {
    if (out.length >= 40 || same(a, b)) return;
    if (isObj(a) && isObj(b)) {
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], path ? `${path}.${k}` : k, out);
    } else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
        a.forEach((x, i) => diff(x, b[i], `${path}[${i}]`, out));
    } else {
        out.push({ path, before: preview(a), after: preview(b) });
    }
}

export const handler = async (args: ToolArgs, context: RequestContext): Promise<CallToolResult> => {
    const resource = String(args.resource);
    const id = String(args.id);
    let url: string;
    try { url = resourceUrl(context, resource, id); } catch (e) { return text(String((e as Error).message), true); }
    if (args.merge === undefined && args.edits === undefined && args.replace === undefined) {
        return text("Nothing to change: pass merge, edits and/or replace.", true);
    }
    const current = await api(context, url);
    if (!current.ok) return apiError(`Reading ${resource} ${id}`, current);
    if (!isObj(current.body)) return text(`Reading ${resource} ${id} returned no object`, true);

    const next: Obj = clone(current.body);
    const notes: string[] = [];
    try {
        if (args.merge !== undefined) {
            if (!isObj(args.merge)) throw new Error("merge must be an object");
            deepMerge(next, args.merge as Obj, "", notes);
        }
        for (const e of (args.edits as any[] | undefined) ?? []) applyEdit(next, e, notes);
        if (args.replace !== undefined) {
            if (!isObj(args.replace)) throw new Error("replace must be an object");
            for (const [k, v] of Object.entries(args.replace as Obj)) { if (v === null) delete next[k]; else next[k] = clone(v); }
        }
    } catch (e) {
        return text(`No change written: ${(e as Error).message}`, true);
    }

    const body: Obj = {};
    for (const k of new Set([...Object.keys(current.body), ...Object.keys(next)])) {
        if (same(current.body[k], next[k])) continue;
        if (SERVER_FIELDS.has(k)) return text(`No change written: "${k}" is managed by the API and cannot be changed.`, true);
        body[k] = next[k] === undefined ? null : next[k]!;
    }
    const changes: { path: string; before: unknown; after: unknown }[] = [];
    diff(current.body, next, "", changes);
    if (!Object.keys(body).length) return text({ resource, id, changed: false, note: "The requested values are already set; nothing was sent." });
    if (args.dryRun) {
        const shortStrings = (v: unknown): unknown => typeof v === "string" ? preview(v, 300) : Array.isArray(v) ? v.map(shortStrings) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shortStrings(x)])) : v;
        return text({ resource, id, dryRun: true, wouldSendFields: Object.keys(body), patchBody: shortStrings(body), changes, notes });
    }

    const saved = await api(context, url, "PATCH", body);
    if (!saved.ok) return apiError(`PATCH ${resource} ${id} (fields ${Object.keys(body).join(", ")})`, saved);
    // Report what the API actually stored for the fields we touched.
    const mismatches = isObj(saved.body)
        ? changes.map(c => c.path).filter(p => !same(getAt(saved.body, p), getAt(next, p)))
        : [];
    return text({
        resource, id, updated: true,
        sentFields: Object.keys(body),
        changes,
        ...(notes.length ? { notes } : {}),
        ...(mismatches.length ? { warning: `The API stored different values for: ${mismatches.join(", ")}. Read the resource back to check.` } : {}),
    });
};
