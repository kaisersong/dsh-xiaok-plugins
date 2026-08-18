/**
 * Intent-router vocabulary: patterns, run-contract state, and session-event
 * payloads. Pure types only. The reactive-coeffect mapping: the active
 * intent's context changes notify consumers through the `intent:contract`
 * system-prompt section — every request derivation re-reads the fold, so
 * step advances are visible exactly when the next request assembles.
 *
 * @module @xiaok/dsh-intent-router/types
 */

/** One registered intent pattern (code-registered by the deployment). */
export interface IntentPattern {
  /** Unique pattern id, e.g. "generate-report". */
  readonly id: string
  /** Substrings (case-insensitive) that suggest this intent. */
  readonly keywords: readonly string[]
  /** Normalized intent statement shown to the model. */
  readonly normalized: string
  /** Target deliverable description. */
  readonly deliverable: string
  /** Risk tier; high-risk intents warrant a review separation step. */
  readonly riskTier: 'low' | 'medium' | 'high'
  /** Ordered suggested steps; advisory, the contract tracks only position. */
  readonly steps: readonly string[]
}

/** Wire payload of `intent/declared` — start or switch the active contract. */
export interface IntentDeclared {
  readonly intentId: string
  /** The raw user message that matched (audit trail). */
  readonly matchedFrom: string
  readonly normalized: string
  readonly deliverable: string
  readonly riskTier: 'low' | 'medium' | 'high'
  readonly stepCount: number
  readonly declaredAt: string
}

/** Wire payload of `intent/step` — advance or annotate one step. */
export interface IntentStep {
  readonly intentId: string
  /** 1-based step that just completed. */
  readonly completedStep: number
  /** Free-form breadcrumb of what happened. */
  readonly note?: string | undefined
  readonly at: string
}

/** Wire payload of `intent/closed` — terminal state for the active contract. */
export interface IntentClosed {
  readonly intentId: string
  readonly status: 'completed' | 'failed' | 'abandoned'
  readonly at: string
}

/** Run-contract state folded from the log. Plain JSON. */
export interface RunContractFold {
  /** The active declaration, or null when no contract is in force. */
  readonly active: IntentDeclared | null
  /** 1-based active step (completed + 1), clamped to [1, stepCount]. */
  readonly activeStep: number
  /** Terminal status once closed; null while active. */
  readonly closedStatus: IntentClosed['status'] | null
}
