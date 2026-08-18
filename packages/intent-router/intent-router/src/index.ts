/**
 * `ctx.intentRegistry`: the intent-routing capability's Service Definition.
 * The deployment registers IntentPatterns (code, not config — patterns carry
 * semantic steps); the service owns the session events (`intent/declared`,
 * `intent/step`, `intent/closed`), the fold-based read model, and the
 * `intent:contract` system-prompt section (the reactive-coeffect surface:
 * every request assembly re-reads the fold, so step advances reach the model
 * exactly at the next request).
 *
 * @module @xiaok/dsh-intent-router
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { IntentClosed, IntentDeclared, IntentPattern, IntentStep } from './types.ts'
import type { RunContractFold } from './types.ts'
import { foldRunContract, matchIntent, renderIntentSection } from './pure.ts'
export type * from './types.ts'
export * from './pure.ts'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Start or switch the single active run contract. Log-only. */
    'intent/declared': IntentDeclared
    /** Record one completed step (monotonic). Log-only. */
    'intent/step': IntentStep
    /** Close the active contract terminally. Log-only. */
    'intent/closed': IntentClosed
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    intentRegistry: IntentRegistry
  }
}

export interface IntentRegistryConfig {
  /**
   * `strict` (default): the prompt section tells the model to work one step
   * at a time and never claim ahead. `advisory`: steps are shown, no rule.
   */
  promptStyle?: 'strict' | 'advisory'
}

/**
 * The intent service: pattern registration (effect-scoped, so unloading the
 * registering plugin removes its patterns), one-shot routing from raw text,
 * contract mutations as log-only events, and the prompt section.
 */
export class IntentRegistry extends Service {
  static inject = ['systemPrompt']

  private readonly patternsById = new Map<string, IntentPattern>()
  private readonly order: IntentPattern[] = []
  private readonly promptStyle: 'strict' | 'advisory'

  constructor(ctx: Context, config: IntentRegistryConfig = {}) {
    super(ctx, 'intentRegistry')
    this.promptStyle = config.promptStyle ?? 'strict'

    ctx.systemPrompt.section({
      name: 'intent:contract',
      order: 40,
      text: (context) => {
        if (context.agent === undefined) return ''
        const fold = this.snapshot(context.agent.session)
        if (fold.active === null) return ''
        return renderIntentSection(fold, this.patternsById.get(fold.active.intentId), this.promptStyle)
      },
    })
  }

  /** Register one pattern; duplicate ids are rejected. Effect-scoped. */
  register(pattern: IntentPattern): void {
    if (pattern.id.trim() === '') throw new Error('intent pattern needs a non-empty id')
    if (this.patternsById.has(pattern.id)) throw new Error(`intent pattern "${pattern.id}" is already registered`)
    const normalizedPattern: IntentPattern = { ...pattern, steps: pattern.steps.length > 0 ? pattern.steps : ['Complete the task'] }
    this.patternsById.set(pattern.id, normalizedPattern)
    this.order.push(normalizedPattern)
    this.ctx.effect(() => () => {
      this.patternsById.delete(pattern.id)
      const at = this.order.indexOf(normalizedPattern)
      if (at >= 0) this.order.splice(at, 1)
    }, `dsh-intent-router: pattern ${pattern.id} lifetime`)
  }

  /** All registered patterns in registration order (defensive copy). */
  list(): readonly IntentPattern[] {
    return [...this.order]
  }

  /** Route one raw user message; returns the best match or undefined. */
  route(input: string): ReturnType<typeof matchIntent> {
    return matchIntent(this.order, input)
  }

  /**
   * Declare (or switch) the active contract on the agent's session. Routing
   * callers pass the matched pattern plus the raw input; direct callers pass
   * any registered pattern id.
   */
  declare(agent: Agent, patternId: string, matchedFrom: string): IntentDeclared {
    const pattern = this.patternsById.get(patternId)
    if (pattern === undefined) throw new Error(`unknown intent pattern "${patternId}"`)
    const payload: IntentDeclared = {
      intentId: pattern.id,
      matchedFrom,
      normalized: pattern.normalized,
      deliverable: pattern.deliverable,
      riskTier: pattern.riskTier,
      stepCount: pattern.steps.length,
      declaredAt: new Date().toISOString(),
    }
    agent.session.append('intent/declared', payload)
    return payload
  }

  /** Record one completed step (monotonic; clamped to stepCount). */
  step(agent: Agent, completedStep: number, note?: string): void {
    const fold = this.snapshot(agent.session)
    if (fold.active === null) throw new Error('no active intent contract to advance')
    const payload: IntentStep = {
      intentId: fold.active.intentId,
      completedStep: Math.max(1, Math.trunc(completedStep)),
      note,
      at: new Date().toISOString(),
    }
    agent.session.append('intent/step', payload)
  }

  /** Close the active contract terminally. */
  close(agent: Agent, status: IntentClosed['status']): void {
    const fold = this.snapshot(agent.session)
    if (fold.active === null) throw new Error('no active intent contract to close')
    agent.session.append('intent/closed', { intentId: fold.active.intentId, status, at: new Date().toISOString() })
  }

  /** Fold-based read model for a session or any log prefix. */
  snapshot(session: Session, end?: number): RunContractFold {
    return foldRunContract(session.events as readonly Parameters<typeof foldRunContract>[0][number][], end)
  }
}

export default IntentRegistry
