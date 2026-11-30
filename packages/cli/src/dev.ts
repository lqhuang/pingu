import { once } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'

import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { watch } from 'chokidar'
import { createQueue, ensure, sleep, until } from 'effection'
import { Hono } from 'hono'

import { build } from './build.ts'

const revisionPath = '/.pingu/revision'

function reloadScript(revision: number) {
  return `<script>(async function check(){try{const r=await fetch('${revisionPath}',{cache:'no-store'});if(r.ok && (await r.text())!=='${revision}'){location.reload();return}}catch{}setTimeout(check,500)})()</script>`
}

export function* dev(root: string, single: string | undefined, port: number) {
  const temp = mkdtempSync(join(tmpdir(), 'pingu-dev-'))
  yield* ensure(() => until(rm(temp, { recursive: true, force: true })))
  const dest = join(temp, 'site')
  let site = { files: new Set<string>(), rendered: new Set<string>() }
  let revision = 0
  const app = new Hono()
  app.get(revisionPath, c =>
    c.text(String(revision), 200, { 'Cache-Control': 'no-store' }),
  )
  app.get('*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (!revision)
      return c.html(
        `Waiting for the first successful build.${reloadScript(0)}`,
        503,
      )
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
  let queued = false
  function invalidate() {
    if (!queued) {
      queued = true
      changes.add(undefined)
    }
  }
  const watcher = watch(root, {
    ignoreInitial: true,
    followSymlinks: false,
    ignored: path =>
      relative(root, path)
        .split(sep)
        .some(
          part =>
            part.startsWith('.') || part === 'node_modules' || part === 'dist',
        ),
  })
    .on('all', invalidate)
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
    try {
      site = yield* build(root, single, dest)
      console.log(`Preview ready (${++revision})`)
    } catch (cause) {
      console.error(cause instanceof Error ? cause.message : cause)
    }
  }
}
