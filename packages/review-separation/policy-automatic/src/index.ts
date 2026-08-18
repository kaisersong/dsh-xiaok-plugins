/**
 * The automatic-decider provider: registers one rule-driven decider on
 * `ctx.reviewPolicy`. Low-risk work (by id prefix) approves without a reviewer
 * subagent; everything else defers to the configured reviewer.
 *
 * @module @xiaok/dsh-review-policy-automatic
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@xiaok/dsh-review-separation'
import { autoDecide } from './pure.ts'
import type { AutoRule } from './pure.ts'
export * from './pure.ts'

/** Cordis plugin name. */
export const name = 'review-policy-automatic'

/** Requires the review service. */
export const inject = ['reviewPolicy']

export interface PolicyConfig {
  /** Rules in order; the first matching prefix decides. */
  rules?: readonly AutoRule[]
}

/** Mount the automatic decider on the review service. */
export function apply(ctx: Context, config: PolicyConfig = {}): void {
  ctx.inject(['reviewPolicy'], () => {
    const rules = config.rules ?? []
    ctx.reviewPolicy.registerDecider(async (request) => {
      return autoDecide(rules, request.workId, request.artifacts) ?? undefined
    }, `automatic(${rules.length} rules)`)
  })
}

export default apply
