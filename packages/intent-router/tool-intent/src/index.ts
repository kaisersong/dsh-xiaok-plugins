/**
 * The intent Consumer: three model-facing tools over `ctx.intentRegistry`.
 * `declare_intent` starts or switches the run contract (list() feeds the
 * choice), `complete_step` records progress, `intent_status` reads the fold.
 *
 * @module @xiaok/dsh-tool-intent
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@xiaok/dsh-intent-router'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'tool-intent'

/** Requires the intent service. */
export const inject = ['tools', 'intentRegistry']

/** Register the three tools on the mounted tool ctx.intentRegistry. */
export function apply(ctx: Context, config: unknown = undefined): void {
  ctx.inject(['intentRegistry'], () => {
  ctx.tools.register(defineTool({
    name: 'declare_intent',
    description: 'Start (or switch) the run contract for this task from a registered intent pattern. '
      + 'A contract tracks one active step at a time; the intent:contract prompt section shows the active step each turn. '
      + 'Declaring a new intent abandons the previous contract.',
    parameters: {
      intentId: { type: 'string', required: true, description: 'A registered intent id (see the intent catalog in the system prompt)' },
      matchedFrom: { type: 'string',  description: 'The user wording that suggested this intent (audit trail)' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          declared: { type: 'boolean', const: true, required: true },
          intentId: { type: 'string', required: true },
          stepCount: { type: 'number', required: true },
          deliverable: { type: 'string', required: true },
        },
      },
      render: (_args, result) => [{ type: 'text', text: `Intent ${result.intentId} active: ${result.deliverable} (${result.stepCount} steps).` }],
    },
    execute: async (args, exec) => {
      if (exec.agent === undefined) throw new Error('declare_intent requires a calling agent')
      const declared = ctx.intentRegistry.declare(exec.agent, args.intentId, args.matchedFrom ?? '')
      return { declared: true, intentId: declared.intentId, stepCount: declared.stepCount, deliverable: declared.deliverable }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'complete_step',
    description: 'Record one completed step of the active run contract. Steps are monotonic: recording step n also satisfies steps ≤ n.',
    parameters: {
      step: { type: 'number', required: true, description: 'The 1-based step number that just completed' },
      note: { type: 'string',  description: 'One-line breadcrumb of what happened' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          recorded: { type: 'boolean', const: true, required: true },
          activeStep: { type: 'number', required: true },
          stepCount: { type: 'number', required: true },
        },
      },
      render: (_args, result) => [{ type: 'text', text: `Step recorded. Active step is now ${result.activeStep} of ${result.stepCount}.` }],
    },
    execute: async (args, exec) => {
      if (exec.agent === undefined) throw new Error('complete_step requires a calling agent')
      ctx.intentRegistry.step(exec.agent, args.step, args.note)
      const fold = ctx.intentRegistry.snapshot(exec.agent.session)
      return {
        recorded: true,
        activeStep: fold.activeStep,
        stepCount: fold.active?.stepCount ?? 1,
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'intent_status',
    description: 'Read the active run contract: normalized intent, deliverable, active step, and status. Use before claiming all work is done.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          active: { type: 'boolean', required: true },
          intentId: { type: 'string',  },
          activeStep: { type: 'number',  },
          stepCount: { type: 'number',  },
          status: { type: 'string',  },
        },
      },
      render: (_args, result) => [{
        type: 'text',
        text: result.active
          ? `Intent ${result.intentId}: step ${result.activeStep} of ${result.stepCount}${result.status !== null ? `, ${result.status}` : ''}.`
          : 'No active intent contract.',
      }],
    },
    execute: async (_args, exec) => {
      if (exec.agent === undefined) throw new Error('intent_status requires a calling agent')
      const fold = ctx.intentRegistry.snapshot(exec.agent.session)
      return fold.active === null
        ? { active: false }
        : {
            active: true,
            intentId: fold.active.intentId,
            activeStep: fold.activeStep,
            stepCount: fold.active.stepCount,
            ...(fold.closedStatus === null ? {} : { status: fold.closedStatus }),
          }
    },
  }))
  })
}

export default apply
