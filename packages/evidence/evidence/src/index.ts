/**
 * `ctx.evidenceStore`: the evidence capability's Service Definition. It owns
 * the validator registry, the contract lifecycle (declare / check / retire as
 * log-only session events), and the fold-based read model. The filesystem
 * provider, model-facing tools, and the completion guard are sibling packages.
 *
 * The service follows the plan-mode shape on purpose: state in force is a pure
 * fold of the session log, never a live mirror, so resume/fork/compaction all
 * recover evidence state without this plugin running.
 *
 * @module @xiaok/dsh-evidence
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { EvidenceChecked, EvidenceDeclared, EvidenceId, EvidenceKind } from './types.ts'
import { allRequiredSatisfied, foldEvidence, nextCheckSeq, unmetRequired } from './pure.ts'
import type { EvidenceFold } from './types.ts'
export type * from './types.ts'
export * from './pure.ts'

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Install or replace one contract. Log-only; last declare per id wins. */
    'evidence/declared': EvidenceDeclared
    /** One observation result. Log-only; newest seq per id is authoritative. */
    'evidence/checked': EvidenceChecked
    /** Remove one contract. Log-only; its checks stop counting. */
    'evidence/retired': { id: EvidenceId }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    evidenceStore: EvidenceStore
  }
}

/** What a validator receives: the contract and the absolute artifact path. */
export interface ValidatorInput {
  readonly kind: EvidenceKind
  readonly path: string
  readonly specifier?: readonly string[]
}

/** What a validator returns — everything but the fields the service stamps. */
export interface ValidatorOutput {
  readonly status: 'pass' | 'fail'
  readonly detail: string
  readonly artifactHash?: string
}

/** A named check implementation; providers register these. */
export type EvidenceValidator = (input: ValidatorInput) => Promise<ValidatorOutput>

/**
 * Deploy-configurable options. `cwd` anchors relative artifact paths (the
 * provider resolves them); validators are always code-registered.
 */
export interface EvidenceStoreConfig {
  /** Absolute working directory artifact paths resolve against. Default: cwd. */
  cwd?: string
}

/** Branded identity for validator-name collisions. */
const BUILTIN_PREFIX = 'builtin:'

/**
 * The evidence service. Tools declare contracts; the guard consumes verdicts;
 * providers register validators. Every mutation is a log-only session event,
 * so unloading this plugin leaves nothing behind except inert log entries.
 */
export class EvidenceStore extends Service {
  static inject = ['tools']

  private readonly validators = new Map<string, EvidenceValidator>()
  private readonly cwd: string

  constructor(ctx: Context, config: EvidenceStoreConfig = {}) {
    super(ctx, 'evidenceStore')
    this.cwd = config.cwd ?? process.cwd()
  }

  /** Working directory artifact paths resolve against. */
  get workdir(): string {
    return this.cwd
  }

  /**
   * Register the provider implementation for one built-in kind. Exactly one
   * filesystem provider should call this per kind; a second registration for
   * the same kind is rejected. Registrations unwind when the provider unloads.
   */
  registerBuiltin(kind: EvidenceKind, validator: EvidenceValidator): void {
    const key = `${BUILTIN_PREFIX}${kind}`
    if (kind === 'custom') throw new Error('custom kind resolves by name; register it with registerValidator')
    if (this.validators.has(key)) {
      throw new Error(`built-in validator for "${kind}" is already registered`)
    }
    this.validators.set(key, validator)
    this.ctx.effect(() => () => {
      this.validators.delete(key)
    }, `dsh-evidence: builtin ${kind} lifetime`)
  }

  /** Register one named validator for `kind: 'custom'` contracts. */
  registerValidator(name: string, validator: EvidenceValidator): void {
    if (name.startsWith(BUILTIN_PREFIX)) {
      throw new Error(`validator name "${name}" is reserved for built-in kinds`)
    }
    if (this.validators.has(name)) {
      throw new Error(`validator "${name}" is already registered`)
    }
    this.validators.set(name, validator)
    this.ctx.effect(() => () => {
      this.validators.delete(name)
    }, `dsh-evidence: validator ${name} lifetime`)
  }

  /** Declare (or replace) one contract on the agent's session. */
  declare(agent: Agent, contract: EvidenceDeclared): void {
    if (contract.id.trim() === '') throw new Error('evidence contract needs a non-empty id')
    if (contract.path.trim() === '') throw new Error(`contract ${contract.id} needs a non-empty path`)
    agent.session.append('evidence/declared', contract)
  }

  /** Retire one contract; its checks stop counting immediately. */
  retire(agent: Agent, id: EvidenceId): void {
    agent.session.append('evidence/retired', { id })
  }

  /**
   * Run one check for a contract and append the result. The validator is
   * resolved from the contract kind (built-ins) or `specifier[0]` (custom);
   * a missing validator is a recorded fail, never a thrown error, so the
   * model sees the gap instead of a broken tool call.
   */
  async check(agent: Agent, id: EvidenceId): Promise<EvidenceChecked> {
    const fold = this.snapshot(agent.session)
    const contract = fold.contracts.get(id)
    const seq = nextCheckSeq(fold, id)
    const base = { id, seq, checkedAt: new Date().toISOString() }
    if (contract === undefined) {
      const record: EvidenceChecked = { ...base, status: 'fail', detail: `no active contract "${id}"` }
      agent.session.append('evidence/checked', record)
      return record
    }
    const validator = this.resolveValidator(contract.kind, contract.specifier)
    let output: ValidatorOutput
    if (validator === undefined) {
      output = { status: 'fail', detail: `no validator for kind "${contract.kind}"` }
    } else {
      try {
        output = await validator({
          kind: contract.kind,
          path: contract.path,
          ...(contract.specifier === undefined ? {} : { specifier: contract.specifier }),
        })
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause)
        output = { status: 'fail', detail: `validator threw: ${message}` }
      }
    }
    const record: EvidenceChecked = { ...base, ...output }
    agent.session.append('evidence/checked', record)
    return record
  }

  /** Fold-based read model for a session or any log prefix. */
  snapshot(session: Session, end?: number): EvidenceFold {
    return foldEvidence(session.events as readonly SessionEvent[], end)
  }

  /** Guard predicate: every required contract holds a passing check. */
  satisfied(session: Session): boolean {
    return allRequiredSatisfied(this.snapshot(session))
  }

  /** Unmet required contracts, in declaration order. */
  unmet(session: Session): ReturnType<typeof unmetRequired> {
    return unmetRequired(this.snapshot(session))
  }

  private resolveValidator(kind: EvidenceKind, specifier?: readonly string[]): EvidenceValidator | undefined {
    if (kind === 'custom') {
      const name = specifier?.[0]
      return name === undefined ? undefined : this.validators.get(name)
    }
    return this.validators.get(`${BUILTIN_PREFIX}${kind}`)
  }
}

export default EvidenceStore
