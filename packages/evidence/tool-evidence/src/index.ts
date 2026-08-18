/**
 * The evidence Consumer: three model-facing tools over `ctx.evidenceStore`.
 * `declare_evidence` installs a deliverable contract, `check_evidence` runs
 * one check and records the result, `evidence_status` folds the read model.
 *
 * The boundary rule these tools enforce: declaring is a claim, checking is an
 * observation. The model may claim anything; only a check with a passing
 * status satisfies the completion guard.
 *
 * @module @xiaok/dsh-tool-evidence
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { EvidenceKind } from '@xiaok/dsh-evidence'
import { asEvidenceId } from '@xiaok/dsh-evidence/pure'

/** Cordis plugin name. */
export const name = 'tool-evidence'

/** The evidence service must exist before the tools can extend it. */
export const inject = ['tools', 'evidenceStore']

const KIND_DESCRIPTION
  = 'file-exists: artifact exists; file-nonempty: exists and size > 0; '
    + 'json-valid: parses as JSON; json-keys: JSON object with every specifier key; '
    + 'html-basics: non-empty and contains an html/body/div/h1 marker; '
    + 'custom: named validator registered by the deployment'

/** Register the three tools on the mounted tool registry. */
export function apply(ctx: Context, config: unknown = undefined): void {
  ctx.inject(['evidenceStore'], () => {
    const store = ctx.evidenceStore
    void store
  ctx.tools.register(defineTool({
    name: 'declare_evidence',
    description: 'Declare a checkable delivery contract for this task: an artifact path plus what must hold for it. '
      + 'Declare before producing the artifact; the completion guard blocks "done" while a required contract has no passing check. '
      + 'Re-declaring the same id replaces the contract and stales its previous checks.',
    parameters: {
      id: { type: 'string', required: true, description: 'Stable contract id, e.g. "report-html"' },
      deliverable: { type: 'string', required: true, description: 'Human-readable deliverable name, e.g. "quarterly report"' },
      kind: { type: 'string', required: true, description: KIND_DESCRIPTION },
      path: { type: 'string', required: true, description: 'Artifact path relative to the working directory' },
      specifier: { type: 'array', items: { type: 'string' },  description: 'json-keys: required keys; custom: validator name first' },
      required: { type: 'boolean',  description: 'Default true: the guard enforces this contract before "done"' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          declared: { type: 'boolean', const: true, required: true },
          id: { type: 'string', required: true },
          staledPrevious: { type: 'boolean',  },
        },
      },
      render: (_args, result) => [{ type: 'text', text: `Contract ${result.id} declared.` }],
    },
    execute: async (args, exec) => {
      if (exec.agent === undefined) throw new Error('declare_evidence requires a calling agent')
      const previous = store.snapshot(exec.agent.session).contracts.get(asEvidenceId(args.id))
      store.declare(exec.agent, {
        id: asEvidenceId(args.id),
        deliverable: args.deliverable,
        kind: args.kind as EvidenceKind,
        path: args.path,
        ...(args.specifier === undefined ? {} : { specifier: args.specifier }),
        required: args.required !== false,
      })
      return { declared: true, id: args.id, staledPrevious: previous !== undefined }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'check_evidence',
    description: 'Run one check for a declared contract and record the result (pass/fail with detail and artifact hash). '
      + 'Call this after producing the artifact. Only a passing check satisfies the contract.',
    parameters: {
      id: { type: 'string', required: true, description: 'The contract id to check' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', enum: ['pass', 'fail'], required: true },
          detail: { type: 'string', required: true },
          artifactHash: { type: 'string',  },
        },
      },
      render: (_args, result) => [{ type: 'text', text: `${result.status === 'pass' ? '✓' : '✗'} ${result.detail}` }],
    },
    execute: async (args, exec) => {
      if (exec.agent === undefined) throw new Error('check_evidence requires a calling agent')
      const record = await store.check(exec.agent, asEvidenceId(args.id))
      return {
        status: record.status,
        detail: record.detail,
        ...(record.artifactHash === undefined ? {} : { artifactHash: record.artifactHash }),
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'evidence_status',
    description: 'Fold and list every evidence contract for this session with its current verdict (pass/fail/stale/unchecked). Use before claiming work is complete.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          satisfied: { type: 'boolean', required: true },
          contracts: { type: 'string', required: true },
        },
      },
      render: (_args, result) => [{ type: 'text', text: `${result.contracts}\nAll required satisfied: ${result.satisfied ? 'yes' : 'no'}` }],
    },
    execute: async (_args, exec) => {
      if (exec.agent === undefined) throw new Error('evidence_status requires a calling agent')
      const fold = store.snapshot(exec.agent.session)
      const body = (() => {
        const lines: string[] = []
        for (const [id, contract] of fold.contracts) {
          const verdict = fold.verdicts.get(id)
          const mark = verdict?.kind === 'pass' ? '✓' : verdict?.kind === 'fail' ? '✗' : verdict?.kind === 'stale' ? '~' : '?'
          lines.push(`${mark} ${id} (${contract.kind}${contract.required ? ', required' : ''})`)
        }
        return lines.length === 0 ? 'No evidence contracts declared.' : lines.join('\n')
      })()
      return { satisfied: store.satisfied(exec.agent.session), contracts: body }
    },
  }))
  })
}

export default apply
