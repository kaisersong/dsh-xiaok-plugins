/**
 * Review-separation vocabulary: work items, requests, verdicts, and the
 * session-event payloads. Pure types only.
 *
 * Reversible-effect mapping: a `review/verdict` with `reject` marks the
 * reviewed work item stale — its effect is undone semantically (the work must
 * be redone); a later `review/requested` for the same work starts a fresh
 * review cycle rather than resurrecting the old one.
 *
 * @module @xiaok/dsh-review-separation/types
 */

/** Stable identity of one reviewable work item within a Session. */
export type WorkId = string & { readonly __workId: unique symbol }

/** One review request as the model files it. */
export interface ReviewRequestInput {
  readonly workId: string
  /** What the work claims to deliver (path, summary, or both). */
  readonly summary: string
  /** Artifact paths the reviewer should inspect. */
  readonly artifacts: readonly string[]
  /** Free-form criteria note; policy criteria are appended automatically. */
  readonly note?: string | undefined
}

/** Wire payload of `review/requested`. */
export interface ReviewRequested {
  readonly workId: string
  readonly summary: string
  readonly artifacts: readonly string[]
  readonly note?: string | undefined
  /** The subagent provider that reviewed (audit trail). */
  readonly reviewer: string
  readonly requestedAt: string
  /** Monotonic cycle per work id (1, 2, …). */
  readonly cycle: number
}

/** Wire payload of `review/verdict`. */
export interface ReviewVerdict {
  readonly workId: string
  /** Matches the request cycle this verdict answers. */
  readonly cycle: number
  readonly verdict: 'approve' | 'reject'
  /** The reviewer's report (required to change behavior). */
  readonly report: string
  /** Which path produced the verdict: subagent, or an automatic policy. */
  readonly decidedBy: 'subagent' | 'policy'
  readonly at: string
}

/** Folded state of one work item. */
export interface WorkReviewState {
  readonly workId: string
  readonly latestRequest: ReviewRequested | null
  readonly latestVerdict: ReviewVerdict | null
  readonly status: 'unreviewed' | 'pending' | 'approved' | 'rejected'
}

/** The whole review state folded from a log prefix. */
export interface ReviewFold {
  readonly works: ReadonlyMap<string, WorkReviewState>
}
