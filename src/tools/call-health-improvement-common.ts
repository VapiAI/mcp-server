import type { ToolRecovery } from './utils.js';

// The docs page for improvements, which carries the form to request access.
// Kept in step with the docs draft's slug (fern docs.yml: observability/call-health-improvements).
export const CALL_HEALTH_IMPROVEMENTS_DOCS_URL = 'https://docs.vapi.ai/observability/call-health-improvements';

// Every improvement and constraint route answers 404 when the organization does
// not use Call Health, 403 when it does and improvements are off, and 503 when
// that check fails. The tools are listed for the whole Call Health cohort, so
// the 403 is how an organization without improvements finds out how to get
// them. The hosted server replaces error bodies, so the text keys on the
// status alone, and a 403 for a missing permission reads the same.
export const IMPROVEMENT_RECOVERY: ToolRecovery = {
  400: 'Check the arguments against read_call_health_improvements({"resource":"guide"}).',
  403: 'Call Health improvements are in private beta, and an organization gets them by request. ' +
    `To request access, use the form on ${CALL_HEALTH_IMPROVEMENTS_DOCS_URL}. ` +
    "If the organization already has them, the credential's role lacks a permission this operation needs.",
  404: 'The organization does not use Call Health, or the ID was not found. Check the ID.',
  503: 'Whether the organization uses Call Health could not be read, and nothing was done. Try again shortly.',
};

type Citation = Record<string, unknown> & { benchmarkKey?: unknown; knowledgeEntryKey?: unknown };
export type ImprovementVersion = Record<string, unknown> & {
  version: string;
  questionsForAuthor?: unknown;
  evidence?: Citation[] | null;
};
export type Improvement = Record<string, unknown> & { versions: ImprovementVersion[] };

// Output names avoid "key" and "auth": the credential redaction masks any
// field whose name contains them, so three fields are renamed, as categoryKey
// is returned as category by the issue tools.
export function versionOut({ questionsForAuthor, evidence, ...version }: ImprovementVersion) {
  return {
    ...version,
    questions: questionsForAuthor,
    evidence: evidence?.map(({ benchmarkKey, knowledgeEntryKey, ...citation }) =>
      ({ ...citation, benchmark: benchmarkKey, knowledgeEntry: knowledgeEntryKey })) ?? evidence,
  };
}

export const improvementOut = (improvement: Improvement) =>
  ({ ...improvement, versions: improvement.versions.map(versionOut) });
