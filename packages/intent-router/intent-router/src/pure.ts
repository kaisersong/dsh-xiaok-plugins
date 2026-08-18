/**
 * Pure intent matching and run-contract folds — no Cordis, testable in
 * isolation. `matchIntent` scores keyword coverage; `foldRunContract` is the
 * single-active-step state machine replayed from the session log.
 *
 * @module @xiaok/dsh-intent-router/pure
 */

import type { IntentDeclared, IntentPattern, RunContractFold } from './types.ts'

/** Minimal event shape; dsh SessionEvent satisfies this. */
export interface FoldEvent {
  readonly type: string
  readonly data: unknown
}

export interface MatchResult {
  readonly pattern: IntentPattern
  /** How many keywords matched (ties resolve by pattern order). */
  readonly score: number
  readonly coverage: number
}

/**
 * Score every pattern against one user message. A pattern matches when at
 * least one keyword occurs (case-insensitive); results sort by matched-keyword
 * count, then coverage ratio, then registration order (stable).
 *
 * @param patterns Registered patterns in registration order.
 * @param input The raw user message.
 * @returns Best match, or undefined when nothing matches.
 */
export function matchIntent(patterns: readonly IntentPattern[], input: string): MatchResult | undefined {
  const haystack = input.toLowerCase()
  let best: MatchResult | undefined
  for (const pattern of patterns) {
    const hits = pattern.keywords.filter(keyword => keyword.length > 0 && haystack.includes(keyword.toLowerCase()))
    if (hits.length === 0) continue
    const coverage = pattern.keywords.length === 0 ? 0 : hits.length / pattern.keywords.length
    const candidate: MatchResult = { pattern, score: hits.length, coverage }
    if (best === undefined
      || candidate.score > best.score
      || (candidate.score === best.score && candidate.coverage > best.coverage)) {
      best = candidate
    }
  }
  return best
}

function declaredOf(data: unknown): IntentDeclared | undefined {
  const d = data as Record<string, unknown> | null
  if (typeof d?.intentId !== 'string') return undefined
  const riskTier = d.riskTier === 'high' ? 'high' : d.riskTier === 'medium' ? 'medium' : 'low'
  return {
    intentId: d.intentId,
    matchedFrom: String(d.matchedFrom ?? ''),
    normalized: String(d.normalized ?? ''),
    deliverable: String(d.deliverable ?? ''),
    riskTier,
    stepCount: Math.max(1, Number.isFinite(d.stepCount) ? Number(d.stepCount) : 1),
    declaredAt: String(d.declaredAt ?? ''),
  } as IntentDeclared
}

/**
 * Fold the run-contract state from a log prefix. At most one contract is
 * active: a new `intent/declared` supersedes (abandons) the previous one, and
 * `intent/closed` ends it. Steps clamp to [1, stepCount]; declaring resets to
 * step 1.
 */
export function foldRunContract(events: readonly FoldEvent[], end = events.length): RunContractFold {
  let active: IntentDeclared | null = null
  let completed = 0
  let closedStatus: RunContractFold['closedStatus'] = null

  let index = 0
  for (const event of events) {
    if (index >= end) break
    index++
    if (event.type === 'intent/declared') {
      const declared = declaredOf(event.data)
      if (declared === undefined) continue
      active = declared
      completed = 0
      closedStatus = null
    } else if (event.type === 'intent/step' && active !== null) {
      const d = event.data as Record<string, unknown> | null
      const intentId = typeof d?.intentId === 'string' ? d.intentId : undefined
      const done = typeof d?.completedStep === 'number' ? d.completedStep : undefined
      if (intentId !== active.intentId || done === undefined) continue
      // Monotonic: only strictly further completions advance the fold.
      completed = Math.min(Math.max(completed, Math.trunc(done)), active.stepCount)
    } else if (event.type === 'intent/closed' && active !== null) {
      const d = event.data as Record<string, unknown> | null
      if (typeof d?.intentId !== 'string' || d.intentId !== active.intentId) continue
      closedStatus = d.status === 'completed' ? 'completed' : d.status === 'failed' ? 'failed' : 'abandoned'
    }
  }

  if (active === null) return { active: null, activeStep: 1, closedStatus: null }
  const activeStep = Math.min(completed + 1, active.stepCount)
  return { active, activeStep, closedStatus }
}

/**
 * Render the `intent:contract` system-prompt section from the fold: the
 * normalized intent, the active step, and the boundary rules. Empty string
 * when no contract is in force (section omitted).
 */
export function renderIntentSection(
  fold: RunContractFold,
  pattern: IntentPattern | undefined,
  guardStyle: 'strict' | 'advisory',
): string {
  if (fold.active === null) return ''
  const { active } = fold
  const total = active.stepCount
  const current = pattern?.steps[Math.min(fold.activeStep, total) - 1] ?? `Step ${fold.activeStep} of ${total}`
  const normalized = pattern?.normalized ?? active.normalized
  const lines = [
    `Active intent: ${normalized}`,
    `Deliverable: ${active.deliverable} (risk: ${active.riskTier})`,
    `Run contract: step ${fold.activeStep} of ${total} — ${current}`,
  ]
  if (guardStyle === 'strict') {
    lines.push(
      'Work on the active step only. Do not claim later steps are complete, and complete the active step before advancing.',
    )
  }
  if (fold.closedStatus !== null) lines.push(`Contract status: ${fold.closedStatus}`)
  return lines.join('\n')
}
