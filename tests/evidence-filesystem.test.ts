import { describe, expect, it } from 'vitest'
import {
  checkFileExists,
  checkFileNonempty,
  checkHtmlBasics,
  checkJsonKeys,
  checkJsonValid,
  resolvePath,
} from '../packages/evidence/evidence-filesystem/src/pure.ts'
import type { FsLike } from '../packages/evidence/evidence-filesystem/src/pure.ts'

function memFs(files: Record<string, string>): FsLike {
  return {
    async readFile(path: string) {
      const content = files[path]
      if (content === undefined) throw new Error(`ENOENT: ${path}`)
      return new TextEncoder().encode(content)
    },
    async stat(path: string) {
      const content = files[path]
      if (content === undefined) throw new Error(`ENOENT: ${path}`)
      return { size: new TextEncoder().encode(content).length }
    },
  }
}

describe('filesystem validators', () => {
  it('file-exists passes only for present files', async () => {
    const fs = memFs({ '/w/a.txt': 'x' })
    expect((await checkFileExists(fs, '/w/a.txt')).status).toBe('pass')
    expect((await checkFileExists(fs, '/w/missing.txt')).status).toBe('fail')
  })

  it('file-nonempty rejects empty files', async () => {
    const fs = memFs({ '/w/empty': '', '/w/full': 'data' })
    expect((await checkFileNonempty(fs, '/w/empty')).status).toBe('fail')
    expect((await checkFileNonempty(fs, '/w/full')).status).toBe('pass')
  })

  it('json-valid parses and rejects malformed json', async () => {
    const fs = memFs({ '/w/ok.json': '{"a":1}', '/w/bad.json': '{oops' })
    expect((await checkJsonValid(fs, '/w/ok.json')).status).toBe('pass')
    expect((await checkJsonValid(fs, '/w/bad.json')).status).toBe('fail')
  })

  it('json-keys checks required keys on objects only', async () => {
    const fs = memFs({ '/w/ok.json': '{"title":"t","sections":[]}', '/w/miss.json': '{"title":"t"}', '/w/arr.json': '[1]' })
    expect((await checkJsonKeys(fs, '/w/ok.json', ['title', 'sections'])).status).toBe('pass')
    expect((await checkJsonKeys(fs, '/w/miss.json', ['title', 'sections'])).status).toBe('fail')
    expect((await checkJsonKeys(fs, '/w/arr.json', ['title'])).status).toBe('fail')
  })

  it('html-basics needs a structural marker', async () => {
    const fs = memFs({
      '/w/page.html': '<!doctype html><html><body>hi</body></html>',
      '/w/text.html': 'just prose, no tags',
      '/w/empty.html': '',
    })
    expect((await checkHtmlBasics(fs, '/w/page.html')).status).toBe('pass')
    expect((await checkHtmlBasics(fs, '/w/text.html')).status).toBe('fail')
    expect((await checkHtmlBasics(fs, '/w/empty.html')).status).toBe('fail')
  })

  it('resolvePath anchors relative paths to cwd', () => {
    expect(resolvePath('/work', 'out/a.html')).toBe('/work/out/a.html')
    expect(resolvePath('/work/', 'out/a.html')).toBe('/work/out/a.html')
    expect(resolvePath('/work', '/abs/a.html')).toBe('/abs/a.html')
  })
})
