import { MCPClientManager } from '@mcpjam/sdk';
import type { Backend } from './trial-api-proxy.js';

// Approval is available only for an expected synthetic request, never for staging.
export function decision(backend: Backend, message: string) {
  if (backend.journey) {
    const match = /^Approve Vapi ([\w.-]+)\? This can incur charges or permanently affect data\. Request: (.+)$/.exec(message);
    try {
      if (match && backend.journey.approve(match[1], JSON.parse(match[2]))) {
        return { action: 'accept' as const, content: { approve: true } };
      }
    } catch { /* Malformed approval requests are never authorized. */ }
    return { action: 'decline' as const };
  }
  const prefix = 'Approve Vapi assistants.delete? This can incur charges or permanently affect data. Request: ';
  if (message.startsWith(prefix)) {
    try {
      const request = JSON.parse(message.slice(prefix.length));
      if (Object.keys(request).length === 2 && request.body === null && Object.keys(request.params).length === 1 &&
          backend.approveDelete(request.params.id)) {
        return { action: 'accept' as const, content: { approve: true } };
      }
    } catch { /* Decline malformed requests. */ }
  }
  return { action: 'decline' as const };
}

export function host(backend: Backend, observeApproval?: (message: string) => void) {
  const manager = new MCPClientManager();
  const approvals: string[] = [];
  function respond(message: string) {
    observeApproval?.(message);
    const reply = decision(backend, message);
    approvals.push(reply.action);
    return reply;
  }
  manager.setElicitationHandler('candidate', params => respond(params.message));
  manager.setMrtrInputCollector('candidate', async ({ inputRequests, signal }) => {
    signal?.throwIfAborted();
    const requests = Object.entries(inputRequests);
    return Object.fromEntries(requests.map(([key, request]) => {
      const message = requests.length === 1 && key === 'approval' && request.method === 'elicitation/create'
        ? request.params.message : '';
      return [key, respond(message)];
    }));
  });
  return { manager, approvals };
}

export async function connect(
  manager: MCPClientManager,
  backend: Backend,
  binary?: string,
  profile?: { client?: 'standard' | 'anthropic'; readOnly?: boolean },
) {
  // MCPJam merges process.env into stdio configuration. Start with an empty
  // environment so even an unrelated provider or staging key stays in the host.
  await manager.connectToServer('candidate', {
    command: '/usr/bin/env',
    args: [
      '-i', 'PATH=' + (process.env.PATH ?? ''), 'VAPI_TOKEN=' + backend.token,
      'VAPI_BASE_URL=' + backend.url, 'KNOWLEDGE_MIRROR_URL=' + (backend.skillMirror ? backend.url : 'http://127.0.0.1:1'),
      ...(profile?.client ? ['VAPI_MCP_CLIENT=' + profile.client] : []),
      ...(profile?.readOnly ? ['VAPI_MCP_READ_ONLY=true'] : []),
      ...(binary ? [binary] : [process.execPath, 'eval/isolated-package-server.mjs']),
    ],
  });
}
