import type { AssetGroup, AssetServer } from '@pingu/core/internal/asset-host'

import { mkdtemp, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'

import { assetHost } from '@pingu/core/internal/asset-host'

interface Session {
  server: AssetServer
  prefix: string
  directory: string
}

/** Long-lived native services. Rebuilding a page must not reset their HMR clients. */
export class AssetPreview {
  private readonly sessions = new Map<string, Session>()

  async configure(
    groups: AssetGroup[],
    temp: string,
    changed: Set<string>,
    signal: AbortSignal,
  ) {
    const wanted = new Map(groups.map(g => [JSON.stringify(g), g]))
    for (const key of this.sessions.keys()) {
      const group = wanted.get(key)
      if (!group || (group.config && changed.has(group.config)))
        await this.stop(key)
    }
    const added: string[] = []
    try {
      for (const [key, group] of wanted) {
        if (this.sessions.has(key)) continue
        signal.throwIfAborted()
        const host = await assetHost(group.name)
        const directory = await mkdtemp(join(temp, 'host-'))
        const prefix = `/.pingu/assets/${basename(directory)}/`
        try {
          const server = await host.start(group, prefix, directory)
          this.sessions.set(key, { server, prefix, directory })
          added.push(key)
        } catch (cause) {
          await rm(directory, { recursive: true, force: true })
          throw cause
        }
      }
      signal.throwIfAborted()
    } catch (cause) {
      await Promise.all(added.map(key => this.stop(key)))
      throw cause
    }
  }

  private async stop(key: string) {
    const session = this.sessions.get(key)
    if (!session) return
    this.sessions.delete(key)
    try {
      await session.server.close()
    } finally {
      await rm(session.directory, { recursive: true, force: true })
    }
  }

  async close() {
    await Promise.all([...this.sessions.keys()].map(key => this.stop(key)))
  }

  async fetch(request: Request) {
    const url = new URL(request.url)
    for (const { server, prefix } of this.sessions.values()) {
      const path =
        server.paths.get(url.pathname) ??
        (url.pathname.startsWith(prefix) ? url.pathname : undefined)
      if (!path) continue
      const target = new URL(server.origin + path)
      if (url.search)
        target.search += (target.search ? '&' : '?') + url.search.slice(1)
      const response = await fetch(target, {
        method: request.method,
        signal: request.signal,
        redirect: 'manual',
        headers: {
          accept: request.headers.get('accept') ?? '*/*',
          'accept-encoding': 'identity',
        },
      })
      const headers = new Headers(response.headers)
      headers.delete('content-encoding')
      headers.delete('content-length')
      return new Response(response.body, { status: response.status, headers })
    }
    return undefined
  }
}
