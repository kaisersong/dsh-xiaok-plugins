import { describe, expect, it } from 'vitest'
import {
  allRequiredSatisfied,
  asEvidenceId,
  foldEvidence,
  hashBytes,
  nextCheckSeq,
  unmetRequired,
} from '../packages/evidence/evidence/src/pure.ts'
import type { FoldEvent } from '../packages/evidence/evidence/src/pure.ts'

function ev(type: string, data: Record<string, unknown>): FoldEvent {
  return { type, data }
}

const declare = (id: string, path = 'out/report.html', required = true) =>
  ev('evidence/declared', { id, deliverable: id, kind: 'html-basics', path, required })

const checked = (id: string, status: 'pass' | 'fail', seq = 1, detail = '') =>
  ev('evidence/checked', { id, status, detail, checkedAt: '2026-08-14T00:00:00Z', seq })

describe('foldEvidence', () => {
  it('empty log folds to empty state and satisfies trivially', () => {
    const fold = foldEvidence([])
    expect(fold.contracts.size).toBe(0)
    expect(allRequiredSatisfied(fold)).toBe(true)
  })

  it('declared contract starts unchecked and unmet', () => {
    const fold = foldEvidence([declare('report')])
    expect(fold.verdicts.get(asEvidenceId('report'))?.kind).toBe('unchecked')
    expect(allRequiredSatisfied(fold)).toBe(false)
  })

  it('passing check satisfies; failing check does not', () => {
    const pass = foldEvidence([declare('report'), checked('report', 'pass')])
    expect(pass.verdicts.get(asEvidenceId('report'))?.kind).toBe('pass')
    expect(allRequiredSatisfied(pass)).toBe(true)

    const fail = foldEvidence([declare('report'), checked('report', 'fail', 1, 'missing')])
    expect(fail.verdicts.get(asEvidenceId('report'))?.kind).toBe('fail')
    expect(allRequiredSatisfied(fail)).toBe(false)
    expect(unmetRequired(fail)[0]?.verdict.kind).toBe('fail')
  })

  it('optional contracts never block satisfaction', () => {
    const fold = foldEvidence([declare('bonus', 'x', false), checked('bonus', 'fail')])
    expect(allRequiredSatisfied(fold)).toBe(true)
  })

  it('re-declare stales the previous check (temporal composability)', () => {
    const fold = foldEvidence([
      declare('report', 'out/v1.html'),
      checked('report', 'pass'),
      declare('report', 'out/v2.html'), // contract replaced after the check
    ])
    const verdict = fold.verdicts.get(asEvidenceId('report'))
    expect(verdict?.kind).toBe('stale')
    expect(allRequiredSatisfied(fold)).toBe(false)
    // A fresh check for the new contract clears the stale state.
    const rechecked = foldEvidence([declare('report', 'out/v2.html'), checked('report', 'pass', 2)])
    expect(rechecked.verdicts.get(asEvidenceId('report'))?.kind).toBe('pass')
  })

  it('newest check seq wins; retire removes the contract', () => {
    const flip = foldEvidence([
      declare('report'),
      checked('report', 'pass', 1),
      checked('report', 'fail', 2, 'regression'),
    ])
    expect(flip.verdicts.get(asEvidenceId('report'))?.kind).toBe('fail')

    const retired = foldEvidence([declare('report'), checked('report', 'fail', 1), ev('evidence/retired', { id: 'report' })])
    expect(retired.contracts.size).toBe(0)
    expect(allRequiredSatisfied(retired)).toBe(true)
  })

  it('prefix fold (end) stops at the boundary', () => {
    const events = [declare('a'), checked('a', 'pass'), declare('b')]
    expect(foldEvidence(events, 2).contracts.has(asEvidenceId('b'))).toBe(false)
    expect(foldEvidence(events, 3).contracts.has(asEvidenceId('b'))).toBe(true)
  })

  it('nextCheckSeq increments past the latest', () => {
    const fold = foldEvidence([declare('a'), checked('a', 'pass', 3)])
    expect(nextCheckSeq(fold, asEvidenceId('a'))).toBe(4)
    expect(nextCheckSeq(fold, asEvidenceId('unknown'))).toBe(1)
  })
})

describe('hashBytes', () => {
  it('produces stable hex digests', () => {
    const h1 = hashBytes(new TextEncoder().encode('hello'))
    const h2 = hashBytes(new TextEncoder().encode('hello'))
    const h3 = hashBytes(new TextEncoder().encode('world'))
    expect(h1).toBe(h2)
    expect(h1).not.toBe(h3)
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
  })
})
