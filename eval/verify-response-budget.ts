import assert from 'node:assert/strict';
import { scenarios } from './build-scenarios.js';
import type { Resource } from './case-definitions.js';
import { connect, host } from './mcpjam-client.js';
import { startBackend } from './trial-api-proxy.js';

const payloadBudget = 8192;
const transcriptPointer = '/artifact/transcript';

export async function verifyResponseBudget(binary: string) {
  const scenario = scenarios().find(s => s.name === 'find-confirmation-call')!;
  const marker = 'Synthetic order reference ';
  const transcripts = scenario.calls!.map((_, index) =>
    'Café 🎙️ "hold" \\\n'.repeat(850) + marker + index,
  );
  const calls: Resource[] = scenario.calls!.map((call, index) => ({
    ...call, artifact: { transcript: transcripts[index] },
  }));
  const backend = await startBackend({ ...scenario, calls });
  const { manager, approvals } = host(backend);
  try {
    await connect(manager, backend, binary);
    async function read(operation: string, args: Resource = {}) {
      const result = await manager.executeTool('candidate', 'read', { operation, ...args });
      assert.notEqual(result.isError, true, operation);
      const payload = result.structuredContent as Resource | undefined;
      assert.ok(payload && 'data' in payload, operation);
      assert.ok(Buffer.byteLength(JSON.stringify(payload)) <= payloadBudget,
        operation + ' exceeds structured response budget');
      assert.ok(Array.isArray(result.content), operation + ' is missing MCP content');
      const textBytes = result.content.reduce((bytes, item) =>
        bytes + (item.type === 'text' ? Buffer.byteLength(item.text) : 0), 0);
      assert.ok(textBytes <= payloadBudget, operation + ' exceeds text response budget');
      return payload;
    }

    const list = await read('calls.list', { params: { limit: calls.length } });
    assert.ok(Array.isArray(list.data));
    assert.deepEqual(list.data.map(row => row.id), calls.map(row => row.id));
    assert.doesNotMatch(JSON.stringify(list), /Café|Synthetic order reference/);
    const id = list.resultId;
    assert.equal(typeof id, 'string');

    const matchIndex = calls.length - 1;
    const hint = list.searchTranscripts as { operation: string; params: Resource };
    assert.deepEqual(hint, {
      operation: 'result.search',
      params: { id, field: transcriptPointer, query: '<text>' },
    });
    const matches = await read(hint.operation, {
      params: { ...hint.params, query: marker + matchIndex },
    });
    assert.deepEqual(matches.data, [{ id: calls[matchIndex].id, index: matchIndex }]);

    const pointer = '/' + matchIndex + transcriptPointer;
    let offset = 0;
    let recovered = '';
    for (;;) {
      const chunk = await read('result.page', { params: { id }, pointer, offset });
      assert.equal(chunk.encoding, 'text');
      assert.equal(chunk.offset, offset);
      assert.ok(typeof chunk.data === 'string');
      const characters = [...chunk.data].length;
      assert.ok(characters > 0);
      recovered += chunk.data;
      assert.ok(recovered.length <= transcripts[matchIndex].length);
      if (chunk.nextOffset === null) break;
      assert.equal(chunk.nextOffset, offset + characters);
      offset += characters;
    }
    assert.ok(offset > 0, 'Expected more than one chunk');
    assert.equal(recovered, transcripts[matchIndex]);
    assert.deepEqual(backend.events, [{ method: 'GET', target: '/call', status: 200, blocked: false }]);
    assert.deepEqual(approvals, []);
    console.log(calls.length, 'call summaries, transcript search, exact Unicode paging, one upstream read');
  } finally {
    try {
      await manager.disconnectAllServers();
    } finally {
      await backend.close();
    }
  }
}
