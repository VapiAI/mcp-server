import { readFileSync } from 'node:fs';
import { describe, expect, test } from '@jest/globals';

const expectedToolNames = [
  'create_assistant',
  'create_call',
  'create_phone_number',
  'create_simulation',
  'create_simulation_personality',
  'create_simulation_scenario',
  'create_simulation_suite',
  'create_tool',
  'get_assistant',
  'get_call',
  'get_phone_number',
  'get_simulation_run',
  'get_simulation_run_item',
  'get_tool',
  'list_assistants',
  'list_calls',
  'list_phone_numbers',
  'list_simulation_personalities',
  'list_simulation_runs',
  'list_simulation_scenarios',
  'list_simulation_suites',
  'list_simulations',
  'list_tools',
  'read_vapi',
  'run_simulations',
  'update_assistant',
  'update_phone_number',
  'update_tool',
];

const legacyToolNames = ['ask_vapi_docs', 'get_api_schema', 'load_skill', 'search_skills'];

const callHealthToolNames = [
  'get_call_goal_evaluation',
  'get_call_health_issue',
  'get_goal_performance',
  'list_call_health_issues',
  'list_goal_calls',
  'list_goals',
  'save_goal',
  'update_call_health_issue',
  'request_call_health_improvement',
  'list_call_health_improvements',
  'get_call_health_improvement',
  'request_call_health_improvement_version',
  'report_call_health_improvement_steps',
  'get_call_health_improvement_limits',
  'create_call_health_configuration_lock',
  'list_call_health_configuration_locks',
  'get_call_health_configuration_lock',
  'delete_call_health_configuration_lock',
  'create_call_health_writing_advice',
  'list_call_health_writing_advice',
  'get_call_health_writing_advice',
  'delete_call_health_writing_advice',
  'attach_call_health_constraint',
  'list_call_health_constraint_attachments',
  'get_call_health_constraint_attachment',
  'detach_call_health_constraint',
];

// Mode names can appear in prose. Only tool catalog entries count here.
const toolNamePattern =
  /^(?:\|\s*\[?|\s*-\s+)`([a-z]+(?:_[a-z]+)+)`/gm;

function documentedToolNames(content: string): string[] {
  return [...content.matchAll(toolNamePattern)]
    .map((match) => match[1])
    .filter((name, index, names) => names.indexOf(name) === index)
    .sort();
}

describe('public tool documentation', () => {
  test.each<[string, string[]]>([
    ['README.md', [...expectedToolNames, ...legacyToolNames, ...callHealthToolNames].sort()],
    ['skill/SKILL.md', expectedToolNames],
  ])('%s lists exactly the supported MCP tools', (relativePath, expected) => {
    const content = readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8');
    expect(documentedToolNames(content)).toEqual(expected);
  });
});
