import { describe, expect, it } from 'vitest'
import { autoDecide } from '../packages/review-separation/policy-automatic/src/pure.ts'

describe('autoDecide', () => {
  const rules = [
    { prefixes: ['docs-'], reason: 'documentation-only changes' },
    { prefixes: ['test-'], reason: 'test scaffolding' },
  ]

  it('approves matching prefixes with the rule reason', async () => {
    const decision = autoDecide(rules, 'docs-readme', ['README.md'])
    expect(decision?.verdict).toBe('approve')
    expect(decision?.report).toContain('documentation-only changes')
    expect(autoDecide(rules, 'test-fixture', [])).toBeDefined()
  })

  it('defers unmatched work and sandbox-flagged artifacts', () => {
    expect(autoDecide(rules, 'payment-fix', ['src/pay.ts'])).toBeUndefined()
    expect(autoDecide(rules, 'docs-sensitive', ['sandbox:secret-ref'])).toBeUndefined()
  })

  it('empty prefixes never match (typo guard)', () => {
    expect(autoDecide([{ prefixes: [''], reason: 'bug' }], 'anything', [])).toBeUndefined()
  })
})
