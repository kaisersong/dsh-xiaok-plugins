/**
 * The completion-guard Consumer: listens to the serial `agent/turn-stopping`
 * event, folds the session's evidence state, and — when required contracts
 * are unmet — injects one plugin-sourced user notice carrying the exact gaps.
 * "done" thereby means "verified artifacts", the xiaok delivery principle,
 * expressed as a dsh lifecycle hook.
 *
 * `agent/turn-stopping` has no `next()`: the guard cannot veto a stop. The
 * honest semantics are per config: `remind` injects the gap notice (the next
 * turn opens with it), `warn` only logs, `allow` is a no-op. This mirrors
 * plan mode's narration channel (plugin-sourced `user/message` notices) and
 * keeps the turn pipeline non-blocking.
 *
 * @module @xiaok/dsh-guard-completion
 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { decideGuard } from './pure.ts'
export * from './pure.ts'

/** Cordis plugin name. */
export const name = 'guard-completion'

/** Requires the evidence service; the turn-stopping seam is part of dsh-agent. */
export const inject = ['evidenceStore']

export interface GuardConfig {
  /**
   * What to do when required contracts are unmet at turn-stopping:
   * - `remind` (default): inject the gap notice as a plugin user message
   * - `warn`: log only
   * - `allow`: no-op (guard disabled in effect)
   */
  onFail?: 'allow' | 'remind' | 'warn'
}

const FALLBACK_ON_FAIL: NonNullable<GuardConfig['onFail']> = 'remind'

/** Mount the turn-stopping guard. */
export function apply(ctx: Context, config: GuardConfig = {}): void {
  const onFail = config.onFail ?? FALLBACK_ON_FAIL
  if (onFail === 'allow') {
    ctx.logger.info('dsh-guard-completion: onFail=allow — guard inactive')
    return
  }

  ctx.on('agent/turn-stopping', ({ agent }) => {
    const unmet = ctx.evidenceStore.unmet(agent.session)
    const outcome = decideGuard(unmet, onFail)
    if (outcome.action === 'allow') return
    if (outcome.action === 'warn') {
      ctx.logger.warn('dsh-guard-completion: %s unmet required contract(s) at turn end: %s',
        String(outcome.unmetCount),
        outcome.reminder ?? '')
      return
    }
    if (outcome.reminder === null) return
    ctx.logger.info('dsh-guard-completion: reminding %s unmet contract(s)', String(outcome.unmetCount))
    agent.inject(createUserMessage({
      content: [{ type: 'text', text: outcome.reminder }],
      source: { kind: 'plugin', plugin: 'guard-completion', form: 'notice', summary: 'evidence: required contracts unmet' },
    }))
  })
}

export default apply
