#!/usr/bin/env node
/** Probe: what does the manual boot actually produce? */
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'

const DSH_HOME = process.env.DSH_HOME ?? resolve(process.env.HOME, '.dsh')
const npxAnchor = '/Users/song/.npm/_npx/1e7f6d9597241db0/node_modules'
const reqNpx = createRequire(resolve(npxAnchor, '@deepseek-ai/dsh/package.json'))
const bootLib = reqNpx('@deepseek-ai/dsh-app-boot')

const profile = bootLib.loadProfile('dsh', 'xiaok', npxAnchor, DSH_HOME)
const configPath = resolve(profile.dir, 'cordis.yml')
writeFileSync(configPath, '[]\n')

const { Context } = reqNpx('@deepseek-ai/cordis')
const loaderPkg = await import(pathToFileURL(resolve(npxAnchor, '@deepseek-ai/cordis-plugin-loader/lib/index.js')).href)
const Loader = loaderPkg.Loader ?? loaderPkg.default.Loader

const ctx = new Context()
ctx.baseUrl = pathToFileURL(dirname(configPath)).href + '/'
ctx.provide('dshHomePath', DSH_HOME)
await ctx.plugin(Loader)
const rootEntry = await bootLib.mountRootInclude(ctx, configPath, profile.patches)
const loader = ctx.get('loader')
console.log('loader:', loader === undefined ? 'MISSING' : 'ok')

// wait for full settle with progress print
for (let i = 0; i < 6; i++) {
  await new Promise(r => setTimeout(r, 1000))
}
try { await loader?.await() } catch (e) {
  console.log('loader.await REJECTED:', e?.message?.slice(0, 200))
  if (Array.isArray(e?.errors)) for (const s of e.errors.slice(0, 6)) console.log('  ·', s?.message?.slice(0, 160), '|', (s?.cause?.message ?? '').slice(0, 160))
}

console.log('rootEntry state:', rootEntry?.state)
const entries = typeof loader?.entries === 'function' ? loader.entries() : loader?.entries
console.log('entries total:', Array.isArray(entries) ? entries.length : typeof entries)
if (Array.isArray(entries)) {
  for (const e of entries) {
    if (String(e.name ?? '').includes('xiaok') || e.state !== 'activated') {
      console.log(`  [${e.state}] ${e.id ?? ''} ${e.name ?? ''} ${e.error ? 'ERR: ' + String(e.error.message ?? e.error).slice(0, 120) : ''}`)
    }
  }
}
// services visible on root ctx?
console.log('ctx keys with xiaok-ish services:',
  ['evidenceStore', 'intentRegistry', 'reviewPolicy', 'tools', 'session', 'systemPrompt', 'subagents']
    .map(k => `${k}=${typeof ctx[k]}`).join(' '))
console.log('ctx.get attempts:',
  ['evidenceStore', 'intentRegistry', 'reviewPolicy', 'tools', 'session', 'loader']
    .map(k => `${k}=${ctx.get(k) !== undefined}`).join(' '))

// walk the entry tree: states + child contexts
const seen = new Set()
const walk = (entry, depth = 0) => {
  if (entry === undefined || entry === null || seen.has(entry)) return
  seen.add(entry)
  const label = `${entry.id ?? entry.name ?? '?'}[${entry.state ?? '?'}]`
  if (depth < 3) console.log('  '.repeat(depth) + label + (entry.error ? ' ERR:' + String(entry.error.message ?? entry.error).slice(0, 100) : ''))
  const kids = entry.children ?? []
  for (const k of (Array.isArray(kids) ? kids : typeof kids === 'function' ? kids() : [])) walk(k, depth + 1)
  const c = entry.context ?? entry.ctx
  if (c !== undefined && depth < 2) {
    const svcs = ['evidenceStore', 'intentRegistry', 'reviewPolicy', 'tools', 'session']
      .map(k => `${k}=${typeof c[k]}`).join(' ')
    console.log('  '.repeat(depth) + `↳ entry ctx: ${svcs}`)
  }
}
walk(rootEntry)
// also try loader.ctx
const lc = loader?.ctx
if (lc !== undefined) {
  console.log('loader.ctx services:', ['evidenceStore', 'intentRegistry', 'reviewPolicy', 'tools', 'session']
    .map(k => `${k}=${typeof lc[k]}`).join(' '))
}
process.exit(0)
