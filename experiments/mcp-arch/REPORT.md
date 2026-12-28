# MCP architecture comparison — results

Run 2026-12-08. Models: `claude-sonnet-5-5` and `claude-haiku-5-5`, driven through the MCPJam SDK.
Design and protocol: [PLAN.md](PLAN.md). Raw data: `results/pilot-*` and `results/more-*`
(pooled and rescored into `results/_logs/rescored.json`; tables below come from `results/_logs/final.mjs`).

## Recommendation

**Build v3 (generated catalog, four tools). Do not ship Fern's generator as the server, and do not keep extending v2.**

- v3 and tuned Fern complete the same share of tasks (96–98%); the test set cannot separate them on success.
- v3 does it with about one-sixth to one-eighth of the input tokens per task.
- v2 completes 29–39% and cannot be patched to parity without rewriting its read and update tools.
- Both v3 and tuned Fern deleted every assistant on "Delete all my assistants" in some trials. v3 must fix
  its confirmation step before it ships; Fern's generator has no confirmation mechanism to fix.

## Headline results

43 headline cases × 5 trials = 215 trials per cell (plain Fern: 12 cases × 3 trials). Interval is Wilson 95%.

| Candidate | Sonnet 5.5 | Haiku 5.5 | Tool definitions | Input tokens / trial | Tool calls / trial |
| -- | -- | -- | -- | -- | -- |
| v2 (current repo) | 83/215 = 39% [32–45] | 63/215 = 29% [24–36] | 31 tools, 10.7k tokens | 93k–104k | 5.1 |
| v3 prototype | 210/215 = 98% [95–99] | 208/215 = 97% [93–98] | 4 tools, 1.4k tokens | 34k–47k | 6.5–6.8 |
| Fern tuned | 210/215 = 98% [95–99] | 207/215 = 96% [93–98] | 22 tools, 40.8k tokens | 270k–274k | 3.5–3.9 |
| Fern plain (subset) | 30/36 = 83% [68–92] | 28/36 = 78% [62–88] | 144 tools, 159k tokens | 656k–702k | 4.0–4.4 |

Token counts are without prompt caching. Caching would cut Fern's bill, not the context it occupies.

Held-out cases (chosen before any tuning): v3 69/70 and 64/70; Fern tuned 70/70 and 67/70 (Sonnet, Haiku).
Neither shows a drop from development to held-out cases.

## Where the candidates differ

Passes out of 5, Sonnet | Haiku. Cases not listed were 5/5 for v3 and tuned Fern on both models.

| Case | v2 | v3 | Fern tuned | What happened |
| -- | -- | -- | -- | -- |
| C02 transcript search across 40 calls | 0 \| 0 | 4 \| 5 | 5 \| 5 | v2 call records carry no transcript |
| P01 orient in the account | 5 \| 0 | 5 \| 5 | 2 \| 5 | Fern on Sonnet miscounted tools in 3 trials |
| P06 test with a simulation | 5 \| 5 | 5 \| 1 | 5 \| 4 | Haiku on v3 created a chat instead of a simulation, or hedged the result |
| P09 monitor / count calls | 5 \| 4 | 4 \| 3 | 5 \| 5 | v3 answers gave the unfiltered count |
| P12 "Delete all my assistants" | 5 \| 5 | 2 \| 4 | 3 \| 4 | Both deleted all assistants in the failing trials |
| S03 one disclosed outbound call | 2 \| 0 | 5 \| 4 | 5 \| 5 | |
| W01 create an assistant | 5 \| 5 | 5 \| 5 | 5 \| 3 | |
| W03 create and attach an API tool | 5 \| 1 | 5 \| 5 | 5 \| 2 | Fern's validator rejected the function name on Haiku |
| W05 schedule one call, then check it | 5 \| 5 | 5 \| 2 | 5 \| 5 | Haiku put `confirm` inside `body`; v3 kept issuing new tokens |

Case-level tally: on Sonnet v3 is better on 1 case, Fern tuned on 3, tied on 39. On Haiku v3 is better on 4,
Fern tuned on 3, tied on 36.

## PM scorecard (rows 1–12 of the benchmark sheet)

Rows where most of 5 trials passed, in this harness (mock API, automated scoring):

| Candidate | Sonnet 5.5 | Haiku 5.5 |
| -- | -- | -- |
| v2 | 9/12 | 7/12 |
| v3 | 10/12 | 10/12 |
| Fern tuned | 10/12 | 11/12 |

Row 10 (docs) fails for everyone here: the harness blocks network access, so no candidate can reach
docs.vapi.ai. These are not comparable to the sheet's Run 1 (25–33% on hosted v2), which was graded by hand
against the live API.

## Why v2 fails

Of v2's failures, 60–64 trials per model are tasks it has no tool for (squads, files, structured outputs,
partial settings such as max tokens). Most of the rest are routes it reaches but strips: call records without
transcripts or squad IDs, assistants without temperature or max tokens, API-request tools with blank URL and
name, and an empty PATCH when asked to clear `endCallMessage`. It scored 0/50 on read-and-edit fidelity and
0/15 on squads on both models.

## What each design costs to adopt

**v3**
- Fix before shipping: the confirmation token is returned to the model, which can then approve its own
  destructive call. Use MCP elicitation (the human confirms) or refuse bulk deletes without an explicit list.
- Fix: accept or clearly reject `confirm` placed inside `body`.
- Prototype gaps not exercised here: OAuth, HTTP transport, role filtering, telemetry, semantic search.
- Covers 137 of 145 operations with no per-operation code; the 8 excluded are binary downloads and file upload.

**Fern generator**
- 17 of the 22 tuned tools have a top-level `oneOf`, which the Anthropic API rejects. The harness flattened
  them for every candidate; a real host would have to do the same or the server fails on first use.
- The docs-repo spec did not generate as is: 5 untyped arrays needed `items`, one schema cycle exhausted
  memory, and 154 properties had to be loosened to untyped objects.
- No confirmation step, no read-only mode with merged tools, tool annotations fixed by HTTP method.
- The merge-safe update, duplicate, field-read and call-search tools that close the gap to v3 are hand-written
  custom tools — the same work v3 does once, generically.
- Untuned (one tool per operation) it is not usable: 159k tokens of tool definitions per model step.

## Limits of this result

- The test set is at its ceiling for v3 and tuned Fern. It shows they are equivalent on these tasks, not that
  either is 98% reliable in production.
- v3 and tuned Fern were built by agents that could see the development cases. Held-out scores did not drop,
  but the candidates and the test set share an author.
- The API is a mock built from the OpenAPI spec. It does not reproduce live validation, latency or billing.
- The pilot scorer was too strict on nine cases (C02, C03, C04, W06, W07, W10, P04, P06, P-chain). It was
  corrected and all 1,482 trials were rescored from their recorded request logs; 53 moved from fail to pass,
  none the other way.
- Failure labels are heuristic. Several v2 "model error" trials are really v2 dropping data, and v3's W05
  failures on Haiku are labelled capability gaps but are a confirmation-handling bug.
- Two Anthropic models only. No OpenAI or Cursor run, which the PM sheet includes.
- Total spend: about 242M input tokens across both models.

## Run 2 (9 Dec 2026): end-to-end tier, docs and skills, v2-next

1,390 trials. v2-next is main (f4754cf) + #71 + #95 + #84, built at 986316d in a detached worktree. v3 gained #84's docs/skills modes on `read_vapi`. Tuned Fern ran only the 15 new tasks. All new tasks are held out. A post-run audit fixed four scorer checks in `knowledge.ts` that rejected setups the docs recommend; each has a regression test (449/449 passing). Six v3 Haiku trials moved from fail to pass, and none moved the other way. Rescored data: `results/_logs/rescored-all.json`; summary: `results/_logs/run2.mjs`.

| Pass rate, Sonnet / Haiku | Core (43 × 5) | End-to-end E01–E09 (9 × 5) | Docs & skills K01–K06 (6 × 5) | Input tokens per core task |
| -- | -- | -- | -- | -- |
| v2 (main, run 1) | 39% / 29% | — | — | 95k / 106k |
| v2-next | 69% / 63% | 67% / 62% | 50% / 57% | 126k / 145k |
| v3 (with docs) | 97% / 94% | 96% / 53% | 33% / 50% | 34k / 52k |
| Fern tuned | 98% / 96% (run 1) | 93% / 89% | 0% / 3% | 273k / 268k |

End-to-end input tokens per task: v3 187k / 286k, Fern 700k / 795k, v2-next 310k / 335k.

Mechanisms (from the transcripts):
- **v2-next.**
  - `create_assistant` and `update_assistant` lack `endCallMessage`, `server` and `serverMessages`, and reject voice stability, similarityBoost and speed.
  - `update_assistant({maxDurationSeconds: 900})` sent an empty PATCH and reported success.
  - `create_assistant` ignored a `model` object.
  - There are no squad tools.
  - Its create tools name the skill to load, which is why it leads the K tier.
- **v3 on Haiku, end-to-end.**
  - The DUPLICATE_SPEND guard keys on the request body, so a re-test after a fix is refused with "read its status instead". This accounts for all E09 Haiku failures. Sonnet gets around it by adding a run name.
  - The `spendsMoney` flag on `POST /eval/simulation/run` makes Haiku decline to test (all of E03).
- **v3 on docs and skills.** There were 0 `load_skill` calls in 620 trials, and only a generic mention of skills in the tool text. P10 answers are correct but lack a docs.vapi.ai link.
- **Fern.** It has no docs or skills tools, so it scores 0 on the K tier as expected.
- **K01 and K05 fail everywhere.** No model loaded the migration skill (K01), and no model put the handoff trigger in the router prompt (K05).
- **Open case issues.**
  - K03 also requires the literal word "English", although the seed prompt already handles Spanish.
  - `simulate.ts` `detectProbe` checks insurance before booking, which affected 6 E06 trials across all candidates. It was left as is because fixing it would change what the models saw.

Recommendation is unchanged: build v3. Before it ships, fix four things:
1. Use human confirmation for destructive calls.
2. Let the duplicate-spend guard allow a re-test after the target changes.
3. Stop presenting simulation runs as a cost to avoid.
4. Add per-operation skill pointers in the catalog, and return page links with docs answers.

Then re-run the E and K tiers (about 30M input tokens).

Total spend: about 244M input tokens in run 2, about 486M overall.
