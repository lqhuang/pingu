import type { AssetGroup } from './asset-host.ts'
import type { AssetBundler, AssetsMode, PinguConfig } from './types.ts'

import { realpathSync, statSync } from 'node:fs'
import { findPackageJSON } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { compile } from 'ata-validator'

import { outputName, segment, SourceError } from './paths.ts'

const check = compile<NonNullable<PinguConfig['assets']>>({
  type: 'object',
  properties: {
    directories: { type: 'array', items: { type: 'string', minLength: 1 } },
    entries: {
      type: 'object',
      additionalProperties: { type: 'string', minLength: 1 },
    },
    bundler: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { enum: ['vite', 'webpack', 'parcel'] },
        config: { type: 'string', minLength: 1 },
      },
    },
  },
})

function publicUrl(value: string, config: string) {
  try {
    if (!value.startsWith('/') || value.endsWith('/') || /[?#]/.test(value))
      throw Error()
    const url =
      '/' +
      value
        .slice(1)
        .split('/')
        .map(part => segment(decodeURIComponent(part), config))
        .join('/')
    if (url.startsWith('/.pingu/') || url === '/.pingu-output') throw Error()
    return url
  } catch {
    throw new SourceError(
      config,
      `invalid public asset URL: ${value} (expected a site-relative file URL)`,
    )
  }
}

function outside(path: string) {
  return path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)
}

export class AssetDeclarations {
  readonly directories = new Set<string>()
  readonly entries = new Map<string, { url: string; config: string }>()

  /** Declarative paths belong to the file that introduced them, not its children. */
  add(root: string, file: string, value: unknown): AssetBundler | undefined {
    if (value === undefined) return
    const checked = check(value)
    if (!checked.valid)
      throw new SourceError(
        file,
        `invalid assets configuration: ${JSON.stringify(checked.errors)}`,
      )
    const { directories, entries, bundler } = checked.data
    const scopedPath = (path: string) => {
      const absolute = resolve(dirname(file), path)
      const local = relative(root, absolute)
      if (outside(local)) {
        // An explicitly inherited ancestor config may also declare sibling sites.
        if (outside(relative(root, file))) return undefined
        throw new SourceError(file, `asset ${path} is outside the page root`)
      }
      const stats = statSync(absolute, { throwIfNoEntry: false })
      if (!stats) throw new SourceError(file, `missing asset: ${path}`)
      const physical = relative(root, realpathSync(absolute))
      if (outside(physical))
        throw new SourceError(file, `asset ${path} is outside the page root`)
      const parts = physical.split(sep)
      if (
        parts[0] === 'dist' ||
        parts.some(
          p =>
            p === '.git' ||
            p === 'node_modules' ||
            p.startsWith('.pingu-build-'),
        )
      )
        throw new SourceError(
          file,
          `cannot publish assets from a reserved directory: ${path}`,
        )
      return { local: local.split(sep).join('/'), stats }
    }
    for (const path of directories ?? []) {
      const target = scopedPath(path)
      if (!target) continue
      if (!target.stats.isDirectory())
        throw new SourceError(file, `not an asset directory: ${path}`)
      this.directories.add(target.local)
    }
    for (const [key, path] of Object.entries(entries ?? {})) {
      const target = scopedPath(path)
      if (!target) continue
      if (!target.stats.isFile() || !/\.(?:html|css|[mc]?[jt]s)$/i.test(path))
        throw new SourceError(
          file,
          `expected an HTML, CSS or browser JS/TS entry: ${path}`,
        )
      const url = publicUrl(key, file)
      const prior = this.entries.get(target.local)
      if (prior && prior.url !== url)
        throw new SourceError(
          file,
          `${path} already has public URL ${prior.url} in ${prior.config}`,
        )
      this.entries.set(target.local, prior ?? { url, config: file })
    }
    return (
      bundler && {
        name: bundler.name,
        ...(bundler.config && {
          config: resolve(dirname(file), bundler.config),
        }),
      }
    )
  }

  contains(file: string) {
    for (const dir of this.directories)
      if (!dir || file.startsWith(dir + '/')) return true
    return false
  }

  plan(
    root: string,
    mode: AssetsMode,
    scopeFor: (file: string) => { bundler: AssetBundler },
    files: Set<string>,
    urls: Map<string, string>,
    claim: (name: string, source: string) => void,
  ) {
    const groups = new Map<string, AssetGroup>()
    for (const [file, entry] of this.entries) {
      if ((mode === 'direct' && !files.has(file)) || file.startsWith('public/'))
        throw new SourceError(
          entry.config,
          `cannot use reserved or undiscovered file as an asset entry: ${file}`,
        )
      claim(outputName(entry.url), `${file} (declared in ${entry.config})`)
      if (mode === 'direct') {
        if (!this.contains(file))
          throw new SourceError(
            entry.config,
            `entry ${file} is outside the declared direct asset directories`,
          )
        continue
      }
      const source = join(root, file)
      urls.set(file, entry.url)
      const host = scopeFor(file).bundler
      const manifest = findPackageJSON(pathToFileURL(source).href)
      const project = manifest ? dirname(manifest) : root
      const key = JSON.stringify([project, host.name, host.config])
      const group = groups.get(key) ?? { root, project, ...host, entries: [] }
      group.entries.push({ source, url: entry.url })
      groups.set(key, group)
    }
    return [...groups.values()]
  }
}
