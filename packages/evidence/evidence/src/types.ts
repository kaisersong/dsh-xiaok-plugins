/**
 * Evidence vocabulary: branded ids, contracts, records, and the session-event
 * payloads every other evidence package shares. Pure types only — no Cordis,
 * no filesystem, no clock. The host app and every sibling package import this
 * file; runtime behavior lives in `pure.ts` (folds) and `index.ts` (service).
 *
 * Temporal-composability mapping (the paper's mechanisms):
 * - `evidence/declared`   — an effect installing one contract (inverse: retired)
 * - `evidence/checked`    — a tracked, hash-anchored observation; a newer check
 *                           or a re-declare invalidates ("stale"s) older ones
 * - `evidence/retired`    — the runtime-tracked inverse of a declaration
 *
 * @module @xiaok/dsh-evidence/types
 */

/** Branded stable identity of one evidence contract within a Session. */
export type EvidenceId = string & { readonly __evidenceId: unique symbol }

/** What a contract asserts about its artifact. */
export type EvidenceKind =
  | 'file-exists'      // the file exists at check time
  | 'file-nonempty'    // exists and has size > 0
  | 'json-valid'       // parses as JSON
  | 'json-keys'        // parses as JSON and every required key is present
  | 'html-basics'      // non-empty and contains an <html|<body|<div|<h1 marker
  | 'custom'           // a named validator registered by a provider

/** Wire payload of `evidence/declared` — installing or replacing a contract. */
export interface EvidenceDeclared {
  readonly id: EvidenceId
  /** Human-readable deliverable name, e.g. "report.html". */
  readonly deliverable: string
  /** What to check. */
  readonly kind: EvidenceKind
  /** Artifact path relative to the session's working directory. */
  readonly path: string
  /** For `json-keys`: keys that must exist. For `custom`: the validator name. */
  readonly specifier?: string[]
  /** Whether the completion guard treats this contract as required. */
  readonly required: boolean
}

/** Wire payload of `evidence/checked` — one observation result. */
export interface EvidenceChecked {
  readonly id: EvidenceId
  readonly status: 'pass' | 'fail'
  /** Why it failed, or the observation summary on pass. */
  readonly detail: string
  /** Hex sha256 of artifact bytes at check time (omitted when unreadable). */
  readonly artifactHash?: string
  /** ISO timestamp; the service stamps this at append time. */
  readonly checkedAt: string
  /** Monotonic check sequence within the contract (1, 2, …). */
  readonly seq: number
}

/** Wire payload of `evidence/retired` — removing a contract by its exact id. */
export interface EvidenceRetired {
  readonly id: EvidenceId
}

/** A contract as folded from the log (declared, not yet retired). */
export interface ActiveContract extends EvidenceDeclared {
  /** Log seq of the declaring event; the newest declare wins per id. */
  readonly declaredSeq: number
}

/** Status of one contract relative to the newest check that still counts. */
export type ContractVerdict =
  | { readonly kind: 'unchecked' }                                    // no check yet
  | { readonly kind: 'pass'; readonly record: EvidenceChecked }       // newest check passed
  | { readonly kind: 'fail'; readonly record: EvidenceChecked }       // newest check failed
  | { readonly kind: 'stale'; readonly record: EvidenceChecked; readonly reason: 'redeclared' | 'replaced' }

/** The whole evidence state folded from a session-log prefix. Plain JSON. */
export interface EvidenceFold {
  /** Active (declared, not retired) contracts by id. */
  readonly contracts: ReadonlyMap<EvidenceId, ActiveContract>
  /** Newest counting check per contract id. */
  readonly latest: ReadonlyMap<EvidenceId, EvidenceChecked>
  /** Verdict per active contract: unchecked / pass / fail / stale. */
  readonly verdicts: ReadonlyMap<EvidenceId, ContractVerdict>
}
