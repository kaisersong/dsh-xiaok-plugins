import { describe, expect, it } from 'vitest'
import {
  foldReview,
  nextCycle,
  pendingWorks,
  renderReviewerPrompt,
} from '../packages/review-separation/review-separation/src/pure.ts'
import type { FoldEvent } from '../packages/review-separation/review-separation/src/pure.ts'

function ev(type: string, data: Record<string, unknown>): FoldEvent {
  return { type, data }
}

const requested = (workId: string, cycle = 1) =>
  ev('review/requested', { workId, summary: `work ${workId}`, artifacts: [`out/${workId}`], reviewer: 'reviewer-a', requestedAt: '', cycle })

const verdict = (workId: string, cycle: number, v: 'approve' | 'reject', report = 'r') =>
  ev('review/verdict', { workId, cycle, verdict: v, report, decidedBy: 'subagent', at: '' })

describe('foldReview', () => {
  it('empty log folds to no works', () => {
    const fold = foldReview([])
    expect(fold.works.size).toBe(0)
  })

  it('request opens a pending cycle; verdict settles it', () => {
    const pending = foldReview([requested('fix')])
    expect(pending.works.get('fix')?.status).toBe('pending')
    expect(pendingWorks(pending)).toHaveLength(1)

    const approved = foldReview([requested('fix'), verdict('fix', 1, 'approve')])
    expect(approved.works.get('fix')?.status).toBe('approved')

    const rejected = foldReview([requested('fix'), verdict('fix', 1, 'reject', 'criteria failed')])
    expect(rejected.works.get('fix')?.status).toBe('rejected')
    expect(rejected.works.get('fix')?.latestVerdict?.report).toBe('criteria failed')
  })

  it('a verdict from an old cycle is ignored after a re-request (reversible effect)', () => {
    const fold = foldReview([
      requested('fix', 1),
      verdict('fix', 1, 'approve'),
      requested('fix', 2), // work redone, new review cycle
      verdict('fix', 1, 'reject', 'stale verdict from cycle 1'),
    ])
    expect(fold.works.get('fix')?.status).toBe('pending') // old verdict superseded
    expect(nextCycle(fold, 'fix')).toBe(3)
  })

  it('independent work ids do not interfere', () => {
    const fold = foldReview([
      requested('a', 1),
      verdict('a', 1, 'approve'),
      requested('b', 1),
    ])
    expect(fold.works.get('a')?.status).toBe('approved')
    expect(fold.works.get('b')?.status).toBe('pending')
    expect(pendingWorks(fold).map(w => w.workId)).toEqual(['b'])
  })
})

describe('renderReviewerPrompt', () => {
  it('names the work, artifacts, criteria, and the role separation', () => {
    const request = {
      workId: 'payment-fix',
      summary: 'Fix double-charge on retry',
      artifacts: ['src/pay.ts', 'tests/pay.test.ts'],
      note: 'kept the old API',
      reviewer: 'reviewer-b',
      requestedAt: '',
      cycle: 1,
    }
    const prompt = renderReviewerPrompt(request, ['tests cover the retry path', 'no API change'], 'prefer finding regressions')
    expect(prompt).toContain('independent reviewer')
    expect(prompt).toContain('payment-fix')
    expect(prompt).toContain('src/pay.ts')
    expect(prompt).toContain('kept the old API')
    expect(prompt).toContain('tests cover the retry path')
    expect(prompt).toContain('approve or reject')
    expect(prompt).toContain('prefer finding regressions')
  })
})
