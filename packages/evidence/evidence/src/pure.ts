/**
 * Pure evidence folds over session events — no Cordis, no Node APIs beyond
 * `crypto` for artifact hashing helpers. Every function takes plain data and
 * returns plain data, so resume, fork, and compaction all recover the same
 * state by replaying the same prefix (the temporal-composability guarantee:
 * removing/rewinding events rewinds their evidence effects exactly).
 *
 * @module @xiaok/dsh-evidence/pure
 */

import { createHash } from 'node:crypto'
import type {
  ActiveContract,
  ContractVerdict,
  EvidenceChecked,
  EvidenceFold,
  EvidenceId,
} from './types.ts'

/** The minimal event shape the folds need; dsh SessionEvent satisfies this. */
export interface FoldEvent {
  readonly type: string
  readonly data: unknown
  readonly seq?: number
}

export function asEvidenceId(value: string): EvidenceId {
  return value as EvidenceId
}

/** sha256 hex of the bytes; exposed for providers and tests. */
export function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function declaredData(data: unknown): { id: EvidenceId; declaredSeq: number; contract: Omit<ActiveContract, 'declaredSeq'> } | undefined {
  const d = data as Record<string, unknown> | null
  if (typeof d?.id !== 'string') return undefined
  return {
    id: d.id as EvidenceId,
    declaredSeq: 0,
    contract: {
      id: d.id as EvidenceId,
      deliverable: String(d.deliverable ?? ''),
      kind: (d.kind as ActiveContract['kind']) ?? 'file-exists',
      path: String(d.path ?? ''),
      ...(Array.isArray(d.specifier) ? { specifier: d.specifier.map(String) } : {}),
      required: d.required !== false,
    },
  }
}

function checkedData(data: unknown): EvidenceChecked | undefined {
  const d = data as Record<string, unknown> | null
  if (typeof d?.id !== 'string') return undefined
  const status = d.status === 'pass' ? 'pass' : d.status === 'fail' ? 'fail' : undefined
  if (status === undefined) return undefined
  return {
    id: d.id as EvidenceId,
    status,
    detail: String(d.detail ?? ''),
    ...(typeof d.artifactHash === 'string' ? { artifactHash: d.artifactHash } : {}),
    checkedAt: String(d.checkedAt ?? ''),
    seq: Number.isFinite(d.seq) ? Number(d.seq) : 1,
  }
}

/**
 * Fold the evidence state from a session-log prefix. Last declare per id wins;
 * a retire removes its contract; the newest check per id is `latest`, and the
 * verdict is `stale` when the declaring event's position exceeds the check's
 * (the contract was re-declared after the check — the observation predates the
 * contract it would satisfy).
 *
 * @param events The session log or any prefix of it.
 * @param end Fold `events[0, end)`; defaults to the whole log.
 */
export function foldEvidence(events: readonly FoldEvent[], end = events.length): EvidenceFold {
  const contracts = new Map<EvidenceId, ActiveContract>()
  const retired = new Set<EvidenceId>()
  const latest = new Map<EvidenceId, EvidenceChecked>()
  const checkOrder = new Map<EvidenceId, number>() // last check event index
  const declareOrder = new Map<EvidenceId, number>()

  let index = 0
  for (const event of events) {
    if (index >= end) break
    const position = index
    index++
    if (event.type === 'evidence/declared') {
      const parsed = declaredData(event.data)
      if (parsed === undefined) continue
      contracts.set(parsed.id, { ...parsed.contract, declaredSeq: position })
      declareOrder.set(parsed.id, position)
      retired.delete(parsed.id)
    } else if (event.type === 'evidence/checked') {
      const record = checkedData(event.data)
      if (record === undefined) continue
      const prev = latest.get(record.id)
      // Only strictly newer sequences replace the previous latest check.
      if (prev === undefined || record.seq >= prev.seq) {
        latest.set(record.id, record)
        checkOrder.set(record.id, position)
      }
    } else if (event.type === 'evidence/retired') {
      const d = event.data as Record<string, unknown> | null
      if (typeof d?.id !== 'string') continue
      const id = d.id as EvidenceId
      contracts.delete(id)
      latest.delete(id)
      retired.add(id)
    }
  }

  const verdicts = new Map<EvidenceId, ContractVerdict>()
  for (const [id, contract] of contracts) {
    const record = latest.get(id)
    if (record === undefined) {
      verdicts.set(id, { kind: 'unchecked' })
      continue
    }
    const checkAt = checkOrder.get(id) ?? -1
    const declaredAt = declareOrder.get(id) ?? contract.declaredSeq
    if (declaredAt > checkAt) {
      // The contract in force was declared after this check: the observation
      // predates the contract it would satisfy.
      const staleKind = retired.has(id) ? 'replaced' : 'redeclared'
      verdicts.set(id, { kind: 'stale', record, reason: staleKind })
      continue
    }
    verdicts.set(id, record.status === 'pass'
      ? { kind: 'pass', record }
      : { kind: 'fail', record })
  }

  return { contracts, latest, verdicts }
}

/**
 * Whether every `required` contract currently holds a passing (non-stale)
 * check. The completion guard's whole predicate — also usable by tests and UIs.
 */
export function allRequiredSatisfied(fold: EvidenceFold): boolean {
  for (const [id, contract] of fold.contracts) {
    if (!contract.required) continue
    const verdict = fold.verdicts.get(id)
    if (verdict === undefined || verdict.kind !== 'pass') return false
  }
  return true
}

/** Unmet required contracts in declaration order — what a guard reminder lists. */
export function unmetRequired(fold: EvidenceFold): Array<{ contract: ActiveContract; verdict: ContractVerdict }> {
  const out: Array<{ contract: ActiveContract; verdict: ContractVerdict }> = []
  for (const [id, contract] of fold.contracts) {
    if (!contract.required) continue
    const verdict = fold.verdicts.get(id)
    if (verdict === undefined || verdict.kind === 'pass') continue
    out.push({ contract, verdict })
  }
  return out
}

/** Next check sequence number for one contract given the folded latest. */
export function nextCheckSeq(fold: EvidenceFold, id: EvidenceId): number {
  return (fold.latest.get(id)?.seq ?? 0) + 1
}
