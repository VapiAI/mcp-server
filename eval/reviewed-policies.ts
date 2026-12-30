import assert from 'node:assert/strict';
import type { CliOperation } from './cli-availability.js';

const validPolicies = new Set(['read', 'write', 'write-approved', 'act', 'blocked']);

export function readReviewedPolicies(manifest: string, operations: ReadonlyMap<string, CliOperation>) {
  const policies = new Map<string, string>();
  for (const [index, row] of manifest.split(/\r?\n/).entries()) {
    if (!row || row.startsWith('#')) continue;
    const fields = row.split('\t');
    const [name, method, path, , scopeOrPolicy, operationId, alphaPolicy] = fields;
    const label = 'Manifest line ' + (index + 1) + (name ? ' (' + name + ')' : '');
    const alpha = scopeOrPolicy === 'alpha';
    assert.equal(fields.length, alpha ? 7 : 5, label + ': invalid column count');
    const policy = alpha ? alphaPolicy : scopeOrPolicy;
    assert.ok(name && validPolicies.has(policy), label + ': invalid operation name or policy');
    assert.ok(!policies.has(name), label + ': duplicate operation');
    const operation = operations.get(name);
    assert.ok(operation, label + ': operation absent from CLI inventory');
    assert.equal(operation.httpMethod, method, label + ': HTTP method mismatch');
    assert.equal(operation.path, path, label + ': route mismatch');
    assert.equal(operation.availability === 'alpha', alpha, label + ': alpha maturity mismatch');
    if (alpha) {
      assert.ok(/^[A-Za-z0-9]/.test(operationId) && !/[^A-Za-z0-9_.-]/.test(operationId),
        label + ': invalid OpenAPI operation ID');
      assert.equal(operation.openApiOperationId, operationId, label + ': OpenAPI operation ID mismatch');
    }
    policies.set(name, policy);
  }
  assert.ok(policies.size, 'Manifest is empty');
  return policies;
}
