import { z } from 'zod';

import { WRITE_OPERATIONS, type WriteOperation } from '../schemas/call-health-improvement.js';
import { CALL_HEALTH_IMPROVEMENTS_DOCS_URL } from './call-health-improvement-common.js';

// What read_call_health_improvements returns for resource guide. It carries
// what tools/list leaves out: the concepts, the order of work, and the fields
// of every write. An agent reads it once, when it starts on improvements, so
// connections that never use them do not pay for it in every tool list.

const concepts = {
  improvement: 'One effort to fix one assistant, about one or more of its open Call Health issues. Each request adds a version (v1, v2, ...), drafted in the background.',
  version: 'One draft. While state is drafting it is still being written: read it again later. Once drafted it holds title, rootCause, proposedFix, possibleRisk, questions for the user, evidence and steps. Inside an improvement, versions are in brief; read one in full with id and version.',
  step: 'One thing to do, in order. Exactly one of assistantChange (one update_assistant save), toolChange (one update_tool save), newTool (create_tool) or externalFix (work on the user\'s own system). Words in angle brackets are placeholders listed on the step: put the real value in before saving. After saving, report the step; the version\'s result then compares calls before and after.',
  configurationLock: 'A hard rule about one assistant setting (lockedLever) or one saved tool (lockedToolId), checked by code: a draft that breaks it is never shown. It cannot be edited: create another and delete the old one.',
  writingAdvice: 'Guidance in the user\'s own words, such as "keep the greeting under two sentences", given to the model that writes each draft. It cannot be edited either.',
  attachment: 'Puts one lock or one piece of advice in force for one assistant. Locks and advice do nothing until attached, and bind every draft requested afterwards.',
  limits: 'Two limits apply to requests: versions drafting at once, and versions requested in a rolling 24 hours. Read resource limits before requesting. A 429 means a limit is full and nothing was written.',
  access: `Improvements are in private beta. A 403 means the organization does not have them yet: request access with the form on ${CALL_HEALTH_IMPROVEMENTS_DOCS_URL}.`,
};

const workflow = [
  'list_call_health_issues gives an assistant\'s open issues and their ids.',
  'Optional: create configuration locks or writing advice and attach them, so every draft follows the user\'s rules.',
  'Write request_improvement with assistantId and issueIds. Confirm with the user first: each request counts against the limits.',
  'Read resource improvements with id and version until state is no longer drafting.',
  'Show the user the fix, then apply each step with update_assistant, update_tool or create_tool.',
  'Write report_steps with the version ids those saves returned.',
  'Read the version again later: result compares calls before and after.',
  'If the draft is not right, write request_improvement with id, a changeRequestReason and requestText.',
];

const read = [
  { resource: 'improvements', arguments: 'assistantId lists an assistant\'s improvements, newest first. id reads one, with its versions in brief. id and version read one version in full.' },
  { resource: 'limits', arguments: 'None. Returns both request limits and how much of each is used; askedInLast24Hours.nextSlotAt is null while there is room.' },
  { resource: 'configuration_locks', arguments: 'None lists the organization\'s locks, each with attachedToAssistantIds. id reads one.' },
  { resource: 'writing_advice', arguments: 'None lists the organization\'s advice, each with attachedToAssistantIds. id reads one.' },
  { resource: 'constraint_attachments', arguments: 'None lists every attachment in force. assistantId, configurationLockId or writingAdviceId narrow the list. id reads one, in force or not.' },
];

// The body schema an agent sees is generated from the schema that validates.
const bodySchema = (schema: WriteOperation['body']) => {
  if (!schema) return null;
  const { $schema: _dialect, ...shape } = z.toJSONSchema(schema, { io: 'input', target: 'draft-07' });
  return shape;
};

const write = Object.entries<WriteOperation>(WRITE_OPERATIONS).flatMap(([operation, entry]) => [
  { operation, does: entry.does, id: entry.withId ? 'none' : entry.id, ...(entry.version ? { version: entry.version } : {}), body: bodySchema(entry.body) },
  ...(entry.withId ? [{ operation, does: entry.withId.does, id: 'required', body: bodySchema(entry.withId.body) }] : []),
]);

export const improvementGuide = () => ({ concepts, workflow, read, write });
