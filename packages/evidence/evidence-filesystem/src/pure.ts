/**
 * Pure filesystem checks — every function takes the absolute path and Node's
 * fs promises module as data, so tests can stub the filesystem. No Cordis.
 *
 * @module @xiaok/dsh-evidence-filesystem/pure
 */

import type { ValidatorOutput } from '@xiaok/dsh-evidence'

export interface FsLike {
  readFile(path: string): Promise<Uint8Array>
  stat(path: string): Promise<{ size: number }>
}

/** Resolve `p` against `cwd` unless it is already absolute. */
export function resolvePath(cwd: string, p: string): string {
  return p.startsWith('/') ? p : `${cwd.replace(/\/$/, '')}/${p}`
}

function textOf(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

/** file-exists: readable at check time. */
export async function checkFileExists(fs: FsLike, path: string): Promise<ValidatorOutput> {
  try {
    await fs.stat(path)
    return { status: 'pass', detail: `exists (${path})` }
  } catch {
    return { status: 'fail', detail: `missing (${path})` }
  }
}

/** file-nonempty: exists and size > 0. */
export async function checkFileNonempty(fs: FsLike, path: string): Promise<ValidatorOutput> {
  try {
    const st = await fs.stat(path)
    return st.size > 0
      ? { status: 'pass', detail: `exists, ${st.size} bytes` }
      : { status: 'fail', detail: 'exists but is empty (0 bytes)' }
  } catch {
    return { status: 'fail', detail: `missing (${path})` }
  }
}

/** json-valid: parses as JSON. */
export async function checkJsonValid(fs: FsLike, path: string): Promise<ValidatorOutput> {
  let bytes: Uint8Array
  try {
    bytes = await fs.readFile(path)
  } catch {
    return { status: 'fail', detail: `missing (${path})` }
  }
  try {
    JSON.parse(textOf(bytes))
    return { status: 'pass', detail: 'valid JSON' }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    return { status: 'fail', detail: `invalid JSON: ${message}` }
  }
}

/** json-keys: valid JSON object containing every required key. */
export async function checkJsonKeys(fs: FsLike, path: string, keys: readonly string[]): Promise<ValidatorOutput> {
  let bytes: Uint8Array
  try {
    bytes = await fs.readFile(path)
  } catch {
    return { status: 'fail', detail: `missing (${path})` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(textOf(bytes))
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    return { status: 'fail', detail: `invalid JSON: ${message}` }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { status: 'fail', detail: 'JSON is not an object' }
  }
  const missing = keys.filter(key => !(key in parsed))
  return missing.length === 0
    ? { status: 'pass', detail: `object with required keys (${keys.join(', ')})` }
    : { status: 'fail', detail: `missing key(s): ${missing.join(', ')}` }
}

const HTML_MARKER = /<html[\s>]|<body[\s>]|<div[\s>]|<h1[\s>]/i

/** html-basics: non-empty text containing at least one structural marker. */
export async function checkHtmlBasics(fs: FsLike, path: string): Promise<ValidatorOutput> {
  let bytes: Uint8Array
  try {
    bytes = await fs.readFile(path)
  } catch {
    return { status: 'fail', detail: `missing (${path})` }
  }
  const text = textOf(bytes)
  if (text.trim() === '') return { status: 'fail', detail: 'file is empty' }
  return HTML_MARKER.test(text)
    ? { status: 'pass', detail: `html basics ok (${bytes.length} bytes)` }
    : { status: 'fail', detail: 'no html/body/div/h1 marker found' }
}
