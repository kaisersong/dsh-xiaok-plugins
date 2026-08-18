/**
 * The review Consumer: two model-facing tools over `ctx.reviewPolicy`.
 * `request_review` files and awaits one independent review cycle for a work
 * item (the maker never reviews itself); `review_status` folds all works.
 *
 * @module @xiaok/dsh-tool-review
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@xiaok/dsh-review-separation'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'tool-review'

/** Requires the review service. */
export const inject = ['tools', 'reviewPolicy']

/** Register the two tools on the mounted tool registry. */
export function apply(ctx: Context, config: unknown = undefined): void {
  ctx.inject(['reviewPolicy'], () => {
  ctx.tools.register(defineTool({
    name: 'request_review',
    description: 'Request an independent review of one completed work item. '
      + 'You did the work; a separate reviewer decides approve/reject against the configured criteria. '
      + 'On reject, fix the report\'s findings and request a new cycle. Self-approval is not possible.',
    parameters: {
      workId: { type: 'string', required: true, description: 'Stable work item id, e.g. "payment-fix"' },
      summary: { type: 'string', required: true, description: 'What the work claims to deliver' },
      artifacts: { type: 'array', items: { type: 'string' }, required: true, description: 'Artifact paths the reviewer should inspect' },
      note: { type: 'string',  description: 'Optional note to the reviewer (constraints, known trade-offs)' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          verdict: { type: 'string', enum: ['approve', 'reject'], required: true },
          report: { type: 'string', required: true },
          cycle: { type: 'number', required: true },
          decidedBy: { type: 'string', enum: ['subagent', 'policy'], required: true },
        },
      },
      render: (_args, result) => [{
        type: 'text',
        text: `${result.verdict === 'approve' ? '✓ approved' : '✗ rejected'} (cycle ${result.cycle}, by ${result.decidedBy})\n${result.report}`,
      }],
    },
    execute: async (args, exec) => {
      if (exec.agent === undefined) throw new Error('request_review requires a calling agent')
      const verdict = await ctx.reviewPolicy.request(exec.agent, {
        workId: args.workId,
        summary: args.summary,
        artifacts: args.artifacts,
        note: args.note,
      }, exec.signal)
      return { verdict: verdict.verdict, report: verdict.report, cycle: verdict.cycle, decidedBy: verdict.decidedBy }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'review_status',
    description: 'List every work item with its review state (unreviewed / pending / approved / rejected) and the latest verdict report.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          works: { type: 'string', required: true },
          pendingCount: { type: 'number', required: true },
        },
      },
      render: (_args, result) => [{ type: 'text', text: result.works }],
    },
    execute: async (_args, exec) => {
      if (exec.agent === undefined) throw new Error('review_status requires a calling agent')
      const fold = ctx.reviewPolicy.snapshot(exec.agent.session)
      const lines: string[] = []
      for (const state of fold.works.values()) {
        const cycle = state.latestRequest?.cycle ?? 0
        lines.push(`- ${state.workId}: ${state.status}${cycle > 0 ? ` (cycle ${cycle})` : ''}`)
        if (state.latestVerdict !== null) lines.push(`    ${state.latestVerdict.verdict === 'approve' ? '✓' : '✗'} ${state.latestVerdict.report.split('\n')[0] ?? ''}`)
      }
      const pending = fold.works.size === 0 ? 0 : [...fold.works.values()].filter(s => s.status === 'pending').length
      return {
        works: lines.length === 0 ? 'No review records.' : lines.join('\n'),
        pendingCount: pending,
      }
    },
  }))
  })
}

export default apply
