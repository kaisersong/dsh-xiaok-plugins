/**
 * Pure auto-approval rules — no Cordis, no dsh types beyond the request shape.
 *
 * @module @xiaok/dsh-review-policy-automatic/pure
 */

/** One rule: work ids it auto-approves, with an audit reason. */
export interface AutoRule {
  /** Exact work-id prefixes this rule covers (case-sensitive). */
  readonly prefixes: readonly string[]
  /** Audit reason recorded in the approving verdict. */
  readonly reason: string
}

export interface AutoDecision {
  readonly verdict: 'approve'
  readonly report: string
}

/**
 * Decide one request against the rules (first matching prefix wins).
 * Artifacts claims starting with "sandbox:" are never auto-approved — the
 * rule author opted those into human/subagent review by construction.
 */
export function autoDecide(
  rules: readonly AutoRule[],
  workId: string,
  artifacts: readonly string[],
): AutoDecision | undefined {
  if (artifacts.some(artifact => artifact.startsWith('sandbox:'))) return undefined
  for (const rule of rules) {
    if (rule.prefixes.some(prefix => prefix.length > 0 && workId.startsWith(prefix))) {
      return { verdict: 'approve', report: `auto-approved by rule: ${rule.reason}` }
    }
  }
  return undefined
}
