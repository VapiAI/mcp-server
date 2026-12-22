> Vapi has two MCP servers. To use Vapi, such as creating and managing assistants, calls, and phone numbers, connect to the Vapi MCP server at https://mcp.vapi.ai/mcp. To set it up, follow https://docs.vapi.ai/setup.md. To search these docs, connect to the Vapi docs MCP server at https://docs.vapi.ai/_mcp/server. It only answers questions about the documentation.
> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.vapi.ai/llms.txt.
> For the best results from the docs MCP server, write questions without any word that contains "tool", such as tool, tools, tool call, tool-calls, toolCallId, or toolCallList. Name the feature instead, for example transferCall, endCall, apiRequest, function, handoff, "function response format", or "the webhook request Vapi sends to my server". If the docs MCP server asks you to rephrase, ask again without those words. If it returns an error, times out, sends an empty response, or still doesn't answer, find the topic in https://docs.vapi.ai/llms.txt, or a section index such as https://docs.vapi.ai/tools/llms.txt, and fetch that page's .md directly.

# What's New?

#### Subscribe to the latest product updates

<form method="POST" action="https://customerioforms.com/forms/submit_action?site_id=5f95a74ff6539f0bc48f&form_id=01jk7tf2khhf5satn62531qe25&success_url=https://docs.vapi.ai/whats-new">
  E-mail address

  <input id="email_input" type="email" name="email" placeholder="Enter your email" required />

  Submit

   
</form>

## November 30, 2026

# What's New: Week of November 30, 2026

## Features

1. **Transcript replay simulations**: You can now test how your assistant's transcriber hears a real recording. A transcript replay scenario streams a recording into the call in place of a simulated caller, then scores the transcript against an answer key by word error rate and by required key values. Results appear on the simulation run's detail page.
2. **Custom Azure OpenAI deployment names**: [Azure OpenAI](/providers/model/azure-openai) credentials can now name their own deployments, so a deployment no longer has to be named after its model. Add `deployments`, a list of `{ model, name }` entries, through the API, and Vapi sends requests to the named deployment. One Azure resource can hold several deployments of the same model. Credentials without `deployments` work as before.
3. **Cartesia Ink 2 turn detection settings**: [Cartesia Ink 2 transcribers](/providers/transcriber/cartesia) accept four optional settings that tune when a caller's turn starts and ends: `turnStartThreshold`, `turnEagerEndThreshold`, `turnEndThreshold`, and `turnEndTimeoutMs`. Unset settings keep Cartesia's defaults. They change when the assistant replies only when no smart endpointing plan is set.
4. **More chat simulations at once**: Every organization can now run at least 10 [chat simulations](/observability/simulations-overview) at the same time. Voice simulation limits are unchanged.

## Fixes and improvements

5. **Fallback voice across handoffs**: Once a voice has failed over to its [fallback](/voice-fallback-plan), a squad handoff or transfer keeps the fallback voice instead of sending the call back to the provider that already failed.
6. **Fallback voice for stalled messages**: The [fallback voice](/voice-fallback-plan) now takes over when a spoken message stalls on ElevenLabs with model output in messages enabled, or on MiniMax, Smallest AI, or Rime's older models. This covers first messages, tool messages, hook messages, and transfer messages.

## Evals

7. **Evals are priced like chats**: Starting December 15, 2026, eval turns are billed at the chat per-turn rate, plus the model and tool costs for that turn, including the AI judge's model. The per-run fee is removed. Exact and regex judges stay free, and Vapi doesn't charge for a model that runs on your own provider API key. From that date, an eval run's `costs` shows the turn fees as a `chat` row. See [Eval pricing](/observability/evals-pricing) for the rates, a worked example, and ways to keep costs down.

## November 23, 2026

# What's New: Week of November 23, 2026

## New models and transcribers

1. **GPT-6.1 Terra**: OpenAI's [GPT-6.1 Terra](/providers/model/openai) model (`gpt-6.1-terra`) is now available, with tool calls, parallel tool calls, and structured outputs. Its default reasoning effort is `low`, and `minimal` isn't supported.
2. **ElevenLabs Scribe v3 Live**: [ElevenLabs transcribers](/providers/transcriber/elevenlabs) now support Scribe v3 Live (`scribe_v3_live`), shown as Beta in the Dashboard. Set `language` to `multi` to transcribe callers who switch languages during a call, and use the new `languages` list to hint which languages to expect. Scribe v3 Live accepts `keyterms`, up to 50 terms of 20 characters each.

## Features

3. **Keypad entries without a reply**: [Keypad input](/documentation/assistants/conversation-behavior/keypad-input-settings) has two new settings in `keypadInputPlan`, both off by default. Set `triggerResponseEnabled` to `false` to add the caller's keypad entry to the conversation without the assistant replying right away; the assistant sees it on the caller's next turn. Set `variableName` to save each entry as a call variable, with leading zeros kept, so you can use it in a transfer destination such as a SIP header.
4. **Interruptions in Japanese, Chinese, Cantonese, and Thai**: Callers speaking Japanese, Chinese, Cantonese, or Thai can now interrupt the assistant when the [stop speaking plan's](/customization/speech-configuration) `numWords` is 2 or more. Words in these languages are now counted individually, instead of a whole sentence counting as one word.

## Fixes and improvements

5. **Assistant turns after a voice fallback**: Fixed missing assistant turns in transcripts and conversation history when calls using ElevenLabs with `modelOutputInMessagesEnabled` enabled switch to a non-ElevenLabs [fallback voice](/voice-fallback-plan).
6. **Fallback voice recovery**: The [fallback voice](/voice-fallback-plan) now takes over in more cases: when a message fails partway through, when no audio arrives within 3 seconds, when audio stalls mid-reply, when Deepgram or ElevenLabs fails to connect three times in a row, and when a voice fails before an outbound call is answered. A message that failed is spoken again on the fallback voice, and a first message that already started playing isn't repeated.
7. **Custom voice server errors**: When a [custom voice](/customization/custom-voices/custom-tts) server returns an HTTP error or doesn't respond, the voice now fails and the fallback voice takes over. Without a fallback voice, the call ends with `pipeline-error-custom-voice-failed`. Before, the caller heard the error as noise or the voice went silent.
8. **Soniox default model**: [Soniox transcribers](/providers/transcriber/soniox) with no `model` set now use `stt-rt-v6` instead of `stt-rt-v5`. Assistants that set v4 or v5 are unchanged.

## November 16, 2026

# What's New: Week of November 16, 2026

## New transcriber features

1. **ElevenLabs transcriber keyterms**: ElevenLabs Scribe v2 and Scribe v2 Realtime transcribers now accept a [`keyterms` list](/providers/transcriber/elevenlabs#keyterms) to improve recognition of names and domain terms. Scribe v2 takes up to 100 terms of 50 characters each, and Scribe v2 Realtime takes up to 50 terms of 20 characters each. Each term can be at most five words.

## Features

2. **Edit structured output schemas as JSON**: When the visual builder can't display a [structured output's](/assistants/structured-outputs-quickstart) schema, the dashboard now shows a JSON schema editor, so you can edit the schema there instead of only through the API. Saving or running a structured output now returns a [400 error](/assistants/structured-outputs#schema-refused-when-saving) when extraction can't use its schema, such as an array schema with no `items` or a `required` key missing from `properties`.

## Fixes and improvements

3. **Structured outputs on retiring models**: When a model retires, [structured outputs](/assistants/structured-outputs) saved in an assistant's `artifactPlan` that use the retired model now switch to its replacement model.
4. **Messages before a transfer or hang-up**: A message sent with [Live Call Control](/calls/call-features#transfer-the-call), such as the message spoken before a transfer, is now always spoken in full before the call transfers or ends. In some calls, the message was cut off or not spoken at all.
5. **Anthropic user keys**: [Anthropic](/providers/model/anthropic) API keys that start with `sk-ant-usr-` are now accepted.

## November 9, 2026

# What's New: Week of November 9, 2026

## New Models and Transcribers

1. **Reson8 transcriber**: Reson8 is now available as a transcriber, with support for multiple candidate languages, keyterms, custom models, and turn detection settings. You can use Vapi's key or your own Reson8 API key.
2. **Soniox stt-rt-v6 with assistant context**: Soniox's [`stt-rt-v6`](/providers/transcriber/soniox#supported-models) transcription model is now available. As the assistant speaks, Vapi streams its words to Soniox, so Soniox can filter out echo and understand the caller in the context of the conversation. The result is more accurate transcripts and fewer misheard turns.
3. **Claude Sonnet 4.6 on Bedrock**: Claude Sonnet 4.6 is now available through Amazon Bedrock's global cross-region profile (`global.anthropic.claude-sonnet-4-6`) when you use your own [AWS credentials](/providers/model/anthropic-bedrock).

## Features

4. **Background sounds in simulations**: You can now add a [background sound to a simulation personality](/observability/simulations-configure-ai-tester#background-sound) to test how your assistant handles a caller in a noisy place. Choose office, white noise, city, crowd, or farm, or use your own audio URL. You can also set the four new sounds, `white-noise`, `city`, `crowd`, and `farm`, with `backgroundSound` on an assistant.

## November 2, 2026

# What's New: Week of November 2, 2026

## New Voices

1. **GPT-Live voices**: Nine new [GPT-Live](/gpt-live/configuration) voices are available: Nuri, Juni, and Flitz (German), Brise and Sillage (French), Nira (Hindi), Harema and Shida (Japanese), and Noeul (Korean). Assistants that don't use a GPT-Live model can no longer be saved with a GPT-Live only voice.

## Features

1. **GPT-Live prompt editor**: The [GPT-Live](/gpt-live/configuration) speaker and reasoner prompts now use the rich text editor, with visual and code views and a fullscreen mode.
2. **Reasoning effort for structured outputs**: You can now set a reasoning effort for [structured outputs](/assistants/structured-outputs#reasoning-effort) that use an OpenAI reasoning model.
3. **Deepgram feedback filter setting**: Set `feedbackFilterEnabled` to false on a [Deepgram](/providers/transcriber/deepgram#feedback-filter) transcriber to keep caller speech that repeats what the assistant just said. It's on by default.
4. **Simulation suite generation API**: You can now draft requirements and generate [simulation suites through the API](/observability/simulations-generate-api) with a private API key.

## Fixes and Improvements

1. **ElevenLabs pronunciation dictionaries**: Calls that use an [ElevenLabs](/providers/voice/elevenlabs) pronunciation dictionary without a pinned version no longer fail. They use the dictionary's latest version.
2. **ElevenLabs silent turns**: When ElevenLabs returns no audio for a turn, the call retries once and then switches to your [fallback voice](/voice-fallback-plan).
3. **GPT-Live phone audio**: [GPT-Live](/gpt-live/configuration) phone calls no longer have short gaps of silence in the middle of words.

## October 26, 2026

# What's New: Week of October 26, 2026

## New Models and Transcribers

1. **gpt-transcribe (OpenAI)**: OpenAI's [`gpt-transcribe`](/providers/transcriber/openai) transcription model is now available, with support for keywords and a prompt to guide transcription.
2. **AssemblyAI on HIPAA**: [AssemblyAI](/providers/transcriber/assembly-ai) can now be used as a transcriber on HIPAA-enabled assistants.

## Features

1. **Traffic tab**: Each assistant now has a [Traffic tab](/assistants/versioning/traffic-tab) that shows how calls split across published versions, with a call-flow view, a version comparison table, and metrics you can filter by date range and version.
2. **Regional OpenAI models**: You can now select [regional OpenAI models](/providers/model/openai#regional-models) when configuring an assistant, squad, eval, or structured output.

## Fixes and Improvements

1. **GPT-Live compatibility**: [GPT-Live](/gpt-live/configuration) assistants don't support squads or recording consent plans. Previously, a call that used a GPT-Live assistant in a squad, or with a recording consent plan, was created and then ended as soon as it started. These calls are now rejected when they're created, with an error that says what to change.
2. **ElevenLabs voice errors**: When an ElevenLabs voice fails, the call now ends with a specific [reason](/calls/call-ended-reason), such as an invalid API key or an exceeded quota, instead of a generic voice error.

## October 19, 2026

# What's New: Week of October 19, 2026

## New Models and Voices

1. **Claude Haiku 5.5**: The [`claude-haiku-5-5`](/providers/model/anthropic) model is now available for assistants and squads, with a reasoning-effort control, and it can be selected as an eval judge model.
2. **Gemini 3.8 Flash**: The [`gemini-3.8-flash`](/providers/model/gemini) model is now available on the Google provider.
3. **Cartesia Sonic-3.6**: The Cartesia [`sonic-3.6`](/providers/voice/cartesia) voice is now available in the dashboard voice settings.

## Features

1. **Priority processing (OpenAI Fast mode)**: A new [Priority processing](/providers/model/openai#service-tier) switch in the assistant editor runs supported OpenAI models in OpenAI's Fast service tier, billed at OpenAI's Fast rates, and the served service tier now appears in `call.costs`.
2. **Monitor failed server messages**: You can now add a "Server message failed" monitor that alerts you when a server message (webhook) fails to deliver, filterable by message type, URL, status code, and failure reason.

## Fixes and Improvements

1. **Twilio SIP warm-transfer fix**: On Twilio SIP calls, the warm-transfer URL is now set on the `<Sip>` verb instead of `<Dial>`.
2. **GPT-Live silence fix**: GPT-Live now drops queued silence so voice simulations no longer overflow.
3. **Call recording reliability**: Recording update and token creation on the Daily media provider are now retried, so video recordings are more reliable.

## October 12, 2026

# What's New: Week of October 12, 2026

1. **Traffic splitting**: You can now [split assistant traffic](/assistants/versioning/traffic-splitting) across published versions by percentage when you publish, so you can canary a new version and roll back instantly, with a live traffic view in the assistant header.
2. **Version-aware call logs**: You can now filter your call logs by [assistant version](/assistants/versioning) in each assistant's Logs tab.
3. **GPT-Live keypad input and Google/Slack tools (Beta)**: [GPT-Live](/gpt-live/overview) calls can now accept incoming keypad (DTMF) input on phone calls, and Google Calendar, Google Sheets, and Slack tools now run on the GPT-Live reasoner.
4. **Squad builder refresh**: Selecting a squad assistant now opens the assistant's settings in a side panel on the right. Options and settings for the [squad](/squads) are now in the Talk menu and the More actions (⋮) menu, and you can add an assistant from the left sidebar.

## New Models

1. **DeepSeek Flash**: DeepSeek's [`deepseek-flash`](/providers/model/deepseek) model is now available for assistants when you connect your DeepSeek account.

## Fixes and Improvements

1. **Call log playback**: In call detail you can now click a message to play it, with new waveform view options.
2. **Krisp denoiser**: Fixed Krisp failing at a 24 kHz sample rate, fixed denoised audio sometimes sounding stretched on websocket calls, and denoiser failures now appear in the call log.
3. **Simulations**: Fixed an issue where simulation runs could get stuck reconnecting while catching up on live progress.

## October 5, 2026

# What's New: Week of October 5, 2026

1. **OpenAI GPT-6 Luna**: OpenAI's [GPT-6 Luna](/providers/model/openai) (`gpt-6-luna`) is now available for assistants in the API and dashboard, with model-specific pricing, reasoning support, and fast service tier.

2. **ElevenLabs v4 Turbo**: The [`eleven_v4_turbo`](/providers/voice/elevenlabs) voice model is now available in the dashboard voice picker and the API.

3. **Deepgram nova-3-pharma**: Deepgram's [`nova-3-pharma`](/providers/transcriber/deepgram) transcription model is now available for assistants.

4. **Soniox low-confidence filter**: You can now set a [confidence threshold](/providers/transcriber/soniox#low-confidence-filter) on the Soniox transcriber to discard low-confidence transcripts, from the transcriber Advanced settings and via the API.

5. **Simulation latency expectations**: Simulations can now [set latency limits](/observability/simulations-advanced#set-latency-limits) for model, voice, and turn timing, fail runs that exceed them, and show measured latency results.

6. **Fixes and Improvements**:
   * **Visual prompt editor**: The visual prompt editor no longer alters nested or multi-line Liquid tags or section headings when switching modes or saving.
   * **Chat handoff variables**: Chat squad handoffs now extract variables from the chat conversation instead of overwriting valid handoff values.

## September 28, 2026

# What's New: Week of September 28, 2026

1. **Composer Per-Conversation Approval Modes**: [Composer](/composer) now lets you choose when each conversation pauses for approval: ask before all changes, allow creates but ask before updates, deletes, runs, or publishing, bypass approvals entirely, or set custom permissions by resource and action.

2. **Eval Run History**: You can now browse your complete [Eval run history](/observability/evals-quickstart#view-run-history) with search and pagination, and share a specific run result by URL.

3. **Fixes and Improvements**:
   * **Call logs**: The logs table now shows clearer, deterministic error messages for 4xx responses instead of retrying unnecessarily, and the date picker now lets you select the full retention window.
   * **Voice fallback**: xAI terminal voice failures raised before a call starts are now delivered, the fallback voice no longer greets out of turn, and replacing a voice no longer consumes a second fallback.

## September 21, 2026

# What's New: Week of September 21, 2026

1. **Faster OpenAI Responses with Service Tiers**: You can now set `serviceTier` to `fast` on your OpenAI [GPT-5.6 and GPT-5.5 models](/providers/model/openai#service-tier) to request OpenAI's faster processing tier for latency-sensitive calls.

2. **Provider Request IDs for Bring Your Own Key (BYOK)**: For [BYOK](/customization/provider-keys) models, call logs now include the provider's request ID for your language model, transcriber, and voice providers, so you can share it with the provider when getting support.

## September 14, 2026

# What's New: Week of September 14, 2026

1. **Anthropic Bedrock Fallback Models**: You can now set a same-provider fallback model for [Anthropic Bedrock](/providers/model/anthropic-bedrock) in the assistant editor.

2. **Simulations in Composer**: [Composer](/composer) can now create and run [simulations](/observability/simulations-overview) for you, including scenarios, tester personalities, and suites, so you can test your assistant right from the conversation.

## September 7, 2026

# What's New: Week of September 7, 2026

1. **Chat Tests Your Draft**: In the assistant editor, Chat now runs your current unsaved configuration instead of the published version, so you can test your edits before publishing.

2. **Duplicate Simulation Suites**: You can now duplicate an existing [simulation suite](/observability/simulations-overview).

3. **Model Retirement Notices**: You now receive an email the day before a model your assistant uses is retired.

## August 31, 2026

# What's New: Week of August 31, 2026

1. **Campaigns**: You can now create and run outbound [calling campaigns](/outbound-campaigns/overview) from the dashboard. Upload your contacts, pick an assistant, and track results as calls complete.

2. **Prompt Editor**: The assistant editor now includes a prompt editor where you can generate a prompt from a short description, insert variables, and search within your prompt.

3. **Soniox Endpoint Controls**: You can now tune the [Soniox transcriber's](/providers/transcriber/soniox) endpoint sensitivity and endpoint latency adjustment level for finer control over turn taking.

4. **Named Transfer Destinations**: You can now give each [transfer destination](/calls/call-dynamic-transfers) a friendly name that shows in your call logs instead of a raw phone number.

5. **Auto-Start Video Recording**: For web calls with [video recording](/assistants/call-recording) enabled, the recording now starts automatically when the caller joins, so your video recordings are captured reliably. This requires upgrading to the latest web SDK version.

## August 24, 2026

# What's New: Week of August 24, 2026

1. **AssemblyAI Universal 3.5 Pro**: AssemblyAI's [Universal 3.5 Pro](/providers/transcriber/assembly-ai) model is now available as a transcriber for your assistants.

2. **Websocket Call Type Filter**: You can now filter call logs by Websocket call type.

## August 17, 2026

# What's New: Week of August 17, 2026

1. **Assistant and Tool Versioning**: Edits no longer go live immediately. Work in a draft, publish when you're ready, and every publish creates a named [version snapshot](/assistants/versioning), so you can go back to your history to see what changed or roll back to a previous version as needed. You can also pin a specific tool version to an assistant.

2. **Call Artifact Upload Webhook**: A new [`call.artifact.upload`](/api-reference/webhooks/server-message) server message fires as each recording, packet capture, and log finishes uploading, and it includes the result for each, so you can process artifacts as they arrive instead of waiting for the end of call report.

3. **Azure Region Pinning for GPT-5 Models**: You can now pin a GPT-5 model to a specific [Azure](/providers/model/azure-openai) region by adding the region to the model name after a colon (for example `gpt-5:eastus2`), which keeps requests in that region for lower latency and data residency. It uses Vapi's platform Azure credential, so no Bring Your Own Key (BYOK) is needed.

## August 10, 2026

# What's New: Week of August 10, 2026

1. **Simulations**: You can now build [simulation](/observability/simulations-overview) suites and run them against your assistants or squads to test and evaluate their behavior, with detailed results for each run.

2. **Unified Provider and Model Picker**: The assistant editor now combines provider and model into a single picker for your LLM, voice, and transcriber.

3. **Chat and Session Log Export**: You can now export selected rows from chat and session logs and use a bulk-actions bar, matching the call logs experience.

4. **SIP Transfer Improvements**: Blind [call transfers](/call-forwarding) now support a configurable `fallbackPlan`, SIP verb, and dial timeout, and cold-transfer outcomes now appear in call logs.

5. **Composer Improvements**: [Composer](/composer) is now more capable, reliable, and easier to use when building voice agents.
   * Upload files for it to reference, read current Vapi documentation directly, and follow new Vapi-built skills for building assistants, choosing models, managing tools, configuring phone numbers, and debugging calls.
   * Longer, multi-step tasks are far more reliable, with mid-task error recovery and progress that survives page refreshes and thread switches.
   * Connect Google Calendar from the conversation, clickable resource mentions with copyable IDs, and cleaner, collapsible activity timelines.

## August 3, 2026

# What's New: Week of August 3, 2026

1. **Conditional Structured Outputs**: You can now add conditions to a [structured output](/assistants/structured-outputs) so it only generates when the condition is met, and any skipped outputs are surfaced in the assistant preview, call logs, and sessions.

2. **Deepgram Aura-2 German Voices**: New German voices are now available for [Deepgram's Aura-2](/providers/voice/deepgram) voice.

## July 27, 2026

# What's New: Week of July 27, 2026

## New Models

1. **Anthropic Claude Sonnet 5**: Anthropic's Claude Sonnet 5 is now available as a model for assistants.

2. **OpenAI GPT-5.5 "Instant"**: OpenAI's [GPT-5.5](/providers/model/openai) (`gpt-5.5` and `chat-latest`) is now available as a model for assistants.

3. **OpenAI GPT-5.6 Models**: OpenAI's [GPT-5.6](/providers/model/openai) models (`sol`, `terra`, and `luna`) are now available for assistants.

4. **Inworld TTS-2**: Inworld's [TTS-2](/providers/voice/inworld) voice is now available for assistants.

## SIP Call Transfers

1. **SIP Warm Transfer Audio**: Warm [call transfers](/call-forwarding) on SIP calls now play hold audio to the operator and a completion sound (`transferCompleteAudioUrl`) when the transfer connects.

## July 20, 2026

# What's New: Week of July 20, 2026

1. **Model Intelligence**: You can now set your assistant's transcriber, llm, and voice models in one click with a [Model Preset](/assistants/model-intelligence/presets) (choose between Balanced, High Intelligence, Ultra Fast, or Cost Saver), and see the latency, cost, and quality metrics for your chosen models so you can compare options and optimize with data.

2. **Recording Download URLs in the End of Call Report**: The end of call report now includes short-lived presigned download URLs for your [call recordings and logs](/assistants/retrieve-call-artifacts), so you can download them directly.

3. **End of Call Reports with Zero Data Retention**: End of call reports are now reliably delivered for transient assistants running under Zero Data Retention.

_Showing the 20 most recent of 187 entries. Append `/llms.txt` to the changelog URL for the complete index._