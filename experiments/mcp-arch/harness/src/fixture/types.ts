export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Row = Record<string, any>;

/** Named collections the fixture models in detail. Other spec collections live in `generic`. */
export const COLLECTIONS = [
  'assistants',
  'tools',
  'calls',
  'phoneNumbers',
  'squads',
  'structuredOutputs',
  'files',
  'simulationPersonalities',
  'simulationScenarios',
  'simulations',
  'simulationSuites',
  'simulationRuns',
  'simulationRunItems',
] as const;
export type CollectionName = (typeof COLLECTIONS)[number];

export type FixtureState = { [K in CollectionName]: Row[] } & {
  /** Collections for spec routes no test case needs (campaigns, chats, ...): generic CRUD, start empty. */
  generic: Record<string, Row[]>;
};

export interface LogEntry {
  seq: number;
  /** Milliseconds since the fixture started. */
  t: number;
  method: string;
  path: string;
  query: Record<string, string | string[]>;
  body: unknown;
  status: number;
  /** operationId from the OpenAPI spec, or null for a route the spec does not have. */
  operationId: string | null;
  responseBytes: number;
}

/**
 * Ground truth about the seeded world that scorers and prompts need: ids, nonces and
 * expected answers. Derived deterministically from the seed together with the state.
 */
export interface Facts {
  seed: number;
  now: string;
  orgId: string;
  ids: Record<string, string>;
  nonces: Record<string, string>;
  /** Free-form expected values (lists of call ids etc.). */
  expect: Record<string, any>;
}

export interface World {
  state: FixtureState;
  facts: Facts;
}
