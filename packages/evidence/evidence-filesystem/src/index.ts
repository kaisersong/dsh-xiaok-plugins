/**
 * The filesystem evidence provider: registers the built-in validators on
 * `ctx.evidenceStore`. Mounting this plugin is an effect — unmounting it
 * unregisters every validator it added (temporal composability).
 *
 * @module @xiaok/dsh-evidence-filesystem
 */

import * as nodeFs from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { EvidenceValidator, ValidatorInput, ValidatorOutput } from '@xiaok/dsh-evidence'
import { hashBytes } from '@xiaok/dsh-evidence/pure'
import {
  checkFileExists,
  checkFileNonempty,
  checkHtmlBasics,
  checkJsonKeys,
  checkJsonValid,
  resolvePath,
} from './pure.ts'
import type { FsLike } from './pure.ts'
export * from './pure.ts'

/** Cordis plugin name. */
export const name = 'evidence-filesystem'

/** The evidence service must exist before this provider can extend it. */
export const inject = ['evidenceStore']

/** Injectable filesystem (tests substitute an in-memory FsLike). */
export interface ProviderConfig {
  fs?: FsLike
}

const nodeFsLike: FsLike = {
  readFile: path => nodeFs.readFile(path),
  stat: async path => nodeFs.stat(path),
}

/** Wrap one pure check into a hashing validator bound to the workdir. */
function withHash(cwd: string, fs: FsLike, check: (fs: FsLike, path: string) => Promise<ValidatorOutput>): EvidenceValidator {
  return async (input: ValidatorInput) => {
    const absolute = resolvePath(cwd, input.path)
    const result = await check(fs, absolute)
    if (result.status === 'pass') {
      try {
        const bytes = await fs.readFile(absolute)
        return { ...result, artifactHash: hashBytes(bytes) }
      } catch {
        return result
      }
    }
    return result
  }
}

/** Register every built-in kind against the mounted evidence store. */
export function apply(ctx: Context, config: ProviderConfig = {}): void {
  const fs = config.fs ?? nodeFsLike
  ctx.inject(['evidenceStore'], (storeCtx) => {
    const store = storeCtx.evidenceStore
    const cwd = store.workdir
    registerAll(store, cwd, fs)
  })
}

/** Synchronous registration core; also callable directly in tests. */
export function registerAll(store: Context['evidenceStore'], cwd: string, fs: FsLike): void {

  store.registerBuiltin('file-exists', withHash(cwd, fs, checkFileExists))
  store.registerBuiltin('file-nonempty', withHash(cwd, fs, checkFileNonempty))
  store.registerBuiltin('json-valid', withHash(cwd, fs, checkJsonValid))
  store.registerBuiltin('html-basics', withHash(cwd, fs, checkHtmlBasics))
  store.registerBuiltin('json-keys', (input) => {
    const keys = input.specifier ?? []
    const validator = withHash(cwd, fs, (f, p) => checkJsonKeys(f, p, keys))
    return validator(input)
  })
}

export default apply
