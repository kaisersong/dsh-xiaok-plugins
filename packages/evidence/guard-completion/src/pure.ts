/**
 * Pure reminder rendering for the completion guard — testable without an
 * agent or session. Given the unmet contracts, produce the exact user-visible
 * notice text and a structured reminder record.
 *
 * @module @xiaok/dsh-guard-completion/pure
 */

import type { ActiveContract, ContractVerdict } from '@xiaok/dsh-evidence'

function describeVerdict(verdict: ContractVerdict): string {
  switch (verdict.kind) {
    case 'unchecked': return 'never checked'
    case 'fail': return `failing check: ${verdict.record.detail}`
    case 'stale': return `stale (${verdict.reason}) — re-declared after its last check: ${verdict.record.detail}`
    case 'pass': return 'passing'
  }
}

/** The guard's reminder text for one turn, or null when nothing is unmet. */
export function renderReminder(unmet: ReadonlyArray<{ contract: ActiveContract; verdict: ContractVerdict }>): string | null {
  if (unmet.length === 0) return null
  const lines = unmet.map(({ contract, verdict }) =>
    `  - ${contract.id} → ${contract.deliverable} (${contract.kind}, path: ${contract.path}): ${describeVerdict(verdict)}`)
  return 'Evidence check: the following required delivery contracts are not satisfied yet:\n'
    + lines.join('\n')
    + '\nProduce the missing artifacts and run check_evidence on each before claiming this task is done. '
    + 'Reply "done" only after every required contract passes.'
}

/** Guard decision summary — what the guard did, for logging and tests. */
export interface GuardOutcome {
  readonly action: 'allow' | 'remind' | 'warn'
  readonly unmetCount: number
  readonly reminder: string | null
}

/** Decide the guard action from the unmet list and the configured policy. */
export function decideGuard(
  unmet: ReadonlyArray<{ contract: ActiveContract; verdict: ContractVerdict }>,
  onFail: 'allow' | 'remind' | 'warn',
): GuardOutcome {
  const reminder = renderReminder(unmet)
  if (reminder === null) return { action: 'allow', unmetCount: 0, reminder: null }
  return { action: onFail === 'allow' ? 'allow' : onFail, unmetCount: unmet.length, reminder }
}
