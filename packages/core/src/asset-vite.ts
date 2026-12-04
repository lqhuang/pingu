import type {
  EnvironmentOptions,
  Plugin,
  ResolvedServerOptions,
  Rolldown,
  ViteDevServer,
} from 'vite'
import type { AssetGroup, AssetServer } from './asset-host.ts'

import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { relative } from 'node:path'

import { createServer, normalizePath, build as viteBuild } from 'vite'

import { outputName } from './paths.ts'

function urlPath(file: string) {
  return normalizePath(file).split('/').map(encodeURIComponent).join('/')
}

// Vite merges (rather than replaces) native inputs, including environment inputs.
function entryOptions(apply: (options: EnvironmentOptions) => void): Plugin {
  return {
    name: 'pingu:asset-inputs',
    enforce: 'post',
    config: { order: 'post', handler: apply },
    configEnvironment: {
      order: 'post',
      handler(name, options) {
        if (name === 'client') apply(options)
      },
    },
  }
}

export async function build(
  group: AssetGroup,
  directory: string,
): Promise<void> {
  const scripts = new Set<string>()
  const styles = new Map<string, string>()
  const html = new Map<string, string>()
  const input = Object.fromEntries(
    group.entries.map(({ source, url }) => {
      const name = outputName(url)
      const local = normalizePath(relative(group.project, source))
      if (source.endsWith('.css')) styles.set(local, name)
      else if (source.endsWith('.html')) html.set(local, name)
      else scripts.add(name)
      return [name, source]
    }),
  )

  await viteBuild({
    root: group.project,
    configFile: group.config ?? false,
    base: '/',
    build: { ssr: false },
    plugins: [
      entryOptions(options => {
        options.input = input
        const build = (options.build ??= {})
        Object.assign(build, {
          lib: false,
          write: true,
          watch: null,
          copyPublicDir: false,
          emptyOutDir: false,
          outDir: directory,
        })
        if (styles.size) build.cssCodeSplit = true
        const bundler = (build.rolldownOptions ??= {})
        bundler.input = input
        bundler.preserveEntrySignatures = 'strict'
        const native = Array.isArray(bundler.output)
          ? bundler.output[0]
          : bundler.output
        bundler.output = {
          ...native,
          dir: directory,
          format: 'es',
          sanitizeFileName: false,
          entryFileNames: chunk =>
            chunk.isEntry && scripts.has(chunk.name)
              ? '[name]'
              : 'assets/[hash].js',
          chunkFileNames: 'assets/[hash].js',
          assetFileNames: asset =>
            asset.originalFileNames.some(source => {
              const name = styles.get(source)
              // Vite treats brackets in CSS asset names as Rolldown templates.
              return name?.endsWith('.css') && !name.includes('[')
            })
              ? '[name][extname]'
              : 'assets/[hash][extname]',
        }
        delete bundler.output.file
      }),
      {
        name: 'pingu:asset-names',
        enforce: 'post',
        generateBundle: {
          order: 'post',
          handler(_, bundle) {
            const publish = new Map<string, Rolldown.OutputAsset['source']>()
            // Vite emits HTML at its source-relative name, even for named inputs.
            for (const [source, name] of html) {
              const asset = bundle[source]
              if (asset?.type !== 'asset')
                this.error(`Vite did not emit ${source}`)
              if (source !== name) {
                publish.set(name, asset.source)
                Reflect.deleteProperty(bundle, source)
              }
            }
            const output = Object.values(bundle)
            for (const [source, name] of styles) {
              const existing = bundle[name]
              if (
                existing?.type === 'asset' &&
                existing.originalFileNames.includes(source)
              )
                continue
              // Shared CSS can belong to a dependency chunk rather than its entry facade.
              const asset = output.find(
                a => a.type === 'asset' && a.originalFileNames.includes(source),
              )
              const entry = output.find(
                a => a.type === 'chunk' && a.isEntry && a.name === name,
              )
              const css = asset
                ? [asset.fileName]
                : [...(entry?.viteMetadata?.importedCss ?? [])]
              if (!css.length) this.error(`Vite did not emit CSS for ${source}`)
              publish.set(
                name,
                css
                  .map(
                    file => `@import ${JSON.stringify('/' + urlPath(file))};`,
                  )
                  .join('\n'),
              )
            }
            for (const [fileName, source] of publish) {
              if (bundle[fileName])
                this.error(`Conflicting Vite output: ${fileName}`)
              this.emitFile({ type: 'asset', fileName, source })
            }
          },
        },
      },
    ],
  })
}

async function listen(options: ResolvedServerOptions) {
  const tls = options.https && { ...options.https }
  if (tls) {
    // Vite accepts both PEM contents and filenames in its native HTTPS options.
    for (const key of ['ca', 'cert', 'key', 'pfx'] as const) {
      const value = tls[key]
      if (typeof value === 'string')
        tls[key] = await readFile(value).catch(() => Buffer.from(value))
    }
  }
  const server = tls ? https(tls) : http()
  const host =
    typeof options.host === 'string'
      ? options.host
      : options.host
        ? undefined
        : '127.0.0.1'
  for (let port = options.port; ; port++) {
    try {
      server.listen(port, host)
      await once(server, 'listening')
      break
    } catch (cause) {
      if (
        options.strictPort ||
        !(
          cause instanceof Error &&
          'code' in cause &&
          cause.code === 'EADDRINUSE'
        ) ||
        port >= 65535
      )
        throw cause
    }
  }
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Vite did not bind a TCP port')
  const hostname =
    host && host !== '0.0.0.0' && host !== '::'
      ? host
      : address.family === 'IPv6'
        ? '::1'
        : '127.0.0.1'
  const origin = `${tls ? 'https' : 'http'}://${hostname.includes(':') ? `[${hostname}]` : hostname}:${address.port}`
  return { server, origin, port: address.port }
}

export async function start(
  group: AssetGroup,
  prefix: string,
  directory: string,
): Promise<AssetServer> {
  const paths = new Map<string, string>()
  const html = new Map<string, string>()
  const scripts = new Set<string>()
  const styles = new Map<string, string>()
  const input = group.entries.map(({ url, source }) => {
    const native = prefix + urlPath(relative(group.project, source))
    if (source.endsWith('.css')) {
      // The native CSS HMR client matches the author's <link href> against the module URL.
      if (url.endsWith('.css'))
        styles.set(decodeURI(url), normalizePath(source))
      paths.set(
        url,
        (url.endsWith('.css') ? prefix + url.slice(1) : native) + '?direct',
      )
    } else {
      paths.set(url, native)
      if (source.endsWith('.html'))
        html.set(
          normalizePath(source),
          native.slice(0, native.lastIndexOf('/') + 1),
        )
      else scripts.add(normalizePath(source))
    }
    return source
  })
  let binding: ReturnType<typeof listen> | undefined
  let vite: ViteDevServer | undefined
  let hmr = true
  async function close() {
    try {
      await vite?.close()
    } finally {
      const host = await binding?.catch(() => undefined)
      if (host?.server.listening) {
        const closed = host.server[Symbol.asyncDispose]()
        host.server.closeAllConnections()
        await closed
      }
    }
  }
  try {
    vite = await createServer({
      root: group.project,
      configFile: group.config ?? false,
      base: prefix,
      cacheDir: directory,
      appType: 'mpa',
      server: { middlewareMode: true },
      plugins: [
        entryOptions(options => {
          options.input = input
          if (options.optimizeDeps) delete options.optimizeDeps.entries
          if (options.build?.rolldownOptions)
            options.build.rolldownOptions.input = input
        }),
        {
          name: 'pingu:asset-preview',
          enforce: 'post',
          config(config) {
            const server = (config.server ??= {})
            server.port ??= 0
            server.host ??= '127.0.0.1'
            delete server.origin
          },
          async configResolved(config) {
            // A private listener keeps Vite's signals off the CLI and gives its native HMR
            // client the actual socket port before Vite transforms the client module.
            const options = config.server
            const { server, port } = await (binding ??= listen(options))
            options.port = port
            options.middlewareMode = { server }
            hmr = options.hmr !== false && options.ws !== false
            const ws = options.ws ?? {}
            if (ws !== false) {
              options.ws = ws
              if (!ws.server && (!ws.port || ws.port === port)) {
                ws.server = server
                ws.clientPort ??= port
              } else if (!ws.server && options.host === '127.0.0.1') {
                ws.host ??= options.host
              }
              if (options.https) ws.protocol ??= 'wss'
            }
          },
          resolveId: {
            order: 'pre',
            handler(id) {
              const query = id.indexOf('?')
              const source =
                query < 0 ? undefined : styles.get(id.slice(0, query))
              const suffix = id.slice(query)
              // Keep the public link's HMR identity even if a tool page first
              // loaded this same stylesheet by its source-relative URL.
              return source && new URLSearchParams(suffix).has('direct')
                ? source + suffix + '&pingu-entry'
                : null
            },
          },
          transform(code, id) {
            if (hmr && scripts.has(id.replace(/\?.*$/, '')))
              return {
                code: `import ${JSON.stringify(prefix + '@vite/client')};\n${code}`,
                map: null,
              }
            return null
          },
          transformIndexHtml(htmlSource, ctx) {
            const href = html.get(normalizePath(ctx.filename))
            if (href && !/<base\s[^>]*\bhref\s*=/i.test(htmlSource))
              return [
                { tag: 'base', attrs: { href }, injectTo: 'head-prepend' },
              ]
            return undefined
          },
        },
      ],
    })
    if (!binding) throw new Error('Vite did not create an asset listener')
    const { server, origin } = await binding
    server.on('request', vite.middlewares)
    return { origin, paths, close }
  } catch (cause) {
    await close()
    throw cause
  }
}
