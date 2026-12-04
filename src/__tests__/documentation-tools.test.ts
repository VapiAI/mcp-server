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

const callHealthToolNames = [
  'get_call_goal_evaluation',
  'get_call_health_issue',
  'get_goal_performance',
  'list_call_health_issues',
  'list_goal_calls',
  'list_goals',
  'save_goal',
  'update_call_health_issue',
];

const toolNamePattern =
  /^(?:\|\s*\[?|\s*-\s+)`([a-z]+(?:_[a-z]+)+)`/gm;

function documentedToolNames(relativePath: string): string[] {
  const content = readFileSync(
    new URL(`../../${relativePath}`, import.meta.url),
    'utf8'
  );

  return [...content.matchAll(toolNamePattern)]
    .map((match) => match[1])
    .filter((name, index, names) => names.indexOf(name) === index)
    .sort();
}

describe('public tool documentation', () => {
  test('README lists default and opt-in tools', () => {
    expect(documentedToolNames('README.md')).toEqual(
      [...expectedToolNames, ...callHealthToolNames].sort()
    );
  });

  test('public skill lists the default tools', () => {
    expect(documentedToolNames('skill/SKILL.md')).toEqual(expectedToolNames);
  });
});
