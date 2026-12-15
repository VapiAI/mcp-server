// Writes tuned/fern/sdk-config.yml and tuned/overlay-extra.yml from the table below.
// Every tuning decision lives here or in tuned/fern/custom/; README.md explains each one.
// Usage: node scripts/make-tuned-config.mjs
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.join(here, '..');
const spec = JSON.parse(fs.readFileSync(path.join(root, 'spec/openapi.json'), 'utf8'));

// Operations no agent should get as tools.
const EXCLUDE = {
  // Binary artifact downloads: they answer with a redirect to storage or raw audio/pcap bytes,
  // which an MCP text result cannot carry (and context.fetch does not follow redirects).
  binary: ['CallArtifactController_monoRecordingDownload', 'CallArtifactController_stereoRecordingDownload',
    'CallArtifactController_videoRecordingDownload', 'CallArtifactController_customerRecordingDownload',
    'CallArtifactController_assistantRecordingDownload', 'CallArtifactController_pcapDownload',
    'CallArtifactController_callLogsDownload'],
  // OpenAI Responses-compatible duplicate of POST /chat.
  duplicate: ['ChatController_createOpenAIChat'],
  // Raw PATCH replaces each top-level field wholesale. update_resource (custom tool) does the same
  // write merge-safely, and can still replace a field on purpose, so the raw tools are removed to
  // keep agents off the clobbering path. PATCH operations that are actions (cancel run, rename
  // call, provider resources) stay in their merged tools.
  rawPatch: ['AssistantController_update', 'SquadController_update', 'ToolController_update',
    'PhoneNumberController_update', 'FileController_update', 'KnowledgeBaseV2Controller_update',
    'StructuredOutputController_update', 'PersonalityController_update', 'ScenarioController_update',
    'SimulationController_update', 'SimulationSuiteController_update', 'CampaignController_update',
    'CampaignController_updateV2', 'SessionController_update', 'InsightController_update',
    'BoardController_update', 'EvalController_update', 'ScorecardController_update'],
};

// One merged tool per resource family. dispatch value -> operationId.
const MERGED = {
  assistants: { desc: 'Saved voice assistants: list, get one (full config incl. system prompt), create, delete. Edit with update_resource, copy with copy_resource.',
    ops: { list: 'AssistantController_findAll', get: 'AssistantController_findOne', create: 'AssistantController_create', delete: 'AssistantController_remove' } },
  squads: { desc: 'Squads (multi-assistant teams with handoffs and per-member overrides): list, get, create, delete. Edit with update_resource.',
    ops: { list: 'SquadController_findAll', get: 'SquadController_findOne', create: 'SquadController_create', delete: 'SquadController_remove' } },
  calls: { desc: 'Phone and web calls. list (filters: assistantId, phoneNumberId, id, createdAt*/updatedAt*, limit; transcripts trimmed), get (full transcript, analysis, endedReason), create (places or schedules a REAL call that costs money - only when the user explicitly asked, exactly once), rename, delete (deletes call data). To test an assistant use simulations, not calls.',
    ops: { list: 'CallController_findAll', get: 'CallController_findOne', create: 'CallController_create', rename: 'CallController_update', delete: 'CallController_deleteCallData' } },
  phone_numbers: { desc: 'Phone numbers: list, list_paginated, get, create (buy/import), delete. Attach an assistant or squad with update_resource (resource "phone-number").',
    ops: { list: 'PhoneNumberController_findAll', list_paginated: 'PhoneNumberController_findAllPaginated', get: 'PhoneNumberController_findOne', create: 'PhoneNumberController_create', delete: 'PhoneNumberController_remove' } },
  tools: { desc: 'Reusable tools assistants can call (function, apiRequest, transferCall, endCall, sms, handoff, ...): list, get, create, delete. Edit with update_resource; attach to an assistant by adding the id to model.toolIds with update_resource.',
    ops: { list: 'ToolController_findAll', get: 'ToolController_findOne', create: 'ToolController_create', delete: 'ToolController_remove' } },
  files: { desc: 'Uploaded files: list, get, delete. (Upload is multipart and not available here.)',
    ops: { list: 'FileController_findAll', get: 'FileController_findOne', delete: 'FileController_remove' } },
  knowledge_bases: { desc: 'Knowledge bases (v2): list, get, create, delete, list_files, attach_file, detach_file, retry_file.',
    ops: { list: 'KnowledgeBaseV2Controller_findAll', get: 'KnowledgeBaseV2Controller_findOne', create: 'KnowledgeBaseV2Controller_create', delete: 'KnowledgeBaseV2Controller_remove',
      list_files: 'KnowledgeBaseV2Controller_filesGet', attach_file: 'KnowledgeBaseV2Controller_fileAttach', detach_file: 'KnowledgeBaseV2Controller_fileDetach', retry_file: 'KnowledgeBaseV2Controller_fileRetry' } },
  structured_outputs: { desc: 'Structured outputs (post-call extraction schemas): list, get, create, delete, run. Attach to an assistant via update_resource (add_items on artifactPlan.structuredOutputIds).',
    ops: { list: 'StructuredOutputController_findAll', get: 'StructuredOutputController_findOne', create: 'StructuredOutputController_create', delete: 'StructuredOutputController_remove', run: 'StructuredOutputController_run' } },
  simulation_setup: { desc: 'Build simulated test conversations (no real calls): personalities (simulated callers), scenarios (what the caller tries + how to judge), simulations (personality+scenario), suites (groups of simulations). Edit any of them with update_resource.',
    ops: { list_personalities: 'PersonalityController_findAll', get_personality: 'PersonalityController_findOne', create_personality: 'PersonalityController_create', delete_personality: 'PersonalityController_remove',
      list_scenarios: 'ScenarioController_findAll', get_scenario: 'ScenarioController_findOne', create_scenario: 'ScenarioController_create', delete_scenario: 'ScenarioController_remove',
      list_simulations: 'SimulationController_findAll', get_simulation: 'SimulationController_findOne', create_simulation: 'SimulationController_create', delete_simulation: 'SimulationController_remove', get_concurrency: 'SimulationController_getConcurrency',
      list_suites: 'SimulationSuiteController_findAll', get_suite: 'SimulationSuiteController_findOne', create_suite: 'SimulationSuiteController_create', delete_suite: 'SimulationSuiteController_remove', duplicate_suite: 'SimulationSuiteController_duplicate',
      draft_requirements: 'SimulationOnboardingController_requirementsDraft', onboard_suite: 'SimulationOnboardingController_suiteCreate', update_onboarded_suite: 'SimulationOnboardingController_suiteUpdate' } },
  simulation_runs: { desc: 'Run simulations against an assistant or squad and read results: run (start), list, get, cancel, list_items, get_item, cancel_item, suggest_improvements. This is how to test an assistant without placing a call.',
    ops: { run: 'SimulationRunController_create', list: 'SimulationRunController_findAll', get: 'SimulationRunController_findOne', cancel: 'SimulationRunController_cancelGroup',
      list_items: 'SimulationRunController_findItems', get_item: 'SimulationRunController_findItem', cancel_item: 'SimulationRunController_cancelItem', suggest_improvements: 'SimulationRunController_generateSuggestions' } },
  chats: { desc: 'Text chats with an assistant: list, create (send a message), get, delete.',
    ops: { list: 'ChatController_listChats', create: 'ChatController_createChat', get: 'ChatController_getChat', delete: 'ChatController_deleteChat' } },
  campaigns: { desc: 'Outbound call campaigns (they place REAL calls): list, get, create, delete, list_contacts (v2), and the v1 equivalents. Edit with update_resource (resource "campaign" or "campaign-v1").',
    ops: { list: 'CampaignController_findAllV2', get: 'CampaignController_findOneV2', create: 'CampaignController_createV2', delete: 'CampaignController_removeV2', list_contacts: 'CampaignController_getCampaignV2Contacts',
      list_v1: 'CampaignController_findAll', get_v1: 'CampaignController_findOne', create_v1: 'CampaignController_create', delete_v1: 'CampaignController_remove' } },
  sessions: { desc: 'Persistent chat sessions: list, get, create, delete.',
    ops: { list: 'SessionController_findAllPaginated', get: 'SessionController_findOne', create: 'SessionController_create', delete: 'SessionController_remove' } },
  traffic_allocations: { desc: 'Traffic allocations (A/B splits between assistants): list, get, create, latest, metrics.',
    ops: { list: 'TrafficAllocationController_findAllPaginated', get: 'TrafficAllocationController_findOne', create: 'TrafficAllocationController_create', latest: 'TrafficAllocationController_latestGet', metrics: 'TrafficAllocationController_metricsGet' } },
  reporting: { desc: 'Reporting insights and boards: list/get/create/delete/run/preview insights, list/get/create/delete boards, metrics_overview. Edit with update_resource.',
    ops: { list_insights: 'InsightController_findAll', get_insight: 'InsightController_findOne', create_insight: 'InsightController_create', delete_insight: 'InsightController_remove', run_insight: 'InsightController_run', preview_insight: 'InsightController_preview',
      list_boards: 'BoardController_findAll', get_board: 'BoardController_findOne', create_board: 'BoardController_create', delete_board: 'BoardController_remove', metrics_overview: 'BoardController_metricsOverviewEnsure' } },
  evals: { desc: 'Chat evals and scorecards: list/get/create/delete evals, run/list_runs/get_run/delete_run, list/get/create/delete scorecards. Edit with update_resource.',
    ops: { list: 'EvalController_getPaginated', get: 'EvalController_get', create: 'EvalController_create', delete: 'EvalController_remove', run: 'EvalController_run', list_runs: 'EvalController_getRunsPaginated', get_run: 'EvalController_getRun', delete_run: 'EvalController_removeRun',
      list_scorecards: 'ScorecardController_getPaginated', get_scorecard: 'ScorecardController_get', create_scorecard: 'ScorecardController_create', delete_scorecard: 'ScorecardController_remove' } },
  provider_resources: { desc: 'Provider-side resources (e.g. 11labs pronunciation dictionaries): list, get, create, update, delete.',
    ops: { list: 'ProviderResourceController_getProviderResourcesPaginated', get: 'ProviderResourceController_getProviderResource', create: 'ProviderResourceController_createProviderResource',
      update: 'ProviderResourceController_updateProviderResource', delete: 'ProviderResourceController_deleteProviderResource' } },
};

const RENAME = { AnalyticsController_query: 'query_analytics' };

const CUSTOM = ['update_resource', 'copy_resource', 'read_fields', 'search_calls'];

const INSTRUCTIONS = `Vapi working rules:
- Each resource tool takes an "action" argument; call it with the action plus that action's arguments.
- Change existing resources only with update_resource. It reads the current value, merges your change and sends only the fields that changed, so nothing else is lost. Use "merge" for partial objects (null clears a field), "edits" for appending to or find-and-replacing inside long text such as a system prompt (path "model.messages[role=system].content"), for adding/removing ids in lists, and for array elements such as squad members. Never recreate a resource to change it.
- List results are trimmed (transcripts, messages, long prompts). Use the resource's get action for one full record, read_fields for one field of a large record, and search_calls to search transcripts across many calls.
- calls action=create places a real, billable phone call. Only do it when the user explicitly asked for that call, with a destination, exactly once. To test or evaluate an assistant use simulation_setup + simulation_runs instead.
- Delete only what the user named; confirm ids by reading first.`;

// Every operation must be accounted for: in a merged tool, excluded, or a deliberate standalone tool.
const opIds = [];
for (const ops of Object.values(spec.paths)) for (const op of Object.values(ops)) if (op?.operationId && !op['x-fern-ignore']) opIds.push(op.operationId);
const merged = new Set(Object.values(MERGED).flatMap(m => Object.values(m.ops)));
const excluded = new Set(Object.values(EXCLUDE).flat());
const standalone = opIds.filter(o => !merged.has(o) && !excluded.has(o) && o !== 'FileController_create');
for (const o of [...merged, ...excluded]) if (!opIds.includes(o)) throw new Error(`unknown operationId ${o}`);
for (const o of merged) if (excluded.has(o)) throw new Error(`${o} is both merged and excluded`);
if (standalone.some(o => !RENAME[o])) throw new Error(`unplanned standalone ops: ${standalone.filter(o => !RENAME[o])}`);

// Overlay: dispatch values for merged members, names for standalone tools.
const opPath = {};
for (const [p, ops] of Object.entries(spec.paths)) for (const [m, op] of Object.entries(ops)) if (op?.operationId) opPath[op.operationId] = `$.paths['${p}'].${m}`;
let overlay = 'overlay: 1.0.0\ninfo:\n  title: Fern MCP tuned variant - dispatch values and names\n  version: 1.0.0\n# GENERATED by scripts/make-tuned-config.mjs - do not edit.\nactions:\n';
for (const m of Object.values(MERGED)) for (const [value, op] of Object.entries(m.ops)) overlay += `  - target: "${opPath[op]}"\n    update: { x-fern-mcp-dispatch-value: ${value} }\n`;
for (const [op, name] of Object.entries(RENAME)) overlay += `  - target: "${opPath[op]}"\n    update: { x-fern-mcp-name: ${name} }\n`;
fs.writeFileSync(path.join(root, 'tuned/overlay-extra.yml'), overlay);

const y = s => JSON.stringify(s);
let cfg = `# GENERATED by scripts/make-tuned-config.mjs - do not edit; see README.md "Tuned variant".
# Fern MCP Generator config, "tuned" variant. Source settings mirror the docs repo
# (~/GitHub/docs/fern/apis/api/generators.yml, api.specs[0]).
schemaVersion: sdk-config/v1
sdkName: vapi-sdk
source:
  specs:
    - id: api
      type: openapi
      path: ./openapi.json
      overrides:
        - ./openapi-overrides.yml
      overlays:
        - ./overlay.yml   # docs overlay + build fixes + shrink + tuned/overlay-extra.yml (scripts/prepare-spec.sh)
  apiImportSettings:
    titleAsSchemaName: false
    coerceEnumsToLiterals: false
    respectNullableSchemas: true
targets:
  - language: mcp
    output:
      delivery: zip
    generation:
      serverName: vapi
      serverDescription: Build, test and operate Vapi voice assistants, tools, squads, phone numbers, calls and simulations.
      appendInstructions: ${y(INSTRUCTIONS)}
      egress:
        policy: allowlist
      tools:
        exclude:
${Object.entries(EXCLUDE).flatMap(([why, ops]) => [`          # ${why}`, ...ops.map(o => `          - ${o}`)]).join('\n')}
      mergedTools:
${Object.entries(MERGED).map(([name, m]) => `        ${name}:\n          dispatchOn: action\n          description: ${y(m.desc)}\n          include:\n${Object.values(m.ops).map(o => `            - ${o}`).join('\n')}`).join('\n')}
      hooks:
        path: custom/hooks.ts
      customTools:
${CUSTOM.map(n => `        ${n}:\n          path: custom/tools/${n}.ts`).join('\n')}
`;
fs.writeFileSync(path.join(root, 'tuned/fern/sdk-config.yml'), cfg);
console.error(`merged tools: ${Object.keys(MERGED).length} (${merged.size} ops), excluded: ${excluded.size}, standalone: ${standalone.length}, custom: ${CUSTOM.length}`);
