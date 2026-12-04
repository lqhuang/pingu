import type webpack from 'webpack'
import type WebpackDevServer from 'webpack-dev-server'
import type { AssetGroup, AssetServer } from './asset-host.ts'

import { realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { record } from './content-config.ts'
import { outputName, SourceError } from './paths.ts'

function sitePackage(
  project: string,
  name: 'webpack' | 'webpack-dev-server',
): unknown {
  const require = createRequire(join(project, 'package.json'))
  let file: string
  try {
    file = require.resolve(name)
  } catch {
    const version = name === 'webpack' ? '5.113.0' : '6.1.0'
    throw new SourceError(
      project,
      `install ${name}@${version} in the site project to use the webpack bundler`,
    )
  }
  return require(file)
}

async function nativeConfig(
  file: string,
  mode: 'development' | 'production',
): Promise<webpack.Configuration> {
  try {
    // A restarted dev group must see changes to a CJS or an ESM config.
    const require = createRequire(import.meta.url)
    Reflect.deleteProperty(require.cache, require.resolve(file))
    const url = pathToFileURL(file)
    url.searchParams.set('mtime', String(statSync(file).mtimeMs))
    const mod = (await import(url.href)) as { default: unknown }
    let value = await mod.default
    if (typeof value === 'function') {
      const env =
        mode === 'development'
          ? { WEBPACK_SERVE: true }
          : { WEBPACK_BUNDLE: true, WEBPACK_BUILD: true }
      const factory = value as (...args: unknown[]) => unknown
      value = await factory(env, { mode, env })
    }
    if (!record(value))
      throw new Error(
        'expected a single webpack configuration object or a factory returning one',
      )
    return value
  } catch (cause) {
    throw new SourceError(
      file,
      cause instanceof Error ? cause.message : String(cause),
    )
  }
}

async function configuration(
  group: AssetGroup,
  directory: string,
  prefix?: string,
): Promise<webpack.Configuration> {
  const mode = prefix ? 'development' : 'production'
  const native = group.config ? await nativeConfig(group.config, mode) : {}
  // An external page can import named exports from a public script entry.
  const moduleEntry =
    native.output?.module !== false &&
    !native.output?.library &&
    !native.output?.libraryTarget
  const css = new Set<string>()
  const html = new Map<string, string>()
  const entry = Object.fromEntries(
    group.entries.map(
      ({ source, url }): [string, webpack.EntryObject[string]] => {
        const name = outputName(url)
        // Entry values are webpack requests: ! and # are not literal path characters.
        const request = source.replace(/[!#]/g, '\0$&')
        switch (extname(source).toLowerCase()) {
          case '.html': {
            // HTML filenames are templates over the source module, NOT its entry name.
            const literal = name.replace(/\[([\w:]+)\]/g, '[\\$1\\]')
            html.set(source, literal)
            html.set(realpathSync(source), literal)
            return [name, request]
          }
          case '.css':
            css.add(name)
            return [name, request]
          default:
            return [
              name,
              {
                import: request,
                filename: '[name]',
                ...(moduleEntry && { library: { type: 'module' } }),
              },
            ]
        }
      },
    ),
  )
  // Native HTML emits document-relative chunk URLs, even with an absolute publicPath.
  const chunks = (prefix?.slice(1) ?? '_assets/') + '[contenthash]'
  return {
    ...native,
    context: native.context ?? group.project,
    mode: native.mode ?? mode,
    stats: native.stats ?? 'errors-warnings',
    entry,
    watch: false,
    resolve: { roots: [native.context ?? group.root], ...native.resolve },
    module: {
      rules: [
        {
          test: /\.(?:avif|gif|ico|jpe?g|png|svg|webp|woff2?)$/i,
          type: 'asset/resource',
        },
      ],
      ...native.module,
    },
    output: {
      ...(prefix && { uniqueName: prefix }),
      chunkFilename: '_assets/[contenthash].js',
      assetModuleFilename: '_assets/[contenthash][ext]',
      ...native.output,
      module: native.output?.module ?? true,
      path: directory,
      allowOutside: false,
      publicPath: prefix ?? '/',
      filename: `${chunks}.js`,
      cssFilename: ({ chunk }) =>
        chunk.name && css.has(chunk.name) ? '[name]' : `${chunks}.css`,
      htmlFilename: ({ module }) => {
        const file =
          module && 'nameForCondition' in module
            ? module.nameForCondition()
            : undefined
        return html.get(file?.replaceAll('\0', '') ?? '') ?? `${chunks}.html`
      },
      ...(prefix && {
        sourceMapFilename: `${prefix.slice(1)}maps/[file].map[query]`,
      }),
    },
  }
}

function check(group: AssetGroup, stats: webpack.Stats) {
  if (stats.hasErrors())
    throw new SourceError(
      group.config ?? group.project,
      stats.toString({ all: false, errors: true, errorDetails: true }),
    )
  for (const { source, url } of group.entries) {
    if (!stats.compilation.getAsset(outputName(url)))
      throw new SourceError(
        source,
        `webpack did not emit ${url}; check the native loaders and output settings`,
      )
  }
}

export async function build(
  group: AssetGroup,
  directory: string,
): Promise<void> {
  const run = sitePackage(group.project, 'webpack') as typeof webpack
  const config = await configuration(group, directory)
  // The one-shot callback API closes the compiler (including persistent caches).
  const stats = await new Promise<webpack.Stats>((resolve, reject) => {
    run(config, (error, stats) => {
      if (error || !stats)
        reject(error ?? new Error('webpack returned no stats'))
      else resolve(stats)
    })
  })
  check(group, stats)
}

export async function start(
  group: AssetGroup,
  prefix: string,
  directory: string,
): Promise<AssetServer> {
  const run = sitePackage(group.project, 'webpack') as typeof webpack
  const Server = sitePackage(
    group.project,
    'webpack-dev-server',
  ) as typeof WebpackDevServer
  const config = await configuration(group, directory, prefix)
  const native = config.devServer
  const compiler = run(config)
  let server: WebpackDevServer | undefined
  const close = async () => {
    try {
      await server?.stop()
    } finally {
      await new Promise<void>((resolve, reject) => {
        compiler.close(error => {
          if (error) reject(error)
          else resolve()
        })
      })
    }
  }
  try {
    server = new Server(
      {
        ...native,
        host: native?.host ?? '127.0.0.1',
        static: native?.static ?? false,
        // Port zero would bake the *page's* port into the native hot client.
        port: Number(native?.port) === 0 ? 'auto' : (native?.port ?? 'auto'),
        setupExitSignals: false,
        devMiddleware: { ...native?.devMiddleware, publicPath: '/' },
        setupMiddlewares(middlewares, host) {
          // Serve the same in-memory compilation at / (HTML-relative chunks) and at
          // the group's prefix (runtime publicPath, updates and loader-emitted files).
          const mounts = middlewares.flatMap(m =>
            typeof m !== 'function' && m.name === 'webpack-dev-middleware'
              ? [m, { ...m, path: prefix }]
              : [m],
          )
          return native?.setupMiddlewares?.(mounts, host) ?? mounts
        },
      },
      compiler,
    )
    const first = new Promise<webpack.Stats | Error>(resolve => {
      compiler.hooks.done.tap('Pingu', resolve)
      compiler.hooks.failed.tap('Pingu', resolve)
    })
    await server.start()
    const stats = await first
    if (stats instanceof Error) throw stats
    check(group, stats)
    const address = server.server?.address()
    if (!address || typeof address === 'string')
      throw new SourceError(
        group.project,
        'webpack-dev-server must listen on a TCP port',
      )
    const host =
      address.family === 'IPv6'
        ? `[${address.address === '::' ? '::1' : address.address}]`
        : address.address === '0.0.0.0'
          ? '127.0.0.1'
          : address.address
    return {
      origin: `${server.isTlsServer ? 'https' : 'http'}://${host}:${address.port}`,
      paths: new Map(
        group.entries.map(({ url }) => [url, prefix + url.slice(1)]),
      ),
      close,
    }
  } catch (cause) {
    await close()
    throw cause
  }
}
