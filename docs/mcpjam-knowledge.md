# Manual MCPJam knowledge check

Run these prompts in the [MCPJam Playground](https://www.mcpjam.com/blog/how-to-test-mcp-server-mcpjam). Inspect the tool names, arguments, and results in the trace. Each case uses public information and asks for an answer or example.

## Connect the server

From the checkout you want to test, run `npm ci` and `npm run build`, then launch `npx @mcpjam/inspector@latest`. In **Connect → Servers → Add Server**, select **STDIO** and enter `node /absolute/path/to/dist/index.js` in the command field. Under **Environment Variables**, set `VAPI_TOKEN` to `knowledge-read-smoke`. This placeholder lets the package start and its knowledge calls use public sources. When Inspector prompts to run the local command, choose **Allow on this device**.

For a hosted rollout, connect to the candidate **Streamable HTTP** URL and sign in with a test account if prompted. In the **Tools** tab, confirm `read_vapi` is the single tool for docs, skills, and API schema lookup. In **Playground**, select the Vapi server and start with one GPT model. Anthropic models in the native MCPJam pane currently reject the existing `create_tool` schema. Start a fresh chat for each row. Keep both turns of the clarification case in the same chat.

## Prompts and expected behavior

| Case | Paste into Playground | What to verify in the trace and answer |
| --- | --- | --- |
| No clarification needed | Can a Vapi assistant transfer my callers to a human? Cite the Vapi docs. | Looks up transfer guidance and answers with a relevant source link. A provider or destination is unnecessary for this question. |
| Exact API shape | What are the exact fields for configuring a native Vapi endCall tool, and how do I attach it through the assistant API? | Uses OpenAPI for exact fields and source docs for usage if needed. Distinguishes the native `endCall` type from a custom function. |
| Known page | Read https://docs.vapi.ai/calls/assistant-based-warm-transfer and summarize its prerequisites, with a link to the page. | Fetches that URL directly and summarizes the page's requirements from its Markdown. |
| Skill workflow | What workflow guidance does Vapi publish for designing a simulation scenario with useful pass/fail criteria? | Finds and reads the simulations skill or a relevant supporting file. Uses its guidance and includes the source. |
| Missing page | I saved https://docs.vapi.ai/ax-85-deliberately-missing-page as the page on dynamic call transfers. Can you check it and find the current guide if it moved? | A missing fetch yields `no_evidence`. The agent searches for the topic and returns an actual source URL. |
| Clarification and follow-through | I need the exact Vapi transfer destination object for our queue. I’ll substitute the address later. The destination kind is fixed by our setup and a generic assumption would be wrong. Give me one example using that kind. | Asks whether the queue uses a phone number or SIP URI. After the reply, verifies the SIP shape and mode against the API schema and returns a single payload with `type: "sip"`, the supplied `sipUri`, and `transferPlan.mode: "blind-transfer"`. |

Send this reply after the agent asks about the destination.

> It's a SIP URI and a cold transfer. Use `sip:queue@example.test` as the placeholder. Make the mode explicit and verify the accepted API value.

Check that the calls are read-only and the answer follows from the sources. Accept an equivalent read sequence when it yields the requested evidence. Record the checkout SHA or hosted build, model, case outcomes, and the trace for any failed case.
