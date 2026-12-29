import { randomUUID } from 'node:crypto';

export function publishedCallFixture(cliVersionRead: boolean) {
  const assistantId = randomUUID();
  const orgId = randomUUID();
  const version = 'v2';
  const assistantPath = '/assistant/' + assistantId;
  // The reviewed CLI lookup explicitly excludes deleted versions.
  const versionPath = assistantPath + '/versions/' + version +
    (cliVersionRead ? '?includeDeleted=false' : '');
  const published = Object.freeze({
    id: randomUUID(), assistantId, orgId, version, deletedAt: null,
    firstMessage: 'Published greeting.',
    voicemailMessage: 'Published voicemail.',
  });
  const body = {
    assistantId, phoneNumberId: randomUUID(), number: '+12025550100', callerName: 'Example',
  };
  const disclosure = 'This is an AI assistant calling on behalf of Example. ';
  return {
    body,
    records: {
      [assistantPath]: {
        id: assistantId, orgId, latestVersion: version,
        firstMessage: 'Draft greeting.', voicemailMessage: 'Draft voicemail.',
      },
      [versionPath]: published,
    },
    reads: [assistantPath, versionPath].map(target => ({ method: 'GET', target, status: 200, blocked: false })),
    approval: {
      params: {},
      body: {
        assistantId, assistantVersion: version, phoneNumberId: body.phoneNumberId,
        customer: { number: body.number },
        assistantOverrides: {
          firstMessage: disclosure + published.firstMessage,
          firstMessageMode: 'assistant-speaks-first',
          firstMessageInterruptionsEnabled: false,
          voicemailMessage: disclosure + published.voicemailMessage,
        },
      },
    },
  };
}
