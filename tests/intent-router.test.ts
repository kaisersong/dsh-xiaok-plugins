import { describe, expect, it } from 'vitest'
import {
  foldRunContract,
  matchIntent,
  renderIntentSection,
} from '../packages/intent-router/intent-router/src/pure.ts'
import type { FoldEvent } from '../packages/intent-router/intent-router/src/pure.ts'
import type { IntentPattern } from '../packages/intent-router/intent-router/src/types.ts'

const reportPattern: IntentPattern = {
  id: 'generate-report',
  keywords: ['报告', 'report', '汇报'],
  normalized: 'Generate a structured HTML report from the provided material',
  deliverable: 'report.html',
  riskTier: 'medium',
  steps: ['collect material', 'draft sections', 'render html'],
}

const slidePattern: IntentPattern = {
  id: 'generate-slides',
  keywords: ['ppt', '幻灯片', 'slides'],
  normalized: 'Generate an HTML slide deck',
  deliverable: 'deck.html',
  riskTier: 'low',
  steps: ['outline', 'render'],
}

function ev(type: string, data: Record<string, unknown>): FoldEvent {
  return { type, data }
}

const declared = (intentId: string, stepCount = 3) =>
  ev('intent/declared', {
    intentId,
    matchedFrom: 'raw text',
    normalized: 'n',
    deliverable: 'd',
    riskTier: 'medium',
    stepCount,
    declaredAt: '2026-08-14T00:00:00Z',
  })

describe('matchIntent', () => {
  it('matches by keyword, best score wins', () => {
    const m1 = matchIntent([reportPattern, slidePattern], '帮我生成一份季度报告')
    expect(m1?.pattern.id).toBe('generate-report')
    const m2 = matchIntent([reportPattern, slidePattern], 'make me a ppt deck')
    expect(m2?.pattern.id).toBe('generate-slides')
  })

  it('returns undefined when nothing matches', () => {
    expect(matchIntent([reportPattern], 'unrelated chit chat')).toBeUndefined()
  })

  it('ties resolve by coverage then registration order', () => {
    const broad: IntentPattern = { ...reportPattern, id: 'broad', keywords: ['报告', '汇报', '总结', '分析'] }
    const narrow: IntentPattern = { ...reportPattern, id: 'narrow', keywords: ['报告', '汇报'] }
    const m = matchIntent([broad, narrow], '写个报告并汇报')
    expect(m?.pattern.id).toBe('narrow') // 2/2 coverage beats 2/4
  })
})

describe('foldRunContract', () => {
  it('empty log folds to no active contract', () => {
    const fold = foldRunContract([])
    expect(fold.active).toBeNull()
    expect(fold.activeStep).toBe(1)
  })

  it('declaring starts at step 1 and steps advance monotonically', () => {
    const fold = foldRunContract([
      declared('generate-report', 3),
      ev('intent/step', { intentId: 'generate-report', completedStep: 1, at: '' }),
    ])
    expect(fold.active?.intentId).toBe('generate-report')
    expect(fold.activeStep).toBe(2)

    const clamped = foldRunContract([
      declared('generate-report', 3),
      ev('intent/step', { intentId: 'generate-report', completedStep: 1, at: '' }),
      ev('intent/step', { intentId: 'generate-report', completedStep: 1, at: '' }), // regression attempt ignored
      ev('intent/step', { intentId: 'other', completedStep: 3, at: '' }),           // foreign id ignored
    ])
    expect(clamped.activeStep).toBe(2)
  })

  it('steps clamp to stepCount; close records terminal status', () => {
    const fold = foldRunContract([
      declared('generate-report', 2),
      ev('intent/step', { intentId: 'generate-report', completedStep: 5, at: '' }),
    ])
    expect(fold.activeStep).toBe(2) // clamped: completed(2) capped at stepCount(2)

    const closed = foldRunContract([
      declared('generate-report', 2),
      ev('intent/closed', { intentId: 'generate-report', status: 'completed', at: '' }),
    ])
    expect(closed.closedStatus).toBe('completed')
  })

  it('a new declare supersedes the previous contract', () => {
    const fold = foldRunContract([
      declared('generate-report', 3),
      ev('intent/step', { intentId: 'generate-report', completedStep: 2, at: '' }),
      declared('generate-slides', 2),
    ])
    expect(fold.active?.intentId).toBe('generate-slides')
    expect(fold.activeStep).toBe(1)
    expect(fold.closedStatus).toBeNull()
  })
})

describe('renderIntentSection', () => {
  it('renders the active step and strict rules', () => {
    const fold = foldRunContract([
      declared('generate-report', 3),
      ev('intent/step', { intentId: 'generate-report', completedStep: 1, at: '' }),
    ])
    const section = renderIntentSection(fold, reportPattern, 'strict')
    expect(section).toContain('Generate a structured HTML report')
    expect(section).toContain('step 2 of 3')
    expect(section).toContain('draft sections')
    expect(section).toContain('Work on the active step only')
  })

  it('advisory style omits the hard rule; empty fold renders nothing', () => {
    const fold = foldRunContract([declared('generate-report', 1)])
    expect(renderIntentSection(fold, reportPattern, 'advisory')).not.toContain('Work on the active step only')
    expect(renderIntentSection(foldRunContract([]), undefined, 'strict')).toBe('')
  })
})
