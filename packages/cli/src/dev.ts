import type { AssetsMode, PublishedSite } from '@pingu/core'

import { once } from 'node:events'
import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'

import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { configFiles } from '@pingu/core'
import { watch } from 'chokidar'
import { createQueue, ensure, sleep, until } from 'effection'
import { Hono } from 'hono'

import { AssetPreview } from './asset-preview.ts'
import { build } from './build.ts'

const revisionPath = '/.pingu/revision'

function reloadScript(revision: number) {
  return `<script>(async function check(){try{const r=await fetch('${revisionPath}',{cache:'no-store'});if(r.ok && (await r.text())!=='${revision}'){location.reload();return}}catch{}setTimeout(check,500)})()</script>`
}

export function* dev(
  root: string,
  single: string | undefined,
  port: number,
  config?: string,
  mode: AssetsMode = 'bundle',
) {
  const configs = configFiles(root, config)
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'pingu-dev-')))
  yield* ensure(() => until(rm(temp, { recursive: true, force: true })))
  const dest = join(temp, 'site')
  const assets = new AssetPreview()
  yield* ensure(() => until(assets.close()))
  let site: PublishedSite | undefined
  let revision = 0
  const app = new Hono()
  app.get(revisionPath, c =>
    c.text(String(revision), 200, { 'Cache-Control': 'no-store' }),
  )
  app.get('*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (!site)
      return c.html(
        `Waiting for the first successful build.${reloadScript(0)}`,
        503,
      )
    const asset = await assets.fetch(c.req.raw)
    if (asset) return asset
    let path: string
    try {
      path = decodeURIComponent(c.req.path.slice(1))
    } catch {
      return c.notFound()
    }
    const file = !path || path.endsWith('/') ? path + 'index.html' : path
    if (!site.files.has(file)) {
      if (site.files.has(path + '/index.html'))
        return c.redirect(
          new URL(c.req.url).pathname + '/' + new URL(c.req.url).search,
          308,
        )
      return c.notFound()
    }
    if (site.rendered.has(file)) {
      const script = reloadScript(revision)
      const html = await readFile(join(dest, file), 'utf8')
      return c.html(html.replace('</body>', () => script + '</body>'))
    }
    return serveStatic({ root: dest, path: file })(c, next)
  })
  const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' })
  yield* ensure(() => {
    const closed = server[Symbol.asyncDispose]()
    if ('closeAllConnections' in server) server.closeAllConnections()
    return until(closed)
  })
  yield* until(once(server, 'listening'))
  const address = server.address()
  if (address && typeof address !== 'string')
    console.log(`Preview: http://127.0.0.1:${address.port}/`)

  const changes = createQueue<undefined, never>()
  let changed = new Set<string>()
  let queued = false
  function invalidate() {
    if (!queued) {
      queued = true
      changes.add(undefined)
    }
  }
  let extra = new Set<string>()
  const outsideScan = (file: string) =>
    relative(root, file)
      .split(sep)
      .some(
        (part, i) =>
          part === '..' ||
          (mode === 'bundle' && part.startsWith('.')) ||
          part === '.git' ||
          part.startsWith('.pingu-build-') ||
          part === 'node_modules' ||
          (part === 'dist' && (i === 0 || mode === 'bundle')),
      )
  const watcher = watch([root, ...configs], {
    ignoreInitial: true,
    followSymlinks: false,
    ignored: path =>
      !configs.includes(path) && !extra.has(path) && outsideScan(path),
  })
    .on('all', (_event, path) => {
      changed.add(path)
      invalidate()
    })
    .on('error', error => {
      console.error(error)
    })
  yield* ensure(() => until(watcher.close()))
  yield* until(once(watcher, 'ready'))
  invalidate()
  for (;;) {
    yield* changes.next()
    yield* sleep(40)
    queued = false
    const batch = changed
    changed = new Set()
    try {
      const next = yield* build(root, single, dest, config, mode, {
        previous: site,
        changed: batch,
        configure: (groups, inputs, signal) => {
          // A subsite can import a shared module above the CLI root. Watch just
          // those inputs and selected native configs, not the whole parent tree.
          const wanted = new Set(
            groups.flatMap(g =>
              g.config && outsideScan(g.config) ? [g.config] : [],
            ),
          )
          for (const file of inputs) {
            if (
              isAbsolute(file) &&
              !file.startsWith(temp + sep) &&
              !file.split(sep).includes('node_modules') &&
              outsideScan(file) &&
              existsSync(file)
            )
              wanted.add(file)
          }
          const previous = extra
          extra = wanted
          watcher.unwatch([...previous.difference(extra)])
          watcher.add([...extra.difference(previous)])
          return assets.configure(groups, temp, batch, signal)
        },
      })
      if (next !== site) console.log(`Preview ready (${++revision})`)
      site = next
    } catch (cause) {
      for (const path of batch) changed.add(path)
      console.error(cause instanceof Error ? cause.message : cause)
    }
  }
}
