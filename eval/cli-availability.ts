import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

type Operation = {
  operation: string;
  httpMethod: string;
  path: string;
  availability?: string;
};
export type CliOperation = Operation & { openApiOperationId?: string };
type OpenApiOperation = { 'x-fern-availability'?: string; operationId?: string };
type Spec = { paths: Record<string, Record<string, OpenApiOperation>> };

function cliJson<T>(args: string[]): T {
  return JSON.parse(execFileSync('vapi', args, {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '' },
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15000,
  }));
}

function inventory(flags: string[]) {
  const { operations } = cliJson<{ operations: Operation[] }>([...flags, '--schema']);
  const spec = cliJson<Spec>([...flags, '--spec']);
  const operationsByName = new Map<string, CliOperation>();
  for (const op of operations) {
    assert.ok(op.operation && op.httpMethod && op.path, 'Invalid CLI schema operation');
    const definition = spec.paths[op.path]?.[op.httpMethod.toLowerCase()];
    assert.ok(definition, 'Missing CLI OpenAPI route for ' + op.operation);
    assert.equal(op.availability, definition['x-fern-availability'], op.operation);
    assert.ok(!operationsByName.has(op.operation), 'Duplicate CLI operation ' + op.operation);
    operationsByName.set(op.operation, { ...op, openApiOperationId: definition.operationId });
  }
  assert.ok(operationsByName.size, 'Empty CLI inventory');
  return { operationsByName, spec };
}

export function checkCliAvailability() {
  const defaults = inventory([]);
  const inclusive = inventory(['--alpha']);
  for (const [name, op] of defaults.operationsByName) {
    assert.deepEqual(inclusive.operationsByName.get(name), op, name);
  }
  for (const [name, op] of inclusive.operationsByName) {
    if (op.availability === 'alpha') {
      assert.ok(!defaults.operationsByName.has(name), 'Alpha operation in default CLI schema: ' + name);
      assert.ok(!defaults.spec.paths[op.path]?.[op.httpMethod.toLowerCase()],
        'Alpha operation in default CLI spec: ' + name);
    } else {
      assert.ok(defaults.operationsByName.has(name), 'Missing default CLI operation ' + name);
    }
  }
  console.log('CLI operations:', defaults.operationsByName.size, 'default,',
    inclusive.operationsByName.size - defaults.operationsByName.size, 'alpha-only');
  return { defaults: defaults.operationsByName, inclusive: inclusive.operationsByName };
}
