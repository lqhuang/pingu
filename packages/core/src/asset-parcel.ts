import type * as ParcelAPI from '@parcel/core'
import type { AssetGroup, AssetServer } from './asset-host.ts'

import { once } from 'node:events'
import { constants, existsSync, realpathSync } from 'node:fs'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'

import { outputName, SourceError } from './paths.ts'

type ParcelOptions = ConstructorParameters<typeof ParcelAPI.Parcel>[0]
type WatchCallback = NonNullable<Parameters<ParcelAPI.Parcel['watch']>[0]>
type BuildEvent = NonNullable<Parameters<WatchCallback>[1]>

function failure(group: AssetGroup, cause: unknown): Error {
  if (
    typeof cause !== 'object' ||
    !cause ||
    !('diagnostics' in cause) ||
    !Array.isArray(cause.diagnostics)
  ) {
    return cause instanceof Error ? cause : new Error(String(cause))
  }
  const diagnostics = cause.diagnostics as Extract<
    BuildEvent,
    { type: 'buildFailure' }
  >['diagnostics']
  const details = diagnostics.flatMap(d => [
    `${d.origin ?? 'Parcel'}: ${d.message}`,
    ...(d.codeFrames ?? []).flatMap(f =>
      f.codeHighlights.map(
        h =>
          `${f.filePath ?? ''}:${h.start.line}:${h.start.column}${h.message ? ': ' + h.message : ''}`,
      ),
    ),
    ...(d.hints ?? []),
  ])
  return new SourceError(group.config ?? group.project, details.join('\n'))
}

function installation(project: string) {
  const projectRequire = createRequire(join(project, 'package.json'))
  let from = projectRequire
  try {
    // The parcel CLI's main module runs the CLI; resolve its dependencies instead.
    from = createRequire(projectRequire.resolve('parcel/package.json'))
  } catch {
    // An API-only project can supply @parcel/core and its own configuration.
  }
  try {
    const core = from.resolve('@parcel/core')
    const { version } = from('@parcel/core/package.json') as { version: string }
    if (!version.startsWith('2.'))
      throw new Error(`found @parcel/core ${version}`)
    return {
      api: from(core) as typeof ParcelAPI,
      from,
      core: createRequire(core),
    }
  } catch (cause) {
    throw new SourceError(
      project,
      `cannot load Parcel 2 (install parcel@2.16.4): ${String(cause)}`,
    )
  }
}

function configPath(work: string, file: string) {
  return './' + relative(work, file).split(sep).join('/')
}

// Parcel selects packagers and optimizers by output filename, not bundle type.
// For an extensionless or differently suffixed URL, ask the installed v2 config
// for its usual pipeline, including local plugins and inherited optimizer chains.
async function packaging(
  core: NodeJS.Require,
  options: ParcelOptions,
  work: string,
  aliases: { name: string; typed: string }[],
) {
  if (!aliases.length) return {}
  interface Options {
    projectRoot: string
    packageManager: NonNullable<ParcelOptions['packageManager']>
  }
  interface Plugin {
    name: string
    resolveFrom: string
  }
  const { default: resolveOptions } = core('./resolveOptions') as {
    default: (initial: ParcelOptions) => Promise<Options>
  }
  const { loadParcelConfig } = core('./requests/ParcelConfigRequest') as {
    loadParcelConfig: (options: Options) => Promise<{ config: unknown }>
  }
  const { default: ParcelConfig } = core('./ParcelConfig') as {
    default: new (
      config: unknown,
      options: Options,
    ) => {
      getPackager(name: string): Promise<Plugin>
      getOptimizers(name: string): Promise<Plugin[]>
    }
  }
  const resolved = await resolveOptions(options)
  const { config } = await loadParcelConfig(resolved)
  const native = new ParcelConfig(config, resolved)
  const reference = async ({ name, resolveFrom }: Plugin) =>
    configPath(
      work,
      (
        await resolved.packageManager.resolve(
          name,
          resolve(resolved.projectRoot, resolveFrom),
          { shouldAutoInstall: false },
        )
      ).resolved,
    )
  const packagers: Record<string, string> = {}
  const optimizers: Record<string, string[]> = {}
  for (const { name, typed } of aliases) {
    // Parcel also tests the basename. Match the leading './' so a root rule
    // never accidentally applies to another bundle with the same basename.
    const key = '[.]/' + name.replace(/[!*()]/g, '\\$&')
    packagers[key] = await reference(await native.getPackager(typed))
    optimizers[key] = await Promise.all(
      (await native.getOptimizers(typed)).map(reference),
    )
  }
  return { packagers, optimizers }
}

async function prepare(
  group: AssetGroup,
  work: string,
  distDir: string,
  prefix?: string,
) {
  const { api, from, core } = installation(group.project)
  const projectConfig = join(group.project, '.parcelrc')
  const base = realpathSync(
    group.config ??
      (existsSync(projectConfig)
        ? projectConfig
        : from.resolve('@parcel/config-default')),
  )
  const plugin = core.resolve('@parcel/plugin')
  const mode = prefix ? 'development' : 'production'
  const aliases: { name: string; typed: string }[] = []
  const entries = group.entries.map(({ source, url }) => {
    const name = url.slice(1)
    const ext = extname(name).toLowerCase()
    const sourceExt = extname(source).toLowerCase()
    const type =
      sourceExt === '.html' || sourceExt === '.css' ? sourceExt : '.js'
    if (
      ext === type ||
      (type === '.js' && ['.cjs', '.mjs'].includes(ext)) ||
      (type === '.html' && ext === '.xhtml')
    )
      return [realpathSync(source), name] as const
    aliases.push({
      name,
      typed: name.slice(0, name.length - ext.length) + type,
    })
    return [realpathSync(source), './' + name] as const
  })
  work = realpathSync(work)
  const config = join(work, '.parcelrc')
  // A lockfile-less site falls back to Parcel's input cwd for both entry
  // resolution and watching. Never chdir the CLI or another running host.
  const { NodeFS } = core('@parcel/fs') as {
    NodeFS: new () => NonNullable<ParcelOptions['inputFS']>
  }
  const inputFS = new NodeFS()
  const project = realpathSync(group.project)
  inputFS.cwd = () => project

  const options: ParcelOptions = {
    entries: entries.map(([source]) => source),
    inputFS,
    config: base,
    mode,
    env: { NODE_ENV: process.env['NODE_ENV'] ?? mode },
    targets: {
      browser: {
        context: 'browser',
        distDir,
        publicUrl: '/',
        ...(prefix && { sourceMap: { inline: true, inlineSources: true } }),
      },
    },
    defaultTargetOptions: { distDir, shouldScopeHoist: !prefix },
    cacheDir: join(work, 'cache'),
    shouldAutoInstall: false,
  }
  const rules = await packaging(core, options, work, aliases).catch(
    (cause: unknown) => {
      throw failure(group, cause)
    },
  )
  // Name entries before packaging: moving a CSS or JS bundle afterwards breaks
  // its relative image and chunk URLs. In dev, dependencies must be proxyable too.
  await Promise.all([
    writeFile(
      join(work, 'package.json'),
      JSON.stringify({
        name: 'pingu-parcel-namer',
        version: '0.0.0',
        private: true,
      }),
    ),
    writeFile(
      config,
      JSON.stringify({
        extends: configPath(work, base),
        namers: ['./namer.cjs', '...'],
        ...rules,
      }),
    ),
    writeFile(
      join(work, 'namer.cjs'),
      `
const { Namer } = require(${JSON.stringify(plugin)});
const entries = new Map(${JSON.stringify(entries)});
module.exports = new Namer({
  name({bundle, bundleGraph}) {
    const name = entries.get(bundle.getMainEntry()?.filePath);
    if (name && bundleGraph.getEntryBundles().some(entry => entry.id === bundle.id)) return name;
    return ${prefix ? `${JSON.stringify(prefix.slice(1))} + bundle.id + '.' + bundle.type` : 'null'};
  }
});
`,
    ),
  ])
  return { api, options: { ...options, config } }
}

export async function build(
  group: AssetGroup,
  directory: string,
): Promise<void> {
  const work = await mkdtemp(join(directory, '.parcel-'))
  const dist = join(work, 'dist')
  try {
    const { api, options } = await prepare(group, work, dist)
    const workerFarm = api.createWorkerFarm()
    try {
      await new api.Parcel({ ...options, workerFarm }).run()
    } catch (cause) {
      throw failure(group, cause)
    } finally {
      await workerFarm.end()
    }
    // Parcel embeds bundle names in HTML and JS as URLs. The static host,
    // however, opens decoded filenames (including source maps and compressors).
    const escaped = group.entries
      .map(e => e.url.slice(1))
      .filter(n => n.includes('%'))
      .sort((a, b) => b.length - a.length)
    for (const file of await readdir(dist, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!file.isFile()) continue
      const emitted = join(file.parentPath, file.name)
      const name = relative(dist, emitted).split(sep).join('/')
      const entry = escaped.find(e => name === e || name.startsWith(e + '.'))
      const dest = join(
        directory,
        entry ? decodeURIComponent(entry) + name.slice(entry.length) : name,
      )
      await mkdir(dirname(dest), { recursive: true })
      await copyFile(emitted, dest, constants.COPYFILE_EXCL)
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

const host = '127.0.0.1'

async function port(): Promise<number> {
  const socket = createServer().listen(0, host)
  await once(socket, 'listening')
  try {
    const address = socket.address()
    if (!address || typeof address === 'string')
      throw new Error('expected a TCP port for Parcel')
    return address.port
  } finally {
    await socket[Symbol.asyncDispose]()
  }
}

export async function start(
  group: AssetGroup,
  prefix: string,
  directory: string,
): Promise<AssetServer> {
  const dist = join(directory, 'dist')
  const { api, options } = await prepare(group, directory, dist, prefix)
  // On a shared port Parcel tells the HMR client to use location.port, which
  // belongs to Pingu. A separate native HMR port also serves hot update modules.
  const [servePort, hmrPort] = await Promise.all([port(), port()])
  const origin = `http://${host}:${servePort}`
  const workerFarm = api.createWorkerFarm()
  let subscription: Awaited<ReturnType<ParcelAPI.Parcel['watch']>> | undefined
  const close = async () => {
    try {
      await subscription?.unsubscribe()
    } finally {
      await workerFarm.end()
    }
  }
  try {
    const parcel = new api.Parcel({
      ...options,
      workerFarm,
      serveOptions: { host, port: servePort },
      hmrOptions: { host, port: hmrPort },
      watchIgnore: [directory],
    })
    const ready = Promise.withResolvers<BuildEvent>()
    subscription = await parcel.watch((error, event) => {
      if (error) ready.reject(error)
      else if (event) ready.resolve(event)
    })
    const event = await ready.promise
    if (event.type === 'buildFailure') throw failure(group, event)
    const health = await fetch(origin + '/__parcel_healthcheck')
      .then(r => r.text())
      .catch(() => '')
    if (!/^\d+$/.test(health))
      throw new SourceError(
        group.config ?? group.project,
        'Parcel did not start its dev server; keep @parcel/reporter-dev-server in the .parcelrc reporters',
      )
    const bundles = new Map(
      event.bundleGraph
        .getEntryBundles()
        .map(b => [b.getMainEntry()?.filePath, b]),
    )
    const paths = new Map<string, string>()
    for (const { source, url } of group.entries) {
      const bundle = bundles.get(realpathSync(source))
      if (!bundle)
        throw new SourceError(source, 'Parcel did not produce an entry bundle')
      let path = url.replaceAll('%', '%25')
      if (extname(outputName(url)) !== '.' + bundle.type) {
        // Parcel's HTTP server determines MIME from the requested filename.
        path = `${prefix}entry-${bundle.id}.${bundle.type}`
        const alias = join(dist, path)
        await mkdir(dirname(alias), { recursive: true })
        await symlink(relative(dirname(alias), bundle.filePath), alias, 'file')
      }
      paths.set(url, path)
    }
    return { origin, paths, close }
  } catch (cause) {
    await close()
    throw failure(group, cause)
  }
}
