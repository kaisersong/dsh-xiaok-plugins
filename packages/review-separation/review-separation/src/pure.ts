/**
 * Pure review folds and prompt rendering — no Cordis, no subagents, fully
 * testable.
 *
 * @module @xiaok/dsh-review-separation/pure
 */

import type { ReviewFold, ReviewRequested, ReviewVerdict, WorkReviewState } from './types.ts'

/** Minimal event shape; dsh SessionEvent satisfies this. */
export interface FoldEvent {
  readonly type: string
  readonly data: unknown
}

function requestedOf(data: unknown): ReviewRequested | undefined {
  const d = data as Record<string, unknown> | null
  if (typeof d?.workId !== 'string') return undefined
  return {
    workId: d.workId,
    summary: String(d.summary ?? ''),
    artifacts: Array.isArray(d.artifacts) ? d.artifacts.map(String) : [],
    ...(typeof d.note === 'string' ? { note: d.note } : {}),
    reviewer: String(d.reviewer ?? ''),
    requestedAt: String(d.requestedAt ?? ''),
    cycle: Math.max(1, Number.isFinite(d.cycle) ? Number(d.cycle) : 1),
  } as ReviewRequested
}

function verdictOf(data: unknown): ReviewVerdict | undefined {
  const d = data as Record<string, unknown> | null
  if (typeof d?.workId !== 'string') return undefined
  if (d.verdict !== 'approve' && d.verdict !== 'reject') return undefined
  return {
    workId: d.workId,
    cycle: Math.max(1, Number.isFinite(d.cycle) ? Number(d.cycle) : 1),
    verdict: d.verdict,
    report: String(d.report ?? ''),
    decidedBy: d.decidedBy === 'policy' ? 'policy' : 'subagent',
    at: String(d.at ?? ''),
  }
}

/**
 * Fold the review state from a session-log prefix. Per work id: the newest
 * request and the newest verdict count; a verdict answering an older cycle
 * than the newest request is itself stale (a re-review superseded it) and is
 * ignored.
 */
interface MutableWorkState {
  workId: string
  latestRequest: ReviewRequested | null
  latestVerdict: ReviewVerdict | null
  status: WorkReviewState['status']
  requestCycle: number
}

export function foldReview(events: readonly FoldEvent[], end = events.length): ReviewFold {
  const states = new Map<string, MutableWorkState>()

  const ensure = (workId: string): MutableWorkState => {
    const existing = states.get(workId)
    if (existing !== undefined) return existing
    const fresh: MutableWorkState = { workId, latestRequest: null, latestVerdict: null, status: 'unreviewed', requestCycle: 0 }
    states.set(workId, fresh)
    return fresh
  }

  let index = 0
  for (const event of events) {
    if (index >= end) break
    index++
    if (event.type === 'review/requested') {
      const request = requestedOf(event.data)
      if (request === undefined) continue
      const state = ensure(request.workId)
      if (request.cycle >= state.requestCycle) {
        state.latestRequest = request
        state.requestCycle = request.cycle
        // A new request opens a new cycle: any prior verdict is superseded.
        state.latestVerdict = null
        state.status = 'pending'
      }
    } else if (event.type === 'review/verdict') {
      const verdict = verdictOf(event.data)
      if (verdict === undefined) continue
      const state = ensure(verdict.workId)
      // Only a verdict for the newest request cycle counts.
      if (verdict.cycle !== state.requestCycle) continue
      state.latestVerdict = verdict
      state.status = verdict.verdict === 'approve' ? 'approved' : 'rejected'
    }
  }

  const works = new Map<string, WorkReviewState>()
  for (const [workId, state] of states) {
    works.set(workId, {
      workId,
      latestRequest: state.latestRequest,
      latestVerdict: state.latestVerdict,
      status: state.status,
    })
  }
  return { works }
}

/** Next review cycle number for one work id. */
export function nextCycle(fold: ReviewFold, workId: string): number {
  return (fold.works.get(workId)?.latestRequest?.cycle ?? 0) + 1
}

/** The reviewer's prompt for one request: role separation is explicit. */
export function renderReviewerPrompt(
  request: ReviewRequested,
  criteria: readonly string[],
  reviewerHint: string,
): string {
  const lines = [
    'You are an independent reviewer. You did NOT produce this work; judge it against the stated criteria only.',
    '',
    `Work item: ${request.workId}`,
    `Claim: ${request.summary}`,
  ]
  if (request.artifacts.length > 0) lines.push(`Artifacts to inspect: ${request.artifacts.join(', ')}`)
  if (request.note !== undefined && request.note !== '') lines.push(`Author note: ${request.note}`)
  if (criteria.length > 0) {
    lines.push('', 'Review criteria:')
    for (const c of criteria) lines.push(`- ${c}`)
  }
  lines.push(
    '',
    `Answer with exactly one verdict — approve or reject — and a report.`,
    'Reject when any criterion fails; name the failing criterion and what to change. Approve only when every criterion holds.',
    reviewerHint !== '' ? `Reviewer context: ${reviewerHint}` : '',
  )
  return lines.filter(line => line !== '').join('\n')
}

/** All works still pending review (request filed, no verdict for its cycle). */
export function pendingWorks(fold: ReviewFold): ReadonlyArray<WorkReviewState> {
  return [...fold.works.values()].filter(state => state.status === 'pending')
}
