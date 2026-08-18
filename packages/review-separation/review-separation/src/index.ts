/**
 * `ctx.reviewPolicy`: the review-separation capability's Service Definition.
 * The maker files a review request; the service routes it through an
 * independent reviewer (a subagent on a DIFFERENT provider than the worker's,
 * when configured) or an automatic policy decider, appends the verdict as a
 * log-only session event, and exposes the fold-based read model. A reject
 * marks the work stale — the reversible-effect core of this capability.
 *
 * @module @xiaok/dsh-review-separation
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SubagentStartRequest, SubagentResult } from '@deepseek-ai/dsh-subagent'
import type { ReviewRequested, ReviewRequestInput, ReviewVerdict } from './types.ts'
import type { ReviewFold } from './types.ts'
import { foldReview, nextCycle, pendingWorks, renderReviewerPrompt } from './pure.ts'
export type * from './types.ts'
export * from './pure.ts'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** File one review request; opens a new cycle for the work id. */
    'review/requested': ReviewRequested
    /** The verdict answering the newest cycle of one work id. */
    'review/verdict': ReviewVerdict
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    reviewPolicy: ReviewPolicy
  }
}

/**
 * An automatic decider: policy packages implement this to short-circuit the
 * reviewer subagent (e.g. low-risk whitelist approvals). Returning undefined
 * defers to the subagent path.
 */
export type ReviewDecider = (request: ReviewRequested) => Promise<{ verdict: 'approve' | 'reject'; report: string } | undefined>

/** The reviewer's structured output schema (JSON Schema subset dsh enforces). */
const VERDICT_SCHEMA: import('@deepseek-ai/dsh-tools').ObjectJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    verdict: { type: 'string', enum: ['approve', 'reject'] },
    report: { type: 'string' },
  },
  required: ['verdict', 'report'],
} as const

export interface ReviewPolicyConfig {
  /** Subagent provider name for reviewer runs; required for the subagent path. */
  reviewerProvider?: string
  /** Review criteria injected into every reviewer prompt. */
  criteria?: readonly string[]
  /** Hint appended to reviewer prompts (e.g. "prefer different-tool findings"). */
  reviewerHint?: string
}

/**
 * The review service. `request()` runs the whole cycle: cycle assignment,
 * automatic-decider probe, reviewer subagent run (when configured), verdict
 * append, and structured return.
 */
export class ReviewPolicy extends Service {
  static inject = ['tools', 'subagents']

  private readonly deciders: ReviewDecider[] = []
  private readonly reviewerProvider: string | undefined
  private readonly criteria: readonly string[]
  private readonly reviewerHint: string

  constructor(ctx: Context, config: ReviewPolicyConfig = {}) {
    super(ctx, 'reviewPolicy')
    this.reviewerProvider = config.reviewerProvider
    this.criteria = config.criteria ?? []
    this.reviewerHint = config.reviewerHint ?? ''
  }

  /** Register one automatic decider (probed in registration order). */
  registerDecider(decider: ReviewDecider, lifetimeLabel: string): void {
    this.deciders.push(decider)
    this.ctx.effect(() => () => {
      const at = this.deciders.indexOf(decider)
      if (at >= 0) this.deciders.splice(at, 1)
    }, `dsh-review-separation: decider ${lifetimeLabel} lifetime`)
  }

  /** Fold-based read model. */
  snapshot(session: Session, end?: number): ReviewFold {
    return foldReview(session.events as readonly Parameters<typeof foldReview>[0][number][], end)
  }

  /**
   * File one review request and run it to a verdict. Throws when neither a
   * decider nor a reviewer provider can decide — fail loud beats a silent
   * self-approval.
   */
  async request(agent: Agent, input: ReviewRequestInput, signal: AbortSignal): Promise<ReviewVerdict> {
    const fold = this.snapshot(agent.session)
    const cycle = nextCycle(fold, input.workId)
    const requested: ReviewRequested = {
      workId: input.workId,
      summary: input.summary,
      artifacts: input.artifacts,
      note: input.note,
      reviewer: this.reviewerProvider ?? 'policy',
      requestedAt: new Date().toISOString(),
      cycle,
    }
    agent.session.append('review/requested', requested)

    // 1. Automatic deciders, in registration order.
    for (const decider of [...this.deciders]) {
      const decided = await decider(requested)
      if (decided !== undefined) {
        const verdict: ReviewVerdict = { ...decided, workId: input.workId, cycle, decidedBy: 'policy', at: new Date().toISOString() }
        agent.session.append('review/verdict', verdict)
        return verdict
      }
    }

    // 2. Reviewer subagent.
    if (this.reviewerProvider === undefined) {
      throw new Error('review request cannot be decided: no automatic decider matched and no reviewerProvider is configured')
    }
    const provider = this.ctx.subagents.getProvider(this.reviewerProvider)
    if (provider === undefined) {
      throw new Error(`reviewer provider "${this.reviewerProvider}" is not registered`)
    }

    const prompt = renderReviewerPrompt(requested, this.criteria, this.reviewerHint)
    const start: SubagentStartRequest = {
      label: `review:${input.workId}`,
      prompt: [{ type: 'text', text: prompt }],
      parent: agent,
      signal,
      outputSchema: VERDICT_SCHEMA,
    }
    const run = await this.ctx.subagents.start(this.reviewerProvider, start)
    let result: SubagentResult
    try {
      result = await run.result
    } finally {
      await run.dispose()
    }

    const structured = result.structured as { verdict?: unknown; report?: unknown } | undefined
    const verdictValue = structured?.verdict
    const reportValue = structured?.report
    if ((verdictValue !== 'approve' && verdictValue !== 'reject') || typeof reportValue !== 'string' || reportValue.trim() === '') {
      const fallback = result.output
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map(block => block.text)
        .join('\n')
        .trim()
      if (fallback === '') {
        throw new Error(`reviewer produced no usable verdict (stopReason: ${String(result.stopReason)})`)
      }
      const verdict: ReviewVerdict = {
        workId: input.workId,
        cycle,
        verdict: 'reject',
        report: `reviewer output could not be parsed as a verdict; raw output follows. Treat as reject and re-run the review.\n${fallback}`,
        decidedBy: 'subagent',
        at: new Date().toISOString(),
      }
      agent.session.append('review/verdict', verdict)
      return verdict
    }

    const verdict: ReviewVerdict = {
      workId: input.workId,
      cycle,
      verdict: verdictValue,
      report: reportValue,
      decidedBy: 'subagent',
      at: new Date().toISOString(),
    }
    agent.session.append('review/verdict', verdict)
    return verdict
  }

  /** Works with a filed request and no verdict for its newest cycle. */
  pending(session: Session): ReadonlyArray<import('./types.ts').WorkReviewState> {
    return pendingWorks(this.snapshot(session))
  }
}

export default ReviewPolicy
