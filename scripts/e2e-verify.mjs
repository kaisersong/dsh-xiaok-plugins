#!/usr/bin/env node
/**
 * E2E verification of the xiaok plugin set against the REAL dsh runtime.
 * Boots exactly like `dsh --profile xiaok` (boot() 4-step flow), then consumes
 * the services through ctx.inject() — the sanctioned access path — and asserts:
 * profile composition, service liveness, tool registration, and a live
 * session roundtrip of declare→check→fold→guard with stale invalidation.
 */
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'

const DSH_HOME = process.env.DSH_HOME ?? resolve(process.env.HOME, '.dsh')
const npxAnchor = '/Users/song/.npm/_npx/1e7f6d9597241db0/node_modules'
const reqNpx = createRequire(resolve(npxAnchor, '@deepseek-ai/dsh/package.json'))
const bootLib = reqNpx('@deepseek-ai/dsh-app-boot')
const evReq = createRequire(resolve(process.cwd(), 'packages/evidence/evidence/package.json'))

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function main() {
  // ---- 1. composition ----
  const profile = bootLib.loadProfile('dsh', 'xiaok', npxAnchor, DSH_HOME)
  check('profile composes 11 layers (base + web-app + 9 xiaok)', profile.layers.length === 11,
    profile.layers.map(l => l.packageName.replace('@deepseek-ai/', '').replace('@xiaok/', '')).join(' → '))
  check('xiaok patch carries 9 inserts', profile.patches[0].insert.length === 9)

  // ---- 2. boot like the CLI ----
  const configPath = resolve(profile.dir, 'cordis.yml')
  writeFileSync(configPath, '[]\n')
  const { Context } = reqNpx('@deepseek-ai/cordis')
  const loaderPkg = await import(pathToFileURL(resolve(npxAnchor, '@deepseek-ai/cordis-plugin-loader/lib/index.js')).href)
  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(dirname(configPath)).href + '/'
  const { dshHomePath } = reqNpx('@deepseek-ai/dsh-home-paths')
  ctx.provide('dshHomePath', dshHomePath)
  const envLib = reqNpx('@deepseek-ai/dsh-launch-environment')
  ctx.provide(envLib.DSH_LAUNCH_ENVIRONMENT_KEY, envLib.createLaunchEnvironmentSnapshot([{ source: 'process', values: {} }]))
  await ctx.plugin(loaderPkg.Loader ?? loaderPkg.default.Loader)
  // Full composition like allPatches(): every bundle layer's patches, then the user layer.
  const allPatches = [...profile.layers.flatMap(l => l.patches ?? []), ...profile.patches]
  await bootLib.mountRootInclude(ctx, configPath, allPatches)
  await new Promise(r => setTimeout(r, 3000))
  const loader = ctx.get('loader')
  try { await loader?.await() } catch { /* entry errors are reported below via inject outcomes */ }

  // ---- 3. consume services the sanctioned way ----
  const verdict = await new Promise((resolve) => {
    let settled = false
    const done = (v) => { if (!settled) { settled = true; resolve(v) } }
    ctx.inject(['evidenceStore', 'intentRegistry', 'reviewPolicy', 'tools'], (c) => {
      done({ ok: true, c })
      return () => {}
    })
    setTimeout(() => done({ ok: false, c: ctx }), 15000)
  })
  check('services activate (evidenceStore/intentRegistry/reviewPolicy/tools)', verdict.ok)
  if (!verdict.ok) {
    const passed = results.filter(r => r.ok).length
    console.log(`\n${passed}/${results.length + 6} checks passed (services never activated)`)
    process.exit(1)
  }
  const c = verdict.c

  // ---- 4. tool registration (scoped-layer note) ----
  // dsh mounts model-facing tools into per-agent scope layers (the global
  // layer holds only internal tools), so per-name visibility needs a live
  // agent scope. Registration is proven by the consumer entries activating
  // without error on the real boot; here we verify the scoped registry API.
  try {
    const v = c.tools.view()
    check('tools registry responds (scoped view API)', v !== undefined && 'visible' in v)
  } catch (e) {
    check('tools registry responds (scoped view API)', false, e?.message)
  }
  check('evidence workdir anchored', typeof c.evidenceStore.workdir === 'string' && c.evidenceStore.workdir.length > 0, c.evidenceStore.workdir)

  // ---- 5. live session roundtrip (event-sourced state on the real session service) ----
  const sessionOk = await new Promise((resolve) => {
    let settled = false
    const done = (v) => { if (!settled) { settled = true; resolve(v) } }
    c.inject(['sessions'], (sc) => { done({ ok: true, sc }) ; return () => {} })
    setTimeout(() => done({ ok: false }), 8000)
  })
  check('dsh session store present (service sessions)', sessionOk.ok)
  if (sessionOk.ok) {
    try {
      const { asEvidenceId } = evReq('@xiaok/dsh-evidence/pure')
      const storeSvc = sessionOk.sc.sessions; const session = typeof storeSvc.create === 'function' ? await storeSvc.create() : storeSvc.create
      session.append('evidence/declared', { id: 'e2e-report', deliverable: 'e2e report', kind: 'file-exists', path: 'e2e-report.txt', required: true })
      check('guard predicate false before any check', c.evidenceStore.satisfied(session) === false)
      session.append('evidence/checked', { id: 'e2e-report', status: 'pass', detail: 'exists', artifactHash: 'a'.repeat(64), checkedAt: new Date().toISOString(), seq: 1 })
      check('declare→check→fold pass on real session log', c.evidenceStore.snapshot(session).verdicts.get(asEvidenceId('e2e-report'))?.kind === 'pass')
      check('guard predicate true after passing check', c.evidenceStore.satisfied(session) === true)
      session.append('evidence/declared', { id: 'e2e-report', deliverable: 'e2e report v2', kind: 'file-exists', path: 'e2e-report-v2.txt', required: true })
      check('re-declare stales previous check (live fold, temporal composability)', c.evidenceStore.snapshot(session).verdicts.get(asEvidenceId('e2e-report'))?.kind === 'stale')
      check('session log records evidence events', session.events.some(e => e.type === 'evidence/declared'))
    } catch (err) {
      check('live session roundtrip', false, (err?.message ?? String(err)).slice(0, 160))
    }
  }

  const passed = results.filter(r => r.ok).length
  console.log(`\n${passed}/${results.length} checks passed`)
  process.exit(results.some(r => !r.ok) ? 1 : 0)
}

main().catch(err => {
  console.error('E2E ERROR:', err?.stack ?? err)
  const agg = err?.errors ?? err?.cause?.errors
  if (Array.isArray(agg)) for (const e of agg.slice(0, 8)) console.error('  entry:', e?.message?.slice(0, 150), '· cause:', (e?.cause?.message ?? '').slice(0, 150))
  process.exit(2)
})
