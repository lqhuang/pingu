import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const cli = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const exec = promisify(execFile)

async function put(root: string, path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}

async function site(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'pingu-site-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

await test('build discovers pages relative to the CLI directory, even beside src/pages', async (t) => {
  const root = await site(t)
  await put(root, 'posts/hello.md', '# From the CLI root')
  await put(root, 'src/pages/other.md', '# Ordinary subdirectory')
  await exec(process.execPath, [cli, 'build'], { cwd: root })
  const html = (name: string) => readFile(join(root, 'dist', name), 'utf8')
  assert.match(await html('posts/hello/index.html'), /<h1[^>]*>From the CLI root<\/h1>/)
  assert.match(await html('src/pages/other/index.html'), /<h1[^>]*>Ordinary subdirectory<\/h1>/)
  await assert.rejects(html('other/index.html'), { code: 'ENOENT' })
  await exec(process.execPath, [cli, 'build', 'src/pages'], { cwd: root })
  assert.match(
    await readFile(join(root, 'src/pages/dist/other/index.html'), 'utf8'),
    /<h1[^>]*>Ordinary subdirectory<\/h1>/,
  )
})

await test('layouts, a tag index and source links use final URLs, including custom formats', async (t) => {
  const root = await site(t)
  const html = (name: string) => readFile(join(root, 'dist', name), 'utf8')
  const raw = '<!doctype html>\r\n<title>Untouched</title>\r\n'
  await put(
    root,
    '_root.tsx',
    'export default ({children}) => <html lang="en"><head/><body>{children}</body></html>',
  )
  await put(root, '_layout.jsx', 'export default ({children}) => <main>{children}</main>')
  await put(
    root,
    'posts/_layout.tsx',
    'export default ({children}) => <section data-layout="posts">{children}</section>',
  )
  await put(root, 'posts/_meta.ts', 'export default {segment:"post"}')
  await put(root, 'posts/drafts/_meta.js', 'export default {segment:"notes"}')
  await put(
    root,
    'pingu.config.ts',
    'export default {formats:{".note": text => ({markdown:"# " + text,data:{tags:["release"],date:"2024-10-01"}})}}',
  )
  await put(
    root,
    'index.tsx',
    `export default ({entries}) => <nav>{entries.filter(e => e.tags.includes('release')).sort((a,b) => b.date.localeCompare(a.date)).map(e => <a key={e.url} href={e.url}>{e.title}</a>)}</nav>`,
  )
  await put(root, 'posts/drafts/first.note', 'First note')
  await put(
    root,
    'posts/next.md',
    '---\npermalink: /archive/story.html\ntitle: Next story\ndate: 2025-01-01\ntags: [release]\n---\n## Example',
  )
  await put(
    root,
    'posts/hello.md',
    '# Hello\n\n[Next](./next.md?from=hello#example) ![Cover](./cover.svg)',
  )
  await put(root, 'posts/cover.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
  await put(root, 'public/logo.svg', '<svg/>')
  await put(root, 'posts/legacy.html', raw)
  await exec(process.execPath, [cli, 'build', root])
  assert.match(
    await html('index.html'),
    /<nav><a href="\/archive\/story.html">Next story<\/a><a href="\/post\/notes\/first\/">First note<\/a><\/nav>/,
  )
  const article = await html('post/hello/index.html')
  assert.match(article, /<html lang="en">/)
  assert.match(article, /<main><section data-layout="posts"><article>/)
  assert.match(article, /href="\/archive\/story.html\?from=hello#example"/)
  assert.match(await html('archive/story.html'), /id="example"/)
  const image = /<img src="([^"<>]+)" alt="Cover"/.exec(article)?.[1]
  assert.ok(image)
  assert.equal(await html(image), await readFile(join(root, 'posts/cover.svg'), 'utf8'))
  assert.equal(await html('logo.svg'), '<svg/>')
  assert.equal(await html('post/legacy.html'), raw)
  await assert.rejects(html('post/_meta.ts'), { code: 'ENOENT' })
})

await test('input conflicts and broken references fail without replacing the last successful export', async (t) => {
  const root = await site(t)
  const run = () => exec(process.execPath, [cli, 'build', root])
  await put(root, 'posts/one.md', '# Original')
  await put(root, 'posts/_meta.ts', 'export default {segment:"post"}')
  await run()
  const previous = await readFile(join(root, 'dist/post/one/index.html'))
  await put(root, 'posts/_meta.js', 'export default {segment:"ignored"}')
  await assert.rejects(run(), { code: 1, stderr: /posts.*_meta.ts.*_meta.js/ })
  await rm(join(root, 'posts/_meta.js'))
  await put(root, 'public/post/one/index.html', 'collision')
  await assert.rejects(run(), {
    code: 1,
    stderr: /(?=.*posts\/one.md)(?=.*public\/post\/one\/index.html)/,
  })
  await rm(join(root, 'public'), { recursive: true })
  if (existsSync(join(root, 'POSTS'))) {
    await put(root, 'other.md', '---\npermalink: /POST/one/\n---\n# Other')
    await assert.rejects(run(), {
      code: 1,
      stderr: /(?=.*other.md)(?=.*posts\/one.md)(?=.*post\/one)/i,
    })
    await rm(join(root, 'other.md'))
  }
  await put(root, 'posts/one.md', '[missing](./gone.md)')
  await assert.rejects(run(), { code: 1, stderr: /posts\/one.md.*gone.md/ })
  assert.deepEqual(await readFile(join(root, 'dist/post/one/index.html')), previous)
})

await test('preview retains the good page on a layout error and picks up repairs and newly added entries', async (t) => {
  const root = await site(t)
  await put(
    root,
    'index.tsx',
    'export default ({entries}) => <nav>{entries.map(e => <a key={e.url} href={e.url}>{e.title}</a>)}</nav>',
  )
  await put(root, 'posts/one.md', '# First')
  await put(root, '_layout.tsx', 'export default ({children}) => <main>{children}</main>')
  const child = spawn(process.execPath, [cli, 'dev', root, '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const stopped = once(child, 'exit')
  t.after(async () => {
    child.kill('SIGTERM')
    await stopped
  })
  let log = ''
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding('utf8').on('data', (chunk: string) => {
      log += chunk
    })
  const wait = (pattern: RegExp) =>
    t.waitFor(
      () => {
        assert.match(log, pattern)
      },
      { timeout: 20000 },
    )
  await wait(/Preview ready/)
  const url = /Preview: (http:\/\/\S+)/.exec(log)?.[1]
  assert.ok(url)
  const page = async () => (await fetch(url)).text()
  assert.match(await page(), /<main><nav><a href="\/posts\/one\/">First<\/a>/)
  await put(root, '_layout.tsx', 'export default ( =>')
  await wait(/_layout\.tsx/)
  assert.match(await page(), /<main><nav><a href="\/posts\/one\/">First<\/a>/)
  await put(root, 'posts/two.md', '# Second')
  await put(root, '_layout.tsx', 'export default ({children}) => <aside>{children}</aside>')
  await t.waitFor(
    async () => {
      assert.match(await page(), /<aside><nav>.*href="\/posts\/two\/">Second<\/a>/)
    },
    { timeout: 20000 },
  )
})
