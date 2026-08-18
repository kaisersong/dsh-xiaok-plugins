import { describe, expect, it } from 'vitest'
import { decideGuard, renderReminder } from '../packages/evidence/guard-completion/src/pure.ts'
import type { ActiveContract } from '../packages/evidence/evidence/src/types.ts'

function contract(id: string, required = true): ActiveContract {
  return {
    id: id as ActiveContract['id'],
    deliverable: id,
    kind: 'html-basics',
    path: `out/${id}.html`,
    required,
    declaredSeq: 0,
  }
}

describe('guard pure logic', () => {
  it('renders nothing when all contracts pass', () => {
    expect(renderReminder([])).toBeNull()
    expect(decideGuard([], 'remind')).toEqual({ action: 'allow', unmetCount: 0, reminder: null })
  })

  it('lists unchecked and failing contracts with reasons', () => {
    const reminder = renderReminder([
      { contract: contract('report'), verdict: { kind: 'unchecked' } },
      { contract: contract('data'), verdict: { kind: 'fail', record: { id: 'data' as never, status: 'fail', detail: 'missing keys: title', checkedAt: '', seq: 1 } } },
    ])
    expect(reminder).toContain('report')
    expect(reminder).toContain('never checked')
    expect(reminder).toContain('missing keys: title')
    expect(reminder).toContain('check_evidence')
  })

  it('warn mode keeps the reminder for logs but does not inject', () => {
    const outcome = decideGuard(
      [{ contract: contract('x'), verdict: { kind: 'unchecked' } }],
      'warn',
    )
    expect(outcome.action).toBe('warn')
    expect(outcome.reminder).not.toBeNull()
  })
})
