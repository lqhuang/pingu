import type { TestContext } from 'node:test'

import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const cli = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const exec = promisify(execFile)

async function put(root: string, path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true })
  await writeFile(join(root, path), text)
}

async function site(t: TestContext, fixture?: string) {
  const root = await mkdtemp(join(tmpdir(), 'pingu-site-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  if (fixture) {
    const source = fileURLToPath(
      new URL(`../../../e2e/${fixture}/`, import.meta.url),
    )
    await cp(source, root, {
      recursive: true,
      filter: path => !['node_modules', 'dist'].includes(basename(path)),
    })
    const deps = join(source, 'node_modules')
    if (existsSync(deps))
      await symlink(deps, join(root, 'node_modules'), 'junction')
  }
  return root
}

async function preview(t: TestContext, ...args: string[]) {
  const child = spawn(process.execPath, [cli, 'dev', ...args, '--port', '0'], {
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
  const waitForLog = (pattern: RegExp) =>
    t.waitFor(
      () => {
        assert.match(log, pattern)
      },
      { timeout: 20000 },
    )
  await waitForLog(/Preview ready/)
  const url = /Preview: (http:\/\/\S+)/.exec(log)?.[1]
  assert.ok(url)
  return { url, waitForLog }
}

await test('direct mode publishes only the declared tree without compiling its entries', async t => {
  const root = await site(t)
  const source = 'const count: number = 17; console.log(count)\r\n'
  await put(
    root,
    'tools/pingu.config.ts',
    `export default { assets: {
    directories: ['./assets'], entries: { '/search.js': './assets/search.ts' },
    bundler: { name: 'parcel' },
  } }`,
  )
  await put(root, 'tools/assets/search.ts', source)
  await put(root, 'tools/assets/dist/.keep', 'unreferenced')
  await put(root, 'tools/private.ts', 'not for publication')
  await exec(process.execPath, [cli, 'build', root, '--assets-mode=direct'])
  const out = (file: string) => readFile(join(root, 'dist', file), 'utf8')
  assert.equal(await out('tools/assets/search.ts'), source)
  assert.equal(await out('tools/assets/dist/.keep'), 'unreferenced')
  for (const file of ['search.js', 'tools/private.ts', 'index.html'])
    await assert.rejects(out(file), { code: 'ENOENT' })
})

await test('bundled entries have fixed URLs; switching mode replaces rather than aliases them', async t => {
  const root = await site(t)
  const build = (...args: string[]) =>
    exec(process.execPath, [cli, 'build', root, ...args])
  const out = (name: string) => readFile(join(root, 'dist', name), 'utf8')
  const script =
    'import { label } from "./helper.ts"; const n: number = 3; globalThis.answer = label + n'
  await put(
    root,
    'vite.config.ts',
    `throw Error('not an explicitly selected config')`,
  )
  await put(
    root,
    'tools/pingu.config.ts',
    `export default {assets:{directories:['./res'],entries:{'/static/search.js':'./res/start.ts'}}}`,
  )
  await put(root, 'tools/res/start.ts', script)
  await put(root, 'tools/res/helper.ts', 'export const label = "tested:"')
  await put(root, 'tools/res/unused.html', '<h1>Only in direct mode</h1>')
  await put(root, 'index.md', '[Search](./tools/res/start.ts?q=accent#match)')
  await build()
  assert.match(
    await out('index.html'),
    /href="\/static\/search\.js\?q=accent#match"/,
  )
  assert.equal(
    (
      await exec(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `await import('./static/search.js'); console.log(globalThis.answer)`,
        ],
        { cwd: join(root, 'dist') },
      )
    ).stdout.trim(),
    'tested:3',
  )
  await assert.rejects(out('tools/res/unused.html'), { code: 'ENOENT' })
  await put(root, 'public/static/search.js', 'occupied')
  await assert.rejects(build(), {
    code: 1,
    stderr: /(?=.*public\/static\/search\.js)(?=.*start\.ts)/s,
  })
  await rm(join(root, 'public'), { recursive: true })
  await put(root, 'index.md', '[Private](./tools/res/unused.html)')
  await assert.rejects(build(), { code: 1, stderr: /index\.md.*unused\.html/ })
  assert.match(
    await out('index.html'),
    /href="\/static\/search\.js\?q=accent#match"/,
  )
  await put(root, 'index.md', '[Search](./tools/res/start.ts?q=accent#match)')
  const lastScript = await out('static/search.js')
  await put(root, 'tools/res/helper.ts', 'export const =')
  await assert.rejects(build(), { code: 1, stderr: /helper\.ts/ })
  assert.equal(await out('static/search.js'), lastScript)
  await build('--assets-mode=direct')
  assert.equal(await out('tools/res/start.ts'), script)
  assert.match(
    await out('index.html'),
    /href="\/tools\/res\/start\.ts\?q=accent#match"/,
  )
  await assert.rejects(out('static/search.js'), { code: 'ENOENT' })
})

await test('three native hosts publish their tools beside an interactive MDX page', async t => {
  const root = await site(t, 'asset-bundling')
  const build = (...args: string[]) =>
    exec(process.execPath, [cli, 'build', root, ...args])
  const out = (file: string) => readFile(join(root, 'dist', file), 'utf8')
  await build()
  const page = await out('index.html')
  assert.match(page, /<button[^>]*>Count: 2<\/button>/)
  assert.match(page, /href="\/search\.js\?from=page#term"/)
  await assert.rejects(out('shared/unreferenced.txt'), { code: 'ENOENT' })
  for (const host of ['vite', 'webpack', 'parcel']) {
    assert.ok(page.includes(`href="/tools/${host}.html"`))
    assert.ok((await out(`tools/${host}.html`)).includes(`${host} tool`))
    const { stdout } = await exec(process.execPath, [
      join(root, 'dist', host, 'browser/app.js'),
    ])
    assert.equal(stdout.trim(), `${host}: compiled label`)
    await assert.rejects(out(`${host}/browser/tool.html`), { code: 'ENOENT' })
  }
  await assert.rejects(build('--config', join(root, 'duplicate.config.ts')), {
    code: 1,
    stderr:
      /(?=.*duplicate\.config\.ts)(?=.*parcel\/pingu\.config\.ts)(?=.*tools\/parcel\.html)/s,
  })
  assert.equal(await out('index.html'), page)
  await build('--assets-mode=direct')
  assert.match(
    await out('index.html'),
    /href="\/shared\/search\.ts\?from=page#term"/,
  )
  for (const file of ['shared/search.ts', 'shared/unreferenced.txt'])
    assert.equal(await out(file), await readFile(join(root, file), 'utf8'))
  await assert.rejects(out('tools/parcel.html'), { code: 'ENOENT' })
  await assert.rejects(out('search.js'), { code: 'ENOENT' })
})

await test('asset entries accumulate inside the CLI root and use their source directory’s host', async t => {
  const root = await site(t)
  const base = join(root, 'pingu.config.ts')
  await put(root, 'package.json', '{"private":true,"type":"module"}')
  await put(
    root,
    'pingu.config.ts',
    `export default {assets:{
    directories:['./other', './site/tools/res'],
    entries:{'/tool.js':'./site/tools/res/a.ts', '/styles.css':'./site/skin/source.css', '/other.js':'./other/b.ts'},
    bundler:{name:'webpack',config:'./must-not-load.cjs'}
  }}`,
  )
  await put(
    root,
    'site/skin/pingu.config.ts',
    `export default {assets:{bundler:{name:'parcel'}}}`,
  )
  await put(
    root,
    'site/tools/pingu.config.ts',
    `export default {assets:{entries:{'/tool.js':'./res/a.ts'},bundler:{name:'webpack',config:'./webpack.cjs'}}}`,
  )
  await put(
    root,
    'site/tools/webpack.cjs',
    `module.exports={resolve:{alias:{'chosen-module': require('node:path').join(__dirname,'helper.ts')}}}`,
  )
  await put(
    root,
    'site/tools/helper.ts',
    'export const word: string = "from-webpack-alias"',
  )
  await put(
    root,
    'site/tools/res/a.ts',
    'import {word} from "chosen-module"; globalThis.answer = word',
  )
  await put(root, 'site/skin/source.css', '@import "./colors.css";')
  await put(root, 'site/skin/colors.css', ':root { --parcel-test: 17; }')
  const build = (...args: string[]) =>
    exec(process.execPath, [
      cli,
      'build',
      join(root, 'site'),
      '--config',
      base,
      ...args,
    ])
  await assert.rejects(build('--assets-mode=direct'), {
    code: 1,
    stderr: /source\.css.*outside/,
  })
  await assert.rejects(build(), { code: 1, stderr: /webpack|parcel/i })
  await symlink(
    fileURLToPath(new URL('../../core/node_modules', import.meta.url)),
    join(root, 'node_modules'),
    'junction',
  )
  await build()
  const out = (name: string) => readFile(join(root, 'site/dist', name), 'utf8')
  assert.match(await out('styles.css'), /--parcel-test:\s*17/)
  assert.match(await out('tool.js'), /from-webpack-alias/)
  await assert.rejects(out('other.js'), { code: 'ENOENT' })
  await assert.rejects(out('index.html'), { code: 'ENOENT' })
})

await test('preview updates bundled CSS without reloading a page, but rebuilds a shared page dependency', async t => {
  const project = await site(t, 'asset-watch')
  const root = join(project, 'site')
  const { url } = await preview(t, root)
  const wait = { timeout: 20000 }
  const get = (path: string) => fetch(new URL(path, url)).then(r => r.text())
  const version = () => get('/.pingu/revision').then(Number)
  const revision = await version()
  assert.match(await get('/'), /First caption/)
  assert.match(await get('/theme.css?version=17'), /navy/)
  await put(root, 'color.css', ':root { --accent: teal }')
  await t.waitFor(async () => {
    assert.match(await get('/theme.css'), /teal/)
  }, wait)
  assert.equal(await version(), revision)
  await put(project, 'caption.ts', 'export const caption = "New caption"')
  await t.waitFor(async () => {
    assert.equal(await version(), revision + 1)
  }, wait)
  assert.match(await get('/'), /New caption/)
  await put(root, 'resources/shared.css', ':root { --shared: 41 }')
  await t.waitFor(async () => {
    assert.equal(await version(), revision + 2)
  }, wait)
  assert.match(await get('/theme.css'), /--shared:\s*41/)
})

for (const [project, file, body, absent, config] of [
  ['no-config', 'posts/hello.md', /From the CLI root/, '/posts/hello/'],
  ['mdx', 'posts/counter.mdx', /Articles in this preview: 1/, '/glossary/'],
  [
    'content-plugins',
    'pages/guide/solo.mdoc',
    /<button data-ref="\/">2<\/button>/,
    '/manual/start/',
    'site.ts',
  ],
] as const) {
  await test(`single-file preview serves ${file} at /`, async t => {
    const root = await site(t, project)
    const { url } = await preview(
      t,
      join(root, file),
      ...(config ? ['--config', join(root, config)] : []),
    )
    const response = await fetch(url)
    assert.equal(response.status, 200)
    assert.match(await response.text(), body)
    assert.equal((await fetch(new URL(absent, url))).status, 404)
  })
}

await test('build discovers pages relative to the CLI directory, even beside src/pages', async t => {
  const root = await site(t, 'no-config')
  await exec(process.execPath, [cli, 'build'], { cwd: root })
  const html = (name: string) => readFile(join(root, 'dist', name), 'utf8')
  assert.match(
    await html('posts/hello/index.html'),
    /<h1[^>]*>From the CLI root<\/h1>/,
  )
  assert.match(
    await html('src/pages/other/index.html'),
    /<h1[^>]*>Ordinary subdirectory<\/h1>/,
  )
  await assert.rejects(html('other/index.html'), { code: 'ENOENT' })
  await exec(process.execPath, [cli, 'build', 'src/pages'], { cwd: root })
  assert.match(
    await readFile(join(root, 'src/pages/dist/other/index.html'), 'utf8'),
    /<h1[^>]*>Ordinary subdirectory<\/h1>/,
  )
})

await test('layouts, a tag index and source links use final URLs, including custom formats', async t => {
  const root = await site(t, 'local-cli')
  const html = (name: string) => readFile(join(root, 'dist', name), 'utf8')
  const raw = (await readFile(join(root, 'posts/legacy.html'), 'utf8')).replace(
    /\r?\n/g,
    '\r\n',
  )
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
  assert.match(await html('post/index.html'), /href="\/post\/hello\/"/)
  assert.match(await html('archive/story.html'), /id="example"/)
  assert.match(
    await html('post/notes/first/index.html'),
    /<p>See \/archive\/story.html<\/p>/,
  )
  const image = /<img src="([^"<>]+)" alt="Cover"/.exec(article)?.[1]
  assert.ok(image)
  assert.equal(
    await html(image),
    await readFile(join(root, 'posts/cover.svg'), 'utf8'),
  )
  assert.equal(
    await html('logo.svg'),
    await readFile(join(root, 'public/logo.svg'), 'utf8'),
  )
  assert.equal(await html('post/legacy.html'), raw)
  await assert.rejects(html('post/_meta.ts'), { code: 'ENOENT' })
})

await test('native and generated MDX embed the same fragment at different URLs', async t => {
  const root = await site(t, 'mdx')
  const html = (name: string) => readFile(join(root, 'dist', name), 'utf8')
  await exec(process.execPath, [cli, 'build', root])

  const article = await html('post/hello/index.html')
  const setup = await html('notes/setup/index.html')
  assert.match(article, /data-post="yes"/)
  assert.match(article, /<h1 id="demo">Demo<\/h1>/)
  assert.match(article, /<table>/)
  assert.match(article, /<del>draft<\/del>/)
  assert.match(article, /type="checkbox"[^>]*checked/)
  assert.match(article, /href="\.\/intro.md">Literal/)
  assert.match(article, /<small>\/post\/hello\/<\/small>/)
  assert.match(setup, /<small>\/notes\/setup\/<\/small>/)
  for (const host of [article, setup]) {
    assert.match(host, /<button[^>]*>Count: 2<\/button>/)
    assert.match(host, /href="\/start\/\?ref=tip#start"/)
    const image = /<img src="([^"]+)" alt="Figure"/.exec(host)?.[1]
    assert.ok(image)
    assert.equal(
      await html(image),
      await readFile(join(root, 'posts/_components/figure.svg'), 'utf8'),
    )
  }
  assert.match(await html('start/index.html'), /href="\/post\/hello\/#demo"/)
  assert.match(setup, /<p>Shared definition\.<\/p>/)
  assert.doesNotMatch(setup, /data-post="yes"|Never a page/)
  assert.match(setup, /href="\/notes\/setup\/">Setup<\/a>/)
  assert.match(setup, /href="\/post\/hello\/">The guide<\/a>/)
  assert.match(setup, /href="\/post\/glossary\/">Glossary<\/a>/)
  assert.match(setup, /href="\/post\/counter\/">counter<\/a>/)
  await assert.rejects(html('wrong/index.html'), { code: 'ENOENT' })
  assert.match(await html('post/glossary/index.html'), /data-post="yes"/)
  await assert.rejects(html('post/_components/tip/index.html'), {
    code: 'ENOENT',
  })

  await put(root, 'posts/_components/detail.mdx', '{props.missing.value}')
  await assert.rejects(exec(process.execPath, [cli, 'build', root]), {
    code: 1,
    stderr: /posts\/_components\/detail\.mdx/,
  })
  assert.equal(await html('post/hello/index.html'), article)
  assert.equal(await html('notes/setup/index.html'), setup)
})

await test('scoped Knap and Markdoc publish linked pages from the same final index', async t => {
  const root = await site(t, 'content-plugins')
  const build = (...args: string[]) =>
    exec(process.execPath, [cli, 'build', 'pages', ...args], { cwd: root })
  const html = (file: string) =>
    readFile(join(root, 'pages/dist', file), 'utf8')
  await build()
  await assert.rejects(html('guide/list/index.html'), { code: 'ENOENT' })
  await build('--config', 'site.ts')
  const list = await html('guide/list/index.html')
  assert.match(list, /<h1[^>]*>Pingu<\/h1>/)
  assert.match(list, /href="\/guide\/list\/">list<\/a>/)
  assert.match(list, /href="\/manual\/start\/">Field guide<\/a>/)
  assert.match(list, /href="\/manual\/start\/\?q=1#demo"/)
  assert.match(list, /Wait…<br>\nNext/)
  assert.match(
    await html('blog/plain/index.html'),
    /Wait…\nNext<\/p>\s*<p>Parent format<\/p>/,
  )
  assert.match(
    await html('guide/native/index.html'),
    /<p>Overridden source<\/p>/,
  )
  const article = await html('manual/start/index.html')
  assert.match(article, /<button data-ref="\.\/literal.knap">2<\/button>/)
  assert.match(article, /href="\/guide\/list\/"/)
  assert.match(article, /src="\/_assets\/guide\/cover.svg"/)
  assert.equal(
    await html('_assets/guide/cover.svg'),
    await readFile(join(root, 'pages/guide/cover.svg'), 'utf8'),
  )
  await put(root, 'pages/guide/topic.mdoc', '{% unknown /%}')
  await assert.rejects(build('--config', 'site.ts'), {
    code: 1,
    stderr: /guide\/topic\.mdoc.*unknown/,
  })
  assert.equal(await html('manual/start/index.html'), article)
})

await test('input conflicts and broken references fail without replacing the last successful export', async t => {
  const root = await site(t)
  const run = () => exec(process.execPath, [cli, 'build', root])
  await put(root, 'posts/one.md', '# Original')
  await put(root, 'posts/_meta.ts', 'export default {segment:"post"}')
  await run()
  const previous = await readFile(join(root, 'dist/post/one/index.html'))
  // Discovery must report the URL collision before executing either article.
  await put(
    root,
    'posts/one.mdx',
    `export const title = (() => { throw Error('evaluated') })()\n\n# Other`,
  )
  await assert.rejects(run(), {
    code: 1,
    stderr: /(?=.*posts\/one\.md\b)(?=.*posts\/one\.mdx)(?=.*\/post\/one\/)/,
  })
  await rm(join(root, 'posts/one.mdx'))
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
  assert.deepEqual(
    await readFile(join(root, 'dist/post/one/index.html')),
    previous,
  )
})

await test('preview retains the good page on a layout error and picks up repairs and newly added entries', async t => {
  const root = await site(t, 'local-cli')
  const { url, waitForLog } = await preview(t, root)
  const page = async () => (await fetch(url)).text()
  const before = await page()
  assert.match(before, /href="\/archive\/story.html">Next story<\/a>/)
  await put(root, '_layout.jsx', 'export default ( =>')
  await waitForLog(/_layout\.jsx/)
  assert.equal(await page(), before)
  await put(root, 'posts/two.md', '---\ntags: [release]\n---\n# Second')
  await put(
    root,
    '_layout.jsx',
    'export default ({children}) => <aside>{children}</aside>',
  )
  await t.waitFor(
    async () => {
      assert.match(await page(), /<aside>.*href="\/post\/two\/">Second<\/a>/s)
    },
    { timeout: 20000 },
  )
})
