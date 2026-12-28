const removedTargetIds = new Map([
  ['get_assistant', 'assistantId'],
  ['update_assistant', 'assistantId'],
  ['get_call', 'callId'],
  ['get_call_goal_evaluation', 'callId'],
  ['get_phone_number', 'phoneNumberId'],
  ['update_phone_number', 'phoneNumberId'],
  ['get_tool', 'toolId'],
  ['update_tool', 'toolId'],
  ['get_simulation_run', 'runId'],
  ['get_simulation_run_item', 'itemId'],
  ['get_call_health_issue', 'issueId'],
  ['update_call_health_issue', 'issueId'],
  ['save_goal', 'goalId'],
  ['get_goal_performance', 'goalId'],
]);

const removedToolWrappers = {
  sms: 'top-level metadata',
  transferCall: 'top-level destinations',
  apiRequest: 'top-level API fields such as url and method',
  additionalFields: 'top-level API fields',
};

export function removedInputIssues(tool: string, args: Record<string, unknown>, savedType?: string) {
  const issues = [];
  const removed = (path: string, replacement: string) => ({
    path, code: 'removed_parameter', message: `This input was removed. Use ${replacement} instead.`,
  });
  const alias = removedTargetIds.get(tool);
  if (alias && Object.hasOwn(args, alias)) issues.push(removed(alias, 'id'));
  if (tool !== 'create_tool' && tool !== 'update_tool') return issues;

  for (const [path, replacement] of Object.entries(removedToolWrappers)) {
    if (Object.hasOwn(args, path)) issues.push(removed(path, replacement));
  }
  if (typeof args.function === 'object' && args.function !== null && Object.hasOwn(args.function, 'server')) {
    issues.push(removed('function.server', 'top-level server'));
  }
  if ((savedType ?? args.type) === 'function') {
    for (const path of ['name', 'description']) {
      if (Object.hasOwn(args, path)) issues.push(removed(path, `function.${path}`));
    }
  }
  return issues;
}
