# `read_vapi`

Use `read_vapi` for Vapi product guidance, source documentation, and exact API shapes. Choose one `mode` per call. Look up product details first and ask the user for facts or choices specific to their setup.

## Choose a mode

| Mode | Use it for | Inputs |
| --- | --- | --- |
| `search_skills` | Find curated Vapi workflows | Optional `query` and `limit` (1–30, default 10) |
| `load_skill` | Read a skill or supporting file | Exact `name` and optional `path` (default `SKILL.md`) |
| `search_docs` | Find ranked passages and URLs for a topic or question | `query` and optional `topK` (1–20, default 8) |
| `keyword_search` | Find an exact field, endpoint, or identifier | `query`, optional `topK`, up to two `additionalQueries`, and optional `includeExcerpts` for longer passages and code examples |
| `fetch_page` | Read source Markdown from a Vapi docs URL | `url` and optional `offset`. Pass the returned `nextOffset` as `offset` to continue a long page. |
| `ask_docs` | Request a broad, AI-generated overview from Fern | `query`. Use source search when the answer lacks usable evidence. |
| `search_api_schema` | Find OpenAPI component names | Optional name fragment `query` and optional `tool` (`create_tool`, `update_tool`, `create_assistant` or `update_assistant`) to browse the bundled contract |
| `get_api_schema` | Verify exact fields, types, and enums | Exact component `name`, with `tool` for bundled lookups. Follow `referencedSchemas` using the same `tool` to inspect nested fields. |

## Examples

Find docs about a topic and cite the returned source links. Fetch the page when the snippets lack details you need.

```text
read_vapi({"mode":"search_docs","query":"How do assistant hooks work?"})
```

Find and load a workflow. The load result includes the skill's file list. Pass an exact file path from that list when you need a supporting file.

```text
read_vapi({"mode":"search_skills","query":"simulations"})
read_vapi({"mode":"load_skill","name":"simulations"})
```

## Sources and limits

- Docs modes connect to the public Fern MCP endpoint at `https://docs.vapi.ai/_mcp/server`. Each request has a 30-second deadline and supports caller cancellation. Send public questions and URLs. An empty or unusable result includes a recovery suggestion.
- Skill modes read the public [VapiAI/skills repository](https://github.com/VapiAI/skills), including experimental skills. Search matches names, descriptions, and instruction text, and returns the total match count. The server caches a commit-pinned snapshot for five minutes so the skill and its supporting files come from the same revision. Each load returns one text file, up to 512 KB, with its source URL and revision. GitHub's unauthenticated rate limits apply.
- API schema modes read the OpenAPI spec for the server's Vapi API environment. With `tool`, they read the bundled create or update contract for this MCP version. Use the component definitions for exact payloads and the docs modes for endpoint and usage guidance.

Use the [manual MCPJam checklist](MCPJAM.md) to try the routing and clarification cases in Playground.

## Migrate from the legacy knowledge tools

Use these `read_vapi` modes in saved calls.

| Removed tool | Replacement mode | Input changes |
| --- | --- | --- |
| `ask_vapi_docs` | `search_docs` | Rename `question` to `query`. |
| `search_skills` | `search_skills` | Keep the query and limit. |
| `load_skill` | `load_skill` | Keep the name and optional path. |
| `get_api_schema` | `search_api_schema` or `get_api_schema` | Use `query` to search or `name` to read one schema. Keep `tool` to scope the lookup. |

Embedders can remove the `legacyKnowledgeTools` registration option and
`setLegacyKnowledgeToolsEnabled` calls. Local configurations can remove
`VAPI_MCP_LEGACY_KNOWLEDGE_TOOLS`.
